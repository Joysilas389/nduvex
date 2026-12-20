//! # nduvex-core
//!
//! The computational core of NDUVEX, a scientific data intelligence
//! platform built on Natural Data Understanding: understand before
//! cleaning, investigate before correcting, prove before transforming.
//!
//! This crate is pure Rust with no runtime services, so the same engine runs
//! natively (CLI, server) and in the browser (WebAssembly).
//!
//! Pipeline so far:
//! 1. [`ingest`]: lossless ingestion and BLAKE3 fingerprinting.
//! 2. [`profile`]: single-pass profiling of every column (Engine 1).
//! 3. [`discover`]: relationships, learned detectors and value grammars
//!    fitted to the data itself (Engine 2).
//! 4. [`analyse`]: group comparisons and tests for the analytics studio.
//! 5. [`findings`]: the shared result schema every engine reports in.

pub mod analyse;
pub mod clean;
pub mod discover;
pub mod error;
pub mod findings;
pub mod ingest;
pub mod profile;
pub mod typed;

pub use error::{NduError, Result};
pub use findings::{Category, Finding, Status, Support};
pub use ingest::{IngestOptions, Source};
pub use profile::{profile, DatasetProfile, ProfileOptions};
