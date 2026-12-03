#!/usr/bin/env node
/**
 * Production React HTML end-to-end verification. Browser payload report must
 * equal independently prepared Node data in every field (only generatedAt is
 * normalized), raw 13 API files + meta must remain untouched, React renders
 * actual nonzero SVG dimensions, and console/runtime errors must remain zero.
 * Run after building fixtures through @atian25/zzz-stats-report/node.
 */
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, chromeArgs } from '../../../packages/sdk/drivers.mjs';
import { wantsHelp, printHelp } from '../scripts/cli-help.mjs';
import { prepareReport } from '@atian25/zzz-stats-report/node';
const PAYLOAD_ID = 'zzz-stats-payload';
const REPORT_DATA_ID = 'zzz-report-data';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = resolve(HERE, '..');
const REPO_DIR = resolve(SKILL_DIR, '..', '..');

if (wantsHelp()) {
  printHelp('test-report-browser', {
    summary: '用真实浏览器验收React产物：payload report 与 Node prepare 逐字段相同',
    options: [
      { flag: '--data <dir>', desc: '数据集目录，如 fixtures/baseline（用来独立跑一遍 Node 口径）' },
      { flag: '--report <file>', desc: '要验收的产物，如 output/绳匠A/report.html' },
      { flag: '--base <url>', desc: '可选。走静态服务打开产物，如 http://127.0.0.1:8899；默认 file://' },
      { flag: '--help, -h', desc: '打印本帮助后退出' },
    ],
    notes: [
      '需要 chrome（用 skill 自带的 drivers.mjs 找）。不需要起服务：默认 file:// 直接打开。',
      '不传参数时按 fixtures/baseline + output/绳匠A/report.html 跑，方便本地回归。',
    ],
  });
}

const args = process.argv.slice(2);
const argOf = (n, d) => {
  const eq = args.find((a) => a.startsWith(`--${n}=`));
  if (eq) return eq.slice(n.length + 3) || d;
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const DATA_DIR = resolve(argOf('data', join(REPO_DIR, 'fixtures/baseline')));
const REPORT_HTML = resolve(argOf('report', join(REPO_DIR, 'output/绳匠A/report.html')));
const BASE = argOf('base', null);

let pass = 0;
let fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; console.log(`  ✗ ${name}${detail ? ` —— ${detail}` : ''}`); }
};

console.log(`数据集 ${DATA_DIR}`);
console.log(`产物   ${REPORT_HTML}`);
console.log('');

// ---------------------------------------------------------------- D. 产物静态自检

console.log('D. 产物内容（不用浏览器，先静态查一遍）');
const html = readFileSync(REPORT_HTML, 'utf8');

/*
 * 占位符残留是**最贵的坑**：模板换了占位符、构建脚本没跟着换，产物里会留着字面量
 * `/*__XXX__*\/`、`window.__REPORT__` 一次都没赋值 —— 页面全白，而构建日志照样打印
 * 「报表 → xxx，2.15 MB，成功」。这真实发生过一次。
 */
const leftover = html.match(/\/\*__[A-Z0-9_]+__\*\//g);
ok('0 处 /*__ 占位符残留', leftover === null, leftover ? [...new Set(leftover)].join(' ') : '');

const SCRIPT_MODULE = /<script[^>]*\btype\s*=\s*["']module["']/i;
ok('没有 type="module" 脚本（会把执行变成异步）', !SCRIPT_MODULE.test(html));
ok('没有 await import（同上）', !html.includes('await import'));
ok('没有动态 import(', !/\bimport\s*\(/.test(html));

// React data must precede the bundled production entry, not the legacy core/charts chain.
const atReport = html.indexOf(`id="${REPORT_DATA_ID}"`);
const atBundle = html.indexOf('<script>', atReport);
ok('report数据与React bundle都在', atReport >= 0 && atBundle >= 0);
ok('数据先于React生产入口', atReport < atBundle);
// 模板只保留一份数据：内嵌原始 files 的 payload 块没人读，已删（多背 40KB）
ok('不再内嵌无人读取的原始 payload 块', !html.includes(`id="${PAYLOAD_ID}"`));
ok('没有旧charts.js引导链', !html.includes('const R = window.__REPORT__') && !html.includes('window.__REPORT__ = out.report'));
ok('生产React根存在', html.includes('id="zzz-report-root"'));

const reportMatch = html.match(new RegExp(`<script type="application/json" id="${REPORT_DATA_ID}">([\\s\\S]*?)</script>`));
ok('取到内嵌的 report 数据', Boolean(reportMatch));
let embedded = null;
try { embedded = reportMatch ? JSON.parse(reportMatch[1]) : null; } catch { /* 下面断言会红 */ }
ok('内嵌 report JSON 可解析', embedded !== null);

/*
 * 独立跑一遍 Node 口径：用磁盘上的 fixtures（不是产物里的那份 JSON）。
 * 这样原始 JSON 保真与生产 payload report 的口径正确是两条独立证据链。
 */
const CFG = JSON.parse(readFileSync(join(REPO_DIR, 'packages/report-ui/assets/config/report.json'), 'utf8'));
const diskFiles = {};
for (const name of ['index.json', 'meta.json']) {
  try { diskFiles[name] = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')); } catch { /* meta 可选 */ }
}
for (const ch of CFG.channels) {
  for (const prefix of ['cur_pool_stat', 'hist_pool_stat']) {
    const name = `${prefix}_${ch.id}.json`;
    try { diskFiles[name] = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')); } catch { /* 该频道无记录 */ }
  }
}
const sortedKeys = (o) => JSON.stringify(Object.keys(o).sort());
ok('磁盘数据集是13响应+meta共14文件', Object.keys(diskFiles).length === 14);
void sortedKeys;
/*
 * 模板不再内嵌原始 13 文件，所以「原始 JSON 逐键保真」这条证据链改由
 * 下面的 Node prepare 独立比对承担；这里只就近确认账号信息确实来自磁盘 meta，
 * 避免产物里出现一份和数据集无关的 report。
 */
if (embedded?.report) {
  const meta = JSON.parse(JSON.stringify(embedded.report.meta ?? {}));
  const diskMeta = diskFiles['meta.json'] ?? {};
  const body = diskMeta.data ?? diskMeta;
  ok('产物 report 的昵称来自磁盘 meta',
    !body.nickname || meta.nickname === body.nickname,
    `产物=${JSON.stringify(meta.nickname)} 磁盘=${JSON.stringify(body.nickname)}`);
  ok('产物 report 的 UID 来自磁盘 meta',
    !body.uid || String(meta.uid) === String(body.uid),
    `产物=${JSON.stringify(meta.uid)} 磁盘=${JSON.stringify(body.uid)}`);
}

// ---------------------------------------------------------------- 启动 chrome

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = findChrome();
if (!chromePath) {
  console.error('');
  console.error('找不到 chrome，无法做浏览器验收。');
  console.error('  装在常见位置即可（drivers.mjs 的 CHROME_CANDIDATES），或用 ZZZ_CHROME_ARGS 指定启动参数。');
  process.exit(2);
}

const profileRoot = join(REPO_DIR, 'output');
mkdirSync(profileRoot, { recursive: true });
const profile = mkdtempSync(join(profileRoot, '.report-test-'));
const port = 30900 + Math.floor(Math.random() * 90);
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
  '--window-size=1600,1000', ...chromeArgs(), 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
let wsUrl;
for (let i = 0; i < 240; i += 1) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`);
    if (r.ok) { wsUrl = (await r.json()).webSocketDebuggerUrl; break; }
  } catch { /* 还没起来 */ }
  await sleep(150);
}
if (!wsUrl) {
  console.error('chrome 没起来，验收中止（不是用例失败，是环境没起来）');
  throw new Error('Chrome 启动超时');
}

ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let SID = null;
let nid = 10;
const pend = new Map();
const rpc = (m, p = {}) => new Promise((res, rej) => {
  const id = nid++;
  pend.set(id, { res, rej });
  const msg = { id, method: m, params: p };
  if (SID) msg.sessionId = SID;
  ws.send(JSON.stringify(msg));
});
const consoleErrors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(`EXCEPTION: ${m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text}`);
  }
  if (m.id && pend.has(m.id)) {
    const p = pend.get(m.id); pend.delete(m.id);
    if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
  }
});
const tg = await rpc('Target.getTargets');
SID = (await rpc('Target.attachToTarget', {
  targetId: tg.targetInfos.find((x) => x.type === 'page').targetId, flatten: true,
})).sessionId;
const ev = async (x) => {
  const r = await rpc('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
await rpc('Runtime.enable');
await rpc('Page.enable');
await rpc('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const COUNTS = `JSON.stringify((()=>{
  const q = (s)=>document.querySelectorAll(s).length;
  const box = (s)=>{const n=document.querySelector(s);if(!n)return null;
    const r=n.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};};
  return { kpi:q('[data-testid="kpi"] .kpi'), tags:q('[data-testid="tags"] .tag'), chartTabs:q('[data-testid="chart-tabs"] .chart-tab'),
           detailTabs:q('[data-testid="detail-tabs"] .detail-tab'), detailRows:q('[data-testid="detail-list"] .detail-row'),
           charRows:q('[data-testid="detail-chars"] .detail-char'), chartSvg:q('[data-testid="chart"] svg'),
           chartBox: box('[data-testid="chart"]'), chartSvgBox: box('[data-testid="chart"] svg'),
           docH: document.documentElement.scrollHeight };
})())`;

/*
 * 打开产物。默认 file:// —— 产物是单文件（图标 base64 内嵌、ECharts 内联），
 * 没有任何相对资源要取，所以不需要静态服务。`--base` 只是给「必须走 http」的场合留的口子。
 */
const url = BASE
  ? `${BASE.replace(/\/$/, '')}/output/${encodeURIComponent(basename(dirname(REPORT_HTML)))}/report.html`
  : `file://${REPORT_HTML}`;
await rpc('Page.navigate', { url });
/*
 * React commit 与 ECharts布局首帧预算；生产bundle自包含，无网络加载补偿。
 */
await sleep(2500);

// ---------------------------------------------------------------- A. 等价性

console.log('');
console.log('A. 等价性（浏览器payload report vs Node prepare）');

const ready = await ev(`document.readyState`);
ok('页面已加载完（readyState=complete）', ready === 'complete', String(ready));
ok('React报表实例已挂载', await ev(`!!document.querySelector('[data-testid="zzz-report"]')`));
ok('window.__REPORT__ 已就绪', await ev('!!window.__REPORT__'));

const browserReport = JSON.parse(await ev(`JSON.stringify(JSON.parse(document.getElementById('${REPORT_DATA_ID}').textContent).report)`));
ok('React生产入口暴露的是同一份payload report', await ev(`JSON.stringify(window.__REPORT__) === JSON.stringify(JSON.parse(document.getElementById('${REPORT_DATA_ID}').textContent).report)`));

// Independent filesystem input to the new Node API: never reuse HTML report or icons.
/*
 * 与**磁盘上那份产物**用同一种图标模式比 —— 比的命题是「浏览器现算 == Node 算」，
 * 两边模式不同就失去意义（cdn 的 key 是 `dir/id`、inline 是 sha1，形状都不一样）。
 * 产物默认是 cdn（见 build-report.mjs），所以这里也用 cdn；
 * 如果被测产物是用 --inline-icons 出的，跑的时候加 --icons inline 对齐。
 */
const ICON_MODE = argOf('icons', 'cdn');
const prepared = prepareReport({ files: diskFiles, icons: ICON_MODE, logWarn() {} });
const nodeReport = prepared.report;
ok('Node prepare 无 fatal', prepared.fatal.length === 0, prepared.fatal.join('; '));

function deepDiff(x, y, path, out) {
  if (x === y) return;
  const tx = Object.prototype.toString.call(x);
  const ty = Object.prototype.toString.call(y);
  if (tx !== ty) { out.push(`${path}: 类型 ${tx} vs ${ty}`); return; }
  if (tx === '[object Array]') {
    if (x.length !== y.length) { out.push(`${path}: 长度 ${x.length} vs ${y.length}`); return; }
    for (let i = 0; i < x.length; i += 1) deepDiff(x[i], y[i], `${path}[${i}]`, out);
    return;
  }
  if (tx === '[object Object]') {
    const kx = Object.keys(x);
    const ky = Object.keys(y);
    const onlyX = kx.filter((k) => !(k in y));
    const onlyY = ky.filter((k) => !(k in x));
    if (onlyX.length) out.push(`${path}: 只在浏览器 ${onlyX.slice(0, 5).join(',')}`);
    if (onlyY.length) out.push(`${path}: 只在 Node ${onlyY.slice(0, 5).join(',')}`);
    for (const k of kx) if (k in y) deepDiff(x[k], y[k], `${path}.${k}`, out);
    return;
  }
  /*
   * 截断长值：report 里有整段 tip（几十行中文），原样打出来会把终端和前 30 条 diff
   * 一起淹没 —— 实测过一次，输出被一条 tip 撑到几万字符，真正的结论反而看不见了。
   */
  const brief = (v) => {
    const t = JSON.stringify(v);
    return t != null && t.length > 80 ? `${t.slice(0, 77)}...` : t;
  };
  out.push(`${path}: ${brief(x)} vs ${brief(y)}`);
}

const diffsNormalized = [];
{
  // 两侧都删掉 generatedAt 再比：一个是构建时刻，一个是本次运行
  const strip = (r) => { const c = JSON.parse(JSON.stringify(r)); delete c.generatedAt; return c; };
  deepDiff(strip(browserReport), strip(nodeReport), '', diffsNormalized);
}
ok('归一化 generatedAt 后逐字段相同', diffsNormalized.length === 0,
  diffsNormalized.slice(0, 3).join('；'));

/*
 * 图标两端必须**完全相同**（这一版比上一版更强：上一版允许浏览器用相对路径，
 * 现在两端是同一套 sha1 + 同一份 base64 内嵌）。
 */
ok('icons 键集完全一致（浏览器 vs Node）', sortedKeys(browserReport?.icons ?? {}) === sortedKeys(nodeReport?.icons ?? {}),
  `浏览器 ${Object.keys(browserReport?.icons ?? {}).length} / Node ${Object.keys(nodeReport?.icons ?? {}).length}`);
ok('icons 的值也完全一致', JSON.stringify(browserReport?.icons ?? {}) === JSON.stringify(nodeReport?.icons ?? {}));
/*
 * 值的**形态**取决于图标模式，不能写死 dataURL：
 *   cdn    → 每一条都是 https 外链
 *   inline → 每一条都是 data:image/png;base64,
 * 两种都不许出现「既不是外链也不是 base64」的东西（那意味着取到了坏值）。
 */
const iconValues = Object.entries(browserReport?.icons ?? {});
const ICON_RE = ICON_MODE === 'inline'
  ? /^data:image\/png;base64,/
  : /^https:\/\//;
const badIcon = iconValues.filter(([, v]) => typeof v !== 'string' || !ICON_RE.test(v));
ok(`每个 icon 值都是 ${ICON_MODE === 'inline' ? '内嵌 dataURL' : 'CDN 外链'}`, badIcon.length === 0,
  badIcon.slice(0, 3).map(([k]) => k).join(','));

const generatedAt = browserReport?.generatedAt;
ok('generatedAt 是个 ISO 时间戳', typeof generatedAt === 'string' && !Number.isNaN(Date.parse(generatedAt)), String(generatedAt));

// ---------------------------------------------------------------- B. 渲染

console.log('');
console.log('B. 渲染');
const state = JSON.parse(await ev(COUNTS));
console.log(`渲染实测：${JSON.stringify(state)}`);
if (nodeReport.dataIntegrity.complete && !nodeReport.dataIntegrity.message) {
for (const [k, v] of Object.entries(state)) {
  if (k === 'docH' || k === 'chartBox' || k === 'chartSvgBox') continue;
  ok(`${k} 非空（${v}）`, v > 0);
}
ok('[data-testid="chart"] 容器有实际尺寸（不是 0×0）',
  (state.chartBox?.w ?? 0) > 600 && (state.chartBox?.h ?? 0) > 200, JSON.stringify(state.chartBox));
ok('[data-testid="chart"] svg 已铺满容器（不是 0×0 空画布）',
  (state.chartSvgBox?.w ?? 0) > 600 && (state.chartSvgBox?.h ?? 0) > 200, JSON.stringify(state.chartSvgBox));
ok('主图 svg 与容器尺寸一致',
  state.chartSvgBox?.w === state.chartBox?.w && state.chartSvgBox?.h === state.chartBox?.h,
  `${JSON.stringify(state.chartSvgBox)} vs ${JSON.stringify(state.chartBox)}`);

/*
 * 详情两栏必须都有行。KPI 有数字但详情空白，是「口径算出来了、渲染挂了一半」的典型症状，
 * 光看 KPI 完全发现不了。
 */
ok('抽卡详情左栏有行', state.detailRows > 0);
ok('UP 池汇总右栏有行', state.charRows > 0);
} else {
  const h1 = await ev("document.querySelector('[data-testid=\"h1\"]').textContent");
  ok('空数据/缺数据时标题明确告知无法判定', h1 === nodeReport.dataIntegrity.message, h1);
  console.log(`h1=${h1}`);
  ok('不判称号或欧非标签', browserReport.title === null && browserReport.tags.length === 0);
  ok('残缺序列不画主图', state.chartSvg === 0);
  ok('仍渲染五格 KPI', state.kpi === 5);
  ok('每 UP 角色与不歪率显示破折号', await ev("Array.from(document.querySelectorAll('[data-testid=\"kpi\"] .v')).slice(0,2).every(x => x.textContent.startsWith('—'))"));
  ok('右栏不判欧非标记', browserReport.charSummary.every(c => c.luck === null));
  console.log(`缺数据渲染：${JSON.stringify(state)}`);
}

// ---------------------------------------------------------------- C. console

console.log('');
console.log('C. console');
ok('0 个 error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

console.log('');
console.log(fail === 0 ? `结果：通过 ${pass} / 失败 0` : `结果：通过 ${pass} / 失败 ${fail}`);
process.exitCode = fail === 0 ? 0 : 1;
} finally {
  ws?.close();
  if (chrome.exitCode === null && chrome.signalCode === null) {
    await new Promise(res => {
      chrome.once('exit', res);
      chrome.kill('SIGTERM');
      const timer = setTimeout(() => chrome.kill('SIGKILL'), 2000);
      timer.unref();
      chrome.once('exit', () => clearTimeout(timer));
    });
  }
  if (dirname(profile) !== profileRoot || !profile.startsWith(join(profileRoot, '.report-test-')) || realpathSync(profile) !== profile) {
    throw new Error(`拒绝清理非本次 profile：${profile}`);
  }
  console.log(`清理已核对的 profile：${profile}`);
  rmSync(profile, { recursive: true });
}
