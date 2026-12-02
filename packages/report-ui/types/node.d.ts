import type { Files, Report } from './index.js';
export interface PreparedReport {
  report: Report;
  metrics: Record<string, unknown>;
  tags: unknown[];
  notes: string[];
  warnings: string[];
  fatal: string[];
  icons: { unique: number; used: number; missing: number };
}
export interface PageAssets { javascript: string; css: string }
export interface PrepareOptions { files: Files; cfg?: Record<string, any>; logWarn?: (message: string) => void }
export function prepareReport(options: PrepareOptions): PreparedReport;
export function buildPageAssets(options?: { entry?: string }): PageAssets;
export function buildLoginPage(): string;
export function buildReport(options: PrepareOptions & { pageAssets?: PageAssets }): PreparedReport & { html: string };
