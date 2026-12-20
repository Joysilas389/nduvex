//! Analytics studio: statistics on the data NDUVEX has profiled, computed
//! in Rust so the browser only draws.

// Negated comparisons in these modules are deliberate: they also reject NaN.
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod compare;
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod dist;
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub mod sample_size;

pub use compare::{compare, CompareSpec, Comparison};
pub use sample_size::{sample_size, SampleSize, SampleSizeSpec};
