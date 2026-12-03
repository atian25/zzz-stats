/**
 * ZZZ report computation and validation. Pure: no React, no Node APIs, no file system.
 * Callers supply `files` (the 13 API responses plus optional meta.json) and `cfg`.
 */
import type { Files, Report } from './index.js';

export interface ComputeOptions {
  files: Files;
  cfg: Record<string, any>;
  /** Optional icon key resolver: `encode(dir, id)` and `resolveId(id)` returning stable keys. */
  icons?: { encode?: (dir: string, id: string) => string | null; resolveId?: (id: string) => string | null };
  generatedAt?: string;
}
export interface Internals {
  metrics: Record<string, unknown>;
  tags: unknown[];
  [key: string]: unknown;
}
export function computeReport(options: ComputeOptions): { report: Report; notes: string[]; internals: Internals };
export function validateReport(options: {
  report: Report;
  internals: Internals;
  cfg?: Record<string, any>;
}): { warnings: string[]; fatal: string[] };
