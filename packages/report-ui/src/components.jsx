import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactECharts from 'echarts-for-react';
import { buildOption } from './chart-option.js';
import { barWidth, barsOfTag, buildCharTip, buildRowTip, fill, fmtTime, maskName, maskUid, pityTip, tipLines, versionVisible, visibleIndices } from './logic.js';

const SVG = ({ children, ...props }) => <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" focusable="false" {...props}>{children}</svg>;
const Check = ({ on }) => <SVG width="9" height="9"><path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" d={on ? 'm3.5 8.5 3 3 6-7' : 'M4 8.5h8'} /></SVG>;
export function Filters({ values, selected, onToggle, className, label, type = 'major', funnel = true }) {
  if (!values.length) return null;
  return <div className={className} role="group" aria-label={label} data-testid={className === 'detail-filter-group' ? 'detail-filters' : className}>
    {funnel && <span className="filter-icon"><SVG><path fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" d="M2.5 3.5h11l-4.2 5v4.2l-2.6 1.3V8.5z" /></SVG></span>}
    {values.map(value => { const key = value.key ?? value; const text = value.label ?? `${value}.x`; return <button key={key} type="button" className="chip" aria-pressed={selected.has(key)} {...{ [`data-${type}`]: key }} onClick={() => onToggle(key)}><span className="chip-box"><Check on={selected.has(key)} /></span><span className="chip-label">{text}</span></button>; })}
  </div>;
}
export function Kpi({ items }) { return <div className="kpi-row" data-testid="kpi">{items.map(k => <div className="kpi" key={k.key ?? k.label}><div className="v">{k.value}{k.unit && <small>{k.unit}</small>}</div><div className="k">{k.label}</div></div>)}</div>; }
function Eye({ state }) {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    {state < 2 ? <><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></> : <><path d="M17.9 17.9A11 11 0 0 1 12 20C5 20 1 12 1 12a20 20 0 0 1 5.1-6.1"/><path d="M9.9 4.2A11 11 0 0 1 12 4c7 0 11 8 11 8a20 20 0 0 1-2.2 3.2"/></>}
    {state > 0 && <path d="M3 3l18 18"/>}
  </svg>;
}
export function Header({ report: R, privacy, onPrivacy, tooltip, actions }) {
  const cfg = R.config, m = R.meta;
  const name = privacy >= 2 ? maskName(m.nickname, cfg) : m.nickname;
  const uid = privacy >= 1 ? maskUid(m.uid, cfg) : m.uid;
  const eyeLabel = ['打码 UID', '打码昵称', '显示全部'][privacy];
  const title = R.dataIntegrity?.message ?? R.title?.name ?? '—';
  const titleTip = useMemo(() => {
    if (!R.title || R.metrics.pullsPerUp == null || !cfg.titles?.tiers?.length) return null;
    let prev = 0;
    return <>{`每 UP 均 ${R.metrics.pullsPerUp} 抽 → ${R.title.name}\n\n`}{cfg.titles.tiers.map((t,i) => { const range = t.maxPullsPerUp == null ? `> ${prev}` : prev > 0 ? `${prev} – ${t.maxPullsPerUp}` : `≤ ${t.maxPullsPerUp}`; if(t.maxPullsPerUp != null) prev = t.maxPullsPerUp; const text = `${range.padEnd(12)}${t.name}\n`; return t.name === R.title.name ? <b key={i}>{text}</b> : <React.Fragment key={i}>{text}</React.Fragment>; })}{'\n按「角色池每 UP 均（含歪）」判档'}</>;
  }, [R, cfg]);
  const weapon = R.channels.find(c => c.key === 'weapon_up')?.stats?.upCount;
  const stat = (value,label) => <span key={label}><b>{value}</b> {label}</span>;
  return <header className="head"><div className="title-row">
    <span className="nick" data-testid="nick" title={!m.nickname ? '昵称未采集到（接口不返回昵称，需采集时从页面文本读取）' : ''}>{name || '—'}</span>
    <span className="uid-pill"><span data-testid="uid">UID {uid}</span></span>
    <span className="title-name" data-testid="h1" data-tone={R.title?.tone ?? 'neutral'} title={R.dataIntegrity?.issues?.join('\n') || ''} data-tip-html={titleTip ? 'react-title-tiers' : undefined} {...tooltip.bind(titleTip)}>{title}</span>
    <button className="eye-btn" data-testid="eye" type="button" data-state={privacy} aria-label={eyeLabel} title={eyeLabel} onClick={onPrivacy}><Eye state={privacy}/></button>
    <span className="spacer"/>{actions}{cfg.copy.repo?.url && <a className="repo-link" target="_blank" rel="noopener noreferrer" href={cfg.copy.repo.url} title={cfg.copy.repo.url}><SVG className="repo-icon" width="13" height="13"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.49c-2.23.48-2.7-.95-2.7-.95-.36-.93-.89-1.18-.89-1.18-.73-.5.06-.49.06-.49.81.06 1.24.83 1.24.83.72 1.23 1.89.88 2.35.67.07-.52.28-.88.51-1.08-1.78-.2-3.65-.89-3.65-3.96 0-.88.31-1.59.83-2.15-.09-.2-.36-1.02.08-2.12 0 0 .68-.22 2.2.82a7.67 7.67 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.52.56.83 1.27.83 2.15 0 3.08-1.87 3.76-3.66 3.96.29.25.55.74.55 1.49v2.2c0 .21.14.46.55.38A8 8 0 0 0 8 0Z"/></SVG><span className="repo-text">{cfg.copy.repo.label || cfg.copy.repo.url}</span></a>}
  </div><div className="meta-line" data-testid="meta">
    {stat(`${R.totals.pulls} 抽`, '总抽卡数')}{stat(R.totals.golds, R.dataIntegrity?.complete === false ? '已采集 S 级代理人' : 'S 级代理人')}{stat(R.metrics.upCount, R.dataIntegrity?.complete === false ? '已采集 UP 代理人' : 'UP 代理人')}{weapon > 0 && stat(weapon,'UP 音擎')}
    <span className="tail">{[m.serverLabel, m.fetchedAt ? fmtTime(Date.parse(m.fetchedAt)/1000) : ''].filter(Boolean).join(' · ')}</span>
  </div></header>;
}
export function Tags({ report, onHover, activeTag, tooltip }) {
  return <div className="tag-row" data-testid="tags">{report.tags.map(tag => <span key={tag.id} className="tag" tabIndex="0" style={{color:tag.tone}} data-tone={tag.id === 'near-miss' ? 'info' : tag.id === 'unlucky-aura' || tag.id === 'bad-streak' || tag.id.startsWith('loss-streak') ? 'negative' : tag.id === 'multi-gold' ? 'neutral' : 'positive'} data-highlight={tag.tone?.toLowerCase() === report.config.tags?.tone?.highlight?.color?.toLowerCase() ? 'true' : undefined} data-highlight-mode={tag.highlight || undefined} data-bars={tag.bars?.join(';') || undefined} data-gold-sorts={tag.multiGoldSorts?.join(';') || undefined} data-active={activeTag?.id === tag.id || undefined} data-tip={tag.tip || tag.name}
    {...tooltip.bind(tag.tip || tag.name)} onMouseEnter={e => {tooltip.show(tag.tip || tag.name,e);onHover(tag);}} onMouseLeave={() => {tooltip.hide();onHover(null);}} onFocus={e => {tooltip.show(tag.tip || tag.name,e);onHover(tag);}} onBlur={() => {tooltip.hide();onHover(null);}}><i className="dot"/>{tag.name}</span>)}</div>;
}
export function MainChart({ report: R, channelId, onChannel, majors, onMajor, collapsed, onCollapse, hoverTag, tooltip }) {
  const chart = R.charts.find(c => c.channelId === channelId) ?? R.charts[0];
  const shell = useRef(null), instance = useRef(null);
  const [size,setSize] = useState({width:0,height:0});
  const [fontFamily,setFontFamily] = useState('sans-serif');
  useEffect(() => () => { instance.current = null; }, []);
  useLayoutEffect(() => {
    if (!shell.current) return;
    setFontFamily(shell.current.ownerDocument.defaultView.getComputedStyle(shell.current).fontFamily);
    let frame;
    const measure = () => { const r=shell.current.getBoundingClientRect(); if(r.width > 0 && r.height > 0) {setSize(old=>old.width===r.width && old.height===r.height ? old : {width:r.width,height:r.height}); instance.current?.resize({width:r.width,height:r.height});} };
    measure(); const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);}) : null;
    observer?.observe(shell.current); return ()=>{observer?.disconnect();cancelAnimationFrame(frame);};
  }, [collapsed, chart]);
  const option = useMemo(()=>buildOption({report:R, chart, majors, hoverTag, fontFamily}),[R,chart,majors,hoverTag,fontFamily]);
  const idxs = useMemo(()=>chart ? visibleIndices(chart,majors,R.versionFilters) : [],[chart,majors,R.versionFilters]);
  useEffect(()=>{ const ec=instance.current; if(!ec || !option) return; ec.dispatchAction({type:'downplay',seriesName:['off','up']}); const hits=hoverTag && hoverTag.highlight !== 'line' ? barsOfTag(hoverTag,chart,idxs) : []; if(hits.length) ec.dispatchAction({type:'highlight',seriesName:['off','up'],dataIndex:hits}); },[option,hoverTag,chart,idxs]);
  const chartMove = e => {
    const ec = instance.current; if (!ec || !chart || collapsed) return;
    const rect = shell.current.getBoundingClientRect(); const point = [e.clientX-rect.left,e.clientY-rect.top];
    if (!ec.containPixel({gridIndex:0},point)) { tooltip.hide(); return; }
    const coords = ec.convertFromPixel({xAxisIndex:0,yAxisIndex:0},point); const orig = idxs[Math.round(coords[0])];
    if (orig != null) { tooltip.show(tipLines(chart.rounds[orig],chart.perUp,chart.winRate[orig],R.config),e); ec.dispatchAction({type:'showTip',x:point[0],y:point[1]}); }
  };
  const events = useMemo(()=>({globalout:tooltip.hide}),[tooltip.hide]);
  const meta = chart ? idxs.length === chart.rounds.length ? fill(R.config.copy.titleRowMeta,{upCount:chart.rounds.length,pulls:chart.pulls}) : fill(R.config.copy.chartMetaFiltered,{shown:idxs.length,upCount:chart.rounds.length,pulls:idxs.reduce((sum,i)=>sum+chart.rounds[i].total,0)}) : '';
  const colors=R.config.colors, swatches={bad:colors.bad.top,badOff:colors.bad.off,extreme:colors.extreme.top,good:colors.good.top,line:colors.winRateLucky};
  return <section className={`panel chart-panel${collapsed ? ' collapsed' : ''}`}><div className="panel-head"><span className="panel-title">{R.config.copy.chartTitle}</span>
    <div className="chart-tabs" role="tablist" data-testid="chart-tabs">{R.charts.length > 1 && R.charts.map(c=><button type="button" className="chart-tab" role="tab" key={c.channelId} data-id={c.channelId} aria-selected={c===chart} onClick={()=>onChannel(c.channelId)}>{c.detailLabel ?? c.label}</button>)}</div>
    <Filters className="chart-filters" label="版本过滤" values={R.versionFilters.length > 1 ? R.versionFilters : []} selected={majors} onToggle={onMajor}/><span className="panel-meta" data-testid="chart-meta">{meta}</span>
    <button type="button" className="collapse-btn" data-testid="collapse-chart" aria-expanded={!collapsed} title="折叠主图，方便把顶部信息和详情截进同一屏" onClick={onCollapse}><SVG className="chev" width="12" height="12"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" d="M4 6.5 8 10.5 12 6.5"/></SVG><span className="collapse-text">{collapsed ? '展开' : '收起'}</span></button></div>
    <div className="chart-main" data-testid="chart-main">{chart ? <><div className="main-chart-shell" data-testid="chart" data-dim-runs={JSON.stringify(option?.series.find(s=>s.name==='tagHighlight')?.data ?? [])} ref={shell} onMouseMove={chartMove} onMouseLeave={tooltip.hide}>{size.width > 0 && size.height > 0 && <ReactECharts className="main-chart" option={option} notMerge opts={{renderer:'svg'}} style={{height:size.height,width:'100%'}} autoResize={false} onChartReady={ec=>{instance.current=ec;ec.resize(size);}} onEvents={events}/>}</div><div className="legend" data-testid="legend">{R.config.copy.legend.map((item,i)=>{const line=typeof item==='string'?{text:item}:item;return <span key={i}>{swatches[line.swatch] && <i className="swatch" style={{background:swatches[line.swatch]}}/>}{fill(line.text,{...R.config.numbers,multiGoldRounds:chart.multiGold?.length ?? 0,baseline:R.config.numbers.baselineWinRate})}</span>;})}</div></> : <div className="chart-empty">{R.dataIntegrity?.message ?? R.config.copy.chartEmpty}</div>}</div>
  </section>;
}
function PityRow({ pity, cfg, tooltip }) {
  if (!pity || pity.cap == null || !pity.cur) return null;
  const text=pityTip(pity);
  return <div className="detail-row pity-row" data-near={pity.remain != null && pity.remain <= 10} data-tip={text} {...tooltip.bind(text)}><div className="pity-tile" aria-hidden="true">?</div><div className="detail-track"><div className="detail-bar pity-bar" style={{width:barWidth((pity.pct ?? 0)/100,cfg)}}>已垫{pity.cur}抽</div></div></div>;
}
export function DetailList({ report: R, channel, merged, majors, tooltip }) {
  const cfg=R.config, d=R.details[channel.id]; const actualMerged=merged && channel.has5050;
  const rows=d?.[actualMerged ? 'merged' : 'all'] ?? [], divisor=d?.divisor?.[actualMerged ? 'merged' : 'all'] || 1;
  const visible=rows.filter(row=>versionVisible(row,majors,R.versionFilters));
  const groups=[]; for(const row of visible) {const last=groups.at(-1);if(last?.version===row.version) last.rows.push(row);else groups.push({version:row.version,rows:[row]});}
  return <div className="detail-list" data-testid="detail-list">
    {!rows.length && <PityRow pity={channel.pity} cfg={cfg} tooltip={tooltip}/>}
    {!visible.length && <div className="detail-empty">{!rows.length ? cfg.copy.detailEmpty : cfg.copy.detailFilterEmpty}</div>}
    {groups.map((g,i)=><div className="detail-group" key={`${g.version}-${i}`}><div className="detail-bracket"/><div className="detail-ver">v{g.version}</div><div className="detail-rows">
      {g.version===rows[0]?.version && <PityRow pity={channel.pity} cfg={cfg} tooltip={tooltip}/>}
      {g.rows.map(row=>{const tip=buildRowTip(row,channel,actualMerged); const src=R.icons?.[row.iconKey];return <div className="detail-row" key={`${row.itemId}-${row.recordTime}-${row.sort}`} data-tip={tip} tabIndex="0" {...tooltip.bind(tip)}>{src ? <img className="detail-icon" src={src} alt=""/> : <span className="detail-icon" aria-hidden="true"/>}<div className="detail-track"><div className="detail-bar" data-side={row.pulls <= (channel.perGold || Infinity) ? 'good' : 'bad'} style={{width:barWidth(row.pulls/divisor,cfg)}}>{row.pulls}抽</div>{channel.has5050 && <div className="detail-stamp" data-empty={!row.stamp || undefined}>{row.stamp ? '歪' : ''}</div>}</div></div>;})}
    </div></div>)}
  </div>;
}
export function Summary({ report: R, types, tooltip }) {
  const chars=R.charSummary.filter(c=>types.has(c.itemType === 'ItemType_Weapon' ? 'weapon' : 'avatar'));
  return <aside className="detail-chars" data-testid="detail-chars"><div className="detail-chars-fill"><div className="detail-chars-body">
    {!chars.length && <div className="detail-chars-empty">{R.charSummary.length ? '当前筛选下没有条目' : R.config.copy.detailCharsEmpty}</div>}
    {chars.map(c=>{const tip=buildCharTip(c),weapon=c.itemType==='ItemType_Weapon',tier=c.luck ? R.config.numbers.luckTiers?.[c.luck] : null,src=R.icons?.[c.iconKey];const badgeTip=`${c.name} 在全部频段的记录中出现 ${c.appearances} 次；第 1 ${weapon ? '把给 0 精炼，之后每把 +1 精炼' : '只给 0 影，之后每只 +1 影'}`;
      return <div className="detail-char" key={c.itemId} data-tip={tip} tabIndex="0" {...tooltip.bind(tip)}>{src ? <img className="detail-char-icon" src={src} alt={c.name}/> : <span className="detail-char-icon" aria-hidden="true"/>}<div className="detail-char-main"><div className="detail-char-top"><span className="detail-char-name">{c.name}</span>{c.portraits > R.config.numbers.portraitsCap && <span className="detail-char-overcap">{c.portraits} · 超上限</span>}</div><div className="detail-char-stats"><span className="detail-char-portraits" data-tip={badgeTip} {...tooltip.bind(badgeTip)}>{c.portraits} {weapon ? '精炼' : '影'}</span>{c.isUp && <><span className="detail-char-pulls">{fill(R.config.copy.detailCharPulls,{n:c.pulls})}</span><span className="detail-char-lost" data-luck={c.luck || undefined}>{c.lostRounds > 0 ? fill(R.config.copy.detailCharLost,{n:c.lostRounds}) : ''}</span></>}{tier && <span className="detail-char-luck" data-luck={c.luck} role="img" aria-label={tier.label ?? c.luck}>{tier.emoji.repeat(tier.count ?? 1)}</span>}</div></div></div>;
    })}
  </div></div></aside>;
}
export function useTooltip() {
  const [state,setState]=useState(null);
  const show=useCallback((content,event)=>{if(!content)return;const rect=event.currentTarget?.getBoundingClientRect?.();const x=event.clientX ?? rect?.left ?? 0,y=event.clientY ?? rect?.bottom ?? 0;setState({content,x,y});},[]);
  const hide=useCallback(()=>setState(null),[]);
  const bind=useCallback(content=>({onMouseEnter:e=>{e.stopPropagation();show(content,e);},onMouseMove:e=>{e.stopPropagation();show(content,e);},onMouseLeave:hide,onFocus:e=>{e.stopPropagation();show(content,e);},onBlur:hide}),[show,hide]);
  return useMemo(()=>({state,show,hide,bind}),[state,show,hide,bind]);
}
export function Tooltip({ state }) {
  const ref=useRef(null);const [position,setPosition]=useState({left:8,top:8});
  useLayoutEffect(()=>{if(!state || !ref.current)return;const rect=ref.current.getBoundingClientRect();const view=ref.current.ownerDocument.defaultView;let x=state.x+12,y=state.y+12;if(x+rect.width>view.innerWidth-8)x=state.x-rect.width-12;if(y+rect.height>view.innerHeight-8)y=state.y-rect.height-12;setPosition({left:Math.max(8,x),top:Math.max(8,y)});},[state]);
  return state ? <div className="tip on" ref={ref} role="tooltip" style={position}>{state.content}</div> : null;
}
