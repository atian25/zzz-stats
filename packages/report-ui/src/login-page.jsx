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

const sampleReport = readJson('zzz-sample-report')?.report ?? null;
const introImage = readJson('zzz-intro-image')?.src ?? null;
createRoot(document.getElementById('zzz-login-root')).render(
  <ZzzStatsApp adapter={adapter} sampleReport={sampleReport} introImage={introImage} />
);
