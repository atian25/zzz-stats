import React, { useEffect, useState } from 'react';
import { DetailList, Filters, Header, Kpi, MainChart, Summary, Tags, Tooltip, useTooltip } from './components.jsx';
import { maskName, reconcileMajors } from './logic.js';
import './styles.css';

export { Header, Kpi, Tags, MainChart, DetailList, Summary, Filters, Tooltip } from './components.jsx';
export { LoginPanel, CollectionStatus, ZzzStatsApp } from './login.jsx';
export { createHttpAdapter } from './http-adapter.js';
export { buildOption } from './chart-option.js';
export { buildCharTip, buildRowTip, tipLines } from './logic.js';

/**
 * Render an already-computed report. No data aggregation, host DOM mutation or global state.
 * initialPrivacy: 0 (visible), 1 (UID masked), 2 (nickname and UID masked).
 * onTitleChange receives the suggested host page title; the host decides whether to use it.
 * actions renders extra low-frequency controls at the right end of the title row.
 */
export function ZzzReport({ report, initialPrivacy = 0, onPrivacyChange, onTitleChange, actions }) {
  const [privacy,setPrivacy] = useState(()=>[0,1,2].includes(initialPrivacy) ? initialPrivacy : 0);
  useEffect(()=>{onPrivacyChange?.(privacy);},[privacy,onPrivacyChange]);
  const [chartChannel,setChartChannel] = useState(report.charts[0]?.channelId ?? null);
  const [chartMajors,setChartMajors] = useState(()=>new Set(report.versionFilters));
  const [detailChannel,setDetailChannel] = useState(report.channels[0]?.id ?? null);
  const [detailMajors,setDetailMajors] = useState(()=>new Set(report.versionFilters));
  const [types,setTypes] = useState(()=>new Set(['avatar','weapon']));
  const [merged,setMerged] = useState(false);
  const [collapsed,setCollapsed] = useState(false);
  const [hoverTag,setHoverTag] = useState(null);
  const tip = useTooltip();
  const [previousVersions,setPreviousVersions] = useState(()=>[...report.versionFilters]);
  // React restarts this component before rendering children, so prop updates cannot
  // briefly hide new versions or expose a stale channel as the active tab.
  if (previousVersions.length !== report.versionFilters.length || previousVersions.some((v,i)=>v !== report.versionFilters[i])) {
    setChartMajors(reconcileMajors(chartMajors,previousVersions,report.versionFilters));
    setDetailMajors(reconcileMajors(detailMajors,previousVersions,report.versionFilters));
    setPreviousVersions([...report.versionFilters]);
  }
  if (!report.charts.some(c=>c.channelId === chartChannel) && chartChannel !== (report.charts[0]?.channelId ?? null)) setChartChannel(report.charts[0]?.channelId ?? null);
  if (!report.channels.some(c=>c.id === detailChannel) && detailChannel !== (report.channels[0]?.id ?? null)) setDetailChannel(report.channels[0]?.id ?? null);
  const channel=report.channels.find(c=>c.id===detailChannel) ?? report.channels[0];
  useEffect(()=>{const name=privacy >= 2 ? maskName(report.meta.nickname,report.config) : report.meta.nickname; onTitleChange?.(`${name || '绝区零'} · 调频统计`);},[privacy,report.meta.nickname,report.config,onTitleChange]);
  useEffect(()=>{tip.hide();setHoverTag(null);},[report,chartChannel,chartMajors,detailChannel,detailMajors,merged,collapsed,tip.hide]);
  const toggle = setter => key => setter(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next;});
  const toggleType = key => setTypes(current=>{const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);return next.size ? next : new Set(['avatar','weapon']);});
  const color=report.config.colors;
  const style={'--accent':color.accent,'--good':color.good.top,'--bad':color.bad.top,'--extreme':color.extreme.top,'--loss-stamp':color.lossStamp,'--detail-good':color.detailGood,'--detail-bad':color.detailBad};
  return <div className="zzz-report" style={style} data-testid="zzz-report" data-schema={report.schema}>
    <div className={`screen${collapsed ? ' chart-collapsed' : ''}`}>
      <Header report={report} privacy={privacy} onPrivacy={()=>setPrivacy(current=>(current+1)%3)} tooltip={tip} actions={actions}/>
      <Kpi items={report.kpi}/><Tags report={report} onHover={setHoverTag} activeTag={hoverTag} tooltip={tip}/>
      <MainChart report={report} channelId={chartChannel} onChannel={setChartChannel} majors={chartMajors} onMajor={toggle(setChartMajors)} collapsed={collapsed} onCollapse={()=>setCollapsed(v=>!v)} hoverTag={hoverTag} tooltip={tip}/>
    </div>
    <section className="panel detail-panel"><div className="detail-head"><div className="detail-head-main"><span className="detail-title">{report.config.copy.detailTitle}</span>
      <div className="detail-tabs" role="tablist" data-testid="detail-tabs">{report.channels.map(c=><button key={c.id} type="button" className="detail-tab" role="tab" data-id={c.id} aria-selected={c===channel} onClick={()=>setDetailChannel(c.id)}>{c.detailLabel}</button>)}</div>
      <div className="detail-tools"><label className="merge-toggle" data-disabled={!channel?.has5050}><input type="checkbox" data-testid="merge" checked={merged && Boolean(channel?.has5050)} disabled={!channel?.has5050} onChange={e=>setMerged(e.target.checked)}/><span>{report.config.copy.mergeToggle}</span></label></div>
      <Filters className="detail-filter-group" label="版本筛选" values={report.versionFilters.length > 1 ? report.versionFilters : []} selected={detailMajors} onToggle={toggle(setDetailMajors)}/>
    </div><div className="detail-chars-head"><span className="detail-chars-title">{report.config.copy.detailCharsTitle}</span><Filters className="detail-chars-filters" label="条目类型筛选" type="type" funnel={false} values={[{key:'avatar',label:report.config.copy.charsFilterAvatar ?? '代理人'},{key:'weapon',label:report.config.copy.charsFilterWeapon ?? '专武'}]} selected={types} onToggle={toggleType}/></div></div>
    <div className="detail-body"><div className="detail-main">{channel && <DetailList report={report} channel={channel} merged={merged} majors={detailMajors} tooltip={tip}/>}</div><Summary report={report} types={types} tooltip={tip}/></div></section>
    <Tooltip state={tip.state}/>
  </div>;
}
export default ZzzReport;
