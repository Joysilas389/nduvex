//! Analytics studio: statistics on the data NDUVEX has profiled, computed
//! in Rust so the browser only draws.

// Negated comparisons in these modules are deliberate: they also reject NaN.
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod chart;
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod compare;
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod dist;
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod epi;
// Matrix code reads best with index loops.
#[allow(clippy::neg_cmp_op_on_partial_ord, clippy::needless_range_loop)]
pub mod paired;
#[allow(clippy::neg_cmp_op_on_partial_ord, clippy::needless_range_loop)]
pub mod regress;
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod sample_size;
#[allow(clippy::neg_cmp_op_on_partial_ord, clippy::needless_range_loop)]
pub mod survival;
pub mod table;

pub use chart::{chart, Chart, ChartSpec};
pub use compare::{compare, CompareSpec, Comparison};
pub use epi::{epi, Epi, EpiSpec};
pub use paired::{paired, Paired, PairedSpec};
pub use regress::{regress, RegressSpec, Regression};
pub use sample_size::{sample_size, SampleSize, SampleSizeSpec};
pub use survival::{survival, Survival, SurvivalSpec};
