import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { prepareReport } from './prepare.mjs';

export { prepareReport, ICONS_DIR } from './prepare.mjs';
export { computeReport, validateReport } from '../core/index.mjs';

const packageDir = fileURLToPath(new URL('../', import.meta.url));
const escapeJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

/**
 * esbuild 只在真正生成页面时才加载。
 *
 * 它带平台原生二进制，加载成本不低；而 `prepareReport` 是纯数据入口，
 * 宿主可能只用它算 report 再自己渲染。把它提到顶层 import 会让那种用法
 * 在 esbuild 缺失或平台二进制不匹配时直接 ERR_MODULE_NOT_FOUND。
 */
const lazyRequire = createRequire(import.meta.url);
const loadEsbuild = () => {
  try {
    return lazyRequire('esbuild');
  } catch (error) {
    throw new Error(
      '生成 HTML 需要 esbuild（报表包依赖之一）。如果安装时跳过了可选依赖或平台二进制不匹配，' +
      '请在宿主项目里执行 `npm install esbuild` 后重试；只做数据计算的话改用 prepareReport。',
      { cause: error },
    );
  }
};

/** Bundle the same React component used by plugins. No CDN, eval or legacy DOM renderer. */
export function buildPageAssets({ entry = 'src/page.jsx' } = {}) {
  const { buildSync } = loadEsbuild();
  const built = buildSync({
    absWorkingDir: packageDir,
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    outfile: 'page.js',
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'inline',
  });
  return {
    javascript: built.outputFiles.find(file => file.path.endsWith('.js')).text,
    css: built.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '',
  };
}

/**
 * 入口示意图：`assets/intro/sample.jpg` 的 data URL。读一次就缓存 —— 它是发布资产，
 * 不随账号或配置变化。缺失时返回 null，首页退回纯文字说明而不是坏图。
 */

/**
 * 代理人配置：读 `assets/intro/agents.json`，把 icon 相对路径拼成静态 URL。
 * 只给文案与地址，不给图片字节 —— 图由宿主的静态路由提供。
 */
let agentConfigCache;
function readAgentConfig(base) {
  if (agentConfigCache === undefined) {
    try {
      agentConfigCache = JSON.parse(readFileSync(new URL('../assets/intro/agents.json', import.meta.url), 'utf8')).agents ?? [];
    } catch {
      agentConfigCache = [];
    }
  }
  return agentConfigCache.map(a => ({ ...a, icon: base + a.icon.replace(/^agents\//, '') }));
}

/** 代理人头像目录（宿主可直接把它挂到静态路由上）。 */
export const AGENTS_DIR = fileURLToPath(new URL('../assets/intro/agents/', import.meta.url));

/** Landing 用的其他图片（预览截图）所在目录。 */
export const INTRO_DIR = fileURLToPath(new URL('../assets/intro/', import.meta.url));

export function buildLoginPage({ sampleReport = null, demoImages = null, introImage = true, introBase = '/assets/intro/', agentBase = '/assets/intro/agents/' } = {}) {
  const assets = buildPageAssets({ entry: 'src/login-page.jsx' });
  const sample = sampleReport ? `<script type="application/json" id="zzz-sample-report">${escapeJson({ report: sampleReport })}</script>` : '';
  /*
   * 入口示意图：包内自带的一张缩略图（README 预览图的顶部），base64 内嵌。
   * 这样首页仍是自包含的单个 HTML —— 不需要额外静态路由，也不会外链。
   * 图不存在时静默省略，页面退回纯文字说明。
   */
  /*
   * 示例档案：优先用宿主给的两份真实 report（前端用同一套 ZzzReport 渲染，图表可交互）；
   * 宿主没给就退回包内自带的截图 —— 截图只是「有总比没有好」的降级，不是主路径。
   */
  const fallbackShots = introImage
    ? [{ key: 'a', label: '欧皇档案', src: `${introBase}sample.jpg` }, { key: 'b', label: '非酋档案', src: `${introBase}sample-b.jpg` }]
    : [];
  const demos = Array.isArray(demoImages) && demoImages.length ? demoImages : fallbackShots;
  const introScript = demos.length ? `<script type="application/json" id="zzz-demo-images">${escapeJson(demos)}</script>` : '';
  /*
   * 代理人只内嵌**文案配置**，头像走静态 URL（`agentBase` + 文件名）。
   * 24 张图 base64 内嵌会给首页凭空加 200KB+，而 HTTP 宿主本来就能服务这些文件。
   */
  const agents = readAgentConfig(agentBase);
  const agentScript = agents.length ? `<script type="application/json" id="zzz-agents">${escapeJson(agents)}</script>` : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>绝区零 · 扫码采集</title><style>html,body{margin:0;background:#16161a}${assets.css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="zzz-login-root"></div>${introScript}${agentScript}${sample}<script>${assets.javascript.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}

/**
 * 出单文件 HTML。
 *
 * `icons` 默认 `'cdn'`（直接用数据里的 URL，HTML 少 ~1 MB）。
 * 要「把这份 HTML 单独发出去」时传 `icons: 'inline'`，图标才 base64 内嵌 ——
 * 那是显式动作（导出/分享），不是默认，因为内联只对「收件人离线」有意义。
 */
export function buildReport({ files, cfg, logWarn, pageAssets, icons } = {}) {
  const result = prepareReport({ files, cfg, logWarn, icons });
  if (result.fatal.length) return { ...result, html: '' };
  const assets = pageAssets ?? buildPageAssets();
  const title = `${result.report.meta.nickname || '绝区零'} · 调频统计`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>html,body{margin:0;background:#16161a}${assets.css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="zzz-report-root"></div><script type="application/json" id="zzz-report-data">${escapeJson({ report: result.report })}</script><script>${assets.javascript.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  return { ...result, html };
}
