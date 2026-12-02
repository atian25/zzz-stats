import React from 'react';
import { createRoot } from 'react-dom/client';
import { ZzzReport } from './index.jsx';

const data = JSON.parse(document.getElementById('zzz-report-data').textContent);
window.__REPORT__ = data.report;
const root = createRoot(document.getElementById('zzz-report-root'));
root.render(<ZzzReport report={data.report} onTitleChange={title => { document.title = title; }} />);
