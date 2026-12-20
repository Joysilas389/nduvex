import { useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Lang } from "./types";

// Lightweight, zero-dependency syntax highlighter for Python, R, and SQL.
// Renders safe React <span> elements (zero dangerouslySetInnerHTML, tight CSP friendly).

const KEYWORDS: Record<Lang, Set<string>> = {
  python: new Set([
    "import", "from", "as", "def", "class", "return", "if", "elif", "else", "for", "while",
    "in", "not", "and", "or", "is", "None", "True", "False", "with", "try", "except",
    "finally", "raise", "lambda", "pass", "break", "continue", "yield", "global", "nonlocal",
    "assert", "del", "async", "await",
  ]),
  r: new Set([
    "function", "return", "if", "else", "for", "while", "repeat", "in", "next", "break",
    "TRUE", "FALSE", "NULL", "NA", "NaN", "Inf", "library", "require", "source", "TRUE",
  ]),
  sql: new Set([
    "select", "from", "where", "group", "by", "order", "having", "limit", "offset", "as",
    "join", "left", "right", "inner", "outer", "full", "cross", "on", "and", "or", "not",
    "in", "is", "null", "between", "like", "ilike", "case", "when", "then", "else", "end",
    "distinct", "union", "all", "with", "create", "table", "view", "cast", "asc", "desc",
    "true", "false", "over", "partition", "window", "insert", "into", "values", "drop",
  ]),
};

const BUILTINS: Record<Lang, Set<string>> = {
  python: new Set([
    "df", "pd", "np", "plt", "sm", "sns", "stats", "nd", "print", "len", "range", "sum",
    "min", "max", "abs", "round", "sorted", "list", "dict", "set", "tuple", "str", "int",
    "float", "bool", "enumerate", "zip", "display", "type", "isinstance", "describe",
    "head", "tail", "info", "groupby", "agg", "value_counts", "isna", "dropna", "fillna",
    "merge", "sort_values", "corr", "mean", "median", "std", "var", "quantile", "shape",
  ]),
  r: new Set([
    "df", "summary", "head", "tail", "str", "nrow", "ncol", "names", "dim", "table",
    "mean", "median", "sd", "var", "min", "max", "sum", "range", "quantile", "cor",
    "lm", "glm", "t", "test", "chisq", "anova", "aov", "subset", "aggregate", "merge",
    "order", "hist", "boxplot", "plot", "barplot", "c", "list", "data", "frame", "factor",
    "print", "cat", "paste", "paste0", "round", "abs", "log", "sqrt", "is", "na", "omit",
  ]),
  sql: new Set([
    "data", "count", "sum", "avg", "min", "max", "median", "stddev", "variance",
    "round", "coalesce", "nullif", "lower", "upper", "trim", "length", "substring",
    "date_trunc", "strftime", "row_number", "rank", "dense_rank", "lag", "lead",
    "percentile_cont", "approx_count_distinct",
  ]),
};

function tokenize(code: string, lang: Lang): ReactNode[] {
  const kw = KEYWORDS[lang];
  const bi = BUILTINS[lang];
  const out: ReactNode[] = [];
  const commentRe = lang === "sql" ? /--[^\n]*/ : /#[^\n]*/;
  const master = new RegExp(
    `(${commentRe.source})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')|(\\b\\d+(?:\\.\\d+)?\\b)|(\\b[A-Za-z_][A-Za-z0-9_]*\\b)`,
    "g",
  );

  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = master.exec(code)) !== null) {
    if (m.index > last) out.push(code.slice(last, m.index));
    const [full, comment, str, num, word] = m;
    if (comment) out.push(<span key={idx++} className="nd-tok-com">{full}</span>);
    else if (str) out.push(<span key={idx++} className="nd-tok-str">{full}</span>);
    else if (num) out.push(<span key={idx++} className="nd-tok-num">{full}</span>);
    else if (word) {
      const check = lang === "sql" ? word.toLowerCase() : word;
      if (kw.has(check)) out.push(<span key={idx++} className="nd-tok-kw">{full}</span>);
      else if (bi.has(check)) out.push(<span key={idx++} className="nd-tok-fn">{full}</span>);
      else out.push(full);
    }
    last = m.index + full.length;
  }
  if (last < code.length) out.push(code.slice(last));
  if (code.endsWith("\n")) out.push("\n");
  return out;
}

export function CodeEditor({
  id,
  lang,
  value,
  placeholder,
  ariaLabel,
  onChange,
  onRun,
  onFocus,
}: {
  id: string;
  lang: Lang;
  value: string;
  placeholder?: string;
  ariaLabel?: string;
  onChange: (next: string) => void;
  onRun: () => void;
  onFocus?: () => void;
}) {
  const preRef = useRef<HTMLPreElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const tokens = useMemo(() => tokenize(value, lang), [value, lang]);
  const lineCount = useMemo(() => Math.max(2, value.split("\n").length), [value]);

  const syncScroll = () => {
    const ta = taRef.current;
    const pre = preRef.current;
    if (!ta || !pre) return;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onRun();
      return;
    }
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const s = el.selectionStart;
      const end = el.selectionEnd;
      onChange(value.slice(0, s) + "    " + value.slice(end));
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 4; });
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "/") {
      e.preventDefault();
      const el = e.currentTarget;
      const prefix = lang === "sql" ? "-- " : "# ";
      const s = el.selectionStart;
      const lineStart = value.lastIndexOf("\n", Math.max(0, s - 1)) + 1;
      const lineEndIdx = value.indexOf("\n", s);
      const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      const line = value.slice(lineStart, lineEnd);
      const next = line.startsWith(prefix) ? line.slice(prefix.length) : prefix + line;
      onChange(value.slice(0, lineStart) + next + value.slice(lineEnd));
    }
  };

  return (
    <div className="nd-editor">
      <div className="nd-gutter" aria-hidden="true">
        {Array.from({ length: lineCount }, (_, i) => (
          <div key={i}>{i + 1}</div>
        ))}
      </div>
      <div className="nd-editor-area">
        <pre ref={preRef} className="nd-editor-hl" aria-hidden="true">
          <code>{tokens.length ? tokens : "\n"}</code>
        </pre>
        <textarea
          id={id}
          ref={taRef}
          className="nd-editor-ta"
          value={value}
          rows={Math.max(2, lineCount)}
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          aria-label={ariaLabel}
          placeholder={placeholder}
        />
      </div>
    </div>
  );
}
