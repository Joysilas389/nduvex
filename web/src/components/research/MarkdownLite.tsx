import type { ReactNode } from "react";

/**
 * Tiny XSS-safe inline & block Markdown renderer (zero dangerouslySetInnerHTML).
 * Converts ## / ### headings, **bold**, *italic*, `code`, and bullet/numbered lists
 * into clean React nodes so AI reviews never display raw # or * symbols.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**") && tok.endsWith("**")) {
      parts.push(<strong key={`${keyPrefix}_b${idx++}`}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("*") && tok.endsWith("*")) {
      parts.push(<em key={`${keyPrefix}_i${idx++}`}>{tok.slice(1, -1)}</em>);
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      parts.push(<code key={`${keyPrefix}_c${idx++}`} className="px-1 rounded bg-body-tertiary">{tok.slice(1, -1)}</code>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function MarkdownLite({ text, className = "" }: { text: string; className?: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let bIdx = 0;

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push(
      <ul key={`ul_${bIdx++}`} className="mb-2 ps-3">
        {listItems.map((it, i) => (
          <li key={`li_${bIdx}_${i}`} className="mb-1">{renderInline(it, `li_${bIdx}_${i}`)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushList();
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      listItems.push(bullet[1]);
      continue;
    }
    flushList();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push(
        <div key={`h_${bIdx++}`} className={`fw-bold ${h[1].length <= 2 ? "mt-2 mb-1" : "mt-1 mb-1"}`}>
          {renderInline(h[2], `h_${bIdx}`)}
        </div>,
      );
      continue;
    }
    blocks.push(
      <p key={`p_${bIdx++}`} className="mb-1">
        {renderInline(line, `p_${bIdx}`)}
      </p>,
    );
  }
  flushList();

  return <div className={className}>{blocks}</div>;
}
