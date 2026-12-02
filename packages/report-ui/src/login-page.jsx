import React from 'react';
import { createRoot } from 'react-dom/client';
import { ZzzStatsApp } from './login.jsx';
import { createHttpAdapter } from './http-adapter.js';
const adapter = createHttpAdapter();
createRoot(document.getElementById('zzz-login-root')).render(<ZzzStatsApp adapter={adapter} />);
