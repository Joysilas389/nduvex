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
  source: "Europe PMC" | "OpenAlex" | "PubMed" | "Crossref" | "Semantic Scholar" | "ClinicalTrials.gov" | "DOAJ" | "RIS" | "BibTeX" | "PDF" | "Manual";
  openAccess?: boolean;
  citedBy?: number;
  addedAt?: string;
  // What the researcher keeps about it, as in a reference manager.
  kind?: Kind;
  publisher?: string;
  tags?: string[];
  folders?: string[];
  status?: Status;
  starred?: boolean;
  notes?: string;
  file?: FileInfo;
  /** Details not yet checked: a PDF added without a DOI that could be looked up. */
  unchecked?: boolean;
};
export type Kind = "article" | "preprint" | "dataset" | "protocol" | "video" | "book" | "chapter" | "report" | "thesis" | "web" | "other";
export const KINDS: { key: Kind; name: string }[] = [
  { key: "article", name: "Journal article" }, { key: "preprint", name: "Preprint" },
  { key: "dataset", name: "Dataset / repository" }, { key: "protocol", name: "Study protocol" },
  { key: "video", name: "Video / talk" }, { key: "book", name: "Book" }, { key: "chapter", name: "Book chapter" },
  { key: "report", name: "Report or guideline" }, { key: "thesis", name: "Thesis" }, { key: "web", name: "Web page" }, { key: "other", name: "Other" },
];
export type Status = "unread" | "reading" | "read";
export const STATUSES: { key: Status; name: string; icon: string }[] = [
  { key: "unread", name: "To read", icon: "bi-circle" }, { key: "reading", name: "Reading", icon: "bi-circle-half" }, { key: "read", name: "Read", icon: "bi-check-circle-fill" },
];
export type FileInfo = { name: string; size: number; type: string; pages?: number };
export type Folder = { id: string; name: string };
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
  const src = ["Europe PMC", "OpenAlex", "PubMed", "Crossref", "Semantic Scholar", "ClinicalTrials.gov", "DOAJ", "RIS", "BibTeX", "PDF", "Manual"].includes(o.source as string) ? (o.source as Paper["source"]) : "Manual";
  const list = (v: unknown, n: number, len: number) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => tidy(x).slice(0, len)).filter(Boolean))].slice(0, n) : []);
  const f = o.file as FileInfo | undefined;
  const file = f && typeof f === "object" && typeof f.name === "string" && typeof f.size === "number"
    ? { name: f.name.slice(0, 200), size: f.size, type: str(f.type, 100), pages: typeof f.pages === "number" ? f.pages : undefined } : undefined;
  const extra: Partial<Paper> = {
    kind: KINDS.some((k) => k.key === o.kind) ? (o.kind as Kind) : undefined, publisher: tidy(str(o.publisher, 300)) || undefined,
    tags: list(o.tags, 30, 40), folders: list(o.folders, 50, 40), status: STATUSES.some((s) => s.key === o.status) ? (o.status as Status) : undefined,
    starred: o.starred === true || undefined, notes: typeof o.notes === "string" && o.notes.trim() ? o.notes.slice(0, 50_000) : undefined, file,
    unchecked: o.unchecked === true || undefined,
  };
  for (const k of Object.keys(extra) as (keyof Paper)[]) if (extra[k] === undefined || (Array.isArray(extra[k]) && !(extra[k] as unknown[]).length)) delete extra[k];
  return {
    ...extra,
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
export function saveLibrary(list: Paper[]): boolean {
  try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, 5000))); return true; } catch { return false; /* storage full or blocked */ }
}

const FOLDERS = "nduvex-library-folders";
export function loadFolders(): Folder[] {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDERS) ?? "[]");
    return Array.isArray(v) ? v.filter((f) => f && typeof f.id === "string" && typeof f.name === "string").map((f) => ({ id: f.id.slice(0, 40), name: tidy(f.name).slice(0, 80) })).filter((f) => f.name).slice(0, 200) : [];
  } catch { return []; }
}
export const saveFolders = (f: Folder[]) => { try { localStorage.setItem(FOLDERS, JSON.stringify(f)); } catch { /* blocked */ } };
export const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A whole-library backup (papers, notes, folders), for moving to another device. Files are not included. */
export function backup(list: Paper[], folders: Folder[]): string {
  return JSON.stringify({ nduvex: "library", version: 2, at: new Date().toISOString(), folders, papers: list }, null, 1);
}
export function restore(text: string): { papers: Paper[]; folders: Folder[] } | null {
  try {
    const j = JSON.parse(text) as { nduvex?: string; papers?: unknown[]; folders?: Folder[] };
    if (j.nduvex !== "library" || !Array.isArray(j.papers)) return null;
    const folders = Array.isArray(j.folders) ? j.folders.filter((f) => f && typeof f.id === "string" && typeof f.name === "string").map((f) => ({ id: f.id.slice(0, 40), name: tidy(f.name).slice(0, 80) })) : [];
    return { papers: j.papers.slice(0, 5000).map(cleanPaper).filter(Boolean) as Paper[], folders };
  } catch { return null; }
}
/** Tidy a paper edited by hand, keeping its key unless it clashes. */
export function editPaper(list: Paper[], p: Paper): Paper[] {
  const c = cleanPaper(p);
  if (!c) return list;
  const taken = new Set(list.filter((q) => q.id !== p.id).map((q) => q.key));
  if (!c.key || taken.has(c.key)) c.key = makeKey(c, taken);
  return list.map((q) => (q.id === p.id ? c : q));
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
export function addPapers(list: Paper[], add: Paper[]): { list: Paper[]; added: number; ids: string[] } {
  const out = [...list];
  const taken = new Set(out.map((p) => p.key));
  let added = 0;
  const ids: string[] = [];
  for (const p of add) {
    const t = p.title.toLowerCase();
    const same = out.find((q) => (p.doi && q.doi === p.doi) || (p.pmid && q.pmid === p.pmid) || q.title.toLowerCase() === t);
    if (same) { ids.push(same.id); continue; }
    const key = p.key && p.source === "BibTeX" && !taken.has(p.key) ? p.key : makeKey(p, taken);
    taken.add(key);
    out.unshift({ ...p, key, addedAt: new Date().toISOString() });
    ids.push(p.id);
    added++;
  }
  return { list: out, added, ids };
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

export type Source = "all" | "epmc" | "pubmed" | "openalex" | "crossref" | "s2" | "ctgov" | "doaj";
export const SOURCES: { key: Source; name: string; note: string }[] = [
  { key: "all", name: "All databases (7)", note: "Search Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov & DOAJ simultaneously with auto-deduplication." },
  { key: "epmc", name: "Europe PMC", note: "PubMed, PMC full text & preprints: best for health and life sciences." },
  { key: "pubmed", name: "PubMed (NCBI)", note: "Official US National Library of Medicine biomedical index." },
  { key: "openalex", name: "OpenAlex", note: "250M+ works across all fields, including public health & social science." },
  { key: "crossref", name: "Crossref", note: "150M+ DOIs across journals, books, conference papers & preprints." },
  { key: "s2", name: "Semantic Scholar", note: "Citation graphs, AI/ML & biomedical literature with open-access PDFs." },
  { key: "ctgov", name: "ClinicalTrials.gov", note: "Registered clinical trials, RCT protocols, phases & outcomes (API v2)." },
  { key: "doaj", name: "DOAJ (Open Access)", note: "Peer-reviewed open-access journals worldwide." },
];

export type SearchMeta = {
  papers: Paper[];
  total: number;
  bySource?: { name: string; count: number; ok: boolean }[];
  dupesRemoved?: number;
};

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (r.status === 429) throw new Error("The index is busy. Wait a minute and search again.");
  if (!r.ok) throw new Error(`The index answered ${r.status}. Try again, or try another database.`);
  return r.json();
}

function dedupePapers(list: Paper[]): { unique: Paper[]; removed: number } {
  const seenDoi = new Set<string>();
  const seenPmid = new Set<string>();
  const seenTitle = new Set<string>();
  const unique: Paper[] = [];
  let removed = 0;
  for (const p of list) {
    const doi = p.doi.toLowerCase().trim();
    const pmid = p.pmid.trim();
    const normT = p.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if ((doi && seenDoi.has(doi)) || (pmid && seenPmid.has(pmid)) || (normT.length > 15 && seenTitle.has(normT))) {
      removed++;
      continue;
    }
    if (doi) seenDoi.add(doi);
    if (pmid) seenPmid.add(pmid);
    if (normT.length > 15) seenTitle.add(normT);
    unique.push(p);
  }
  return { unique, removed };
}

async function searchOne(
  source: Exclude<Source, "all">,
  query: string,
  opts: { from?: string; to?: string; oaOnly?: boolean; reviews?: boolean },
  perPage: number,
  signal?: AbortSignal,
): Promise<{ papers: Paper[]; total: number }> {
  if (source === "epmc") {
    let full = query;
    if (opts.from || opts.to) full += ` AND (PUB_YEAR:[${opts.from || "1800"} TO ${opts.to || "2100"}])`;
    if (opts.oaOnly) full += " AND OPEN_ACCESS:y";
    if (opts.reviews) full += ' AND (PUB_TYPE:"review" OR PUB_TYPE:"systematic-review")';
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(full)}&format=json&resultType=core&pageSize=${perPage}`;
    const j = (await getJson(url, signal)) as { hitCount?: number; resultList?: { result?: Record<string, unknown>[] } };
    return { papers: (j.resultList?.result ?? []).map(fromEpmc).filter(Boolean) as Paper[], total: j.hitCount ?? 0 };
  }

  if (source === "pubmed") {
    let term = query;
    if (opts.from || opts.to) term += ` AND ("${opts.from || "1800"}"[Date - Publication] : "${opts.to || "2100"}"[Date - Publication])`;
    if (opts.reviews) term += ' AND ("systematic review"[Publication Type] OR "review"[Publication Type])';
    const esearch = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=${perPage}&term=${encodeURIComponent(term)}`;
    const ej = (await getJson(esearch, signal)) as { esearchresult?: { count?: string; idlist?: string[] } };
    const ids = ej.esearchresult?.idlist ?? [];
    if (!ids.length) return { papers: [], total: Number(ej.esearchresult?.count ?? 0) };
    const esum = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}`;
    const efetch = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}`;
    const [sj, absMap] = await Promise.all([
      getJson(esum, signal) as Promise<{ result?: Record<string, Record<string, unknown>> }>,
      fetch(efetch, { signal })
        .then((r) => (r.ok ? r.text() : ""))
        .then((xml) => (xml ? parsePubmedAbstracts(xml) : new Map<string, string>()))
        .catch(() => new Map<string, string>()),
    ]);
    const papers: Paper[] = [];
    for (const pid of ids) {
      const r = sj.result?.[pid];
      if (!r) continue;
      const title = tidy(str(r.title));
      if (!title) continue;
      const authRaw = Array.isArray(r.authors) ? (r.authors as { name?: string }[]) : [];
      const authors = authRaw.map((a) => splitName(str(a.name))).filter((a) => a.family);
      const aidRaw = Array.isArray(r.articleids) ? (r.articleids as { idtype?: string; value?: string }[]) : [];
      const doi = str(aidRaw.find((x) => x.idtype === "doi")?.value);
      const pubdate = str(r.pubdate);
      const year = (pubdate.match(/\d{4}/) ?? [""])[0];
      const p = cleanPaper({
        id: `pmid:${pid}`, title, authors, year,
        journal: str(r.fulljournalname) || str(r.source), journalAbbr: str(r.source),
        volume: str(r.volume), issue: str(r.issue), pages: str(r.pages),
        doi, pmid: pid, url: `https://pubmed.ncbi.nlm.nih.gov/${pid}/`,
        abstract: tidy(str(absMap.get(pid), 8000)), source: "PubMed", kind: "article",
      });
      if (p) papers.push(p);
    }
    return { papers, total: Number(ej.esearchresult?.count ?? papers.length) };
  }

  if (source === "openalex") {
    const filters: string[] = [opts.reviews ? "type:review" : "type:article|review"];
    if (opts.from) filters.push(`from_publication_date:${opts.from}-01-01`);
    if (opts.to) filters.push(`to_publication_date:${opts.to}-12-31`);
    if (opts.oaOnly) filters.push("is_oa:true");
    const sel = "id,doi,display_name,publication_year,cited_by_count,authorships,ids,primary_location,biblio,open_access,abstract_inverted_index";
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per_page=${perPage}&select=${sel}${filters.length ? `&filter=${filters.join(",")}` : ""}`;
    const j = (await getJson(url, signal)) as { meta?: { count?: number }; results?: OaWork[] };
    return { papers: (j.results ?? []).map(fromOpenAlex).filter(Boolean) as Paper[], total: j.meta?.count ?? 0 };
  }

  if (source === "crossref") {
    const flt: string[] = ["type:journal-article"];
    if (opts.from) flt.push(`from-pub-date:${opts.from}`);
    if (opts.to) flt.push(`until-pub-date:${opts.to}`);
    const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${perPage}${flt.length ? `&filter=${flt.join(",")}` : ""}`;
    const j = (await getJson(url, signal)) as { message?: { "total-results"?: number; items?: Record<string, unknown>[] } };
    const papers: Paper[] = [];
    for (const item of j.message?.items ?? []) {
      const titles = Array.isArray(item.title) ? item.title : [];
      const title = tidy(str(titles[0]));
      if (!title) continue;
      const auths = Array.isArray(item.author) ? (item.author as { family?: string; given?: string }[]) : [];
      const authors = auths.map((a) => ({ family: tidy(str(a.family)), given: tidy(str(a.given)) })).filter((a) => a.family);
      const issued = item.issued as { "date-parts"?: number[][] } | undefined;
      const year = str(issued?.["date-parts"]?.[0]?.[0]);
      const cont = Array.isArray(item["container-title"]) ? item["container-title"] : [];
      const doi = str(item.DOI);
      const p = cleanPaper({
        id: `cr:${doi || newId("cr")}`, title, authors, year,
        journal: str(cont[0]), volume: str(item.volume), issue: str(item.issue), pages: str(item.page),
        doi, url: doi ? `https://doi.org/${doi}` : str(item.URL),
        abstract: tidy(str(item.abstract, 8000)), source: "Crossref", citedBy: Number(item["is-referenced-by-count"]) || 0, kind: "article",
      });
      if (p) papers.push(p);
    }
    return { papers, total: j.message?.["total-results"] ?? papers.length };
  }

  if (source === "s2") {
    const fields = "title,authors,year,venue,externalIds,abstract,citationCount,isOpenAccess,url";
    const yr = opts.from || opts.to ? `&year=${opts.from || ""}-${opts.to || ""}` : "";
    const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${Math.min(perPage, 25)}&fields=${fields}${yr}`;
    const j = (await getJson(url, signal)) as { total?: number; data?: Record<string, unknown>[] };
    const papers: Paper[] = [];
    for (const d of j.data ?? []) {
      const title = tidy(str(d.title));
      if (!title) continue;
      const auths = Array.isArray(d.authors) ? (d.authors as { name?: string }[]) : [];
      const authors = auths.map((a) => splitName(str(a.name))).filter((a) => a.family);
      const ext = (d.externalIds ?? {}) as { DOI?: string; PubMed?: string };
      const doi = str(ext.DOI);
      const pmid = str(ext.PubMed);
      const p = cleanPaper({
        id: `s2:${str(d.paperId) || newId("s2")}`, title, authors, year: str(d.year),
        journal: str(d.venue), doi, pmid, url: doi ? `https://doi.org/${doi}` : str(d.url),
        abstract: tidy(str(d.abstract, 8000)), source: "Semantic Scholar",
        openAccess: d.isOpenAccess === true, citedBy: Number(d.citationCount) || 0, kind: "article",
      });
      if (p) papers.push(p);
    }
    return { papers, total: j.total ?? papers.length };
  }

  if (source === "ctgov") {
    const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(query)}&pageSize=${Math.min(perPage, 20)}&format=json`;
    const j = (await getJson(url, signal)) as { totalCount?: number; studies?: Record<string, unknown>[] };
    const papers: Paper[] = [];
    for (const st of j.studies ?? []) {
      const ps = (st.protocolSection ?? {}) as Record<string, Record<string, unknown>>;
      const idm = ps.identificationModule ?? {};
      const sm = ps.statusModule ?? {};
      const dm = ps.descriptionModule ?? {};
      const spm = ps.sponsorCollaboratorsModule ?? {};
      const nct = str(idm.nctId);
      const title = tidy(str(idm.briefTitle) || str(idm.officialTitle));
      if (!title) continue;
      const lead = (spm.leadSponsor as { name?: string } | undefined)?.name ?? "ClinicalTrials.gov";
      const dStr = str((sm.startDateStruct as { date?: string } | undefined)?.date);
      const year = (dStr.match(/\d{4}/) ?? [""])[0];
      const p = cleanPaper({
        id: `nct:${nct || newId("nct")}`, title: `${title}${nct ? ` (${nct})` : ""}`,
        group: lead, year, journal: `ClinicalTrials.gov · ${str(sm.overallStatus)}`,
        url: nct ? `https://clinicaltrials.gov/study/${nct}` : "https://clinicaltrials.gov/",
        abstract: tidy(str(dm.briefSummary, 6000)), source: "ClinicalTrials.gov", kind: "protocol", openAccess: true,
      });
      if (p) papers.push(p);
    }
    return { papers, total: j.totalCount ?? papers.length };
  }

  // DOAJ (Directory of Open Access Journals)
  const url = `https://doaj.org/api/search/articles/${encodeURIComponent(query)}?pageSize=${Math.min(perPage, 20)}`;
  const j = (await getJson(url, signal)) as { total?: number; results?: { id?: string; bibjson?: Record<string, unknown> }[] };
  const papers: Paper[] = [];
  for (const item of j.results ?? []) {
    const b = item.bibjson ?? {};
    const title = tidy(str(b.title));
    if (!title) continue;
    const auths = Array.isArray(b.author) ? (b.author as { name?: string }[]) : [];
    const authors = auths.map((a) => splitName(str(a.name))).filter((a) => a.family);
    const ids = Array.isArray(b.identifier) ? (b.identifier as { type?: string; id?: string }[]) : [];
    const doi = str(ids.find((x) => x.type?.toLowerCase() === "doi")?.id);
    const jInfo = (b.journal ?? {}) as { title?: string; volume?: string; number?: string };
    const links = Array.isArray(b.link) ? (b.link as { url?: string }[]) : [];
    const p = cleanPaper({
      id: `doaj:${str(item.id) || newId("doaj")}`, title, authors, year: str(b.year),
      journal: str(jInfo.title), volume: str(jInfo.volume), issue: str(jInfo.number),
      pages: str(b.start_page), doi, url: doi ? `https://doi.org/${doi}` : str(links[0]?.url),
      abstract: tidy(str(b.abstract, 8000)), source: "DOAJ", openAccess: true, kind: "article",
    });
    if (p) papers.push(p);
  }
  return { papers, total: j.total ?? papers.length };
}

/** Extract PMID -> abstract text map from a PubMed efetch XML response (handles structured labels). */
export function parsePubmedAbstracts(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  const artRe = /<PubmedArticle\b[\s\S]*?<\/PubmedArticle>/gi;
  let art: RegExpExecArray | null;
  while ((art = artRe.exec(xml)) !== null) {
    const chunk = art[0];
    const pmid = chunk.match(/<PMID[^>]*>\s*(\d+)\s*<\/PMID>/i)?.[1];
    if (!pmid) continue;
    const parts: string[] = [];
    const absRe = /<AbstractText(?:\s+[^>]*Label="([^"]+)")?[^>]*>([\s\S]*?)<\/AbstractText>/gi;
    let m: RegExpExecArray | null;
    while ((m = absRe.exec(chunk)) !== null) {
      const label = (m[1] ?? "").trim();
      const body = m[2]
        .replace(/<[^>]+>/g, " ")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim();
      if (!body) continue;
      parts.push(label ? `${label}: ${body}` : body);
    }
    if (parts.length) out.set(pmid, parts.join(" "));
  }
  return out;
}

/** Detect conference poster/supplement digests, errata, or authorless proceedings entries. */
export function isNonResearchJunk(p: Paper): boolean {
  const t = (p.title ?? "").trim();
  const j = (p.journal ?? "").trim();
  const iss = (p.issue ?? "").trim();
  const pg = (p.pages ?? "").trim();
  if (/\b(poster sessions?|eposter|oral presentations?|meeting abstracts?|conference abstracts?|abstracts? of the|abstract book|erratum|corrigendum|retraction notice|author correction|publisher correction)\b/i.test(t)) return true;
  if (!p.authors?.length && !p.group && /\b(suppl(?:ement)?|proceedings|congress|symposium|annual meeting)\b/i.test(`${j} ${iss}`)) return true;
  if (!p.abstract && /\bsuppl/i.test(`${j} ${iss}`) && /^[SAP]-?\d+/i.test(pg)) return true;
  return false;
}

/** Rank papers dynamically by word-boundary overlap with query tokens (title weighted 3x, abstract 1x). */
function rankByQuery(papers: Paper[], query: string): Paper[] {
  const qTokens = [...new Set(
    query.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 3),
  )];
  if (!qTokens.length) return papers;
  const wordSet = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean));
  const scored = papers.map((p, idx) => {
    const tWords = wordSet(p.title ?? "");
    const aWords = wordSet(p.abstract ?? "");
    let score = 0;
    for (const tok of qTokens) {
      if (tWords.has(tok)) score += 3;
      else if (aWords.has(tok)) score += 1;
    }
    if (p.abstract && p.abstract.length > 80) score += 0.5;
    if (p.kind === "protocol") score -= 1.5;
    return { p, score, idx };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map((x) => x.p);
}

export async function search(
  source: Source,
  q: string,
  opts: { from?: string; to?: string; oaOnly?: boolean; reviews?: boolean; excludeProtocols?: boolean },
  signal?: AbortSignal,
): Promise<SearchMeta> {
  const query = q.trim().slice(0, 500);
  if (source !== "all") {
    const res = await searchOne(source, query, opts, 25, signal);
    return { ...res, papers: res.papers.filter((p) => !isNonResearchJunk(p)) };
  }

  // Federated parallel search across all 7 academic databases with auto-deduplication & relevance ranking
  const targets: Exclude<Source, "all">[] = opts.excludeProtocols
    ? ["epmc", "pubmed", "openalex", "crossref", "s2", "doaj"]
    : ["epmc", "pubmed", "openalex", "crossref", "s2", "ctgov", "doaj"];
  const settled = await Promise.allSettled(targets.map((s) => searchOne(s, query, opts, 10, signal)));
  const combined: Paper[] = [];
  let total = 0;
  const bySource: { name: string; count: number; ok: boolean }[] = [];
  settled.forEach((res, idx) => {
    const label = SOURCES.find((x) => x.key === targets[idx])?.name ?? targets[idx];
    if (res.status === "fulfilled") {
      const clean = res.value.papers.filter((p) => !isNonResearchJunk(p));
      combined.push(...clean);
      total += res.value.total;
      bySource.push({ name: label, count: clean.length, ok: true });
    } else {
      bySource.push({ name: label, count: 0, ok: false });
    }
  });
  const { unique, removed } = dedupePapers(combined);
  return { papers: rankByQuery(unique, query), total, bySource, dupesRemoved: removed };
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

/** Books, chapters, reports, theses and web pages: no journal, a publisher instead. */
function otherRef(p: Paper, style: Style): string {
  const a = names(p);
  const k = p.kind ?? "report";
  const link = p.doi ? `https://doi.org/${p.doi}` : p.url;
  const pub = p.publisher || (k === "chapter" ? "" : p.journal);
  const inBook = k === "chapter" && p.journal ? p.journal : "";
  if (style === "vancouver" || style === "ama") {
    const keep = style === "vancouver" ? 6 : 3;
    const list = a.length > 6 ? `${a.slice(0, keep).map(vancName).join(", ")}, et al` : a.map(vancName).join(", ");
    const tag = k === "thesis" ? " [dissertation]" : k === "web" ? " [Internet]" : "";
    const parts = [list ? end(list) : "", end(p.title.replace(/\.$/, "") + tag), inBook ? `In: ${end(inBook)}` : "", `${pub ? `${pub}; ` : ""}${p.year || "[year]"}.`, k === "chapter" && p.pages ? `p. ${dash(p.pages)}.` : "",
      p.doi ? `doi:${p.doi}` : link ? `Available from: ${link}` : ""];
    return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }
  if (style === "apa") {
    const n = a.map(apaName);
    const list = n.length > 1 ? `${n.slice(0, -1).join(", ")}, & ${n[n.length - 1]}` : n[0] ?? "";
    const tag = k === "thesis" ? " [Thesis]" : "";
    const parts = [list, `(${p.year || "n.d."}).`, inBook ? `${end(p.title)} In ${inBook}${p.pages ? ` (pp. ${dash(p.pages)})` : ""}.` : end(p.title.replace(/\.$/, "") + tag), pub && !list.startsWith(pub) ? end(pub) : "", link];
    return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }
  const n = a.map(harvName);
  const list = n.length > 3 ? `${n[0]} et al.` : n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n[0] ?? "";
  const parts = [list, `(${p.year || "no date"})`, inBook ? `'${p.title.replace(/\.$/, "")}', in ${inBook}.${p.pages ? ` pp. ${dash(p.pages)}.` : ""}` : `${end(p.title.replace(/\.$/, "") + (k === "thesis" ? ". Thesis" : ""))}`, pub ? end(pub) : "", link ? `Available at: ${link}.` : ""];
  return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

export function formatRef(p: Paper, style: Style): string {
  if ((p.kind && p.kind !== "article" && p.kind !== "other") || (!p.journal && p.publisher)) return otherRef(p, style);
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
export const CITE_KEYS = /\[@([a-zA-Z0-9_.:-]+(?:\s*[;,]\s*@[a-zA-Z0-9_.:-]+)*)\]/g;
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
  const identityOf = (p: Paper) => {
    const doi = (p.doi ?? "").trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "");
    if (doi) return `doi:${doi}`;
    return `ty:${(p.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "")}:${(p.year ?? "").trim()}`;
  };
  const order: string[] = [];
  const canonById = new Map<string, string>();
  const keyToCanon = new Map<string, string>();
  const missing = new Set<string>();
  for (const t of texts) {
    for (const k of keysIn(t)) {
      const p = byKey.get(k);
      if (!p) { missing.add(k); continue; }
      const id = identityOf(p);
      let canon = canonById.get(id);
      if (!canon) {
        canon = k;
        canonById.set(id, canon);
        order.push(canon);
      }
      keyToCanon.set(k, canon);
    }
  }
  const num = new Map(order.map((k, i) => [k, i + 1]));
  const out = texts.map((t) => t.replace(CITE_KEYS, (whole, inner: string) => {
    const ks = inner.split(/[;,]/).map((k) => k.trim().replace(/^@/, ""));
    if (ks.some((k) => !byKey.has(k))) return whole;
    const canonKs = [...new Set(ks.map((k) => keyToCanon.get(k) ?? k))];
    if (numbered) return `[${ranges(canonKs.map((k) => num.get(k)!).sort((x, y) => x - y))}]`;
    return `(${canonKs.map((k) => authorDate(byKey.get(k)!, style)).join("; ")})`;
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
  const notes = p.notes?.trim() ? `\nThe researcher's own reading notes: ${p.notes.trim().slice(0, 1200)}` : "";
  return `[@${p.key}] ${formatRef(p, "vancouver")}\nAbstract: ${abs}${notes}`;
}

// ---------- BibTeX (LaTeX, Zotero, JabRef, Google Scholar) ----------

const ACCENT: Record<string, string> = { "'": "\u0301", "`": "\u0300", "^": "\u0302", '"': "\u0308", "~": "\u0303", "=": "\u0304", ".": "\u0307", c: "\u0327", v: "\u030C", u: "\u0306", H: "\u030B" };
/** LaTeX to plain text: accents, escaped characters and braces. */
export function unLatex(s: string): string {
  return s
    .replace(/\\([`'^"~=.])\s*\{?\s*\\?([A-Za-z])\}?/g, (_, a: string, c: string) => (c + ACCENT[a]).normalize("NFC"))
    .replace(/\\([cvuH])\s*\{\s*([A-Za-z])\s*\}/g, (_, a: string, c: string) => (c + ACCENT[a]).normalize("NFC"))
    .replace(/\\(ss|ae|AE|oe|OE|o|O|l|L|i|aa|AA)\b\s*/g, (_, x: string) => ({ ss: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", o: "ø", O: "Ø", l: "ł", L: "Ł", i: "ı", aa: "å", AA: "Å" })[x] ?? x)
    .replace(/\\textendash\s*|--/g, "–").replace(/\\&/g, "&").replace(/\\%/g, "%").replace(/\\_/g, "_").replace(/\\\$/g, "$").replace(/\\#/g, "#")
    .replace(/\\[a-zA-Z]+\s*\{([^{}]*)\}/g, "$1").replace(/[{}]/g, "").replace(/~/g, " ").replace(/\s+/g, " ").trim();
}
/** Read the field = value pairs of one entry body, values in braces (nested), quotes or bare. */
function bibFields(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  const n = body.length;
  while (i < n) {
    const m = /\s*,?\s*([A-Za-z][\w-]*)\s*=\s*/y;
    m.lastIndex = i;
    const f = m.exec(body);
    if (!f) break;
    i = m.lastIndex;
    let val = "";
    // A value can join parts with #: "a" # {b}.
    for (;;) {
      while (body[i] === " " || body[i] === "\n" || body[i] === "\r" || body[i] === "\t") i++;
      if (body[i] === "{") {
        let depth = 0, j = i;
        for (; j < n; j++) { if (body[j] === "{") depth++; else if (body[j] === "}" && --depth === 0) break; }
        val += body.slice(i + 1, j); i = j + 1;
      } else if (body[i] === '"') {
        let j = i + 1, depth = 0;
        for (; j < n; j++) { if (body[j] === "{") depth++; else if (body[j] === "}") depth--; else if (body[j] === '"' && depth === 0 && body[j - 1] !== "\\") break; }
        val += body.slice(i + 1, j); i = j + 1;
      } else {
        const b = /[^,#\s}]+/y; b.lastIndex = i; const x = b.exec(body); if (x) { val += x[0]; i = b.lastIndex; }
      }
      while (body[i] === " " || body[i] === "\n" || body[i] === "\r") i++;
      if (body[i] === "#") { i++; continue; }
      break;
    }
    out[f[1].toLowerCase()] = val;
    while (i < n && body[i] !== ",") i++;
  }
  return out;
}
const BIB_KIND: Record<string, Kind> = { article: "article", book: "book", inbook: "chapter", incollection: "chapter", techreport: "report", report: "report", phdthesis: "thesis", mastersthesis: "thesis", thesis: "thesis", online: "web", misc: "other", inproceedings: "chapter", conference: "chapter", unpublished: "other", manual: "report" };
export function fromBibtex(text: string): Paper[] {
  const out: Paper[] = [];
  const re = /@(\w+)\s*[{(]/g;
  for (let m = re.exec(text); m && out.length < 2000; m = re.exec(text)) {
    const type = m[1].toLowerCase();
    let depth = 1, j = re.lastIndex;
    for (; j < text.length && depth; j++) { if (text[j] === "{" || text[j] === "(") depth++; else if (text[j] === "}" || text[j] === ")") depth--; }
    const inner = text.slice(re.lastIndex, j - 1);
    re.lastIndex = j;
    if (type === "comment" || type === "string" || type === "preamble") continue;
    const comma = inner.indexOf(",");
    const f = bibFields(comma < 0 ? "" : inner.slice(comma + 1));
    const g = (k: string) => unLatex(f[k] ?? "");
    const kind = BIB_KIND[type] ?? "other";
    const authors = (f.author ?? f.editor ?? "").split(/\s+and\s+/i).map((x) => x.trim()).filter(Boolean);
    const people: Author[] = [], groups: string[] = [];
    for (const a of authors) {
      if (/^\{.*\}$/.test(a)) { groups.push(unLatex(a)); continue; }
      const t = unLatex(a);
      if (t.includes(",")) { const [fam, giv] = t.split(/,\s*/); people.push({ family: fam, given: giv ?? "" }); }
      else { const parts = t.split(" "); people.push(parts.length < 2 ? { family: t, given: "" } : { family: parts.pop()!, given: parts.join(" ") }); }
    }
    const key = (inner.slice(0, comma < 0 ? undefined : comma).trim().toLowerCase().replace(/[^a-z0-9]/g, "")).slice(0, 40);
    const p = cleanPaper({
      id: newId("bib"), key, title: g("title"), authors: people, group: groups[0], year: (g("year") || g("date")).match(/\d{4}/)?.[0] ?? "",
      journal: g("journal") || g("journaltitle") || g("booktitle") || "", journalAbbr: g("shortjournal"), volume: g("volume"), issue: g("number") || g("issue"),
      pages: g("pages").replace(/–/g, "-"), doi: g("doi"), pmid: g("pmid"), url: g("url"), abstract: g("abstract"), source: "BibTeX",
      kind, publisher: g("publisher") || g("institution") || g("school") || g("organization") || undefined,
      tags: g("keywords") ? g("keywords").split(/[;,]/).map((x) => x.trim()).filter(Boolean) : undefined, notes: g("note") || g("annote") || undefined,
    });
    if (p) out.push(p);
  }
  return out;
}
const bibEsc = (s: string) => s.replace(/([&%$#_])/g, "\\$1").replace(/[{}]/g, "");
export function toBibtex(list: Paper[]): string {
  const TYPE: Record<Kind, string> = { article: "article", preprint: "misc", dataset: "misc", protocol: "misc", video: "misc", book: "book", chapter: "incollection", report: "techreport", thesis: "phdthesis", web: "online", other: "misc" };
  return list.map((p) => {
    const k = p.kind ?? (p.journal ? "article" : "misc" as Kind);
    const people = [...p.authors.map((a) => bibEsc(a.given ? `${a.family}, ${a.given}` : a.family)), ...(p.group ? [`{${bibEsc(p.group)}}`] : [])];
    const fields: [string, string][] = [
      ["author", people.join(" and ")], ["title", `{${bibEsc(p.title)}}`],
      [k === "chapter" ? "booktitle" : "journal", p.journal ? bibEsc(p.journal) : ""], ["year", p.year], ["volume", p.volume], ["number", p.issue],
      ["pages", p.pages.replace(/[–-]/, "--")], ["publisher", p.publisher ? bibEsc(p.publisher) : ""], ["doi", p.doi], ["pmid", p.pmid], ["url", p.url],
      ["keywords", (p.tags ?? []).map(bibEsc).join(", ")], ["abstract", p.abstract ? bibEsc(p.abstract) : ""],
    ];
    return `@${TYPE[k as Kind] ?? "misc"}{${p.key},\n${fields.filter(([, v]) => v).map(([n, v]) => `  ${n} = {${v}}`).join(",\n")}\n}`;
  }).join("\n\n") + "\n";
}

// ---------- Mendeley / Zotero power tools ----------

const normTitle = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Detect duplicate pairs by normalized DOI, PMID, or identical normalized title. */
export function findDuplicates(list: Paper[]): [Paper, Paper, string][] {
  const pairs: [Paper, Paper, string][] = [];
  const seen = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const ta = normTitle(a.title);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      const reason = a.doi && b.doi && a.doi === b.doi
        ? "Same DOI"
        : a.pmid && b.pmid && a.pmid === b.pmid
        ? "Same PMID"
        : ta.length >= 16 && ta === normTitle(b.title)
        ? "Same title"
        : "";
      if (!reason) continue;
      const sig = `${a.id}|${b.id}`;
      if (!seen.has(sig)) { seen.add(sig); pairs.push([a, b, reason]); }
    }
  }
  return pairs;
}

const STATUS_RANK: Record<Status, number> = { unread: 0, reading: 1, read: 2 };

/** Smart merge two duplicate records: keeps richest metadata, unions tags/folders, merges notes, keeps PDF. */
export function mergePapers(a: Paper, b: Paper): Paper {
  const pick = (x: string, y: string) => (x.trim().length >= y.trim().length ? x : y);
  const sA = a.status ?? "unread";
  const sB = b.status ?? "unread";
  const notes = [a.notes?.trim(), b.notes?.trim()].filter(Boolean);
  const uniqNotes = [...new Set(notes)].join("\n\n---\n\n");
  return {
    ...a,
    title: pick(a.title, b.title),
    authors: a.authors.length >= b.authors.length ? a.authors : b.authors,
    group: a.group || b.group,
    year: a.year || b.year,
    journal: pick(a.journal, b.journal),
    journalAbbr: a.journalAbbr || b.journalAbbr,
    volume: a.volume || b.volume,
    issue: a.issue || b.issue,
    pages: a.pages || b.pages,
    doi: a.doi || b.doi,
    pmid: a.pmid || b.pmid,
    url: a.url || b.url,
    publisher: a.publisher || b.publisher,
    abstract: pick(a.abstract, b.abstract),
    citedBy: Math.max(a.citedBy ?? 0, b.citedBy ?? 0) || undefined,
    openAccess: a.openAccess || b.openAccess || undefined,
    starred: a.starred || b.starred || undefined,
    status: STATUS_RANK[sA] >= STATUS_RANK[sB] ? sA : sB,
    tags: [...new Set([...(a.tags ?? []), ...(b.tags ?? [])])],
    folders: [...new Set([...(a.folders ?? []), ...(b.folders ?? [])])],
    notes: uniqNotes || undefined,
    file: a.file ?? b.file,
    unchecked: a.unchecked && b.unchecked ? true : undefined,
  };
}

/** Export CSL-JSON (native format for Zotero, Pandoc, Quarto, Typst, and Mendeley). */
export function toCslJson(list: Paper[]): string {
  const CSL_TYPE: Record<Kind, string> = {
    article: "article-journal", preprint: "article", dataset: "dataset", protocol: "report", video: "motion_picture",
    book: "book", chapter: "chapter", report: "report", thesis: "thesis", web: "webpage", other: "document",
  };
  const items = list.map((p) => {
    const k = p.kind ?? "article";
    return {
      id: p.key || p.id,
      type: CSL_TYPE[k],
      title: p.title,
      author: p.authors.length
        ? p.authors.map((a) => ({ family: a.family, given: a.given }))
        : p.group ? [{ literal: p.group }] : undefined,
      "container-title": p.journal || undefined,
      "container-title-short": p.journalAbbr || undefined,
      volume: p.volume || undefined,
      issue: p.issue || undefined,
      page: p.pages || undefined,
      publisher: p.publisher || undefined,
      DOI: p.doi || undefined,
      PMID: p.pmid || undefined,
      URL: p.url || (p.doi ? `https://doi.org/${p.doi}` : undefined),
      abstract: p.abstract || undefined,
      issued: p.year ? { "date-parts": [[Number(p.year)]] } : undefined,
      note: p.notes || undefined,
      keyword: p.tags?.join(", ") || undefined,
    };
  });
  return JSON.stringify(items, null, 2);
}

/** Export an Excel-ready CSV literature review matrix for systematic / scoping review screening. */
export function toCsvMatrix(list: Paper[], folders: Folder[]): string {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const folderName = (fid: string) => folders.find((f) => f.id === fid)?.name ?? fid;
  const header = ["CiteKey", "Authors", "Year", "Title", "Journal", "Volume", "Issue", "Pages", "DOI", "PMID", "CitedBy", "Status", "Starred", "Tags", "Folders", "HasPDF", "Abstract", "Notes"];
  const rows = list.map((p) => [
    `@${p.key}`,
    p.authors.length ? p.authors.map((a) => `${a.family} ${a.given}`.trim()).join("; ") : p.group ?? "",
    p.year,
    p.title,
    p.journal,
    p.volume,
    p.issue,
    p.pages,
    p.doi,
    p.pmid,
    p.citedBy ?? "",
    p.status ?? "unread",
    p.starred ? "Yes" : "No",
    (p.tags ?? []).join("; "),
    (p.folders ?? []).map(folderName).join("; "),
    p.file ? "Yes" : "No",
    p.abstract,
    p.notes ?? "",
  ].map(esc).join(","));
  return [header.map(esc).join(","), ...rows].join("\n");
}

