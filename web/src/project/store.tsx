import type { JSONContent } from "@tiptap/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getStudyType } from "./studyTemplates";
import type {
  AgentId,
  AgentLogEntry,
  PendingCodeCell,
  PendingInsert,
  ProjectAsset,
  Questionnaire,
  ResearchProject,
  StudioId,
  StudyTypeId,
} from "./types";

const DB_NAME = "nduvex-workspace-v1";
const DB_VER = 1;
const ST_PROJECTS = "projects";
const ST_ASSETS = "assets";
const ACTIVE_KEY = "nduvex-active-project-id";

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ST_PROJECTS)) db.createObjectStore(ST_PROJECTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(ST_ASSETS)) {
        const s = db.createObjectStore(ST_ASSETS, { keyPath: "id" });
        s.createIndex("by_project", "projectId", { unique: false });
      }
    };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function idbGetAll<T>(store: string): Promise<T[]> {
  try {
    const db = await openDb();
    return await new Promise<T[]>((res, rej) => {
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => res((req.result as T[]) ?? []);
      req.onerror = () => rej(req.error);
    });
  } catch { return []; }
}

async function idbPut<T>(store: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch { /* quota or blocked */ }
}

async function idbDelete(store: string, key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch { /* ignored */ }
}

const uid = (p: string) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export function makeDocFromOutline(project: Pick<ResearchProject, "name" | "outline">): JSONContent {
  const nodes: JSONContent[] = [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: project.name || "Untitled Study" }] },
  ];
  for (const part of project.outline) {
    nodes.push({ type: "heading", attrs: { level: part.level === 1 ? 2 : 3 }, content: [{ type: "text", text: part.title }] });
    if (part.guide) {
      nodes.push({ type: "paragraph", content: [{ type: "text", marks: [{ type: "italic" }], text: `[${part.guide}]` }] });
    } else {
      nodes.push({ type: "paragraph" });
    }
  }
  return { type: "doc", content: nodes };
}

export function createProjectRecord(opts: {
  name: string;
  studyType: StudyTypeId;
  description?: string;
  researchQuestion?: string;
  population?: string;
  exposure?: string;
  comparator?: string;
  outcome?: string;
  timeframe?: string;
  folderId?: string;
}): ResearchProject {
  const st = getStudyType(opts.studyType);
  const now = new Date().toISOString();
  const proj: ResearchProject = {
    id: uid("proj"),
    name: opts.name.trim() || "Untitled Research Project",
    description: opts.description?.trim() ?? "",
    studyType: opts.studyType,
    createdAt: now,
    updatedAt: now,
    meta: {
      title: opts.name.trim() || "Untitled Research Project",
      runningTitle: "",
      authors: "",
      affiliations: "",
      corresponding: "",
      keywords: "",
      targetJournal: "",
      wordLimit: st.defaultWordLimit,
      citationStyle: "vancouver",
      ethicsRef: "",
      funding: "",
      conflicts: "",
      researchQuestion: opts.researchQuestion?.trim() ?? "",
      population: opts.population?.trim() ?? "",
      exposure: opts.exposure?.trim() ?? "",
      comparator: opts.comparator?.trim() ?? "",
      outcome: opts.outcome?.trim() ?? "",
      timeframe: opts.timeframe?.trim() ?? "",
      objectives: "",
      methodsNotes: "",
      resultsNotes: "",
      keyFindings: "",
      folderId: opts.folderId ?? "",
    },
    outline: st.outline.map((x) => ({ ...x })),
    doc: null,
    checklistTicks: {},
    questionnaire: null,
    aiLog: [],
  };
  proj.doc = makeDocFromOutline(proj);
  return proj;
}

type CtxValue = {
  ready: boolean;
  projects: ResearchProject[];
  active: ResearchProject | null;
  assets: ProjectAsset[];
  agentLog: AgentLogEntry[];
  pendingInsert: PendingInsert | null;
  pendingCodeCell: PendingCodeCell | null;
  createProject: (opts: Parameters<typeof createProjectRecord>[0]) => ResearchProject;
  selectProject: (id: string) => void;
  updateProject: (id: string, fn: (p: ResearchProject) => ResearchProject) => void;
  deleteProject: (id: string) => void;
  exportProjectArchive: (id?: string) => string | null;
  importProjectArchive: (raw: string) => { ok: true; name: string; assets: number } | { ok: false; error: string };
  setQuestionnaire: (q: Questionnaire | null) => void;
  publishAsset: (asset: Omit<ProjectAsset, "id" | "projectId" | "createdAt">) => ProjectAsset | null;
  deleteAsset: (id: string) => void;
  sendAssetToPaper: (assetId: string, section: string, caption?: string) => void;
  consumePendingInsert: () => void;
  queueCodeCell: (lang: "python" | "r" | "sql", code: string, title?: string) => void;
  consumePendingCodeCell: () => void;
  logAgent: (agent: AgentId, action: string, detail: string, status?: AgentLogEntry["status"], studio?: StudioId) => void;
  /** Registered by App.tsx so agents can jump smoothly between studios. */
  navigateStudio: (s: StudioId) => void;
};

const ProjectCtx = createContext<CtxValue | null>(null);

export function ProjectProvider({ children, onNavigateStudio }: { children: ReactNode; onNavigateStudio: (s: StudioId) => void }) {
  const [ready, setReady] = useState(false);
  const [projects, setProjects] = useState<ResearchProject[]>([]);
  const [activeId, setActiveId] = useState<string>(() => {
    try { return localStorage.getItem(ACTIVE_KEY) ?? ""; } catch { return ""; }
  });
  const [allAssets, setAllAssets] = useState<ProjectAsset[]>([]);
  const [agentLog, setAgentLog] = useState<AgentLogEntry[]>([]);
  const [pendingInsert, setPendingInsert] = useState<PendingInsert | null>(null);
  const [pendingCodeCell, setPendingCodeCell] = useState<PendingCodeCell | null>(null);
  const saveTimers = useRef<Map<string, number>>(new Map());

  const logAgent = useCallback((agent: AgentId, action: string, detail: string, status: AgentLogEntry["status"] = "done", studio?: StudioId) => {
    setAgentLog((prev) => [{ id: uid("log"), at: new Date().toISOString(), agent, action, detail, status, studio }, ...prev].slice(0, 80));
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const [projs, ass] = await Promise.all([idbGetAll<ResearchProject>(ST_PROJECTS), idbGetAll<ProjectAsset>(ST_ASSETS)]);
      if (!live) return;
      if (projs.length) {
        projs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setProjects(projs);
        setActiveId((prev) => (prev && projs.some((x) => x.id === prev) ? prev : projs[0].id));
      } else {
        // Seed one clean starter project so users immediately have a working folder.
        const starter = createProjectRecord({ name: "My First Research Study", studyType: "cross_sectional", description: "Default workspace project folder. Rename or create a new project folder anytime." });
        setProjects([starter]);
        setActiveId(starter.id);
        void idbPut(ST_PROJECTS, starter);
      }
      setAllAssets(ass.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      setReady(true);
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (activeId) {
      try { localStorage.setItem(ACTIVE_KEY, activeId); } catch { /* blocked */ }
    }
  }, [activeId]);

  const scheduleSave = useCallback((proj: ResearchProject) => {
    const prev = saveTimers.current.get(proj.id);
    if (prev) window.clearTimeout(prev);
    const t = window.setTimeout(() => {
      void idbPut(ST_PROJECTS, proj);
      saveTimers.current.delete(proj.id);
    }, 250);
    saveTimers.current.set(proj.id, t);
  }, []);

  const createProject = useCallback((opts: Parameters<typeof createProjectRecord>[0]) => {
    const proj = createProjectRecord(opts);
    setProjects((prev) => [proj, ...prev]);
    setActiveId(proj.id);
    void idbPut(ST_PROJECTS, proj);
    logAgent("research", "Created project folder", `“${proj.name}” (${getStudyType(proj.studyType).label})`, "done", "research");
    return proj;
  }, [logAgent]);

  const selectProject = useCallback((id: string) => {
    setActiveId(id);
  }, []);

  const updateProject = useCallback((id: string, fn: (p: ResearchProject) => ResearchProject) => {
    setProjects((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...fn(item), updatedAt: new Date().toISOString() };
        scheduleSave(next);
        return next;
      }),
    );
  }, [scheduleSave]);

  const deleteProject = useCallback((id: string) => {
    setProjects((prev) => {
      const rest = prev.filter((x) => x.id !== id);
      if (activeId === id) setActiveId(rest[0]?.id ?? "");
      return rest;
    });
    void idbDelete(ST_PROJECTS, id);
  }, [activeId]);

  const active = useMemo(() => projects.find((x) => x.id === activeId) ?? projects[0] ?? null, [projects, activeId]);
  const assets = useMemo(() => (active ? allAssets.filter((a) => a.projectId === active.id) : []), [allAssets, active]);

  const setQuestionnaire = useCallback((q: Questionnaire | null) => {
    if (!active) return;
    updateProject(active.id, (p) => ({ ...p, questionnaire: q }));
    if (q) logAgent("research", "Updated questionnaire", `${q.sections.reduce((n, s) => n + s.items.length, 0)} items across ${q.sections.length} sections`, "done", "research");
  }, [active, updateProject, logAgent]);

  const publishAsset = useCallback((input: Omit<ProjectAsset, "id" | "projectId" | "createdAt">) => {
    if (!active) return null;
    const asset: ProjectAsset = { ...input, id: uid("ast"), projectId: active.id, createdAt: new Date().toISOString() };
    setAllAssets((prev) => [asset, ...prev]);
    void idbPut(ST_ASSETS, asset);
    const agent: AgentId = input.sourceStudio === "clean" ? "data" : input.sourceStudio === "code" ? "code" : input.sourceStudio === "analyse" ? "analytic" : "research";
    logAgent(agent, `Saved ${input.kind}`, asset.title, "done", input.sourceStudio);
    return asset;
  }, [active, logAgent]);

  const deleteAsset = useCallback((id: string) => {
    setAllAssets((prev) => prev.filter((a) => a.id !== id));
    void idbDelete(ST_ASSETS, id);
  }, []);

  const sendAssetToPaper = useCallback((assetId: string, section: string, caption?: string) => {
    const asset = allAssets.find((a) => a.id === assetId);
    setPendingInsert({ id: uid("ins"), assetId, section, caption, at: Date.now() });
    logAgent("analytic", "Handed off to Research Agent", `Copy “${asset?.title ?? "artifact"}” into ${section}`, "pending", "research");
    onNavigateStudio("research");
  }, [allAssets, logAgent, onNavigateStudio]);

  const consumePendingInsert = useCallback(() => setPendingInsert(null), []);

  const queueCodeCell = useCallback((lang: "python" | "r" | "sql", code: string, title?: string) => {
    setPendingCodeCell({ id: uid("code"), lang, code, title, at: Date.now() });
    logAgent("code", "Sent code cell", `${lang.toUpperCase()}${title ? ` · ${title}` : ""}`, "done", "code");
    onNavigateStudio("code");
  }, [logAgent, onNavigateStudio]);

  const consumePendingCodeCell = useCallback(() => setPendingCodeCell(null), []);

  const exportProjectArchive = useCallback((id?: string): string | null => {
    const target = projects.find((x) => x.id === (id ?? activeId)) ?? active;
    if (!target) return null;
    const projAssets = allAssets.filter((a) => a.projectId === target.id);
    return JSON.stringify({
      format: "nduvex-project-archive",
      version: 1,
      exportedAt: new Date().toISOString(),
      project: target,
      assets: projAssets,
    }, null, 2);
  }, [projects, activeId, active, allAssets]);

  const importProjectArchive = useCallback((raw: string): { ok: true; name: string; assets: number } | { ok: false; error: string } => {
    try {
      const parsed = JSON.parse(raw) as { format?: string; project?: ResearchProject; assets?: ProjectAsset[] };
      if (parsed.format !== "nduvex-project-archive" || !parsed.project || typeof parsed.project.name !== "string") {
        return { ok: false, error: "Not a valid .nduvex.json project archive." };
      }
      const newProjId = uid("proj");
      const now = new Date().toISOString();
      const proj: ResearchProject = { ...parsed.project, id: newProjId, updatedAt: now };
      const importedAssets = (Array.isArray(parsed.assets) ? parsed.assets : []).map((a) => ({
        ...a,
        id: uid("ast"),
        projectId: newProjId,
      }));
      setProjects((prev) => [proj, ...prev]);
      setActiveId(newProjId);
      void idbPut(ST_PROJECTS, proj);
      if (importedAssets.length) {
        setAllAssets((prev) => [...importedAssets, ...prev]);
        for (const a of importedAssets) void idbPut(ST_ASSETS, a);
      }
      logAgent("research", "Imported project archive", `“${proj.name}” (${importedAssets.length} asset${importedAssets.length === 1 ? "" : "s"})`, "done", "research");
      return { ok: true, name: proj.name, assets: importedAssets.length };
    } catch {
      return { ok: false, error: "Could not parse archive JSON." };
    }
  }, [logAgent]);

  const value = useMemo<CtxValue>(() => ({
    ready,
    projects,
    active,
    assets,
    agentLog,
    pendingInsert,
    pendingCodeCell,
    createProject,
    selectProject,
    updateProject,
    deleteProject,
    exportProjectArchive,
    importProjectArchive,
    setQuestionnaire,
    publishAsset,
    deleteAsset,
    sendAssetToPaper,
    consumePendingInsert,
    queueCodeCell,
    consumePendingCodeCell,
    logAgent,
    navigateStudio: onNavigateStudio,
  }), [
    ready, projects, active, assets, agentLog, pendingInsert, pendingCodeCell,
    createProject, selectProject, updateProject, deleteProject,
    exportProjectArchive, importProjectArchive, setQuestionnaire,
    publishAsset, deleteAsset, sendAssetToPaper, consumePendingInsert,
    queueCodeCell, consumePendingCodeCell, logAgent, onNavigateStudio,
  ]);

  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}

export function useProject(): CtxValue {
  const v = useContext(ProjectCtx);
  if (!v) throw new Error("useProject must be used inside ProjectProvider");
  return v;
}
