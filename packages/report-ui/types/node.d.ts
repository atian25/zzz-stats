import type { Files, Report } from './index.js';
export interface PreparedReport {
  report: Report;
  metrics: Record<string, unknown>;
  tags: unknown[];
  notes: string[];
  warnings: string[];
  fatal: string[];
  icons: { unique: number; used: number; missing: number };
  /** Present only when `iconUrls` was passed: sha1/16 → absolute PNG path for HTTP serving. */
  iconFiles?: Record<string, string>;
}
export interface PageAssets { javascript: string; css: string }
export interface PrepareOptions {
  files: Files;
  cfg?: Record<string, any>;
  /** Return a URL for a sha1/16 hash to serve icons over HTTP instead of inlining base64. */
  iconUrls?: (hash: string) => string;
  logWarn?: (message: string) => void;
}
export function prepareReport(options: PrepareOptions): PreparedReport;
export function buildPageAssets(options?: { entry?: string }): PageAssets;
export function buildLoginPage(options?: { sampleReport?: Report | null; introImage?: boolean }): string;
export function buildReport(options: PrepareOptions & { pageAssets?: PageAssets }): PreparedReport & { html: string };
