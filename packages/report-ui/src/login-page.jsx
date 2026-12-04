import React from 'react';
import { createRoot } from 'react-dom/client';
import { ZzzStatsApp } from './login.jsx';
import { createHttpAdapter } from './http-adapter.js';
const adapter = createHttpAdapter();
// 首页可能内嵌一份示例报表（仓库自带的脱敏测试集），没有就不显示示例入口。
let sampleReport = null;
try {
  const node = document.getElementById('zzz-sample-report');
  if (node) sampleReport = JSON.parse(node.textContent).report ?? null;
} catch { sampleReport = null; }
createRoot(document.getElementById('zzz-login-root')).render(<ZzzStatsApp adapter={adapter} sampleReport={sampleReport} />);
