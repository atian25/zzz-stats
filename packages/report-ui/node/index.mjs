import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { prepareReport } from './prepare.mjs';

export { prepareReport } from './prepare.mjs';
export { computeReport, validateReport } from '../core/index.mjs';

const packageDir = fileURLToPath(new URL('../', import.meta.url));
const escapeJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

/** Bundle the same React component used by plugins. No CDN, eval or legacy DOM renderer. */
export function buildPageAssets({ entry = 'src/page.jsx' } = {}) {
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

/** Fresh data/config/assets on each call; callers may cache versioned bundles explicitly. */
export function buildLoginPage() {
  const assets = buildPageAssets({ entry: 'src/login-page.jsx' });
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>绝区零 · 扫码采集</title><style>html,body{margin:0;background:#16161a}${assets.css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="zzz-login-root"></div><script>${assets.javascript.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}

export function buildReport({ files, cfg, logWarn, pageAssets } = {}) {
  const result = prepareReport({ files, cfg, logWarn });
  if (result.fatal.length) return { ...result, html: '' };
  const assets = pageAssets ?? buildPageAssets();
  const fileMap = files instanceof Map ? Object.fromEntries(files) : files;
  const title = `${result.report.meta.nickname || '绝区零'} · 调频统计`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>html,body{margin:0;background:#16161a}${assets.css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="zzz-report-root"></div><script type="application/json" id="zzz-stats-payload">${escapeJson(fileMap)}</script><script type="application/json" id="zzz-report-data">${escapeJson({ report: result.report })}</script><script>${assets.javascript.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  return { ...result, html };
}
