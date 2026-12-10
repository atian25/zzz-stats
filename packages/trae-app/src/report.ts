/**
 * 报表数据准备：13 个响应文件 → 可直接交给 React `ZzzReport` 渲染的 report 对象。
 *
 * 两处与包里 `node/prepare.mjs` 不同，原因都是「这个宿主跑在云端、发布包不含 node_modules」：
 *
 * 1. **图标走 CDN**。0.1.0 的 `prepareReport` 只有「本地 PNG + base64」一条路，
 *    一份报表的 `icons` 会带 1~2 MB 的 data URL；这份 report 要经 MCP 工具传给页面，
 *    体积直接决定扫码后等多久。所以直接调纯计算的 `computeReport`，
 *    自己注入 CDN 解析器（`icons-cdn.mjs` 从仓库 `packages/report-ui/node/icons-cdn.mjs` 复制）。
 *    报表包发布带 `icons: 'cdn'` 的版本后，可以删掉这一段改回 `prepareReport`。
 * 2. **配置在构建期内联**成 `vendor/report-config.ts`，不在运行时读包内文件。
 */
import { computeReport, validateReport } from '@atian25/zzz-stats-report/core';
import { makeCdnIconResolver } from './vendor/icons-cdn.mjs';
// 由 `scripts/sync-assets.mjs` 生成（内容来自报表包的 assets/config/report.json）。
import { reportConfig } from './vendor/report-config.js';

export interface PreparedReport {
  report: Record<string, unknown>;
  fatal: string[];
  warnings: string[];
  notes: string[];
}

/**
 * 图标标识白名单。**拼接/使用之前**就挡：`item_id` 会成为产物里的 key，非法值一样能污染输出。
 * 与报表包 `prepare.mjs` 的同名校验保持一致。
 */
function assertIconId(dir: string, id: unknown): void {
  if (!['avatars', 'items'].includes(dir) || !/^\d{1,20}$/.test(String(id))) throw new Error('非法图标标识');
}

/** @param files 13 个响应文件 + meta.json（Map 或普通对象） */
export function prepareReport(files: unknown): PreparedReport {
  const icons = makeCdnIconResolver(files, { assertIconId });
  const { report, notes, internals } = computeReport({ files: files as never, cfg: reportConfig as never, icons });
  report.icons = icons.finish().map;
  const { warnings, fatal } = validateReport({ report, internals, cfg: reportConfig as never });
  return { report: report as unknown as Record<string, unknown>, fatal, warnings, notes };
}
