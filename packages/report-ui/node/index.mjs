import { readFileSync } from 'node:fs';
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
let introImageCache;
function readIntroImage() {
  if (introImageCache !== undefined) return introImageCache;
  try {
    const file = fileURLToPath(new URL('../assets/intro/sample.jpg', import.meta.url));
    introImageCache = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
  } catch {
    introImageCache = null;
  }
  return introImageCache;
}

/**
 * 代理人头像：`assets/intro/agent-1331.png`（官方角色图裁成圆形）的 data URL。
 * 读一次缓存——它是发布资产，不随账号变化。缺失返回 null，页面退回无头像的纯文字气泡。
 */
let agentImageCache;
function readAgentImage() {
  if (agentImageCache !== undefined) return agentImageCache;
  try {
    const file = fileURLToPath(new URL('../assets/intro/agent-1331.png', import.meta.url));
    agentImageCache = `data:image/png;base64,${readFileSync(file).toString('base64')}`;
  } catch {
    agentImageCache = null;
  }
  return agentImageCache;
}

/**
 * 扫码首页。`sampleReport` 若给出，会在入口多一个「看示例报表」按钮，
 * 直接渲染这份报表（不登录、不发请求）；不给就只有扫码入口。
 * Fresh data/config/assets on each call; callers may cache versioned bundles explicitly.
 */
/**
 * 扫码首页。`sampleReport` 给出时入口多一个「偷看其他绳匠的档案」；
 * `introImage` / `agentImage` 控制两张内嵌图（报表预览 / 代理人头像），
 * 都可用 false 关掉——图缺失时页面自动退回纯文字，不会出现坏图。
 */
export function buildLoginPage({ sampleReport = null, introImage = true, agentImage = true } = {}) {
  const assets = buildPageAssets({ entry: 'src/login-page.jsx' });
  const sample = sampleReport ? `<script type="application/json" id="zzz-sample-report">${escapeJson({ report: sampleReport })}</script>` : '';
  /*
   * 入口示意图：包内自带的一张缩略图（README 预览图的顶部），base64 内嵌。
   * 这样首页仍是自包含的单个 HTML —— 不需要额外静态路由，也不会外链。
   * 图不存在时静默省略，页面退回纯文字说明。
   */
  const intro = introImage ? readIntroImage() : null;
  const introScript = intro ? `<script type="application/json" id="zzz-intro-image">${escapeJson({ src: intro })}</script>` : '';
  const agent = agentImage ? readAgentImage() : null;
  const agentScript = agent ? `<script type="application/json" id="zzz-agent-image">${escapeJson({ src: agent })}</script>` : '';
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
