import type { ChartData } from "../../../types";

export type ChartType =
  | "histogram" | "density" | "box" | "violin" | "mean_ci" | "bar_mean"
  | "bar_count" | "bar_percent" | "stacked_percent" | "donut"
  | "scatter_fit" | "scatter"
  | "line" | "epi_curve";

export interface Suggestion { type: ChartType; label: string; why: string; section: string }

const S = (type: ChartType, label: string, why: string, section: string): Suggestion => ({ type, label, why, section });

/**
 * Charts that fit the data's shape, best first, each with the reason and the
 * part of a paper it usually serves.
 */
export function suggest(d: ChartData, groups: number): Suggestion[] {
  switch (d.shape) {
    case "numbers": {
      const cats = d.categories.length;
      if (cats > 0 || groups > 1)
        return [
          S("box", "Box plot", "Shows median, spread and outliers for each group side by side; robust to skew.", "Results: comparing groups"),
          S("violin", "Violin plot", "Adds the full shape of each group's values to the comparison; good when groups differ in shape, not only in level.", "Results: comparing groups"),
          S("mean_ci", "Means with 95% CI", "The estimate and its uncertainty, matching a t-test or ANOVA in the text.", "Results: main comparison"),
          S("bar_mean", "Bars of means with 95% CI", "Familiar to many journals; use only for roughly symmetric data, as bars hide the spread.", "Results: summary figure"),
          ...(cats === 0 ? [S("density", "Overlaid densities", "Shows how the groups' distributions overlap.", "Results or supplement")] : []),
        ];
      return [
        S("histogram", "Histogram", "The honest first look at one measurement: shape, skew, heaping and gaps.", "Methods or supplement: data description"),
        S("density", "Density curve", "A smooth outline of the distribution; good beside other variables.", "Results: describing the sample"),
        S("box", "Box plot", "Median, quartiles and outliers in a small space.", "Results: describing the sample"),
        S("violin", "Violin plot", "Shape and summary together.", "Results: describing the sample"),
      ];
    }
    case "counts": {
      const many = d.levels.length > 6;
      if (groups > 1)
        return [
          S("stacked_percent", "100% stacked bars", "Compares the make-up of each group directly, matching a chi-square test.", "Results: comparing groups"),
          S("bar_percent", "Grouped bars (%)", "Each level's share in each group side by side; easiest to read exact differences.", "Results: comparing groups"),
          S("bar_count", "Grouped bars (counts)", "Absolute numbers when group sizes matter.", "Results: participant characteristics"),
        ];
      return [
        S("bar_count", "Bar chart", many ? "Ordered bars handle many categories and long labels." : "Counts of each category, ordered by size.", "Results: describing the sample"),
        S("bar_percent", "Bar chart (%)", "Shares of the sample, for prevalence-style reporting.", "Results: prevalence"),
        ...(!many ? [S("donut", "Donut", "Only for a few parts of one whole; bars are easier to compare.", "Presentations, not papers")] : []),
      ];
    }
    case "scatter":
      return [
        S("scatter_fit", "Scatter with fitted line", "Shows the relationship and its strength (r), matching a correlation or regression in the text.", "Results: associations"),
        S("scatter", "Scatter", "The raw relationship without a model.", "Results or supplement"),
      ];
    case "series":
      return d.value
        ? [S("line", "Line over time", "Trend of the average over time.", "Results: trends")]
        : [
            S("epi_curve", "Epidemic curve", "Cases per period as touching bars, the standard for outbreaks and surveillance.", "Results: outbreak description"),
            S("line", "Line over time", "Trend in counts over time.", "Results: trends"),
          ];
  }
}

export const PALETTES: Record<string, { label: string; colors: string[] }> = {
  default: { label: "NDUVEX", colors: ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "#6f42c1", "#20c997", "#6c757d"] },
  okabe: { label: "Colour-blind safe (Okabe–Ito)", colors: ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#000000"] },
  grey: { label: "Greyscale (print)", colors: ["#1a1a1a", "#7a7a7a", "#b5b5b5", "#4d4d4d", "#9a9a9a", "#d0d0d0", "#333333", "#666666"] },
};

export const SIZES: Record<string, { label: string; mm: number }> = {
  single: { label: "Single column (85 mm)", mm: 85 },
  mid: { label: "1.5 columns (120 mm)", mm: 120 },
  double: { label: "Double column (180 mm)", mm: 180 },
};
