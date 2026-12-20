export type Lang = "python" | "r" | "sql";

/** A result table: a preview of up to 200 rows; `ref` fetches the whole table as CSV. */
export type Table = { columns: string[]; rows: (string | null)[][]; total: number; ref: number };

export type CellResult = {
  ok: boolean;
  text: string;
  error?: string;
  tables: Table[];
  /** PNG data URLs of figures the cell drew. */
  images: string[];
  ms: number;
};
