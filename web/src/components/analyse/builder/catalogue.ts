import type { Shape } from "../../../engine/chartWorker";

// Every chart the builder offers, what each needs, and what it is for.

export type Need = "required" | "optional" | "none";
export type ChartKind = {
  id: string;
  name: string;
  group: "Compare" | "Composition" | "Trend" | "Relationship" | "Distribution" | "Uncertainty";
  shape: Shape;
  /** What the x field holds. */
  x: "cat" | "num" | "date";
  xLabel: string;
  y: Need;
  series: Need;
  size?: Need;
  use: string;
  icon: string;
  /** Category charts that read a share of a whole. */
  share?: boolean;
};

export const KINDS: ChartKind[] = [
  // Compare
  { id: "column", name: "Column", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "none", use: "Counts or a summary across a few categories.", icon: "bi-bar-chart" },
  { id: "bar", name: "Horizontal bar", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "none", use: "Many categories or long labels; sorted by value.", icon: "bi-bar-chart-steps" },
  { id: "grouped_column", name: "Grouped column", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "required", use: "Compare groups within each category.", icon: "bi-bar-chart-fill" },
  { id: "grouped_bar", name: "Grouped bar", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "required", use: "Grouped comparison with long labels.", icon: "bi-distribute-vertical" },
  { id: "lollipop", name: "Lollipop", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "none", use: "A lighter bar chart for many categories.", icon: "bi-pin" },
  { id: "dot", name: "Dot plot (Cleveland)", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "optional", use: "Precise comparison of values; groups as coloured dots.", icon: "bi-three-dots" },
  { id: "pareto", name: "Pareto", group: "Compare", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "none", use: "Which few causes account for most cases.", icon: "bi-sort-down" },
  { id: "waterfall", name: "Waterfall", group: "Compare", shape: "cat", x: "cat", xLabel: "Steps", y: "required", series: "none", use: "How positive and negative parts build a total.", icon: "bi-bar-chart-line" },
  { id: "heatmap", name: "Heat map", group: "Compare", shape: "cat", x: "cat", xLabel: "Rows", y: "optional", series: "required", use: "A value for every pair of two categories.", icon: "bi-grid-3x3" },
  { id: "radar", name: "Radar", group: "Compare", shape: "cat", x: "cat", xLabel: "Axes", y: "optional", series: "optional", use: "Profiles across several measures (use sparingly).", icon: "bi-pentagon" },
  { id: "pyramid", name: "Population pyramid", group: "Compare", shape: "cat", x: "cat", xLabel: "Age groups", y: "none", series: "required", use: "Age structure by sex (series with two values).", icon: "bi-hourglass-split" },

  // Composition
  { id: "stacked_column", name: "Stacked column", group: "Composition", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "required", use: "Totals and their parts.", icon: "bi-bar-chart-fill", share: true },
  { id: "stacked_bar", name: "Stacked bar", group: "Composition", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "required", use: "Totals and parts with long labels.", icon: "bi-list-columns-reverse", share: true },
  { id: "percent_column", name: "100% stacked column", group: "Composition", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "required", use: "Make-up of each category, as percentages.", icon: "bi-reception-4", share: true },
  { id: "percent_bar", name: "100% stacked bar", group: "Composition", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "required", use: "Make-up of each group; matches a chi-square test.", icon: "bi-filter-left", share: true },
  { id: "pie", name: "Pie", group: "Composition", shape: "cat", x: "cat", xLabel: "Slices", y: "optional", series: "none", use: "Shares of one whole; best with up to five slices.", icon: "bi-pie-chart", share: true },
  { id: "donut", name: "Donut", group: "Composition", shape: "cat", x: "cat", xLabel: "Slices", y: "optional", series: "none", use: "Shares of a whole with the total in the middle.", icon: "bi-circle", share: true },
  { id: "rose", name: "Polar area (rose)", group: "Composition", shape: "cat", x: "cat", xLabel: "Segments", y: "optional", series: "none", use: "Nightingale-style; cyclic categories such as months.", icon: "bi-flower1", share: true },
  { id: "treemap", name: "Treemap", group: "Composition", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "none", use: "Shares of many categories in a rectangle.", icon: "bi-grid-1x2", share: true },
  { id: "waffle", name: "Waffle", group: "Composition", shape: "cat", x: "cat", xLabel: "Categories", y: "optional", series: "none", use: "Shares as 100 squares; easy for lay readers.", icon: "bi-grid-3x3-gap-fill", share: true },
  { id: "funnel", name: "Funnel", group: "Composition", shape: "cat", x: "cat", xLabel: "Stages", y: "optional", series: "none", use: "Losses along a cascade (screened, tested, treated).", icon: "bi-funnel", share: true },

  // Trend
  { id: "line", name: "Line", group: "Trend", shape: "cat", x: "cat", xLabel: "Ordered categories", y: "optional", series: "optional", use: "Change across ordered categories or visits.", icon: "bi-graph-up" },
  { id: "time_line", name: "Time series", group: "Trend", shape: "time", x: "date", xLabel: "Date", y: "optional", series: "optional", use: "Counts or values per day, week, month or year.", icon: "bi-calendar-range" },
  { id: "area", name: "Area", group: "Trend", shape: "time", x: "date", xLabel: "Date", y: "optional", series: "none", use: "Volume over time.", icon: "bi-graph-up-arrow" },
  { id: "stacked_area", name: "Stacked area", group: "Trend", shape: "time", x: "date", xLabel: "Date", y: "optional", series: "required", use: "How parts of a total change over time.", icon: "bi-layers" },
  { id: "step", name: "Step line", group: "Trend", shape: "time", x: "date", xLabel: "Date", y: "optional", series: "optional", use: "Values that change at points in time.", icon: "bi-bar-chart-steps" },
  { id: "epi_curve", name: "Epidemic curve", group: "Trend", shape: "time", x: "date", xLabel: "Onset date", y: "none", series: "optional", use: "Cases by onset date, stacked by group.", icon: "bi-virus" },
  { id: "cumulative", name: "Cumulative line", group: "Trend", shape: "time", x: "date", xLabel: "Date", y: "optional", series: "optional", use: "Running total over time (recruitment, cases).", icon: "bi-graph-up" },

  // Relationship
  { id: "scatter", name: "Scatter", group: "Relationship", shape: "xy", x: "num", xLabel: "X (numeric)", y: "required", series: "optional", use: "How two measurements relate.", icon: "bi-dot" },
  { id: "scatter_fit", name: "Scatter with fit line", group: "Relationship", shape: "xy", x: "num", xLabel: "X (numeric)", y: "required", series: "none", use: "Relation with a least-squares line and r.", icon: "bi-graph-up" },
  { id: "bubble", name: "Bubble", group: "Relationship", shape: "xy", x: "num", xLabel: "X (numeric)", y: "required", series: "optional", size: "required", use: "A third measurement as bubble area.", icon: "bi-circle-half" },
  { id: "connected", name: "Connected scatter", group: "Relationship", shape: "xy", x: "num", xLabel: "X (numeric, ordered)", y: "required", series: "optional", use: "A path through two measures in order.", icon: "bi-bezier2" },

  // Distribution
  { id: "histogram", name: "Histogram", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Shape, skew and gaps of one measurement.", icon: "bi-bar-chart" },
  { id: "freqpoly", name: "Frequency polygon", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Histograms of several groups, overlaid as lines.", icon: "bi-activity" },
  { id: "density", name: "Density", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Smooth distributions, overlaid by group.", icon: "bi-soundwave" },
  { id: "box", name: "Box plot", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Median, quartiles and outliers by group.", icon: "bi-distribute-horizontal" },
  { id: "violin", name: "Violin", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Distribution shape and median by group.", icon: "bi-vinyl" },
  { id: "strip", name: "Strip (jitter) plot", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Every value, for small samples.", icon: "bi-three-dots-vertical" },
  { id: "ecdf", name: "Cumulative distribution (ECDF)", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Share at or below each value; compares groups without bins.", icon: "bi-graph-up" },
  { id: "qq", name: "Normal Q–Q plot", group: "Distribution", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "none", use: "Is this measurement roughly normal?", icon: "bi-slash-lg" },

  // Uncertainty
  { id: "mean_ci", name: "Means with 95% CI", group: "Uncertainty", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Estimates and their uncertainty by group.", icon: "bi-plus-slash-minus" },
  { id: "bar_ci", name: "Bars of means with 95% CI", group: "Uncertainty", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Journal-style mean bars with error bars.", icon: "bi-bar-chart" },
  { id: "median_iqr", name: "Medians with IQR", group: "Uncertainty", shape: "dist", x: "num", xLabel: "Measurement", y: "none", series: "optional", use: "Skewed data: median and interquartile range.", icon: "bi-arrows-collapse-vertical" },
];

export const GROUPS = ["Compare", "Composition", "Trend", "Relationship", "Distribution", "Uncertainty"] as const;
