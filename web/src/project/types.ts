import type { JSONContent } from "@tiptap/core";

export type StudioId = "clean" | "analyse" | "code" | "research";
export type AgentId = "data" | "analytic" | "code" | "research";

export type StudyTypeId =
  | "cross_sectional"
  | "cohort"
  | "case_control"
  | "rct"
  | "prediction"
  | "diagnostic"
  | "systematic_review"
  | "qualitative"
  | "mixed_methods"
  | "case_report"
  | "lab_experimental"
  | "scoping_review"
  | "audit";

export type OutlinePart = {
  id: string;
  level: 1 | 2;
  title: string;
  guide: string;
  words?: number;
  required?: boolean;
};

export type QItemType = "single" | "multi" | "likert5" | "likert7" | "yes_no" | "numeric" | "text" | "long_text" | "date";

export type QItem = {
  id: string;
  code: string;
  prompt: string;
  type: QItemType;
  required: boolean;
  options?: string[];
  construct?: string;
  skipLogic?: string;
  helper?: string;
};

export type QSection = {
  id: string;
  title: string;
  description: string;
  items: QItem[];
};

export type Questionnaire = {
  title: string;
  studyType: StudyTypeId;
  consentTitle: string;
  consentBody: string;
  intro: string;
  estimatedMinutes: number;
  sections: QSection[];
  updatedAt: string;
};

export type AssetKind = "figure" | "table" | "stat_snippet" | "note";

export type ProjectAsset = {
  id: string;
  projectId: string;
  kind: AssetKind;
  title: string;
  caption: string;
  footnote?: string;
  sourceStudio: StudioId;
  targetSection?: string;
  /** Data URL (PNG/SVG) for figures so they can be embedded in TipTap and binary .docx. */
  imageDataUrl?: string;
  widthMm?: number;
  /** Structured rows for tables so they render as journal-grade three-line tables. */
  table?: { header: string[]; rows: string[][] };
  /** Plain text / Markdown fallback snippet. */
  text?: string;
  createdAt: string;
};

export type PaperMeta = {
  title: string;
  runningTitle: string;
  authors: string;
  affiliations: string;
  corresponding: string;
  keywords: string;
  targetJournal: string;
  wordLimit: number;
  citationStyle: "vancouver" | "ama" | "apa" | "harvard";
  ethicsRef: string;
  funding: string;
  conflicts: string;
  /** Structured framing (works before any data is uploaded). */
  researchQuestion: string;
  population: string;
  exposure: string;
  comparator: string;
  outcome: string;
  timeframe: string;
  objectives: string;
  methodsNotes: string;
  resultsNotes: string;
  keyFindings: string;
  folderId: string;
};

export type ResearchProject = {
  id: string;
  name: string;
  description: string;
  studyType: StudyTypeId;
  createdAt: string;
  updatedAt: string;
  meta: PaperMeta;
  outline: OutlinePart[];
  doc: JSONContent | null;
  checklistTicks: Record<string, boolean>;
  questionnaire: Questionnaire | null;
  aiLog: string[];
};

export type AgentLogEntry = {
  id: string;
  at: string;
  agent: AgentId;
  action: string;
  detail: string;
  status: "done" | "pending" | "info";
  studio?: StudioId;
};

export type PendingInsert = {
  id: string;
  assetId: string;
  section: string;
  caption?: string;
  at: number;
};

export type PendingCodeCell = {
  id: string;
  lang: "python" | "r" | "sql";
  code: string;
  title?: string;
  at: number;
};
