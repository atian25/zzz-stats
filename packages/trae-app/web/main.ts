/**
 * 页面入口：连上宿主，把状态交给 React 渲染。
 *
 * 只调用一次 `mountApp()`（Kit 负责握手、身份、清理）。业务动作全部经
 * `app.callTool` 回到本应用的 HTTP MCP 服务，页面自己不持有任何凭据。
 */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { mountApp } from '@byted-trae/trae-app-kit/web';
import { stateSchema } from '../shared/schema.js';
import type { AppState } from '../shared/schema.js';
import { Root } from './app.js';
import appCss from './app.css.txt';
import reportCss from './report.css.txt';

interface PageClient {
  callTool(args: { name: string; arguments: Record<string, unknown> }): Promise<unknown>;
}

const host = document.getElementById('app');
if (!host) throw new Error('页面缺少 #app 容器');

/**
 * 样式全部以文本方式注入 `<style>`。
 *
 * 不 `import 'x.css'`：构建器用 esbuild 的默认配置打包 `web/main.ts` 到单个 JS，
 * CSS 会被单独输出成另一个文件而没有被 HTML 引用（实测产物里 CSS 直接丢了）。
 * 报表样式来自报表包，用 `scripts/sync-css.mjs` 同步成 `report.css.txt`。
 */
for (const [id, text] of [['shell', appCss], ['report', reportCss]] as const) {
  const style = document.createElement('style');
  style.dataset.zzz = id;
  style.textContent = text;
  document.head.appendChild(style);
}

const root = createRoot(host);
let client: PageClient | null = null;
const getClient = (): PageClient | null => client;

const paint = (): void => {
  root.render(createElement(Root, { client: getClient }));
};

const app = mountApp<AppState>({
  name: 'trae-app',
  state: stateSchema,
  render: paint,
  onError(error) {
    const text = error instanceof Error ? error.message : String(error ?? '连接失败');
    host.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'zzz-shell';
    const card = document.createElement('section');
    card.className = 'zzz-card';
    const line = document.createElement('p');
    line.className = 'zzz-error';
    line.textContent = `连不上宿主：${text}`;
    card.appendChild(line);
    box.appendChild(card);
    host.appendChild(box);
  },
});

client = app as unknown as PageClient;
// 先画一帧带 client 的：`Root` 只在拿到 client 之后才挂 `ZzzStatsApp`，
// 否则首次握手期间会一直停在「正在连接宿主」。
paint();
void app.ready.catch(() => {
  // 失败已经由 onError 呈现在页面上，这里只吞掉未处理的 rejection。
});

/*
 * 临时取证（排查完就删）：把二维码区域的实际 DOM 状态打进控制台。
 * 宿主只给了 `trae-appctl logs console` 这一条读页面的通道，肉眼截图看不出
 * 「图没到」「图到了但没解出来」「被遮罩盖住」三者的区别。
 */
if (typeof window !== 'undefined') {
  let last = '';
  window.setInterval(() => {
    const wrap = document.querySelector('[data-testid="qr-wrap"]');
    if (!wrap) return;
    const img = wrap.querySelector('img');
    const style = window.getComputedStyle(wrap);
    const rect = wrap.getBoundingClientRect();
    const mask = wrap.querySelector('.zzz-login-mask');
    const snapshot = JSON.stringify({
      cls: wrap.className,
      box: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
      bg: style.backgroundColor,
      opacity: style.opacity,
      children: wrap.children.length,
      img: img ? { len: img.src.length, head: img.src.slice(0, 24), complete: img.complete, natural: `${img.naturalWidth}x${img.naturalHeight}` } : null,
      mask: mask ? window.getComputedStyle(mask).backgroundColor : null,
      spinner: !!wrap.querySelector('.zzz-login-spinner'),
    });
    if (snapshot !== last) { last = snapshot; console.error('[zzz-dom] qr', snapshot); }
  }, 800);
}
