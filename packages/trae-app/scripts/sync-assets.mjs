#!/usr/bin/env node
/**
 * 把报表包的静态资产同步成「可被打包进 JS」的形式。
 *
 * 为什么需要它：发布包只包含打包后的 `runtime/`，**不含 node_modules**。
 * 所以任何运行时的 `require.resolve('@atian25/zzz-stats-report/...')` 在云端都会
 * `MODULE_NOT_FOUND`（实测过，构建任务因此反复重启后失败）。资产必须在构建期就变成代码：
 *
 *   - `styles.css` → `web/report.css.txt`，页面用 `<style>` 注入
 *     （构建器用 esbuild 默认配置打 `web/main.ts`，`import 'x.css'` 的产物不会被 HTML 引用）
 *   - `assets/config/report.json` → `src/vendor/report-config.ts`
 *
 * 什么时候要重跑：改过 `report-ui` 之后。`npm run build` 与
 * `npm run prepare:release` 都会先跑一次，正常不用手动执行。
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(new URL(import.meta.url).pathname), '..');

/*
 * trae-app 直接吃仓库里的 `packages/report-ui`（依赖写成 `file:../report-ui`），
 * 不再走 npm 注册表：改完报表包**不用等 npm 传播**，下一次构建就是最新的。
 * 代价是要先把它自己的 `dist/index.js` / `dist/index.css` 打出来——否则下面读到的是
 * 上一次的产物（`npm install` 的 `prepare` 只在装依赖时跑）。
 */
const reportRoot = join(root, '..', 'report-ui');
if (existsSync(join(reportRoot, 'node', 'build-package.mjs'))) {
  execFileSync(process.execPath, [join(reportRoot, 'node', 'build-package.mjs')], { cwd: reportRoot, stdio: 'inherit' });
}

/*
 * 但 **不能留 npm 的 `file:` 符号链接**：esbuild 沿真实路径解析依赖，
 * `react` 会落到 `packages/report-ui/node_modules/react`（pnpm 装的那份），
 * 和 app 自己那份成为两个 React 实例——页面一渲染就
 * `Cannot read properties of null (reading 'useState')`，整页黑屏（V39 线上踩过一次）。
 *
 * 所以把构建好的包**复制**成独立目录：里面没有 node_modules，`react` 只能在本 app
 * 的 node_modules 里找到，全局一份。`npm install` 重建链接也没关系，构建会再覆盖。
 */
const vendorPath = join(root, 'node_modules', '@atian25', 'zzz-stats-report');
const skip = (src) => !/[\\/](node_modules|test|examples)([\\/]|$)/.test(src);
rmSync(vendorPath, { recursive: true, force: true });
cpSync(reportRoot, vendorPath, { recursive: true, filter: skip });
console.log(`vendored report-ui → node_modules/@atian25/zzz-stats-report`);

const css = readFileSync(require.resolve('@atian25/zzz-stats-report/styles.css'), 'utf8');
writeFileSync(join(root, 'web', 'report.css.txt'), css, 'utf8');
console.log(`synced css ${css.length} bytes → web/report.css.txt`);

const cfg = JSON.parse(readFileSync(require.resolve('@atian25/zzz-stats-report/config'), 'utf8'));
const header = [
  '/**',
  ' * 自动生成，别手改：`node scripts/sync-assets.mjs`。',
  ' * 来源：`@atian25/zzz-stats-report` 的 `assets/config/report.json`。',
  ' * 内联理由见脚本注释：发布包不含 node_modules，运行时解析这个子路径必然失败。',
  ' */',
  '',
].join('\n');
const body = `export const reportConfig: Record<string, unknown> = ${JSON.stringify(cfg, null, 2)};\n`;
writeFileSync(join(root, 'src', 'vendor', 'report-config.ts'), header + body, 'utf8');
console.log(`synced config → src/vendor/report-config.ts`);

/*
 * 首屏示例档案与代理人：把仓库里的 `fixtures/`（脱敏，synthetic）和包内立绘
 * 在**构建期**算成页面可用的数据。
 *
 * 为什么在构建期：云端发布包只有 `runtime/`，既读不到 `fixtures/` 也读不到包的
 * `assets/intro/`。而首屏必须和本地一致 —— 本地那两张示例是 `ZzzReport` 真组件
 * 渲染的 report 对象，不是截图。
 *
 * 立绘用 data URL 内联（24 张 jpg 合计约 200KB）：页面没有静态路由可以挂它们。
 */
const { prepareReport } = await import(require.resolve('@atian25/zzz-stats-report/node'));

/** 与本地服务 `packages/server/serve.mjs` 的 SAMPLE_DATASETS 保持一致。 */
const SAMPLE_DATASETS = [
  { key: 'a', label: '欧皇档案', dataset: 'baseline' },
  { key: 'b', label: '非酋档案', dataset: 'multigold' },
];

function readFixture(dataset) {
  const dir = join(root, '..', '..', 'fixtures', dataset);
  const files = {};
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.json')) files[name] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  }
  if (files['meta.json']?.synthetic !== true) throw new Error(`fixtures/${dataset} 不是脱敏数据，拒绝把它带进 App`);
  return files;
}

/*
 * 图标 PNG → 构建期内联的 base64 表（`src/vendor/icon-bytes.ts`）。
 *
 * 发布包只有 `runtime/`，既没有 node_modules 也读不到报表包的 `assets/report/icons`，
 * 所以图标只能在构建期变成代码，再由 `server/main.ts` 的 `/icons/<dir>/<id>.png` 路由吐出。
 */
const iconsDir = join(root, '..', 'report-ui', 'assets', 'report', 'icons');
const iconFiles = {};
for (const dir of ['avatars', 'items']) {
  for (const name of readdirSync(join(iconsDir, dir))) {
    const id = name.replace(/\.png$/, '');
    // 与 `assertIconId` 同一条白名单：id 必须是纯数字，否则不进产物。
    if (!name.endsWith('.png') || !/^\d{1,20}$/.test(id)) continue;
    iconFiles[`${dir}/${id}`] = readFileSync(join(iconsDir, dir, name)).toString('base64');
  }
}
writeFileSync(join(root, 'src', 'vendor', 'icon-bytes.ts'), [
  '/**',
  ' * 自动生成，别手改：`node scripts/sync-assets.mjs`。',
  ' * 来源：`packages/report-ui/assets/report/icons/{avatars,items}/*.png`（base64）。',
  ' * 内联理由：发布包不含 node_modules，运行时读不到报表包的 assets。',
  ' */',
  '',
  `export const iconBytes: Record<string, string> = ${JSON.stringify(iconFiles)};`,
  '',
].join('\n'), 'utf8');
console.log(`synced icons → src/vendor/icon-bytes.ts (${Object.keys(iconFiles).length} png)`);

const demoReports = [];
for (const item of SAMPLE_DATASETS) {
  const { report, fatal } = prepareReport({ files: readFixture(item.dataset), icons: 'cdn' });
  if (fatal.length) throw new Error(`fixtures/${item.dataset} 校验失败：${fatal.join('；')}`);
  demoReports.push({ key: item.key, label: item.label, report: withLocalIcons(report) });
}

/**
 * 把 report 里的图标值换成本站点的同源路由。
 *
 * 宿主的 CSP 只放行 `'self' data: blob: <站点 origin>`，米哈游 CDN 会整批被拦成破图，
 * 而声明 `ui.csp.resourceDomains` 又会被判 `policy_denied`（应用直接打不开）。
 * 路由实现在 `server/main.ts`，二进制来自下面生成的 `icon-bytes.ts`。
 */
function withLocalIcons(report) {
  const icons = {};
  for (const key of Object.keys(report.icons ?? {})) {
    if (iconFiles[key]) icons[key] = `/icons/${key}.png`;
  }
  return { ...report, icons };
}

const introDir = join(root, '..', 'report-ui', 'assets', 'intro');
const agentPool = JSON.parse(readFileSync(join(introDir, 'agents.json'), 'utf8')).agents.map((agent) => ({
  name: agent.name,
  greeting: agent.greeting,
  lines: agent.lines,
  /* 扫码态的邀请文案：不带上它，App 里扫码时只能退到通用邀请。 */
  invite: agent.invite,
  theme: agent.theme,
  icon: `data:image/jpeg;base64,${readFileSync(join(introDir, agent.icon)).toString('base64')}`,
}));

const demoHeader = [
  '/**',
  ' * 自动生成，别手改：`node scripts/sync-assets.mjs`。',
  ' * 来源：`fixtures/{baseline,multigold}`（脱敏 synthetic）+ 包的 `assets/intro/agents`。',
  ' */',
  '',
].join('\n');
writeFileSync(join(root, 'web', 'demo.ts'), `${demoHeader}export const demoReports: Array<{ key: string; label: string; report: Record<string, unknown> }> = ${JSON.stringify(demoReports)};\n\nexport const agentPool: Array<{ name: string; greeting: string; lines: string[]; icon: string; theme?: string; invite?: { greeting: string; line: string } }> = ${JSON.stringify(agentPool)};\n`, 'utf8');
console.log(`synced demo → web/demo.ts (${demoReports.length} reports, ${agentPool.length} agents)`);
