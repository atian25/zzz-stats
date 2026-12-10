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
 * 什么时候要重跑：升级 `@atian25/zzz-stats-report` 之后。`npm run build` 与
 * `npm run prepare:release` 都会先跑一次，正常不用手动执行。
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(new URL(import.meta.url).pathname), '..');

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

const demoReports = [];
for (const item of SAMPLE_DATASETS) {
  const { report, fatal } = prepareReport({ files: readFixture(item.dataset), icons: 'cdn' });
  if (fatal.length) throw new Error(`fixtures/${item.dataset} 校验失败：${fatal.join('；')}`);
  demoReports.push({ key: item.key, label: item.label, report });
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
