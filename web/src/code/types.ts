export type Lang = "python" | "r" | "sql";

/** A result table: a preview of up to 200 rows; `ref` fetches the whole table as CSV. */
export type Table = { columns: string[]; rows: (string | null)[][]; total: number; ref: number };

/** A statistics procedure's output: titled tables with notes, sentences and warnings. */
export type Block =
  | { kind: "table"; title: string; columns: string[]; rows: string[][]; note: string | null }
  | { kind: "text" | "warn"; text: string };
export type Report = { title: string; method: string; blocks: Block[] };

export type CellResult = {
  ok: boolean;
  text: string;
  error?: string;
  tables: Table[];
  /** PNG data URLs of figures the cell drew. */
  images: string[];
  reports?: Report[];
  ms: number;
};
