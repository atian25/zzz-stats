import React from 'react';
import { createRoot } from 'react-dom/client';
import { ZzzStatsApp } from './login.jsx';
import { createHttpAdapter } from './http-adapter.js';

const adapter = createHttpAdapter();

/** 页面内嵌的 JSON 资源（示例报表 / 入口示意图），缺失或损坏都安静降级。 */
function readJson(id) {
  try {
    const node = document.getElementById(id);
    return node ? JSON.parse(node.textContent) : null;
  } catch {
    return null;
  }
}

/*
 * 把视图映射到 URL：`?view=sample` / `?view=scan`，首页不带参数。
 * 这样刷新和浏览器后退都能回到原处，而不是永远停在 127.0.0.1 的同一条地址。
 * 只在这一个入口页写 history —— 组件本身不碰它，宿主可以换成 hash 或路由库。
 */
const VIEWS = new Set(['sample', 'scan']);
function readView() {
  const view = new URLSearchParams(location.search).get('view');
  return VIEWS.has(view) ? view : 'home';
}
const urlState = {
  read: readView,
  write(view) {
    const url = new URL(location.href);
    if (view === 'home') url.searchParams.delete('view');
    else if (view === 'sample' || view === 'scan') url.searchParams.set('view', view);
    else return; // report 态由宿主决定怎么记，这里不改地址
    if (url.href === location.href) return;
    // 用 replaceState：切换视图不该在历史里堆一长串
    history.replaceState(null, '', url);
  },
  subscribe(handler) {
    const onPop = () => handler(readView());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  },
};

const sampleReport = readJson('zzz-sample-report')?.report ?? null;
const introImage = readJson('zzz-intro-image')?.src ?? null;
const agentImage = readJson('zzz-agent-image')?.src ?? null;
createRoot(document.getElementById('zzz-login-root')).render(
  <ZzzStatsApp adapter={adapter} sampleReport={sampleReport} introImage={introImage} agentImage={agentImage} urlState={urlState} />
);
