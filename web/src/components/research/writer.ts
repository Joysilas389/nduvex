// The paper writer's model: the plan, the outline, and the document; turning AI text into
// formatted paragraphs; and exporting the document to Word and Markdown with citations resolved.

import type { JSONContent } from "@tiptap/react";
import { TEMPLATES, type Template } from "./manuscriptTemplates";
import { STYLES, resolveCitations, type Paper, type Style } from "./library";
import { dataUrlToMedia, docxBody, esc, wDrawing, type DocxMedia } from "./docx";

export type Part = { id: string; title: string; level: 1 | 2; points: string };
export type Plan = { title: string; tpl: string; question: string; methods: string; results: string; sources: string };
export type WriterDraft = { plan: Plan; outline: Part[]; doc: JSONContent | null; step: "plan" | "outline" | "write"; style: Style; ai: string[] };

const STORE = "nduvex-writer-v1";
const storeKey = (projectId?: string) => (projectId ? `nduvex-writer-v2:${projectId}` : STORE);
export const BLANK_PLAN: Plan = { title: "", tpl: TEMPLATES[0].key, question: "", methods: "", results: "", sources: "all" };
export const blankDraft = (): WriterDraft => ({ plan: { ...BLANK_PLAN }, outline: [], doc: null, step: "plan", style: "vancouver", ai: [] });
const s = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
let seq = 0;
export const partId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

export function loadWriter(projectId?: string): WriterDraft {
  try {
    const raw = localStorage.getItem(storeKey(projectId));
    const o = raw ? (JSON.parse(raw) as Partial<WriterDraft> | null) : null;
    return o ? cleanWriter(o) : blankDraft();
  } catch { return blankDraft(); }
}
export function cleanWriter(o: Partial<WriterDraft>): WriterDraft {
  const p = (o.plan ?? {}) as Partial<Plan>;
  const plan: Plan = {
    title: s(p.title, 400), tpl: TEMPLATES.some((t) => t.key === p.tpl) ? (p.tpl as string) : BLANK_PLAN.tpl, question: s(p.question, 4000),
    methods: s(p.methods, 30000), results: s(p.results, 60000), sources: s(p.sources, 60) || "all",
  };
  const outline = Array.isArray(o.outline) ? o.outline.filter((x) => x && typeof x.title === "string").slice(0, 80).map((x) => ({ id: s(x.id, 40) || partId(), title: s(x.title, 200), level: x.level === 2 ? 2 as const : 1 as const, points: s(x.points, 4000) })) : [];
  const doc = o.doc && typeof o.doc === "object" && (o.doc as JSONContent).type === "doc" ? (o.doc as JSONContent) : null;
  return { plan, outline, doc, step: o.step === "outline" || o.step === "write" ? o.step : "plan", style: STYLES.some((x) => x.key === o.style) ? (o.style as Style) : "vancouver", ai: Array.isArray(o.ai) ? o.ai.filter((x): x is string => typeof x === "string").slice(-200) : [] };
}
export function saveWriter(d: WriterDraft, projectId?: string): boolean {
  try { localStorage.setItem(storeKey(projectId), JSON.stringify(d)); return true; } catch { return false; }
}

/** The reporting guideline's sections as an outline: Methods and Results become parents. */
export function templateOutline(t: Template): Part[] {
  const out: Part[] = [];
  let group: string | undefined;
  for (const sec of t.sections) {
    if (sec.key === "title") continue;
    if (sec.group && sec.group !== group) out.push({ id: partId(), title: sec.group, level: 1, points: "" });
    group = sec.group;
    out.push({ id: partId(), title: sec.title, level: sec.group ? 2 : 1, points: sec.guide });
  }
  return out;
}
/** Read an outline the AI wrote: "# Section", "## Sub-section", "- point" lines. */
export function parseOutline(text: string): Part[] {
  const out: Part[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const h = /^(#{1,3})\s*(.+)$/.exec(line) ?? /^(\d+(?:\.\d+)?)[.)]?\s+(.+)$/.exec(line);
    if (h && !/^[-*•]/.test(line)) {
      const deep = h[1].startsWith("#") ? h[1].length >= 2 : h[1].includes(".");
      out.push({ id: partId(), title: h[2].replace(/[*_]/g, "").replace(/:$/, "").trim().slice(0, 200), level: deep ? 2 : 1, points: "" });
    } else if (out.length) {
      const pt = line.replace(/^[-*•]\s*/, "").replace(/\*\*/g, "");
      out[out.length - 1].points += (out[out.length - 1].points ? "\n" : "") + pt;
    }
  }
  return out.filter((p) => p.title);
}

/** The document the outline starts: the title, then a heading for each section. */
export function outlineDoc(title: string, outline: Part[]): JSONContent {
  return {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: title.trim() || "[Title]" }] },
      ...outline.flatMap((p) => [{ type: "heading", attrs: { level: p.level + 1 }, content: [{ type: "text", text: p.title }] }, { type: "paragraph" }]),
    ],
  };
}

// ---------- AI text to formatted HTML ----------

const h = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Inline marks the model may use despite being asked not to: **bold** and *italic* become formatting, not asterisks. */
const inline = (t: string) => h(t).replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\w)/g, "$1<em>$2</em>").replace(/`([^`\n]+)`/g, "$1");
/** Paragraphs, "- " and "1." lists, "| a | b |" tables and "### " sub-headings to HTML for the editor. */
export function textToHtml(text: string, subLevel = 3): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i].trim();
    if (!l) { i++; continue; }
    if (/^\|.*\|$/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        const r = lines[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        if (!r.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(r);
        i++;
      }
      const [head, ...body] = rows;
      out.push(`<table><tbody><tr>${head.map((c) => `<th><p>${inline(c)}</p></th>`).join("")}</tr>${body.map((r) => `<tr>${head.map((_, k) => `<td><p>${inline(r[k] ?? "")}</p></td>`).join("")}</tr>`).join("")}</tbody></table>`);
      continue;
    }
    if (/^[-*•]\s+/.test(l) || /^\d+[.)]\s+/.test(l)) {
      const ordered = /^\d/.test(l);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\d+[.)]\s+/ : /^[-*•]\s+/).test(lines[i].trim())) { items.push(lines[i].trim().replace(/^([-*•]|\d+[.)])\s+/, "")); i++; }
      out.push(`<${ordered ? "ol" : "ul"}>${items.map((x) => `<li><p>${inline(x)}</p></li>`).join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }
    const head = /^#{1,6}\s+(.+)$/.exec(l);
    if (head) { out.push(`<h${subLevel}>${inline(head[1].replace(/\*\*/g, ""))}</h${subLevel}>`); i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(\||[-*•]\s|\d+[.)]\s|#{1,6}\s)/.test(lines[i].trim())) { para.push(lines[i].trim()); i++; }
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("");
}

// ---------- Reading the document ----------

export function nodeText(n: JSONContent): string {
  if (n.type === "text") return n.text ?? "";
  if (n.type === "hardBreak") return "\n";
  const inner = (n.content ?? []).map(nodeText);
  return ["paragraph", "heading", "listItem", "tableRow", "blockquote"].includes(n.type ?? "") ? inner.join(n.type === "tableRow" ? " | " : "") : inner.join("\n");
}
/** The text under each heading (level 2 and 3), keyed by heading text. */
/** A section's name in the document: its heading, with #2, #3 for later headings of the same name ("Participants" in Methods and in Results). */
export function refOf(outline: Part[], part: Part): string {
  const k = part.title.trim().toLowerCase();
  const n = outline.slice(0, outline.indexOf(part)).filter((x) => x.title.trim().toLowerCase() === k).length;
  return n ? `${part.title.trim()}#${n + 1}` : part.title.trim();
}
export const titleOf = (ref: string) => ref.replace(/#\d+$/, "");
export function sectionsOf(doc: JSONContent | null): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, number>();
  let cur = "";
  for (const n of doc?.content ?? []) {
    if (n.type === "heading" && (n.attrs?.level ?? 1) >= 2) {
      const t = nodeText(n).trim(), k = t.toLowerCase(), c = (seen.get(k) ?? 0) + 1;
      seen.set(k, c);
      cur = c > 1 ? `${t}#${c}` : t;
      out.set(cur, "");
      continue;
    }
    if (cur) out.set(cur, `${out.get(cur)}${out.get(cur) ? "\n" : ""}${nodeText(n)}`.trim());
  }
  return out;
}
export const wordCount = (t: string) => (t.match(/\S+/g) ?? []).length;

/** All text nodes in order, so citations can be numbered by first use. */
function textNodes(n: JSONContent, out: JSONContent[] = []): JSONContent[] {
  if (n.type === "text") out.push(n);
  for (const c of n.content ?? []) textNodes(c, out);
  return out;
}
const isRefsHeading = (n: JSONContent) => n.type === "heading" && /^(?:\d+\.?\s+)?(references|bibliography|reference list):?$/i.test(nodeText(n).trim());
/**
 * A copy of the document with [@key] citations in the chosen style, and the reference list
 * under the References heading (added at the end if there is none). Unknown keys stay as they are.
 */
export function resolveDoc(doc: JSONContent, lib: Paper[], style: Style): { doc: JSONContent; missing: string[]; count: number } {
  const copy = structuredClone(doc) as JSONContent;
  const body = copy.content ?? [];
  const at = body.findIndex(isRefsHeading);
  const main = at < 0 ? body : body.slice(0, at);
  const nodes = main.flatMap((n) => textNodes(n));
  const r = resolveCitations(nodes.map((n) => n.text ?? ""), lib, style);
  nodes.forEach((n, i) => { n.text = r.out[i]; });
  if (r.refs.length) {
    const numbered = STYLES.find((x) => x.key === style)!.numbered;
    const normRef = (s: string) => s.replace(/^\d+\.\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const doiOf = (s: string) => (s.match(/10\.\d{4,9}\/[^\s,;)\]]+/i)?.[0] ?? "").replace(/\.$/, "").toLowerCase();
    const urlOf = (s: string) => (s.match(/https?:\/\/[^\s,;)\]]+/i)?.[0] ?? "").replace(/\.$/, "").toLowerCase();
    const seenNorm = new Set<string>();
    const seenDoi = new Set<string>();
    const seenUrl = new Set<string>();
    const uniqueRefs = r.refs.filter((t) => {
      const n = normRef(t), d = doiOf(t), u = urlOf(t);
      if ((d && seenDoi.has(d)) || (u && seenUrl.has(u)) || seenNorm.has(n)) return false;
      seenNorm.add(n);
      if (d) seenDoi.add(d);
      if (u) seenUrl.add(u);
      return true;
    });
    // Also index all library papers so stale auto-built references for removed citations don't linger.
    const libDois = new Set(lib.map((p) => (p.doi ?? "").trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "")).filter(Boolean));
    const libUrls = new Set(lib.map((p) => (p.url ?? "").trim().toLowerCase()).filter(Boolean));
    const libTitles = lib.map((p) => normRef(p.title ?? "")).filter((t) => t.length >= 24);
    const list: JSONContent[] = uniqueRefs.map((t, i) => ({ type: "paragraph", attrs: { ref: numbered ? "num" : "hang" }, content: [{ type: "text", text: numbered ? `${i + 1}. ${t}` : t }] }));
    // Keep only genuinely extra manual entries the researcher typed under References (skip built/duplicate/stale library refs).
    let end = at < 0 ? body.length : body.findIndex((n, k) => k > at && n.type === "heading" && (n.attrs?.level ?? 1) <= (body[at].attrs?.level ?? 2));
    if (end < 0) end = body.length;
    const typed = at < 0 ? [] : body.slice(at + 1, end).filter((n) => {
      const txt = nodeText(n).trim();
      if (!txt) return false;
      if (n.attrs?.ref) return false;
      const d = doiOf(txt), u = urlOf(txt), nm = normRef(txt);
      if ((d && (seenDoi.has(d) || libDois.has(d))) || (u && (seenUrl.has(u) || libUrls.has(u))) || seenNorm.has(nm)) return false;
      if (libTitles.some((lt) => nm.includes(lt))) return false;
      seenNorm.add(nm);
      if (d) seenDoi.add(d);
      if (u) seenUrl.add(u);
      return true;
    });
    const head: JSONContent = at < 0 ? { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "References" }] } : body[at];
    copy.content = [...main, head, ...list, ...typed, ...(at < 0 ? [] : body.slice(end))];
    return { doc: copy, missing: r.missing, count: uniqueRefs.length };
  }
  return { doc: copy, missing: r.missing, count: 0 };
}

// ---------- Word ----------

const BLANK = /(\[[^\]\n]*\])/;
function wRuns(n: JSONContent): string {
  if (n.type === "hardBreak") return "<w:r><w:br/></w:r>";
  if (n.type !== "text") return (n.content ?? []).map(wRuns).join("");
  const m = new Set((n.marks ?? []).map((x) => x.type));
  return (n.text ?? "").split(BLANK).filter(Boolean).map((t) => {
    const blank = /^\[[^\]]*\]$/.test(t) && !/^\[\d+([,–-]\s*\d+)*\]$/.test(t) && !/^\[@/.test(t);
    const pr = [m.has("bold") ? "<w:b/>" : "", m.has("italic") ? "<w:i/>" : "", m.has("underline") ? '<w:u w:val="single"/>' : "", m.has("strike") ? "<w:strike/>" : "",
      blank || m.has("highlight") ? '<w:highlight w:val="yellow"/>' : "", m.has("superscript") ? '<w:vertAlign w:val="superscript"/>' : m.has("subscript") ? '<w:vertAlign w:val="subscript"/>' : ""].join("");
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  }).join("");
}
const JC: Record<string, string> = { center: "center", right: "right", justify: "both" };
function wPara(n: JSONContent, extra = "", style = ""): string {
  const al = JC[n.attrs?.textAlign as string] ?? "";
  const ref = n.attrs?.ref === "hang" ? '<w:ind w:left="567" w:hanging="567"/>' : "";
  const pPr = `${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra}${ref}${al ? `<w:jc w:val="${al}"/>` : ""}`;
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${wRuns(n)}</w:p>`;
}
function wBlock(n: JSONContent, media: DocxMedia[], depth = 0): string {
  switch (n.type) {
    case "heading": { const l = n.attrs?.level ?? 2; return wPara(n, "", l === 1 ? "Title" : l === 2 ? "Heading1" : l === 3 ? "Heading2" : "Heading3"); }
    case "paragraph": return wPara(n);
    case "blockquote": return (n.content ?? []).map((c) => wPara(c, '<w:ind w:left="720" w:right="720"/>')).join("");
    case "figure": {
      const src = String(n.attrs?.src ?? "");
      const caption = String(n.attrs?.caption ?? "Figure.");
      const widthMm = Number(n.attrs?.widthMm ?? 145);
      const item = src ? dataUrlToMedia(src, media.length + 1, widthMm) : null;
      if (item) {
        media.push(item);
        const capXml = `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="180" w:line="260" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val="20"/><w:szCs w:val="20"/><w:color w:val="444444"/></w:rPr><w:t xml:space="preserve">${esc(caption)}</w:t></w:r></w:p>`;
        return `${wDrawing(item, media.length, caption)}${capXml}`;
      }
      return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">[${esc(caption)}]</w:t></w:r></w:p>`;
    }
    case "bulletList": case "orderedList":
      return (n.content ?? []).map((li, k) => (li.content ?? []).map((c, j) => {
        if (c.type === "bulletList" || c.type === "orderedList") return wBlock(c, media, depth + 1);
        const mark = j === 0 ? (n.type === "orderedList" ? `${(n.attrs?.start ?? 1) + k}.` : "•") : "";
        const first = { ...c, content: [{ type: "text", text: mark ? `${mark}\t` : "" }, ...(c.content ?? [])] };
        return wPara(first, `<w:tabs><w:tab w:val="left" w:pos="${360 * (depth + 2)}"/></w:tabs><w:ind w:left="${360 * (depth + 2)}" w:hanging="360"/>`);
      }).join("")).join("");
    case "table": {
      // Academic three-line table: bold top rule, thin rule beneath header row, bold bottom rule, no vertical rules.
      const rows = (n.content ?? []).map((r, ri) => {
        const isHeaderRow = ri === 0 || (r.content ?? []).some((c) => c.type === "tableHeader");
        return `<w:tr>${(r.content ?? []).map((c) => {
          const head = c.type === "tableHeader" || isHeaderRow;
          const paras = (c.content ?? []).map((p) => wPara(head ? { ...p, content: (p.content ?? []).map((t) => ({ ...t, marks: [...(t.marks ?? []), { type: "bold" }] })) } : p, '<w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/>')).join("") || "<w:p/>";
          const bottomBdr = isHeaderRow ? '<w:tcBorders><w:bottom w:val="single" w:sz="6" w:space="0" w:color="222222"/></w:tcBorders>' : "";
          return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${bottomBdr}</w:tcPr>${paras}</w:tc>`;
        }).join("")}</w:tr>`;
      }).join("");
      const borders = '<w:top w:val="single" w:sz="12" w:space="0" w:color="111111"/><w:bottom w:val="single" w:sz="12" w:space="0" w:color="111111"/><w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>';
      return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>${rows}</w:tbl><w:p/>`;
    }
    case "horizontalRule": return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>';
    case "codeBlock": return wPara(n);
    default: return (n.content ?? []).map((c) => wBlock(c, media, depth)).join("");
  }
}
export const toDocx = (doc: JSONContent, lineNumbers: boolean) => {
  const media: DocxMedia[] = [];
  const body = (doc.content ?? []).map((n) => wBlock(n, media)).join("");
  return docxBody(body, lineNumbers, media);
};

// ---------- Markdown ----------

function mdInline(n: JSONContent): string {
  if (n.type === "hardBreak") return "  \n";
  if (n.type !== "text") return (n.content ?? []).map(mdInline).join("");
  const m = new Set((n.marks ?? []).map((x) => x.type));
  let t = n.text ?? "";
  if (m.has("bold")) t = `**${t}**`;
  if (m.has("italic")) t = `*${t}*`;
  if (m.has("superscript")) t = `^${t}^`;
  if (m.has("subscript")) t = `~${t}~`;
  return t;
}
function mdBlock(n: JSONContent, depth = 0): string {
  switch (n.type) {
    case "heading": return `${"#".repeat(n.attrs?.level ?? 2)} ${mdInline(n)}`;
    case "paragraph": return mdInline(n);
    case "blockquote": return (n.content ?? []).map((c) => `> ${mdBlock(c)}`).join("\n>\n");
    case "figure": return `![${String(n.attrs?.caption ?? "Figure")}](${String(n.attrs?.src ? "embedded-figure.png" : "")})\n\n*${String(n.attrs?.caption ?? "Figure.")}*`;
    case "bulletList": case "orderedList":
      return (n.content ?? []).map((li, k) => (li.content ?? []).map((c, j) => (c.type === "bulletList" || c.type === "orderedList" ? mdBlock(c, depth + 1) : `${"  ".repeat(depth)}${j ? "  " : n.type === "orderedList" ? `${k + 1}. ` : "- "}${mdInline(c)}`)).join("\n")).join("\n");
    case "table": {
      const rows = (n.content ?? []).map((r) => `| ${(r.content ?? []).map((c) => (c.content ?? []).map(mdInline).join(" ").replace(/\|/g, "\\|")).join(" | ")} |`);
      const cols = n.content?.[0]?.content?.length ?? 1;
      return [rows[0], `|${" --- |".repeat(cols)}`, ...rows.slice(1)].join("\n");
    }
    case "horizontalRule": return "---";
    default: return (n.content ?? []).map((c) => mdBlock(c, depth)).join("\n\n");
  }
}
export const toMarkdown = (doc: JSONContent) => (doc.content ?? []).map((n) => mdBlock(n)).filter((x) => x !== "").join("\n\n") + "\n";
