//! `nduvex` command-line interface.

use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand, ValueEnum};
use nduvex_core::{profile, ProfileOptions, Source};

#[derive(Parser)]
#[command(
    name = "nduvex",
    version,
    about = "NDUVEX: discover what data conceals."
)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Profile a CSV/TSV or Parquet file and report findings.
    Profile {
        file: PathBuf,
        #[arg(long, value_enum, default_value_t = Output::Text)]
        format: Output,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum Output {
    Text,
    Json,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.cmd {
        Cmd::Profile { file, format } => {
            let p = profile(&Source::path(file), &ProfileOptions::default())?;
            match format {
                Output::Json => println!("{}", serde_json::to_string_pretty(&p)?),
                Output::Text => print_text(&p),
            }
        }
    }
    Ok(())
}

fn print_text(p: &nduvex_core::DatasetProfile) {
    println!(
        "{}  ({} rows × {} columns, {} bytes)",
        p.source.name,
        p.rows,
        p.columns.len(),
        p.source.size_bytes
    );
    println!("fingerprint blake3:{}", p.source.fingerprint);
    println!("profiled in {} ms\n", p.run.elapsed_ms);
    println!(
        "{:<24} {:>8} {:>9} {:>9}  interpretation",
        "column", "missing", "distinct", "kind"
    );
    for c in &p.columns {
        let s = c.semantic.as_ref();
        let interp = s
            .and_then(|s| s.primary())
            .map(|c| format!("{:?} ({:?})", c.kind, c.support))
            .unwrap_or_default();
        let unit = s
            .and_then(|s| s.unit_hint.clone())
            .map(|u| format!(" [unit? {u}]"))
            .unwrap_or_default();
        let kinds = &c.kinds;
        let dom = [
            ("num", kinds.numeric()),
            ("date", kinds.date),
            ("bool", kinds.boolean),
            ("text", kinds.text),
        ]
        .into_iter()
        .max_by_key(|k| k.1)
        .map(|k| k.0)
        .unwrap_or("-");
        println!(
            "{:<24} {:>8} {}{:>8} {:>9}  {interp}{unit}",
            truncate(&c.name, 24),
            c.missing,
            if c.distinct_is_exact { " " } else { "~" },
            c.distinct,
            dom
        );
    }
    println!("\n{} findings", p.findings.len());
    for f in &p.findings {
        println!("  [{:?}/{:?}] {}", f.status, f.support, f.title);
    }
}

fn truncate(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        s.chars().take(n - 1).collect::<String>() + "…"
    }
}
