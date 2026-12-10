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
import { readFileSync, writeFileSync } from 'node:fs';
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
