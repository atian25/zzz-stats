/**
 * 报表数据准备：13 个响应文件 → 可直接交给 React `ZzzReport` 渲染的 report 对象。
 *
 * 两处与包里 `node/prepare.mjs` 不同，原因都是「这个宿主跑在云端、发布包不含 node_modules」：
 *
 * 1. **图标走本站点的同源路由**（`/icons/<dir>/<id>.png`，见 `vendor/icons-local.mjs`）。
 *    宿主给 MCP App 页面的 CSP 只放行 `'self' data: blob: <站点 origin>`，
 *    米哈游 CDN 会被整批拦成破图；声明 `ui.csp.resourceDomains` 加白名单又会被判
 *    `policy_denied`（应用直接打不开）。所以 report 里只放同源路径，
 *    二进制由构建期内联的 `vendor/icon-bytes.ts` + `server/main.ts` 的 routes 提供。
 * 2. **配置在构建期内联**成 `vendor/report-config.ts`，不在运行时读包内文件。
 */
import { computeReport, validateReport } from '@atian25/zzz-stats-report/core';
import { makeLocalIconResolver } from './vendor/icons-local.mjs';
// 由 `scripts/sync-assets.mjs` 生成（内容来自报表包的 assets/config/report.json）。
import { reportConfig } from './vendor/report-config.js';
// 同上：图标 PNG 的 base64（`/icons/<dir>/<id>.png` 由 server/main.ts 的 routes 出）。
import { iconBytes } from './vendor/icon-bytes.js';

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
  const icons = makeLocalIconResolver(files, {
    assertIconId,
    // 构建期内联的表就是唯一事实来源：表里没有的 key 直接当缺图，不生成悬空 URL。
    hasIcon: (dir, id) => Object.prototype.hasOwnProperty.call(iconBytes, `${dir}/${id}`),
  });
  const { report, notes, internals } = computeReport({ files: files as never, cfg: reportConfig as never, icons });
  report.icons = icons.finish().map;
  const { warnings, fatal } = validateReport({ report, internals, cfg: reportConfig as never });
  return { report: report as unknown as Record<string, unknown>, fatal, warnings, notes };
}
