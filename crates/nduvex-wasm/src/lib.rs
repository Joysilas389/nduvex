//! WebAssembly entry points for NDUVEX.
//!
//! A deliberately small C-style ABI (no generated JS glue): the page copies
//! the file's bytes into linear memory, calls [`profile`], and reads back a
//! length-prefixed JSON document. Everything runs on the user's device;
//! there is no network code in the engine.
//!
//! Progress is reported through the imported host function
//! `env.nduvex_progress(stage, done, total, rows)`; stage 0 = profiling, 2 = discovering,
//! 1 = analysing.

use std::sync::Arc;

use nduvex_core::{profile as run_profile, IngestOptions, ProfileOptions, Source};

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn nduvex_progress(stage: u32, done: f64, total: f64, rows: f64);
}

#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::missing_safety_doc)]
unsafe fn nduvex_progress(_stage: u32, _done: f64, _total: f64, _rows: f64) {}

/// Allocate `len` bytes in linear memory for the host to fill.
#[no_mangle]
pub extern "C" fn nduvex_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Free a buffer returned by [`nduvex_profile`].
///
/// # Safety
/// `ptr` must come from `nduvex_profile` and be freed once.
#[no_mangle]
pub unsafe extern "C" fn nduvex_free_result(ptr: *mut u8) {
    if ptr.is_null() {
        return;
    }
    let len = u32::from_le_bytes(*(ptr as *const [u8; 4])) as usize;
    drop(Vec::from_raw_parts(ptr, len + 4, len + 4));
}

fn to_result(json: String) -> *mut u8 {
    let mut out = Vec::with_capacity(json.len() + 4);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    out.shrink_to_fit();
    debug_assert_eq!(out.len(), out.capacity());
    let p = out.as_mut_ptr();
    std::mem::forget(out);
    p
}

/// Profile a file held in linear memory. Takes ownership of the data
/// buffer (allocated with [`nduvex_alloc`]). Returns a pointer to a
/// `u32` little-endian length followed by that many bytes of JSON: the
/// dataset profile, or `{"error": "..."}`.
///
/// # Safety
/// `data`/`data_len` must be a buffer from `nduvex_alloc(data_len)` that
/// the host filled; `name`/`name_len` must be valid UTF-8 the host owns.
#[no_mangle]
pub unsafe extern "C" fn nduvex_profile(
    data: *mut u8,
    data_len: usize,
    name: *const u8,
    name_len: usize,
) -> *mut u8 {
    let bytes = Vec::from_raw_parts(data, data_len, data_len);
    let name = String::from_utf8_lossy(std::slice::from_raw_parts(name, name_len)).into_owned();
    to_result(profile_bytes(name, bytes))
}

/// Safe core used by the export and by native tests.
pub fn profile_bytes(name: String, bytes: Vec<u8>) -> String {
    let opts = ProfileOptions {
        // Smaller batches give smoother progress in the browser.
        ingest: IngestOptions {
            batch_size: 16 * 1024,
            ..Default::default()
        },
        progress: Some(Arc::new(|p: nduvex_core::profile::Progress| unsafe {
            nduvex_progress(
                match p.stage {
                    "profiling" => 0,
                    "discovering" => 2,
                    _ => 1,
                },
                p.done as f64,
                p.total as f64,
                p.rows as f64,
            )
        })),
    };
    match run_profile(&Source::bytes(name, bytes::Bytes::from(bytes)), &opts) {
        Ok(p) => serde_json::to_string(&p).unwrap_or_else(|e| error_json(&e.to_string())),
        Err(e) => error_json(&e.to_string()),
    }
}

fn error_json(msg: &str) -> String {
    serde_json::json!({ "error": msg }).to_string()
}

#[cfg(test)]
mod tests {
    #[test]
    fn profiles_bytes_to_json() {
        let j = super::profile_bytes("t.csv".into(), b"a,b\n1,x\n2,y\n3,\n".to_vec());
        let v: serde_json::Value = serde_json::from_str(&j).unwrap();
        assert_eq!(v["rows"], 3);
        let e = super::profile_bytes("t.parquet".into(), b"nope".to_vec());
        assert!(e.contains("error"));
    }
}
