import { useEffect, useRef, useState, type CSSProperties } from "react";
import { EditorContent, useEditor, useEditorState, type Editor, type JSONContent } from "@tiptap/react";
import { Extension, Node, generateHTML } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import Highlight from "@tiptap/extension-highlight";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";

// The word processor itself (loaded only when the writer opens): a page with a Word-like
// toolbar. [@key] citations show as chips and [blanks] in yellow, while staying plain text
// so they survive copying, AI revision and export.

/** Publication figure block with image data URL, auto-number, width, and editable caption. */
export const FigureNode = Node.create({
  name: "figure",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: "" },
      caption: { default: "Figure." },
      widthMm: { default: 145 },
    };
  },
  parseHTML() {
    return [{
      tag: "figure[data-nd-figure]",
      getAttrs: (el) => {
        const node = el as HTMLElement;
        const img = node.querySelector("img");
        const cap = node.querySelector("figcaption");
        return {
          src: img?.getAttribute("src") ?? "",
          caption: cap?.textContent ?? "Figure.",
          widthMm: Number(node.getAttribute("data-width-mm") || 145),
        };
      },
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const src = String(HTMLAttributes.src ?? "");
    const caption = String(HTMLAttributes.caption ?? "");
    const widthMm = Number(HTMLAttributes.widthMm || 145);
    return [
      "figure",
      { "data-nd-figure": "1", "data-width-mm": String(widthMm), class: "nd-doc-figure" },
      ["img", { src, alt: caption, style: "max-width:100%;height:auto;display:block;margin:0 auto;" }],
      ["figcaption", { class: "nd-doc-caption" }, caption],
    ];
  },
});

/** Colour [@key] citations and [blanks] without changing the text. */
const Marks = Extension.create({
  name: "nduvexMarks",
  addProseMirrorPlugins() {
    const find = (doc: Parameters<typeof DecorationSet.create>[0]) => {
      const out: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (!node.isText || !node.text) return;
        for (const m of node.text.matchAll(/\[[^\]\n]{1,300}\]/g)) {
          const cls = m[0].startsWith("[@") ? "wd-cite" : /^\[\d+([,–-]\s*\d+)*\]$/.test(m[0]) ? "" : "wd-blank";
          if (cls) out.push(Decoration.inline(pos + m.index!, pos + m.index! + m[0].length, { class: cls }));
        }
      });
      return DecorationSet.create(doc, out);
    };
    return [new Plugin({
      key: new PluginKey("nduvexMarks"),
      state: { init: (_, s) => find(s.doc), apply: (tr, old) => (tr.docChanged ? find(tr.doc) : old) },
      props: { decorations(state) { return this.getState(state); } },
    })];
  },
});

export const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [1, 2, 3, 4] }, link: { openOnClick: false, autolink: true, protocols: ["https"], HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } } }),
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Superscript, Subscript, Highlight,
  Table.configure({ resizable: false }), TableRow, TableHeader, TableCell,
  FigureNode,
];

/** The document as HTML, for printing (preserves yellow highlights and ensures all DOIs are clickable hyperlinks). */
export const toHtml = (doc: JSONContent) =>
  generateHTML(doc, EXTENSIONS)
    .replace(/(?![^<]*>)(\[(?![@\d\]])[^\]]{1,120}\])/g, '<mark class="wd-blank">$1</mark>')
    .replace(/(?<!href=")(?<!">)(https?:\/\/(?:dx\.)?doi\.org\/[^\s<]+?)(?=[.,;)\]]*(?:\s|<|$))/gi, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\bdoi:\s*(10\.\d{4,9}\/[^\s<]+?)(?=[.,;)\]]*(?:\s|<|$))/gi, '<a href="https://doi.org/$1" target="_blank" rel="noopener noreferrer">https://doi.org/$1</a>');

// ---------- Sections: the text between a heading and the next heading of the same level or higher ----------

/** `ref` is a heading's text, with #2 for the second heading of that name, and so on. */
export function findSection(ed: Editor, ref: string): { from: number; to: number; level: number; at: number } | null {
  const doc = ed.state.doc;
  let found: { from: number; level: number; at: number } | null = null;
  let to = -1;
  const m = /^(.*)#(\d+)$/.exec(ref);
  const want = (m ? m[1] : ref).trim().toLowerCase();
  let nth = m ? Number(m[2]) : 1;
  doc.forEach((node, offset) => {
    if (to >= 0) return;
    if (node.type.name !== "heading") return;
    const level = node.attrs.level as number;
    if (found) { if (level <= found.level) to = offset; return; }
    if (level >= 2 && node.textContent.trim().toLowerCase() === want && --nth === 0) found = { from: offset + node.nodeSize, level, at: offset };
  });
  if (!found) return null;
  const f = found as { from: number; level: number; at: number };
  return { ...f, to: to >= 0 ? to : doc.content.size };
}
/** Put HTML in a section, replacing what is there or adding after it. Adds the heading if it is missing. */
export function fillSection(ed: Editor, title: string, html: string, how: "replace" | "append", level = 2) {
  const s = findSection(ed, title);
  if (!s) {
    const refs = findSection(ed, "References");
    const at = refs ? refs.at : ed.state.doc.content.size;
    ed.chain().insertContentAt(at, `<h${level}>${title.replace(/#\d+$/, "").replace(/</g, "&lt;")}</h${level}>${html}`).run();
    return;
  }
  // Keep sub-section headings: replace only the text before the first sub-heading.
  let end = s.to;
  ed.state.doc.nodesBetween(s.from, s.to, (node, pos) => {
    if (node.type.name === "heading" && pos >= s.from && pos < end) end = pos;
    return false;
  });
  const emptyOnly = ed.state.doc.textBetween(s.from, end, "\n").trim() === "";
  if (how === "append" && !emptyOnly) ed.chain().insertContentAt(end, html).run();
  else ed.chain().insertContentAt({ from: s.from, to: end }, html || "<p></p>").run();
}
export function scrollToSection(ed: Editor, title: string) {
  const s = findSection(ed, title);
  if (!s) return;
  const dom = ed.view.nodeDOM(s.at) as HTMLElement | null;
  dom?.scrollIntoView({ behavior: "smooth", block: "start" });
  ed.chain().focus().setTextSelection(Math.min(s.from + 1, ed.state.doc.content.size)).run();
}

// ---------- The editor ----------

type Props = {
  content: JSONContent | null;
  onChange: (doc: JSONContent) => void;
  onReady: (ed: Editor | null) => void;
  onCite: () => void;
  onArrangeRefs?: () => void;
  onAuditRefs?: () => void;
  auditingRefs?: boolean;
  citationStyle?: string;
  onCitationStyleChange?: (style: string) => void;
};

const STYLE_OPTS = [
  { v: "p", name: "Normal text" }, { v: "1", name: "Title" }, { v: "2", name: "Heading 1" }, { v: "3", name: "Heading 2" }, { v: "4", name: "Heading 3" },
];

const FONT_OPTS = [
  { v: "'Times New Roman', Times, serif", name: "Times New Roman (Journal)" },
  { v: "Georgia, 'Cambria', serif", name: "Georgia / Serif" },
  { v: "'Garamond', 'Palatino Linotype', serif", name: "Garamond" },
  { v: "Inter, system-ui, -apple-system, sans-serif", name: "Inter (Modern Sans)" },
];

const SCI_SYMBOLS = [
  "±", "≤", "≥", "≠", "≈", "×", "÷", "α", "β", "γ", "δ", "μ", "σ", "χ²", "τ²", "η²", "Δ", "∞", "→",
  "p < 0.001", "95% CI", "I² = ", "n = ",
];

type RibbonTab = "home" | "insert" | "layout" | "refs";

export default function DocEditor({ content, onChange, onReady, onCite, onArrangeRefs, onAuditRefs, auditingRefs, citationStyle, onCitationStyleChange }: Props) {
  const [ribbon, setRibbon] = useState<RibbonTab>("home");
  const [findOpen, setFindOpen] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [hideMarks, setHideMarks] = useState(false);
  const [fontFamily, setFontFamily] = useState(FONT_OPTS[0].v);
  const [fontSize, setFontSize] = useState(11.5);
  const [lineHeight, setLineHeight] = useState(1.65);
  const [zoom, setZoom] = useState(100);
  const [find, setFind] = useState("");
  const [repl, setRepl] = useState("");
  const [msg, setMsg] = useState("");
  const timer = useRef<number | undefined>(undefined);

  const ed = useEditor({
    extensions: [...EXTENSIONS, Marks, Placeholder.configure({ placeholder: ({ node }) => (node.type.name === "heading" ? "Heading" : "Write here, or ask NDUVEX AI to draft this section") })],
    content: content ?? "<h1>[Title]</h1><p></p>",
    editorProps: { attributes: { class: "wd-doc", spellcheck: "true", "aria-label": "Paper text", lang: "en-GB" } },
    onUpdate: ({ editor }) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => onChange(editor.getJSON()), 350); },
    immediatelyRender: true,
  });
  useEffect(() => { onReady(ed); return () => onReady(null); }, [ed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { clearTimeout(timer.current); if (ed && !ed.isDestroyed) onChange(ed.getJSON()); }, [ed]); // eslint-disable-line react-hooks/exhaustive-deps

  const st = useEditorState({
    editor: ed,
    selector: ({ editor: e }) => {
      const txt = e.state.doc.textContent;
      const words = (txt.match(/\S+/g) ?? []).length;
      const chars = txt.length;
      const cites = (txt.match(/\[@[^\]]+\]/g) ?? []).length;
      const headings: { text: string; level: number; pos: number }[] = [];
      e.state.doc.forEach((node, offset) => {
        if (node.type.name === "heading" && node.textContent.trim()) {
          headings.push({ text: node.textContent.trim(), level: Number(node.attrs.level || 2), pos: offset });
        }
      });
      return {
        style: e.isActive("heading") ? String(e.getAttributes("heading").level) : "p",
        bold: e.isActive("bold"), italic: e.isActive("italic"), underline: e.isActive("underline"), strike: e.isActive("strike"),
        sup: e.isActive("superscript"), sub: e.isActive("subscript"), hl: e.isActive("highlight"),
        ul: e.isActive("bulletList"), ol: e.isActive("orderedList"), quote: e.isActive("blockquote"), table: e.isActive("table"), link: e.isActive("link"),
        align: (["left", "center", "right", "justify"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left",
        undo: e.can().undo(), redo: e.can().redo(),
        words, chars, cites, headings,
      };
    },
  });
  if (!ed || !st) return null;

  const c = () => ed.chain().focus();
  const B = ({ on, icon, label, run, dis, text }: { on?: boolean; icon: string; label: string; run: () => void; dis?: boolean; text?: string }) => (
    <button type="button" className={`btn btn-sm wd-tb${on ? " active" : ""}`} aria-pressed={on} aria-label={label} title={label} disabled={dis} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      <i className={`bi ${icon}${text ? " me-1" : ""}`} />{text}
    </button>
  );
  const setStyle = (v: string) => { if (v === "p") c().setParagraph().run(); else c().setHeading({ level: Number(v) as 1 | 2 | 3 | 4 }).run(); };
  const link = () => {
    if (st.link) { c().unsetLink().run(); return; }
    const url = prompt("Web address (https://…)")?.trim();
    if (url && /^https:\/\//.test(url)) c().setLink({ href: url }).run();
  };
  const countMatches = (q: string) => {
    if (!q) return 0;
    let total = 0;
    ed.state.doc.descendants((node) => {
      if (!node.isText || !node.text) return;
      let i = node.text.indexOf(q);
      while (i >= 0) { total++; i = node.text.indexOf(q, i + q.length); }
    });
    return total;
  };
  const replaceAll = () => {
    if (!find) return;
    let n = 0;
    const tr = ed.state.tr;
    const hits: { from: number; to: number }[] = [];
    ed.state.doc.descendants((node, pos) => {
      if (!node.isText || !node.text) return;
      let i = node.text.indexOf(find);
      while (i >= 0) { hits.push({ from: pos + i, to: pos + i + find.length }); i = node.text.indexOf(find, i + find.length); }
    });
    for (const h of hits.reverse()) { tr.insertText(repl, h.from, h.to); n++; }
    if (n) ed.view.dispatch(tr);
    setMsg(n ? `Replaced ${n}` : "Not found");
  };
  const findNext = () => {
    if (!find) return;
    const start = ed.state.selection.to;
    let hit: number | null = null, first: number | null = null;
    ed.state.doc.descendants((node, pos) => {
      if (hit !== null || !node.isText || !node.text) return;
      let i = node.text.indexOf(find);
      while (i >= 0) { const at = pos + i; first ??= at; if (at >= start) { hit = at; return; } i = node.text.indexOf(find, i + 1); }
    });
    const at = hit ?? first;
    if (at === null) { setMsg("Not found"); return; }
    c().setTextSelection({ from: at, to: at + find.length }).scrollIntoView().run();
    const total = countMatches(find);
    setMsg(`${total} match${total === 1 ? "" : "es"}`);
  };
  const jumpToPos = (pos: number) => {
    const dom = ed.view.nodeDOM(pos) as HTMLElement | null;
    dom?.scrollIntoView({ behavior: "smooth", block: "start" });
    ed.chain().focus().setTextSelection(Math.min(pos + 1, ed.state.doc.content.size)).run();
  };
  const insertCallout = () => {
    c().insertContent("<blockquote><p><strong>Key Clinical / Methodological Note:</strong> Enter summary here.</p></blockquote>").run();
  };

  const estPages = Math.max(1, Math.ceil(st.words / 275));
  const readMins = Math.max(1, Math.ceil(st.words / 220));

  return (
    <div className={`wd-shell${focusMode ? " position-fixed top-0 start-0 w-100 h-100 bg-body d-flex flex-column" : ""}`} style={focusMode ? { zIndex: 1060 } : undefined}>
      {/* Ribbon Tabs (Word-style) */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-2 pt-2 border-bottom bg-body-tertiary">
        <div className="d-flex gap-1" role="tablist" aria-label="Editor ribbon tabs">
          {([
            ["home", "Home", "bi-fonts"],
            ["insert", "Insert", "bi-plus-square"],
            ["layout", "Layout & View", "bi-layout-text-window"],
            ["refs", "References & AI", "bi-journal-check"],
          ] as const).map(([k, lbl, ic]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={ribbon === k}
              className={`btn btn-sm rounded-bottom-0 border-bottom-0 ${ribbon === k ? "btn-light border fw-semibold text-primary" : "btn-link text-decoration-none text-body-secondary"}`}
              onClick={() => setRibbon(k)}
            >
              <i className={`bi ${ic} me-1`} />{lbl}
            </button>
          ))}
        </div>
        <div className="d-flex flex-wrap align-items-center gap-1 pb-1">
          {ribbon !== "refs" && (
            <button type="button" className="btn btn-sm btn-primary" onMouseDown={(e) => e.preventDefault()} onClick={onCite} title="Insert in-text citation and sync References">
              <i className="bi bi-journal-plus me-1" />Cite
            </button>
          )}
          <div className="btn-group btn-group-sm" role="group" aria-label="Zoom controls">
            <button type="button" className="btn btn-outline-secondary py-0 px-2" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(70, z - 10))}>−</button>
            <button type="button" className="btn btn-outline-secondary py-0 px-2" title="Reset zoom to 100%" onClick={() => setZoom(100)}>{zoom}%</button>
            <button type="button" className="btn btn-outline-secondary py-0 px-2" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(150, z + 10))}>+</button>
          </div>
          <B on={outlineOpen} icon="bi-list-nested" label="Toggle Document Outline" run={() => setOutlineOpen((x) => !x)} />
          <B on={focusMode} icon={focusMode ? "bi-fullscreen-exit" : "bi-arrows-fullscreen"} label={focusMode ? "Exit Focus Mode" : "Focus Mode"} run={() => setFocusMode((x) => !x)} />
        </div>
      </div>

      {/* Contextual Ribbon Bar */}
      <div className="wd-toolbar" role="toolbar" aria-label="Formatting">
        {ribbon === "home" && (
          <>
            <div className="btn-group">
              <B icon="bi-arrow-counterclockwise" label="Undo" run={() => c().undo().run()} dis={!st.undo} />
              <B icon="bi-arrow-clockwise" label="Redo" run={() => c().redo().run()} dis={!st.redo} />
            </div>
            <select className="form-select form-select-sm wd-style" aria-label="Paragraph style" value={st.style} onChange={(e) => setStyle(e.target.value)}>
              {STYLE_OPTS.map((o) => <option key={o.v} value={o.v}>{o.name}</option>)}
            </select>
            <div className="btn-group">
              <B on={st.bold} icon="bi-type-bold" label="Bold" run={() => c().toggleBold().run()} />
              <B on={st.italic} icon="bi-type-italic" label="Italic" run={() => c().toggleItalic().run()} />
              <B on={st.underline} icon="bi-type-underline" label="Underline" run={() => c().toggleUnderline().run()} />
              <B on={st.strike} icon="bi-type-strikethrough" label="Strikethrough" run={() => c().toggleStrike().run()} />
              <B on={st.sup} icon="bi-superscript" label="Superscript" run={() => c().toggleSuperscript().run()} />
              <B on={st.sub} icon="bi-subscript" label="Subscript" run={() => c().toggleSubscript().run()} />
              <B on={st.hl} icon="bi-highlighter" label="Highlight" run={() => c().toggleHighlight().run()} />
            </div>
            <div className="btn-group">
              <B on={st.ul} icon="bi-list-ul" label="Bulleted list" run={() => c().toggleBulletList().run()} />
              <B on={st.ol} icon="bi-list-ol" label="Numbered list" run={() => c().toggleOrderedList().run()} />
              <B on={st.quote} icon="bi-quote" label="Block quote" run={() => c().toggleBlockquote().run()} />
            </div>
            <div className="btn-group">
              <B on={st.align === "left"} icon="bi-text-left" label="Align left" run={() => c().setTextAlign("left").run()} />
              <B on={st.align === "center"} icon="bi-text-center" label="Centre" run={() => c().setTextAlign("center").run()} />
              <B on={st.align === "right"} icon="bi-text-right" label="Align right" run={() => c().setTextAlign("right").run()} />
              <B on={st.align === "justify"} icon="bi-justify" label="Justify" run={() => c().setTextAlign("justify").run()} />
            </div>
            <div className="btn-group">
              <B icon="bi-eraser" label="Clear formatting" run={() => c().unsetAllMarks().clearNodes().run()} />
              <B on={findOpen} icon="bi-search" label="Find and replace" run={() => setFindOpen((x) => !x)} />
            </div>
          </>
        )}

        {ribbon === "insert" && (
          <>
            <B icon="bi-table" label="Insert 3×3 Table" text="Table 3×3" run={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} />
            <B icon="bi-grid-3x3" label="Insert Table 1 (4×5)" text="Table 1 (4×5)" run={() => c().insertTable({ rows: 5, cols: 4, withHeaderRow: true }).run()} />
            <B on={symbolsOpen} icon="bi-infinity" label="Scientific Symbols" text="Symbols (α, β, ±, χ²)" run={() => setSymbolsOpen((x) => !x)} />
            <B icon="bi-card-text" label="Insert Key Note Callout" text="Callout Box" run={insertCallout} />
            <B on={st.link} icon="bi-link-45deg" label={st.link ? "Remove link" : "Add link"} text={st.link ? "Unlink" : "Link"} run={link} />
            <B icon="bi-hr" label="Section Divider" text="Divider" run={() => c().setHorizontalRule().run()} />
          </>
        )}

        {ribbon === "layout" && (
          <>
            <select className="form-select form-select-sm" style={{ maxWidth: 195 }} aria-label="Font family" value={fontFamily} onChange={(e) => setFontFamily(e.target.value)}>
              {FONT_OPTS.map((f) => <option key={f.v} value={f.v}>{f.name}</option>)}
            </select>
            <select className="form-select form-select-sm" style={{ maxWidth: 88 }} aria-label="Font size" value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))}>
              {[10, 10.5, 11, 11.5, 12, 13, 14].map((s) => <option key={s} value={s}>{s} pt</option>)}
            </select>
            <select className="form-select form-select-sm" style={{ maxWidth: 155 }} aria-label="Line spacing" value={lineHeight} onChange={(e) => setLineHeight(Number(e.target.value))}>
              <option value={1.15}>1.15× Compact</option>
              <option value={1.5}>1.5× Manuscript</option>
              <option value={1.65}>1.65× Readable</option>
              <option value={2.0}>2.0× Double-spaced</option>
            </select>
            <B on={!hideMarks} icon={hideMarks ? "bi-eye-slash" : "bi-highlighter"} label="Toggle AI highlight visibility" text={hideMarks ? "AI Marks Hidden" : "Show AI Marks"} run={() => setHideMarks((x) => !x)} />
          </>
        )}

        {ribbon === "refs" && (
          <>
            {citationStyle && onCitationStyleChange && (
              <select
                className="form-select form-select-sm"
                style={{ maxWidth: 230 }}
                aria-label="Unified citation and reference style"
                title="Applies the exact same style to both in-text citations and References"
                value={citationStyle}
                onChange={(e) => onCitationStyleChange(e.target.value)}
              >
                <option value="vancouver">Vancouver — [1] &amp; 1. Ref</option>
                <option value="ama">AMA — [1] &amp; 1. Ref</option>
                <option value="apa">APA — (Author, Year) &amp; A–Z</option>
                <option value="harvard">Harvard — (Author, Year) &amp; A–Z</option>
              </select>
            )}
            <button type="button" className="btn btn-sm btn-primary" onMouseDown={(e) => e.preventDefault()} onClick={onCite}>
              <i className="bi bi-journal-plus me-1" />Insert Citation + Sync Reference
            </button>
            {onArrangeRefs && (
              <button type="button" className="btn btn-sm btn-outline-primary" onMouseDown={(e) => e.preventDefault()} onClick={onArrangeRefs}>
                <i className="bi bi-sort-numeric-down me-1" />Arrange &amp; Unify Refs
              </button>
            )}
            {onAuditRefs && (
              <button type="button" className="btn btn-sm btn-outline-success" disabled={auditingRefs} onMouseDown={(e) => e.preventDefault()} onClick={onAuditRefs}>
                <i className="bi bi-robot me-1" />{auditingRefs ? "Checking with AI…" : "AI Verify Style & Refs"}
              </button>
            )}
          </>
        )}
      </div>

      {symbolsOpen && (
        <div className="wd-toolbar wd-subbar flex-wrap" role="toolbar" aria-label="Scientific symbols">
          <span className="small text-body-secondary me-1">Insert symbol:</span>
          {SCI_SYMBOLS.map((sym) => (
            <button key={sym} type="button" className="btn btn-sm btn-light border py-0 px-2" onMouseDown={(e) => e.preventDefault()} onClick={() => c().insertContent(sym).run()}>
              {sym}
            </button>
          ))}
        </div>
      )}

      {st.table && (
        <div className="wd-toolbar wd-subbar" role="toolbar" aria-label="Table">
          <span className="small text-body-secondary me-1">Table</span>
          <button type="button" className="btn btn-sm btn-light" onClick={() => c().addRowAfter().run()}>+ Row</button>
          <button type="button" className="btn btn-sm btn-light" onClick={() => c().addColumnAfter().run()}>+ Column</button>
          <button type="button" className="btn btn-sm btn-light" onClick={() => c().deleteRow().run()}>− Row</button>
          <button type="button" className="btn btn-sm btn-light" onClick={() => c().deleteColumn().run()}>− Column</button>
          <button type="button" className="btn btn-sm btn-light" onClick={() => c().toggleHeaderRow().run()}>Header row</button>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => c().deleteTable().run()}>Delete table</button>
        </div>
      )}

      {findOpen && (
        <form className="wd-toolbar wd-subbar" onSubmit={(e) => { e.preventDefault(); findNext(); }}>
          <input className="form-control form-control-sm" style={{ maxWidth: 200 }} placeholder="Find" aria-label="Find" value={find} onChange={(e) => setFind(e.target.value)} autoFocus />
          <input className="form-control form-control-sm" style={{ maxWidth: 200 }} placeholder="Replace with" aria-label="Replace with" value={repl} onChange={(e) => setRepl(e.target.value)} />
          <button type="submit" className="btn btn-sm btn-light">Find next</button>
          <button type="button" className="btn btn-sm btn-light" onClick={replaceAll}>Replace all</button>
          {msg && <span className="small text-body-secondary">{msg}</span>}
        </form>
      )}

      <div className={`wd-desk d-flex flex-column flex-md-row ${focusMode ? "flex-grow-1 overflow-auto" : ""}`}>
        {outlineOpen && (
          <aside className="border-bottom border-md-bottom-0 border-md-end bg-body-tertiary p-2 flex-shrink-0 mb-2 mb-md-0 me-md-2 rounded" style={{ width: "100%", maxWidth: 230, maxHeight: focusMode ? "100%" : 520, overflowY: "auto" }} aria-label="Document outline">
            <div className="small fw-semibold text-body-secondary text-uppercase mb-2 px-1">Document Outline</div>
            {st.headings.length === 0 ? (
              <div className="small text-body-secondary px-1">No headings yet.</div>
            ) : (
              <div className="d-flex flex-column gap-1">
                {st.headings.map((h, i) => (
                  <button
                    key={`${h.pos}-${i}`}
                    type="button"
                    className="btn btn-sm btn-link text-start text-decoration-none text-body py-1 px-1 text-truncate"
                    style={{ paddingLeft: `${Math.max(0, h.level - 1) * 10 + 4}px`, fontSize: h.level <= 2 ? "0.82rem" : "0.76rem" }}
                    onClick={() => jumpToPos(h.pos)}
                    title={h.text}
                  >
                    {h.text}
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}
        <div className="flex-grow-1 min-w-0">
          <div
            className="wd-page"
            style={{
              "--wd-font": fontFamily,
              "--wd-size": `${((fontSize * zoom) / 100).toFixed(2)}pt`,
              "--wd-lh": String(lineHeight),
            } as CSSProperties}
          >
            {hideMarks && <style>{".wd-doc mark { background: transparent !important; color: inherit !important; }"}</style>}
            <EditorContent editor={ed} />
          </div>
        </div>
      </div>

      <div className="wd-status small text-body-secondary d-flex flex-wrap align-items-center justify-content-between gap-2">
        <span>
          <strong>{st.words.toLocaleString("en-GB")}</strong> words · {st.chars.toLocaleString("en-GB")} chars · ~{estPages} {estPages === 1 ? "page" : "pages"} · {readMins} min read · <strong>{st.cites}</strong> in-text {st.cites === 1 ? "citation" : "citations"}
        </span>
        <span><i className="bi bi-cloud-check me-1 text-success" />Auto-saved on this device</span>
      </div>
    </div>
  );
}

