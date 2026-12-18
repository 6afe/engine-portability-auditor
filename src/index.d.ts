export type Engine = 'unity' | 'godot' | 'roblox';
export type Classification = 'auto-portable' | 'assisted' | 'manual' | 'impossible';

export interface AuditOptions { target?: Engine }

export interface Evidence {
  domain: string;
  pattern: string;
  line: number;
  snippet: string;
  classification: Exclude<Classification, 'auto-portable'>;
  note: string;
}

export interface AuditItem {
  path: string;
  category: string;
  ext: string | null;
  sizeBytes: number;
  lines: number;
  classification: Classification;
  reasons: string[];
  evidence: Evidence[];
  effortHours: number;
}

export interface Detection {
  engine: Engine | null;
  scores: Record<Engine, number>;
  evidence: { engine: Engine; points: number; why: string }[];
}

export interface AuditReport {
  tool: 'engine-portability-auditor';
  version: number;
  generatedAt: string;
  projectDir: string;
  sourceEngine: Engine | null;
  targetEngine: Engine | null;
  detection: Detection;
  summary: {
    filesScanned: number;
    itemsInventoried: number;
    byClassification: Record<Classification, number>;
    byCategory: Record<string, number>;
    apiUsageByDomain: Record<string, number>;
    autoPortablePercent: number;
    estimatedEffortHours: { low: number; likely: number; high: number };
    note: string;
  };
  risks: string[];
  items: AuditItem[];
  limitations: string[];
}

export function auditProject(dir: string, options?: AuditOptions): AuditReport;
export function detectEngine(files: { rel: string; full: string; size: number }[]): Detection;
export function classifyFile(
  file: { rel: string; full?: string; size: number },
  text: string,
  source: Engine | null,
  target: Engine | null,
): AuditItem;
export function stripComments(text: string, ext: string): string;
export function renderMarkdown(report: AuditReport): string;
export function renderTaskPlan(report: AuditReport): string;
export const ENGINES: Engine[];
export const API_PATTERNS: [string, RegExp, Exclude<Classification, 'auto-portable'>, string, Engine[]][];
