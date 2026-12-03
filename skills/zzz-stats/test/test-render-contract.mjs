#!/usr/bin/env node
/** Production React report SDK contract: Map/object equivalence and collection/report isolation. */
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, buildPageAssets, prepareReport } from '@atian25/zzz-stats-report/node';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = resolve(HERE, '..');
const REPO_DIR = resolve(SKILL_DIR, '..', '..');
const SDK_DIR = join(REPO_DIR, 'packages/sdk');
const REPORT_DIR = join(REPO_DIR, 'packages/report-ui');
let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` —— ${detail}` : ''}`); }
};
const equal = (a, b) => { try { assert.deepEqual(a, b); return true; } catch { return false; } };
const payloadOf = (html, id) => {
  const match = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  return match ? JSON.parse(match[1]) : null;
};
const stripTime = (report) => { const copy = structuredClone(report); delete copy.generatedAt; return copy; };
const pageAssets = buildPageAssets();
console.log('1. React SDK：Map/对象原始数据、report 与生产 HTML 一致');
for (const fixture of ['baseline', 'multigold']) {
  const dir = join(REPO_DIR, 'fixtures', fixture);
  const map = new Map(readdirSync(dir).filter(n => n.endsWith('.json')).map(n => [n, JSON.parse(readFileSync(join(dir, n), 'utf8'))]));
  const files = Object.fromEntries(map);
  const fromMap = buildReport({ files: map, pageAssets, logWarn() {} });
  const fromObj = buildReport({ files, pageAssets, logWarn() {} });
  ok(`${fixture} 13 files + meta 共14键`, map.size === 14);
  ok(`${fixture} 两种输入均无 fatal`, fromMap.fatal.length === 0 && fromObj.fatal.length === 0);
  // 模板只内嵌算好的 report：原始 files 的 payload 块已删（没人读，白背 40KB）
  ok(`${fixture} 不再内嵌无人读取的原始 payload`, payloadOf(fromMap.html, 'zzz-stats-payload') === null);
  ok(`${fixture} Map/对象 report 仅归一 generatedAt 后一致`, equal(stripTime(fromMap.report), stripTime(fromObj.report)));
  ok(`${fixture} HTML 只归一 generatedAt 后逐字节一致`,
    fromMap.html.replaceAll(fromMap.report.generatedAt, '<generatedAt>') === fromObj.html.replaceAll(fromObj.report.generatedAt, '<generatedAt>'));
  ok(`${fixture} 生产 payload report 与 Node prepare 一致`, equal(stripTime(payloadOf(fromMap.html, 'zzz-report-data')?.report), stripTime(prepareReport({ files, logWarn() {} }).report)));
  ok(`${fixture} 生产 React 根与bundle存在`, fromMap.html.includes('id="zzz-report-root"') && fromMap.html.includes('data-testid') && pageAssets.javascript.length > 1000);
  ok(`${fixture} 没有旧core-inline/charts引导`, !fromMap.html.includes('const R = window.__REPORT__') && !fromMap.html.includes('window.__REPORT__ = out.report'));
}
console.log('\n2. 采集 SDK 与自带资源的 React 报表包边界');
const sdk = await import('../../../packages/sdk/index.mjs');
const skill = await import('../scripts/index.mjs');
ok('采集主入口 collectData 保留', typeof sdk.collectData === 'function');
ok('采集 SDK 不导出任何报表入口', !('buildReport' in sdk) && !('prepareReport' in sdk) && !('skillAssets' in sdk));
ok('skill兼容入口直接使用新报表SDK', skill.buildReport === buildReport && skill.prepareReport === prepareReport);
const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sdkFiles = ['index.mjs', 'collect.mjs', 'login-node.mjs', 'login-browser.mjs', 'transport-node.mjs', 'qr.mjs', 'drivers.mjs', 'qr-wait.mjs'];
ok('采集层不依赖React/报表包或读取展示assets/config', sdkFiles.every(file => {
  const src = stripComments(readFileSync(join(SDK_DIR, file), 'utf8'));
  return !/from\s+['"][^'"]*(?:react|report-ui|zzz-stats-report)|readFileSync\([^)]*(assets\/|config\/report\.json)/.test(src);
}));
ok('采集目录不存在旧报表装配模块', ['build.mjs', 'core-inline.mjs', 'template-tokens.mjs'].every(file => !existsSync(join(SDK_DIR, file))));
const prepareSrc = stripComments(readFileSync(join(REPORT_DIR, 'node/prepare.mjs'), 'utf8'));
const nodeSrc = stripComments(readFileSync(join(REPORT_DIR, 'node/index.mjs'), 'utf8'));
ok('Node prepare 使用包内配置与图标', prepareSrc.includes("new URL('../assets/', import.meta.url)") && prepareSrc.includes("'config/report.json'") && prepareSrc.includes("'report/icons'"));
ok('新报表资源适配器不依赖旧skill目录或build', !/skills\/|SKILL_DIR|core-inline|template-tokens|scripts\/build/.test(prepareSrc + nodeSrc));
ok('纯core入口无Node/React依赖', ['index.mjs', 'report.mjs', 'validate.mjs'].every(file => !/node:|from\s+['"]react|import\.meta|\b(?:process|Buffer|require)\b/.test(stripComments(readFileSync(join(REPORT_DIR, 'core', file), 'utf8')))));
ok('原生React生产页面用同一个ZzzReport', /import\s*\{\s*ZzzReport\s*\}/.test(readFileSync(join(REPORT_DIR, 'src/page.jsx'), 'utf8')));
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exitCode = fail ? 1 : 0;
