//! Ingestion: turn a file (or in-memory bytes) into a stream of Arrow
//! record batches without altering any value.
//!
//! **Delimited text is read losslessly as text.** Every CSV/TSV cell becomes a
//! UTF-8 string exactly as written (`"007"`, `"NA"`, `"-999"`, `"3,2"`), and
//! NDUVEX's own type inference decides later, with recorded evidence, what
//! each column most likely holds. Typing at the parser would silently erase
//! the very signals (leading zeros, placeholder tokens, mixed formats) that
//! understanding depends on. Parquet keeps its declared types.
//!
//! The source is fingerprinted with BLAKE3 over its exact bytes so that every
//! result can be tied to the precise input it was computed from.

use std::fs::File;
use std::io::{BufReader, Cursor, Read};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use arrow::array::RecordBatch;
use arrow::csv::reader::Format;
use arrow::datatypes::{DataType, Field, Schema, SchemaRef};
use serde::{Deserialize, Serialize};

use crate::error::{NduError, Result};

/// Where the data comes from. `Bytes` serves browsers (WebAssembly), tests
/// and uploads; `Path` streams from disk.
#[derive(Debug, Clone)]
pub enum Source {
    Path(PathBuf),
    Bytes { name: String, data: bytes::Bytes },
}

impl Source {
    pub fn path(p: impl Into<PathBuf>) -> Self {
        Source::Path(p.into())
    }
    pub fn bytes(name: impl Into<String>, data: impl Into<bytes::Bytes>) -> Self {
        Source::Bytes {
            name: name.into(),
            data: data.into(),
        }
    }
    pub fn name(&self) -> String {
        match self {
            Source::Path(p) => p
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default(),
            Source::Bytes { name, .. } => name.clone(),
        }
    }
    fn open(&self) -> Result<Box<dyn Read + Send>> {
        Ok(match self {
            Source::Path(p) => Box::new(BufReader::with_capacity(1 << 20, File::open(p)?)),
            Source::Bytes { data, .. } => Box::new(Cursor::new(data.clone())),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileFormat {
    Delimited,
    Parquet,
}

#[derive(Debug, Clone)]
pub struct IngestOptions {
    /// Force a delimiter; otherwise sniffed from the first 64 KiB.
    pub delimiter: Option<u8>,
    pub has_header: bool,
    pub batch_size: usize,
}

impl Default for IngestOptions {
    fn default() -> Self {
        Self {
            delimiter: None,
            has_header: true,
            batch_size: 64 * 1024,
        }
    }
}

/// Facts about the source itself, independent of its contents' meaning.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SourceInfo {
    pub name: String,
    pub format: FileFormat,
    pub size_bytes: u64,
    /// BLAKE3 of the exact source bytes, hex-encoded.
    pub fingerprint: String,
    /// Delimiter used for delimited text, as a character.
    pub delimiter: Option<String>,
    /// True when columns were read as raw text (delimited input).
    pub raw_text_columns: bool,
}

pub struct Ingested {
    pub info: SourceInfo,
    pub schema: SchemaRef,
    pub batches: Box<dyn Iterator<Item = Result<RecordBatch>> + Send>,
    /// Work consumed so far, in `progress_unit`s (bytes or rows).
    pub progress: Arc<AtomicU64>,
    pub progress_total: u64,
    pub progress_unit: &'static str,
}

/// Reader wrapper that counts bytes consumed, for progress reporting.
struct CountingReader<R> {
    inner: R,
    count: Arc<AtomicU64>,
}

impl<R: Read> Read for CountingReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.count.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
}

/// Open a source and return its metadata and a lazy batch stream.
pub fn open(source: &Source, opts: &IngestOptions) -> Result<Ingested> {
    let (fingerprint, size_bytes) = fingerprint(source)?;
    match detect_format(source)? {
        FileFormat::Parquet => open_parquet(source, opts, fingerprint, size_bytes),
        FileFormat::Delimited => open_delimited(source, opts, fingerprint, size_bytes),
    }
}

/// Open a source again for a further pass, reusing the metadata (and so the
/// fingerprint) from the first open instead of hashing the bytes again.
pub fn reopen(source: &Source, opts: &IngestOptions, info: &SourceInfo) -> Result<Ingested> {
    match detect_format(source)? {
        FileFormat::Parquet => {
            open_parquet(source, opts, info.fingerprint.clone(), info.size_bytes)
        }
        FileFormat::Delimited => {
            open_delimited(source, opts, info.fingerprint.clone(), info.size_bytes)
        }
    }
}

/// Open a source for a quick look at its first rows, without hashing it.
/// The returned metadata has an empty fingerprint.
pub fn peek(source: &Source, opts: &IngestOptions) -> Result<Ingested> {
    match detect_format(source)? {
        FileFormat::Parquet => open_parquet(source, opts, String::new(), 0),
        FileFormat::Delimited => open_delimited(source, opts, String::new(), 0),
    }
}

/// Streaming BLAKE3 over the source bytes.
pub fn fingerprint(source: &Source) -> Result<(String, u64)> {
    let mut hasher = blake3::Hasher::new();
    let size = match source {
        Source::Bytes { data, .. } => {
            hasher.update(data);
            data.len() as u64
        }
        Source::Path(_) => {
            let mut r = source.open()?;
            let mut buf = vec![0u8; 1 << 20];
            let mut total = 0u64;
            loop {
                let n = r.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
                total += n as u64;
            }
            total
        }
    };
    Ok((hasher.finalize().to_hex().to_string(), size))
}

fn read_prefix(source: &Source, n: usize) -> Result<Vec<u8>> {
    let mut buf = Vec::with_capacity(n);
    source.open()?.take(n as u64).read_to_end(&mut buf)?;
    Ok(buf)
}

fn detect_format(source: &Source) -> Result<FileFormat> {
    let head = read_prefix(source, 4)?;
    if head == b"PAR1" {
        return Ok(FileFormat::Parquet);
    }
    let name = source.name().to_ascii_lowercase();
    if name.ends_with(".parquet") {
        return Err(NduError::InvalidInput(format!(
            "{name} has a .parquet extension but no Parquet magic bytes"
        )));
    }
    if name.ends_with(".xlsx") || name.ends_with(".xls") {
        return Err(NduError::UnsupportedFormat(
            "spreadsheet formats are planned but not yet supported".into(),
        ));
    }
    Ok(FileFormat::Delimited)
}

/// Pick the delimiter whose per-line count is non-zero and most consistent
/// over the first lines. Quotes are respected so delimiters inside quoted
/// fields are not counted.
pub fn sniff_delimiter(prefix: &[u8], name: &str) -> u8 {
    if name.to_ascii_lowercase().ends_with(".tsv") {
        return b'\t';
    }
    let candidates = *b",\t;|";
    let text = String::from_utf8_lossy(prefix);
    let lines: Vec<&str> = text.lines().take(50).collect();
    // Drop the last line: it may be cut mid-record by the prefix boundary.
    let lines = if lines.len() > 1 {
        &lines[..lines.len() - 1]
    } else {
        &lines[..]
    };
    let mut best = (b',', 0usize, usize::MAX);
    for &d in &candidates {
        let counts: Vec<usize> = lines
            .iter()
            .map(|l| {
                let mut q = false;
                l.bytes()
                    .filter(|&b| {
                        if b == b'"' {
                            q = !q;
                        }
                        !q && b == d
                    })
                    .count()
            })
            .collect();
        let Some(&first) = counts.first() else {
            continue;
        };
        if first == 0 {
            continue;
        }
        let inconsistent = counts.iter().filter(|&&c| c != first).count();
        if inconsistent < best.2 || (inconsistent == best.2 && first > best.1) {
            best = (d, first, inconsistent);
        }
    }
    best.0
}

fn open_delimited(
    source: &Source,
    opts: &IngestOptions,
    fingerprint: String,
    size_bytes: u64,
) -> Result<Ingested> {
    let prefix = read_prefix(source, 64 * 1024)?;
    let delimiter = opts
        .delimiter
        .unwrap_or_else(|| sniff_delimiter(&prefix, &source.name()));
    let format = Format::default()
        .with_header(opts.has_header)
        .with_delimiter(delimiter);
    // Only the header (field count and names) is taken from the parser's
    // inference; every column is then declared as nullable text.
    let (inferred, _) = format.infer_schema(Cursor::new(&prefix), Some(1))?;
    let fields: Vec<Field> = inferred
        .fields()
        .iter()
        .map(|f| Field::new(f.name(), DataType::Utf8, true))
        .collect();
    let schema: SchemaRef = Arc::new(Schema::new(fields));
    let progress = Arc::new(AtomicU64::new(0));
    let counted = CountingReader {
        inner: source.open()?,
        count: progress.clone(),
    };
    let reader = arrow::csv::ReaderBuilder::new(schema.clone())
        .with_format(format)
        .with_batch_size(opts.batch_size)
        .build(counted)?;
    Ok(Ingested {
        info: SourceInfo {
            name: source.name(),
            format: FileFormat::Delimited,
            size_bytes,
            fingerprint,
            delimiter: Some((delimiter as char).to_string()),
            raw_text_columns: true,
        },
        schema,
        batches: Box::new(reader.map(|r| r.map_err(NduError::from))),
        progress,
        progress_total: size_bytes,
        progress_unit: "bytes",
    })
}

fn open_parquet(
    source: &Source,
    opts: &IngestOptions,
    fingerprint: String,
    size_bytes: u64,
) -> Result<Ingested> {
    use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;
    let (reader, total_rows) = match source {
        Source::Path(p) => {
            let b = ParquetRecordBatchReaderBuilder::try_new(File::open(p)?)?;
            let n = b.metadata().file_metadata().num_rows() as u64;
            (b.with_batch_size(opts.batch_size).build()?, n)
        }
        Source::Bytes { data, .. } => {
            let b = ParquetRecordBatchReaderBuilder::try_new(data.clone())?;
            let n = b.metadata().file_metadata().num_rows() as u64;
            (b.with_batch_size(opts.batch_size).build()?, n)
        }
    };
    let progress = Arc::new(AtomicU64::new(0));
    let counter = progress.clone();
    let schema = arrow::array::RecordBatchReader::schema(&reader);
    Ok(Ingested {
        info: SourceInfo {
            name: source.name(),
            format: FileFormat::Parquet,
            size_bytes,
            fingerprint,
            delimiter: None,
            raw_text_columns: false,
        },
        schema,
        batches: Box::new(reader.map(move |r| {
            if let Ok(b) = &r {
                counter.fetch_add(b.num_rows() as u64, Ordering::Relaxed);
            }
            r.map_err(NduError::from)
        })),
        progress,
        progress_total: total_rows,
        progress_unit: "rows",
    })
}
