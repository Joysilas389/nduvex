// The paper library: search open indexes, keep papers on this device, cite them in four styles.
// Search goes straight from the browser to Europe PMC or OpenAlex; only the search words are sent.

export type Author = { family: string; given: string };
export type Paper = {
  id: string;
  key: string;
  title: string;
  authors: Author[];
  group?: string;
  year: string;
  journal: string;
  journalAbbr: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  pmid: string;
  url: string;
  abstract: string;
  source: "Europe PMC" | "OpenAlex" | "RIS" | "Manual";
  openAccess?: boolean;
  citedBy?: number;
  addedAt?: string;
};
export type Style = "vancouver" | "ama" | "apa" | "harvard";
export const STYLES: { key: Style; name: string; numbered: boolean }[] = [
  { key: "vancouver", name: "Vancouver (ICMJE)", numbered: true },
  { key: "ama", name: "AMA 11th edition", numbered: true },
  { key: "apa", name: "APA 7th edition", numbered: false },
  { key: "harvard", name: "Harvard (Cite Them Right)", numbered: false },
];

const STORE = "nduvex-library-v1";
const str = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "");
const tidy = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** Keep only well-formed papers from storage or a file. */
function cleanPaper(v: unknown): Paper | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const title = tidy(str(o.title, 1000));
  if (!title) return null;
  const authors = Array.isArray(o.authors) ? o.authors.slice(0, 200).map((a) => ({ family: tidy(str((a as Author)?.family, 120)), given: tidy(str((a as Author)?.given, 120)) })).filter((a) => a.family) : [];
  const src = ["Europe PMC", "OpenAlex", "RIS", "Manual"].includes(o.source as string) ? (o.source as Paper["source"]) : "Manual";
  return {
    id: str(o.id, 200) || `p${Math.random().toString(36).slice(2, 10)}`, key: /^[a-z0-9]+$/.test(str(o.key, 40)) ? str(o.key, 40) : "", title, authors,
    group: tidy(str(o.group, 300)) || undefined, year: str(o.year, 8).replace(/\D/g, "").slice(0, 4), journal: tidy(str(o.journal, 300)), journalAbbr: tidy(str(o.journalAbbr, 200)),
    volume: tidy(str(o.volume, 30)), issue: tidy(str(o.issue, 30)), pages: tidy(str(o.pages, 40)), doi: cleanDoi(str(o.doi, 300)), pmid: str(o.pmid, 20).replace(/\D/g, ""),
    url: /^https:\/\//.test(str(o.url, 600)) ? str(o.url, 600) : "", abstract: tidy(str(o.abstract, 12000)), source: src,
    openAccess: o.openAccess === true, citedBy: typeof o.citedBy === "number" ? o.citedBy : undefined, addedAt: str(o.addedAt, 40) || undefined,
  };
}
export const cleanDoi = (s: string) => s.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "").toLowerCase();

export function loadLibrary(): Paper[] {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(all) ? (all.map(cleanPaper).filter(Boolean) as Paper[]) : [];
  } catch { return []; }
}
export function saveLibrary(list: Paper[]) {
  try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, 3000))); } catch { /* storage full or blocked */ }
}

/** A short key to cite by, such as mensah2021, with a letter added when two would clash. */
export function makeKey(p: Paper, taken: Set<string>): string {
  const name = (p.authors[0]?.family || p.group || p.title.split(/\s+/)[0] || "paper").normalize("NFKD").replace(/[^A-Za-z]/g, "").toLowerCase().slice(0, 20) || "paper";
  const base = `${name}${p.year || "nd"}`;
  if (!taken.has(base)) return base;
  for (let i = 0; i < 26; i++) { const k = base + String.fromCharCode(97 + i); if (!taken.has(k)) return k; }
  return base + Math.random().toString(36).slice(2, 5);
}
/** Add papers, skipping ones already kept (same DOI, PMID or title). */
export function addPapers(list: Paper[], add: Paper[]): { list: Paper[]; added: number } {
  const out = [...list];
  const taken = new Set(out.map((p) => p.key));
  let added = 0;
  for (const p of add) {
    const t = p.title.toLowerCase();
    if (out.some((q) => (p.doi && q.doi === p.doi) || (p.pmid && q.pmid === p.pmid) || q.title.toLowerCase() === t)) continue;
    const key = makeKey(p, taken);
    taken.add(key);
    out.unshift({ ...p, key, addedAt: new Date().toISOString() });
    added++;
  }
  return { list: out, added };
}

// ---------- Search ----------

function splitName(full: string): Author {
  const s = tidy(full);
  if (s.includes(",")) { const [f, g] = s.split(/,\s*/); return { family: f, given: g ?? "" }; }
  const parts = s.split(" ");
  return parts.length < 2 ? { family: s, given: "" } : { family: parts.pop()!, given: parts.join(" ") };
}

type EpmcAuthor = { lastName?: string; firstName?: string; initials?: string; fullName?: string; collectiveName?: string };
function fromEpmc(r: Record<string, unknown>): Paper | null {
  const ji = (r.journalInfo ?? {}) as { volume?: string; issue?: string; yearOfPublication?: number; journal?: { title?: string; isoabbreviation?: string; medlineAbbreviation?: string } };
  const list = ((r.authorList as { author?: EpmcAuthor[] })?.author ?? []);
  const authors = list.filter((a) => a.lastName).map((a) => ({ family: a.lastName!, given: a.firstName || a.initials || "" }));
  const group = list.find((a) => a.collectiveName)?.collectiveName;
  const pmid = str(r.pmid);
  const pmcid = str(r.pmcid);
  const doi = cleanDoi(str(r.doi));
  return cleanPaper({
    id: `epmc:${str(r.source)}:${str(r.id)}`, title: str(r.title).replace(/\.$/, ""), authors, group, year: str(r.pubYear) || str(ji.yearOfPublication),
    journal: ji.journal?.title ?? str(r.bookOrReportDetails && (r.bookOrReportDetails as { publisher?: string }).publisher), journalAbbr: ji.journal?.medlineAbbreviation || ji.journal?.isoabbreviation || "",
    volume: ji.volume ?? "", issue: ji.issue ?? "", pages: str(r.pageInfo), doi, pmid,
    url: doi ? `https://doi.org/${doi}` : pmcid ? `https://europepmc.org/article/PMC/${pmcid}` : pmid ? `https://europepmc.org/article/MED/${pmid}` : "",
    abstract: str(r.abstractText, 12000), source: "Europe PMC", openAccess: r.isOpenAccess === "Y", citedBy: Number(r.citedByCount) || 0,
  });
}

/** OpenAlex stores abstracts as word → positions; put the words back in order. */
export function unInvert(idx: Record<string, number[]> | null | undefined): string {
  if (!idx) return "";
  const out: string[] = [];
  for (const [w, at] of Object.entries(idx)) for (const i of at) if (i < 5000) out[i] = w;
  return out.filter(Boolean).join(" ");
}
type OaWork = {
  id?: string; doi?: string; display_name?: string; title?: string; publication_year?: number; cited_by_count?: number;
  authorships?: { author?: { display_name?: string } }[]; ids?: { pmid?: string };
  primary_location?: { source?: { display_name?: string; abbreviated_title?: string } | null; landing_page_url?: string } | null;
  biblio?: { volume?: string; issue?: string; first_page?: string; last_page?: string }; open_access?: { is_oa?: boolean };
  abstract_inverted_index?: Record<string, number[]> | null;
};
function fromOpenAlex(w: OaWork): Paper | null {
  const b = w.biblio ?? {};
  const doi = cleanDoi(w.doi ?? "");
  return cleanPaper({
    id: `oa:${(w.id ?? "").split("/").pop()}`, title: w.display_name || w.title || "", authors: (w.authorships ?? []).map((a) => splitName(a.author?.display_name ?? "")).filter((a) => a.family),
    year: str(w.publication_year), journal: w.primary_location?.source?.display_name ?? "", journalAbbr: w.primary_location?.source?.abbreviated_title ?? "",
    volume: b.volume ?? "", issue: b.issue ?? "", pages: b.first_page ? (b.last_page && b.last_page !== b.first_page ? `${b.first_page}-${b.last_page}` : b.first_page) : "",
    doi, pmid: (w.ids?.pmid ?? "").split("/").pop() ?? "", url: doi ? `https://doi.org/${doi}` : w.primary_location?.landing_page_url ?? "",
    abstract: unInvert(w.abstract_inverted_index), source: "OpenAlex", openAccess: !!w.open_access?.is_oa, citedBy: w.cited_by_count ?? 0,
  });
}

export type Source = "epmc" | "openalex";
export const SOURCES: { key: Source; name: string; note: string }[] = [
  { key: "epmc", name: "Europe PMC", note: "PubMed and PubMed Central, plus preprints: best for health and life sciences." },
  { key: "openalex", name: "OpenAlex", note: "All fields, including social science and public health beyond PubMed." },
];

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (r.status === 429) throw new Error("The index is busy. Wait a minute and search again.");
  if (!r.ok) throw new Error(`The index answered ${r.status}. Try again, or try the other index.`);
  return r.json();
}

export async function search(source: Source, q: string, opts: { from?: string; to?: string; oaOnly?: boolean; reviews?: boolean }, signal?: AbortSignal): Promise<{ papers: Paper[]; total: number }> {
  const query = q.trim().slice(0, 500);
  if (source === "epmc") {
    let full = query;
    if (opts.from || opts.to) full += ` AND (PUB_YEAR:[${opts.from || "1800"} TO ${opts.to || "2100"}])`;
    if (opts.oaOnly) full += " AND OPEN_ACCESS:y";
    if (opts.reviews) full += ' AND (PUB_TYPE:"review" OR PUB_TYPE:"systematic-review")';
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(full)}&format=json&resultType=core&pageSize=25`;
    const j = (await getJson(url, signal)) as { hitCount?: number; resultList?: { result?: Record<string, unknown>[] } };
    return { papers: (j.resultList?.result ?? []).map(fromEpmc).filter(Boolean) as Paper[], total: j.hitCount ?? 0 };
  }
  const filters: string[] = [];
  if (opts.from) filters.push(`from_publication_date:${opts.from}-01-01`);
  if (opts.to) filters.push(`to_publication_date:${opts.to}-12-31`);
  if (opts.oaOnly) filters.push("is_oa:true");
  if (opts.reviews) filters.push("type:review");
  const sel = "id,doi,display_name,publication_year,cited_by_count,authorships,ids,primary_location,biblio,open_access,abstract_inverted_index";
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per_page=25&select=${sel}${filters.length ? `&filter=${filters.join(",")}` : ""}`;
  const j = (await getJson(url, signal)) as { meta?: { count?: number }; results?: OaWork[] };
  return { papers: (j.results ?? []).map(fromOpenAlex).filter(Boolean) as Paper[], total: j.meta?.count ?? 0 };
}

/** Look up one paper by DOI (OpenAlex) or PMID (Europe PMC). */
export async function lookup(id: string, signal?: AbortSignal): Promise<Paper> {
  const s = id.trim();
  if (/^\d{4,9}$/.test(s)) {
    const r = await search("epmc", `EXT_ID:${s} AND SRC:MED`, {}, signal);
    if (r.papers[0]) return r.papers[0];
    throw new Error("No paper has that PubMed ID.");
  }
  const doi = cleanDoi(s);
  if (!/^10\.\d{4,9}\/\S+$/.test(doi)) throw new Error("Enter a DOI (10.xxxx/…) or a PubMed ID (digits only).");
  const r = await fetch(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}`, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (r.status === 404) throw new Error("No paper has that DOI in OpenAlex. Check it, or add the paper from a RIS file.");
  if (!r.ok) throw new Error(`The index answered ${r.status}. Try again.`);
  const p = fromOpenAlex((await r.json()) as OaWork);
  if (!p) throw new Error("That record has no title.");
  return p;
}

// ---------- Citation styles ----------

function initials(given: string, dots: boolean): string {
  const parts = given.split(/[\s.]+/).filter(Boolean).flatMap((g) => (/^[A-Z]{2,3}$/.test(g) ? g.split("") : [g]));
  return parts.map((g) => g.split("-").filter(Boolean).map((h) => h[0].toUpperCase() + (dots ? "." : "")).join(dots ? "-" : "")).join(dots ? " " : "");
}
const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
/** NLM page ranges drop repeated leading digits: 284-287 becomes 284-7. */
function nlmPages(p: string) {
  const m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(p);
  if (!m || m[2].length !== m[1].length) return p.replace(/–/g, "-");
  let i = 0;
  while (i < m[1].length - 1 && m[1][i] === m[2][i]) i++;
  return `${m[1]}-${m[2].slice(i)}`;
}
const dash = (p: string) => p.replace(/\s*[-–]\s*/, "–");
const vancName = (a: Author) => `${a.family} ${initials(a.given, false)}`.trim();
const apaName = (a: Author) => `${a.family}, ${initials(a.given, true)}`.replace(/,\s*$/, "");
const harvName = (a: Author) => `${a.family}, ${initials(a.given, true).replace(/ /g, "")}`.replace(/,\s*$/, "");
function names(p: Paper): Author[] { return p.authors.length ? p.authors : p.group ? [{ family: p.group, given: "" }] : []; }

export function formatRef(p: Paper, style: Style): string {
  const a = names(p);
  const jAbbr = p.journalAbbr || p.journal;
  const vi = `${p.volume}${p.issue ? `(${p.issue})` : ""}`;
  const doiUrl = p.doi ? `https://doi.org/${p.doi}` : p.url;
  if (style === "vancouver" || style === "ama") {
    const keep = style === "vancouver" ? 6 : 3;
    const list = a.length > 6 ? `${a.slice(0, keep).map(vancName).join(", ")}, et al` : a.map(vancName).join(", ");
    const src = style === "vancouver"
      ? `${jAbbr ? end(jAbbr) : ""} ${p.year || "[year]"}${vi ? `;${vi}` : ""}${p.pages ? `:${nlmPages(p.pages)}` : ""}.${p.doi ? ` doi:${p.doi}` : ""}`
      : `${jAbbr ? end(jAbbr) : ""} ${p.year || "[year]"}${vi ? `;${vi}` : ""}${p.pages ? `:${dash(p.pages)}` : ""}.${p.doi ? ` doi:${p.doi}` : ""}`;
    return `${list ? end(list) + " " : ""}${end(p.title)} ${src.trim()}`.replace(/\s+/g, " ").trim();
  }
  if (style === "apa") {
    const n = a.map(apaName);
    const list = n.length > 20 ? `${n.slice(0, 19).join(", ")}, . . . ${n[n.length - 1]}` : n.length > 1 ? `${n.slice(0, -1).join(", ")}, & ${n[n.length - 1]}` : n[0] ?? "";
    const src = [p.journal, vi, p.pages ? dash(p.pages) : ""].filter(Boolean).join(", ");
    return `${list ? `${list} ` : ""}(${p.year || "n.d."}). ${end(p.title)}${src ? ` ${src}.` : ""}${doiUrl ? ` ${doiUrl}` : ""}`.replace(/\s+/g, " ").trim();
  }
  const n = a.map(harvName);
  const list = n.length > 3 ? `${n[0]} et al.` : n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n[0] ?? "";
  const src = [p.journal, vi, p.pages ? `pp. ${dash(p.pages)}` : ""].filter(Boolean).join(", ");
  return `${list ? `${list} ` : ""}(${p.year || "no date"}) '${p.title.replace(/\.$/, "")}', ${src ? `${src}.` : ""}${doiUrl ? ` Available at: ${doiUrl}.` : ""}`.replace(/\s+/g, " ").replace(/, \./, ".").trim();
}

/** The in-text form for author–date styles: (Mensah, 2021), (Mensah and Osei, 2021), (Mensah et al., 2021). */
export function authorDate(p: Paper, style: Style): string {
  const a = names(p).map((x) => x.family);
  const and = style === "apa" ? "&" : "and";
  const who = a.length === 0 ? `'${p.title.split(/\s+/).slice(0, 4).join(" ")}'` : a.length === 1 ? a[0] : a.length === 2 ? `${a[0]} ${and} ${a[1]}` : style === "harvard" && a.length === 3 ? `${a[0]}, ${a[1]} and ${a[2]}` : `${a[0]} et al.`;
  return `${who}, ${p.year || (style === "apa" ? "n.d." : "no date")}`;
}

/** [@key] and [@a; @b] in the text. */
export const CITE_KEYS = /\[@([a-z0-9]+(?:\s*[;,]\s*@[a-z0-9]+)*)\]/g;
export function keysIn(text: string): string[] {
  return [...text.matchAll(CITE_KEYS)].flatMap((m) => m[1].split(/[;,]/).map((k) => k.trim().replace(/^@/, "")));
}

/**
 * Turn [@key] citations into the chosen style. Numbered styles number papers in order of first citation;
 * author–date styles sort the list by author. Unknown keys stay as they are, so they can be found.
 */
export function resolveCitations(texts: string[], lib: Paper[], style: Style): { out: string[]; refs: string[]; missing: string[] } {
  const byKey = new Map(lib.map((p) => [p.key, p]));
  const numbered = STYLES.find((s) => s.key === style)!.numbered;
  const order: string[] = [];
  const missing = new Set<string>();
  for (const t of texts) for (const k of keysIn(t)) { if (!byKey.has(k)) missing.add(k); else if (!order.includes(k)) order.push(k); }
  const num = new Map(order.map((k, i) => [k, i + 1]));
  const out = texts.map((t) => t.replace(CITE_KEYS, (whole, inner: string) => {
    const ks = inner.split(/[;,]/).map((k) => k.trim().replace(/^@/, ""));
    if (ks.some((k) => !byKey.has(k))) return whole;
    if (numbered) return `[${ranges(ks.map((k) => num.get(k)!).sort((x, y) => x - y))}]`;
    return `(${ks.map((k) => authorDate(byKey.get(k)!, style)).join("; ")})`;
  }));
  let papers = order.map((k) => byKey.get(k)!);
  if (!numbered) papers = [...papers].sort((x, y) => (names(x)[0]?.family ?? x.title).localeCompare(names(y)[0]?.family ?? y.title) || x.year.localeCompare(y.year));
  return { out, refs: papers.map((p) => formatRef(p, style)), missing: [...missing] };
}
function ranges(n: number[]): string {
  const u = [...new Set(n)];
  const parts: string[] = [];
  for (let i = 0; i < u.length; i++) {
    let j = i;
    while (j + 1 < u.length && u[j + 1] === u[j] + 1) j++;
    parts.push(j - i >= 2 ? `${u[i]}–${u[j]}` : u.slice(i, j + 1).join(","));
    i = j;
  }
  return parts.join(",");
}

// ---------- RIS (shared with Mendeley, Zotero, EndNote) ----------

export function toRis(list: Paper[]): string {
  const line = (tag: string, v: string) => (v ? `${tag}  - ${v.replace(/\r?\n/g, " ")}\r\n` : "");
  return list.map((p) => {
    const [sp, ep] = p.pages.split(/\s*[-–]\s*/);
    return "TY  - JOUR\r\n" + p.authors.map((a) => line("AU", `${a.family}, ${a.given}`.replace(/, $/, ""))).join("") + (p.group ? line("AU", p.group) : "")
      + line("TI", p.title) + line("T2", p.journal) + line("J2", p.journalAbbr) + line("PY", p.year) + line("VL", p.volume) + line("IS", p.issue)
      + line("SP", sp ?? "") + line("EP", ep ?? "") + line("DO", p.doi) + line("UR", p.url) + line("AN", p.pmid) + line("AB", p.abstract) + "ER  - \r\n";
  }).join("\r\n");
}
export function fromRis(text: string): Paper[] {
  const out: Paper[] = [];
  let cur: Record<string, string[]> = {};
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9])  - ?(.*)$/.exec(raw);
    if (!m) continue;
    const [, tag, v] = m;
    if (tag === "ER") {
      const get = (...t: string[]) => t.map((x) => cur[x]?.[0]).find(Boolean) ?? "";
      const sp = get("SP"), ep = get("EP");
      const p = cleanPaper({
        id: `ris:${out.length}:${Date.now()}`, title: get("TI", "T1", "CT"), authors: [...(cur.AU ?? []), ...(cur.A1 ?? [])].map(splitName),
        year: (get("PY", "Y1", "DA").match(/\d{4}/) ?? [""])[0], journal: get("T2", "JF", "JO", "JA"), journalAbbr: get("J2", "JA"), volume: get("VL"), issue: get("IS"),
        pages: sp && ep && ep !== sp ? `${sp}-${ep}` : sp, doi: get("DO"), pmid: /^\d+$/.test(get("AN")) ? get("AN") : "", url: get("UR"), abstract: get("AB", "N2"), source: "RIS",
      });
      if (p) out.push(p);
      cur = {};
    } else (cur[tag] ??= []).push(v.trim());
    if (out.length >= 2000) break;
  }
  return out;
}

/** Plain text of a paper for an AI request: citation key, reference and abstract (cut to keep requests small). */
export function forAi(p: Paper, max = 1400): string {
  const abs = p.abstract ? (p.abstract.length > max ? `${p.abstract.slice(0, max)}…` : p.abstract) : "[no abstract available: cite only for what the title states]";
  return `[@${p.key}] ${formatRef(p, "vancouver")}\nAbstract: ${abs}`;
}
