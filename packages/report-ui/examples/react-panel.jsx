// DSH slot / other React app consumer. The host owns its slot and data transport.
import React from 'react';
import { ZzzReport, ZzzStatsApp } from '../src/index.jsx';

export function LoginAndReportPanel({ adapter }) {
  return <ZzzStatsApp adapter={adapter} />;
}

export function ReportPanel({ report, loading, error }) {
  if (loading) return <p role="status">正在读取抽卡记录…</p>;
  if (error) return <p role="alert">{error.message ?? String(error)}</p>;
  if (!report) return <p>请先登录并采集数据。</p>;
  return <ZzzReport report={report} />;
}

// Installed package usage:
// import { ZzzReport } from '@atian25/zzz-stats-report';
// import '@atian25/zzz-stats-report/styles.css';
// DSH Client bundler: externalize react / react-dom into the host module table.
