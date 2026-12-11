import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZzzReport } from './index.jsx';
import './login.css';

/**
 * 圆点只显示当前索引附近的一窗，避免 24 位排成一条线。
 *
 * **始终返回固定 7 个**（不够时从另一侧补齐），并且索引连续：
 * 数量一变整条点带宽度就跳，配合选中点的宽度过渡会看出「抖动」。
 * 固定数量 + 固定间距，点带宽度恒定，只有高亮在移动。
 */
const DOT_WINDOW = 7;
function windowIndexes(total, current) {
  if (total <= DOT_WINDOW) return Array.from({ length: total }, (_, i) => i);
  let start = current - Math.floor(DOT_WINDOW / 2);
  start = Math.max(0, Math.min(start, total - DOT_WINDOW));
  return Array.from({ length: DOT_WINDOW }, (_, i) => start + i);
}

const PRESCAN_STAGES = new Set(['申请二维码', '二维码已生成，等待扫码']);
const EVENT_TYPES = new Set(['stage', 'log', 'qr', 'account', 'done', 'error', 'cancelled']);
/*
 * 把**后端真实阶段名**翻译成绳网通讯的说法。
 * 只做映射、不造进度：表里没有的阶段原样显示，不会出现业务里不存在的假步骤。
 */
const STAGE_TEXT = {
  '申请二维码': '正在建立通讯…',
  '二维码已生成，等待扫码': '等待绳匠接入…',
  /*
   * 这一步的提示只在**右侧绳匠格子**出现（见下面的 `awaitingConfirm`），
   * 这里给进度条留一个不同措辞，避免同一句话在卡片里出现三次。
   */
  '已扫码，等待确认': '等待手机确认',
  '复用本次会话的登录态': '正在整理我们的相遇记录…',
  '已登录并查到角色': '正在整理我们的相遇记录…',
  '开始取数': '正在整理我们的相遇记录…',
  '采集完成': '久等啦，你的调频档案已就绪！',
  '构建报表': '久等啦，你的调频档案已就绪！',
  '完成': '久等啦，你的调频档案已就绪！',
  '登录态已过期，重新扫码': '信号中断了，再试一次吧',
  '已取消': '通讯已断开',
  '失败': '通讯遇到了一点麻烦，请重试',
};
const stageText = label => STAGE_TEXT[label] ?? label;
/*
 * STATE 03 的同步文案：一条后端阶段 → 几句同义但不同语气的说法，
 * 由当前代理人固定挑一句（同一位代理人在整段同步里语气保持一致）。
 *
 * 表里没有的阶段**不编**：返回 null，由调用方退回 stageText 的常规说法。
 */
const SYNC_LINES = {
  '复用本次会话的登录态': ['正在找回我们相遇时的记录……', '让我翻翻那些旧频率……'],
  '已登录并查到角色': ['正在找回我们相遇时的记录……', '我记得的每一次调频，都还在。'],
  '开始取数': ['正在搜寻那些熟悉的频率……', '等等，让我把那些记忆调出来。'],
  '采集完成': ['让我看看，绳匠到底有多欧！'],
  '构建报表': ['正在解锁你的专属绳匠称号……'],
  '完成': ['马上就能看到属于你的调频档案啦！'],
};
const syncLine = (label, seed = 0) => {
  const list = SYNC_LINES[label];
  if (!list?.length) return null;
  return list[seed % list.length];
};
const EXPIRED_TEXT = '信号中断了，再试一次吧';
/** 倒计时用 mm:ss，比「剩余 118 秒」更像信号有效期。 */
const fmtClock = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

/*
 * 头像最终会变成 `<img src>`：只放行米哈游自家 CDN 的 https 地址。
 * 采集事件与「恢复上一次同步」两个入口共用这一条，上游把字段改成追踪像素时两边都挡得住。
 */
const AVATAR_URL = /^https:\/\/[a-z0-9.-]+\.(?:mihoyo|miyoushe|hoyoverse)\.com\//i;

// Adapters must not expose credentials. Fail closed if an error/log nevertheless
// contains one; never stringify arbitrary Error objects or event payloads.
function safeText(value, fallback = '') {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const text = String(value);
  if (/cookie|token|ticket|authorization|bearer|验证码|密码/i.test(text)) return fallback || '敏感信息已隐藏';
  return text.slice(0, 800);
}
function projectEvent(event) {
  const d = event?.data;
  if (!EVENT_TYPES.has(event?.type) || !d || typeof d !== 'object') return null;
  const data = { seq: Number.isSafeInteger(d.seq) && d.seq > 0 ? d.seq : undefined };
  if (event.type === 'stage') {
    data.label = safeText(d.label, '正在处理…');
    data.tone = ['ok', 'muted', 'warn', 'error'].includes(d.tone) ? d.tone : undefined;
    data.elapsed = Number.isFinite(d.elapsed) && d.elapsed >= 0 ? d.elapsed : undefined;
  } else if (event.type === 'qr') {
    // SDK encodes PNG locally. Never load a remote tracking URL or SVG payload.
    if (typeof d.dataUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(d.dataUrl)) return null;
    data.dataUrl = d.dataUrl;
    data.ttlMs = Number.isFinite(d.ttlMs) && d.ttlMs > 0 ? d.ttlMs : undefined;
    /*
     * issuedAt 必须显式放行：这个函数是白名单投影，其它字段一律丢弃。
     * 漏了它，重连/重进时就会退回「本地收到时刻 + TTL」，旧码被算成满倒计时。
     */
    data.issuedAt = Number.isFinite(d.issuedAt) && d.issuedAt > 0 ? d.issuedAt : undefined;
  } else if (event.type === 'account') {
    data.nickname = safeText(d.nickname);
    data.uid = safeText(d.uid);
    /*
     * 头像是米游社账号域给的，最终会变成 `<img src>`：
     * 只放行米哈游自家 CDN 的 https 地址，其余一律丢弃（防上游把它改成追踪像素）。
     */
    data.avatar = typeof d.avatar === 'string' && AVATAR_URL.test(d.avatar) ? d.avatar : undefined;
  } else if (event.type === 'log') data.text = safeText(d.text);
  else if (event.type === 'error') data.message = safeText(d.message, '采集失败，请重新开始');
  else if (event.type === 'cancelled') data.reason = safeText(d.reason, '已取消');
  // done deliberately ignores URL and all unknown fields: the host owns routing.
  return { type: event.type, data };
}

/** Presentational only: callbacks, QR and countdown are supplied by the host. */
export function LoginPanel({ qr = null, countdown = null, masked = false, status = '等待扫码', busy = false, error = '', started = false, demoImages = null, agentPool = null, sampleReport = null, events = [], connection = '', account = null, phase = 'idle', archive = null, onShare, onStart, onReissue, onRestart, onClose, onSample }) {
  const label = safeText(status, '正在处理…');
  const message = safeText(error, error ? '操作失败，请重新开始' : '');
  const source = typeof qr?.dataUrl === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(qr.dataUrl) ? qr.dataUrl : null;

  /*
   * 每次进页面抽 5–6 位代理人，默认随机展示其中一位。
   * 用 useMemo（空依赖）保证一次会话内稳定：重新渲染不会换人，
   * 只有刷新页面才重新抽——「这次遇到谁」的惊喜感靠刷新获得。
   */
  /*
   * 全部代理人都在轮播里（不再抽样）——每个角色都有机会出现，
   * 想找谁就点圆点或箭头翻过去，而不是「这次没抽到他」。
   */
  const agents = useMemo(() => (agentPool ?? []).slice(), []);
  const DEMO = demoImages ?? [];
  /*
   * 首屏固定展示第 0 位（薇薇安）——她是这套页面的主角，随机到别人会让人觉得「主角没出现」。
   * 自动轮播会在 5 秒后自然换到下一位，随机感依然在。
   */
  const [agentIndex, setAgentIndex] = useState(0);
  /*
   * 自动轮播：默认每 5 秒换一位，让「每次看到的人」有变化。
   * 用户点过随机图标就停下——那是他的选择，不该被抢走。
   * 鼠标停在卡片上时也暂停，避免读文案读到一半被换掉。
   */
  const [manual, setManual] = useState(false);
  const [hovered, setHovered] = useState(false);
  /** 随机通讯：从当前这位之外随机挑一位，避免点了没反应（原地不动）。 */
  const shuffle = () => {
    setManual(true);
    if (agents.length < 2) return;
    setAgentIndex(i => {
      const pool = agents.map((_, k) => k).filter(k => k !== i);
      return pool[Math.floor(Math.random() * pool.length)];
    });
  };
  useEffect(() => {
    /*
     * 同步中（phase==='syncing'）**必须停轮播**：STATE 03 是「这一位代理人陪你把回忆找完」，
     * 半路换人会打断那句话。弹窗打开时同理。
     */
    if (manual || hovered || phase !== 'idle' || agents.length < 2) return undefined;
    const timer = setInterval(() => setAgentIndex(i => (i + 1) % agents.length), 5000);
    return () => clearInterval(timer);
  }, [manual, hovered, phase, agents.length]);
  const agent = agents[agentIndex] ?? { name: '', greeting: '', lines: [] };
  /*
   * 同步文案全部来自后端真实阶段：
   * 标题固定为「通讯已接通」（授权成功那一刻的事实），正文按当前阶段映射，
   * 映射不到就原样用后端阶段名——**不编造阶段，也不编造百分比**。
   */
  const syncSeed = Math.max(0, agents.findIndex(a => a.name === agent.name));
  const syncStage = stageText(label);
  const syncBody = syncLine(label, syncSeed) ?? syncStage;
  const syncHead = '通讯已接通，绳匠！';
  /* 已读取条数同样只认真实事件里的计数，没有就是 0。 */
  const syncCount = events.reduce((n, e) => {
    if (e?.type !== 'stage') return n;
    const m = /(\d+)\s*条/.exec(String(e.data?.label ?? ''));
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);
  /*
   * 双人通讯档案的四态：idle / connecting / syncing / linked，与 phase 一一对应。
   * 状态只用图形与颜色表达（头像 / 二维码 / 连线），不再写 AWAITING LINK 这类辅助标签。
   */
  const scanning = phase === 'scanning';
  const syncing = phase === 'syncing';
  const linked = phase === 'unlocked';
  const duoState = scanning ? 'connecting' : syncing ? 'syncing' : linked ? 'linked' : 'idle';
  /*
   * 「扫到了，但手机上还没确认」是单独一步（异地登录时米游社 App 还会弹倒计时确认）。
   * 这一步把提示放到右侧绳匠格子的第二行 —— 那正是「开启专属调频档案」入口的位置，
   * 用户本来就在看这里；文案只有一行，不允许换行（见 `.zzz-login-duo-hint`）。
   */
  const awaitingConfirm = status === '已扫码，等待确认';
  /* 随机通讯只在「人已经在这里」的两态可用；扫码/同步期间不换人（那是当前这位的对话）。 */
  const canShuffle = agents.length > 1 && (phase === 'idle' || phase === 'unlocked');
  /*
   * 右侧绳匠身份：昵称优先取接口返回的 account，其次取报表 meta；
   * 都拿不到就显示「绳匠」——**不虚构身份**。称号/UID 不在卡片里重复（下方档案已有）。
   */
  const meName = safeText(account?.nickname, '') || safeText(archive?.meta?.nickname, '') || '绳匠';
  const meAvatar = typeof account?.avatar === 'string' && AVATAR_URL.test(account.avatar) ? account.avatar : '';
  /*
   * 扫码态文案：邀请语与收尾句按代理人性格适配（`agents.json` 的 invite），
   * 中间那句授权指引是**功能性的**，固定写「米游社 App」——这是这条采集链路
   * 唯一支持的授权方式，不写「请使用对应客户端」这种猜谜指引。
   */
  const invite = {
    greeting: safeText(agent.invite?.greeting, '绳匠，来与我建立通讯吧！'),
    lines: [
      '请使用米游社 App 扫描二维码，确认授权。',
      safeText(agent.invite?.line, '下一场调频，就等你入场啦。'),
    ],
  };
  const qrSeconds = Number.isFinite(countdown) ? Math.max(0, Math.ceil(countdown)) : null;
  const qrExpired = qrSeconds !== null && qrSeconds <= 0;
  return <section className="zzz-login zzz-login-panel" data-testid="login-panel" data-phase={phase}>
    <div className="zzz-login-intro">
      <div className="zzz-login-hero" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        <p className="zzz-login-eyebrow">ZENLESS ZONE ZERO</p>
        <h1>绳匠专属调频档案</h1>
        {/*
         * 双人通讯档案：**左代理人 / 中连接 / 右绳匠**，四态共用同一副骨架。
         * 变化只发生在右格（关联入口 → 二维码 → 绳匠头像）与中间连接状态，
         * 左右两个人始终在原位——早先「头像从中间挪到左边」的跳位不要回来。
         */}
        <div className="zzz-login-duo" data-phase={phase} data-state={duoState}>
          {/*
           * 紧凑三列：左代理人 / 中问候 / 右绳匠。
           * 左右两列是**同一副 Grid 行轨道**（第一行都是 `--duo-slot` 的头像轨），
           * 所以头像中心、名字基线在四态里始终对齐；不要退回两列各自垂直居中。
           * 卡片高度完全由内容决定，不设 min-height / 固定高度。
           */}
          <div className="zzz-login-duo-main">
            {/* 左：代理人头像 + 名字（只有这两样） */}
            <div className="zzz-login-duo-person" data-side="agent" key={`agent-${agent.name}`}>
              {agents.length > 0 && <img className="zzz-login-duo-avatar" src={agent.icon} alt={`代理人${agent.name}`} width="128" height="128" decoding="async"/>}
              <span className="zzz-login-duo-name">{agent.name}</span>
            </div>

            {/*
             * 中：完整问候语，整体左对齐、紧贴左侧代理人——读起来才是「她在跟你说话」。
             * 未关联三行（主题色问候 / 灰正文 / 黄色寄语），已关联只留一句寄语；
             * 连线不插进文案里，统一放在整段问候下方（见下面的 bridge）。
             */}
            <div className="zzz-login-duo-center">
              {/*
               * 中间是**代理人问候区**，只说她的话：
               * 「扫到了、手机上还没确认」这一步不再把进度条文案原样搬到这里
               * （那会和右侧提示、进度条撞成三句一样的话），改成她提醒你确认。
               */}
              {awaitingConfirm ? <div className="zzz-login-duo-copy" key={`confirm-${agent.name}`} aria-live="polite">
                <p className="zzz-login-duo-greeting" style={agent.theme ? { color: agent.theme } : undefined}>{agent.greeting}</p>
                <p className="zzz-login-duo-line">在手机上点确认，我就开始读取你的调频记录。</p>
              </div> : syncing ? <div className="zzz-login-duo-copy" key="sync" aria-live="polite">
                <p className="zzz-login-duo-greeting" style={agent.theme ? { color: agent.theme } : undefined}>{syncHead}</p>
                <p className="zzz-login-duo-line">{syncBody}</p>
              </div> : scanning ? <div className="zzz-login-duo-copy" key={`invite-${agent.name}`} aria-live="polite">
                <p className="zzz-login-duo-greeting" style={agent.theme ? { color: agent.theme } : undefined}>{invite.greeting}</p>
                <p className="zzz-login-duo-line">{invite.lines[0]}</p>
              </div> : <div className="zzz-login-duo-copy" key={`copy-${agent.name}`} aria-live="polite">
                <p className="zzz-login-duo-greeting" style={agent.theme ? { color: agent.theme } : undefined}>
                  {linked ? (agent.lines.at(-1) ?? agent.greeting) : agent.greeting}
                </p>
                {!linked && agent.lines.slice(0, -1).map((line, i) => <p key={i} className="zzz-login-duo-line">{line}</p>)}
                {!linked && agent.lines.length > 0 && <p className="zzz-login-duo-line zzz-login-highlight">{agent.lines.at(-1)}</p>}
              </div>}

              {/*
               * 通讯连线属于「中间这段对话」：左虚线 — Shuffle — 右虚线。
               * 它跟着问候语一起垂直居中，随机图标正好落在整张卡片的中轴上，
               * 也是页面里唯一的随机切换入口（卡片外那套轮播控件已删除）。
               */}
              <div className="zzz-login-duo-bridge" data-state={duoState}>
                <span className="zzz-login-duo-wire" aria-hidden="true"/>
                <button className="zzz-login-duo-shuffle" data-testid="agent-shuffle" type="button" title="随机通讯" aria-label="随机通讯" onClick={shuffle} disabled={!canShuffle}>
                  <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 4.8h2.4c.9 0 1.5.5 2 1.1l2.4 4.2c.4.6 1.1 1.1 2 1.1H14"/><path d="M2 11.2h2.4c.9 0 1.5-.5 2-1.1"/><path d="M9.6 5.9c.4-.6 1.1-1.1 2-1.1H14"/><path d="m12.2 2.6 1.9 2.2-1.9 2.2M12.2 9l1.9 2.2-1.9 2.2"/></svg>
                </button>
                <span className="zzz-login-duo-wire" aria-hidden="true"/>
              </div>
            </div>

            {/*
             * 右：关联入口 / 二维码 / 绳匠。四态只换这一格的内容：
             * 槽位永远在第一行（与左头像同一条轨道），名字永远在第二行，
             * 下面的状态、取消、更新档案都只是往下加行，不会顶动头像和二维码。
             */}
            <div className="zzz-login-duo-right" data-state={duoState} data-testid={`duo-right-${duoState}`}>
              {duoState === 'idle' && <>
                <button className="zzz-login-duo-signin" data-testid="start-scan" type="button" onClick={onStart} disabled={busy || !onStart} aria-label="开启专属调频档案">
                  <span className="zzz-login-duo-slot zzz-login-duo-slot-add" aria-hidden="true">
                    <svg width="34" height="34" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="13" cy="11" r="5"/><path d="M4.5 26c0-4.8 3.8-8 8.5-8s8.5 3.2 8.5 8"/><path d="M25 8.5v6M22 11.5h6"/></svg>
                  </span>
                </button>
                {/* 名字行也是可点的：整块关联区都能点，不额外放大按钮 */}
                <button className="zzz-login-duo-name zzz-login-duo-cta" data-testid="start-label" type="button" onClick={onStart} disabled={busy || !onStart}>开启专属调频档案</button>
              </>}

              {duoState === 'connecting' && <>
                {/* 二维码原位替换关联图标，不弹 Modal */}
                <div className="zzz-login-duo-slot zzz-login-duo-slot-qr">
                  <div className={`zzz-login-qrwrap${masked ? ' zzz-login-masked' : ''}`} data-testid="qr-wrap">
                    {source
                      ? <img className="zzz-login-qr" src={source} alt={masked ? '已停止使用的登录二维码' : '米游社登录二维码'} width="200" height="200"/>
                      : <span className="zzz-login-spinner" aria-hidden="true"/>}
                    {masked && <div className="zzz-login-mask" aria-hidden="true">{busy && <span className="zzz-login-spinner"/>}</div>}
                  </div>
                </div>
                {/*
                 * 二维码下方**只留一行**：有效期与「刷新 / 取消」两个图标并排。
                 * 图标而不是文字：过期时三个文本按钮会把这一行挤到第二行（整页跟着跳）。
                 * 这一行与左侧名字行同高，idle ↔ 扫码卡片高度不变。
                 */}
                <span className="zzz-login-duo-meta">
                  <span className="zzz-login-duo-metatext" data-testid="qr-countdown">
                    {qrSeconds === null ? '正在申请二维码…' : qrSeconds > 0
                      ? <><span className="zzz-login-client">米游社 App</span> · 有效期 {fmtClock(qrSeconds)}</>
                      : '二维码已过期'}
                  </span>
                  {qrExpired && <button className="zzz-login-duo-iconbtn" data-testid="reissue-qr" type="button" onClick={onReissue} disabled={!onReissue} title="刷新二维码" aria-label="刷新二维码">
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13.6 8a5.6 5.6 0 1 1-1.9-4.2"/><path d="M13.8 1.8v3.4h-3.4"/></svg>
                  </button>}
                  <button className="zzz-login-duo-iconbtn" data-testid="cancel-link" type="button" onClick={onClose} disabled={!onClose} title="取消通讯" aria-label="取消通讯">
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>
                  </button>
                </span>
              </>}

              {(duoState === 'syncing' || duoState === 'linked') && <>
                {/*
                 * 绳匠头像槽：头像来自米游社账号域（Node 登录时 best-effort 取），
                 * 拿不到就用昵称首字当徽记，不要留一个空的人形圈。
                 */}
                <span className="zzz-login-duo-slot zzz-login-duo-slot-me" aria-hidden="true">
                  {meAvatar
                    ? <img src={meAvatar} alt="" width="96" height="96"/>
                    : duoState === 'linked'
                      ? <span className="zzz-login-duo-initial">{meName.slice(0, 1)}</span>
                      : <svg width="38" height="38" viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="20" cy="15" r="6.4"/><path d="M8 34c0-6.4 5.4-10.8 12-10.8S32 27.6 32 34"/></svg>}
                </span>
                {/* 「更新档案」跟在名字后面，不压头像、也不占额外一行 */}
                {/* 已扫码未确认：同一行位置换成一句短提示（不换行），确认后回到昵称 */}
                {awaitingConfirm
                  ? <span className="zzz-login-duo-name zzz-login-duo-hint" data-testid="confirm-hint">请在手机上确认</span>
                  : <span className="zzz-login-duo-namerow">
                    <span className="zzz-login-duo-name" data-testid="duo-nick">{meName}</span>
                    {duoState === 'linked' && <button className="zzz-login-duo-badge" data-testid="update-report" type="button" onClick={onStart} disabled={busy || !onStart} title="更新档案" aria-label="更新档案">
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13.6 8a5.6 5.6 0 1 1-1.9-4.2"/><path d="M13.8 1.8v3.4h-3.4"/></svg>
                    </button>}
                  </span>}
              </>}
            </div>
          </div>

          {/*
           * 同步进度条贴在卡片底部：文案与连线都在中间列里了，
           * 这里只留「读到哪了」的客观进度，不再重复一遍阶段文字。
           */}
          {syncing && <div className="zzz-login-duo-sync">
            <div className="zzz-login-syncbar" role="progressbar" data-testid="sync-bar"
                 aria-valuetext={`${syncBody} 已读取 ${syncCount} 条`}>
              <i className={`zzz-login-syncbar-fill${syncCount ? '' : ' zzz-login-syncbar-wait'}`}/>
            </div>
            <p className="zzz-login-syncmeta">
              <span className="zzz-login-syncstage">{syncStage}</span>
              <span className="zzz-login-syncnum">{syncCount ? `已读取 ${syncCount} 条调频记录` : '正在建立连接'}</span>
            </p>
          </div>}
        </div>

      </div>
      <section className="zzz-login-archive" data-testid="archive">
        {/*
         * 档案区不再有标题与示例切换：
         *   - 已解锁（`archive`）：只有「分享档案」这一颗按钮，前面那行标签整个不渲染；
         *   - 未解锁：直接铺一个示例，不摆「示例档案 / 欧皇 / 非酋」这种切换。
         */}
        {archive && <header className="zzz-login-archive-head">
          <button className="zzz-login-share" type="button" data-testid="share-report" onClick={onShare}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="3.4" r="1.9"/><circle cx="4" cy="8" r="1.9"/><circle cx="12" cy="12.6" r="1.9"/><path d="m5.7 7.1 4.6-2.6M5.7 8.9l4.6 2.6"/></svg>
            分享档案
          </button>
        </header>}
        {/*
         * 扫码 / 同步期间给下面这块档案区盖一层遮罩：
         * 数据还没到位，图表仍是示例或上一次的，不说明白会让人以为「已经更新完了」。
         * 只遮视觉、不加 transition，避免同步中图表按 1.2 秒的轮询节奏闪。
         */}
        {(scanning || syncing) && !error && (
          <div className="zzz-login-archive-mask" role="status" aria-live="polite" data-testid="archive-mask">
            <span className="zzz-login-spinner" aria-hidden="true"/>
            <span className="zzz-login-archive-mask-text">{syncing ? '正在更新档案…' : '等待手机扫码…'}</span>
          </div>
        )}
        {/*
         * 已解锁：整块换成真实统计组件（与示例同一套，只换数据源）。
         * 未解锁：渲染示例数据本身，而不是截图——图表能动、Tab 能切、指标是真的。
         * 同步中仍显示上一次成功的数据（或示例），避免图表反复跳动。
         */}
        {archive
          ? <ZzzReport key="personal" report={archive}/>
          : DEMO[0]?.report
            ? <ZzzReport key={`demo-${DEMO[0].key}`} report={DEMO[0].report}/>
            : DEMO[0]?.src
              ? <img
                  key={DEMO[0].key}
                  className="zzz-login-archive-img"
                  src={DEMO[0].src}
                  alt={`调频档案预览：${DEMO[0].label}`}
                  loading="lazy"
                  decoding="async"
                />
              : null}
      </section>
    </div>

    {message && <p className="zzz-login-error" role="alert">失败：{message}</p>}
  </section>;
}

/** Render only public, textual progress; no event object is spread onto DOM. */
/**
 * 进度展示：只留最近几条，并且把同一条重复出现的次数合并成 ×N。
 *
 * 原来是把所有事件原样列出，一次采集下来十几行，扫码时看着像日志窗口。
 * 用户只关心「现在到哪一步」，历史步骤留最近的做上下文就够了。
 */
export function CollectionStatus({ events = [], connection = '', limit = 4 }) {
  const all = [];
  for (const [index, event] of events.entries()) {
    const d = event?.data || {};
    let text = '';
    if (event.type === 'stage') text = safeText(d.label);
    else if (event.type === 'log') text = safeText(d.text);
    else if (event.type === 'account') {
      const nickname = safeText(d.nickname), uid = safeText(d.uid);
      text = `账号：${nickname || '已登录'}${uid ? `（UID ${uid}）` : ''}`;
    } else if (event.type === 'cancelled') text = `这次运行已结束：${safeText(d.reason, '已取消')}`;
    if (!text) continue;
    const prev = all.at(-1);
    // 连续同名的阶段合并：既短，又能看出「重试了几次」
    if (prev && prev.text === text) { prev.count += 1; prev.elapsed = d.elapsed; continue; }
    all.push({ key: `${d.seq ?? index}-${event.type}`, text, tone: d.tone, elapsed: d.elapsed, count: 1 });
  }
  const shown = all.slice(-limit);
  const hidden = all.length - shown.length;
  return <section className="zzz-login zzz-login-progress" aria-label="采集进度" data-testid="collection-status" data-total={all.length} data-hidden={hidden}>
    {hidden > 0 && <p className="zzz-login-more">前面还有 {hidden} 步</p>}
    {shown.length > 0 && <ol className="zzz-login-events">{shown.map(row =>
      <li key={row.key} data-tone={['ok', 'muted', 'warn', 'error'].includes(row.tone) ? row.tone : undefined}>
        <span>{row.text}{row.count > 1 && <span className="zzz-login-count">{` ×${row.count}`}</span>}</span>
        {Number.isFinite(row.elapsed) && row.elapsed >= 0 && <span className="zzz-login-elapsed">{(row.elapsed / 1000).toFixed(1)}s</span>}
      </li>)}
    </ol>}
    {connection === 'reconnecting' && <p className="zzz-login-connection" role="status">连接中断，正在重连…</p>}
    {connection === 'invalid-event' && <p className="zzz-login-connection" role="status">收到无效进度消息，等待后续更新…</p>}
  </section>;
}

/*
 * 状态机：通讯生命周期只有四态，用**一个** phase 字段表达，
 * 不用 started/busy/report 这些独立布尔去拼——那样很容易出现
 * 「弹窗关了但进度还在跑」「报表在但 phase 还是扫码」这类不一致。
 *
 *   idle      STATE 01  等待通讯（示例数据 + 扫码 CTA）
 *   scanning  STATE 02  建立通讯（二维码 Modal）
 *   syncing   STATE 03  回忆检索中（卡片接管进度）
 *   unlocked  STATE 04  档案已解锁（真实数据 + 更新 CTA）
 *
 * report 是**档案数据**，与 phase 分开存：重新授权/同步失败都不得把它清掉，
 * 否则用户已有的档案会退回示例。sample 只标记「当前 report 是示例」。
 *
 * 页面刷新后宿主能把上一次同步还回来（`initialReport` / `initialAccount`），
 * 这时首帧就该是 STATE 04：档案在、顶部绳匠头像也在，和「刚同步完」长得一样。
 */
const initialState = (report = null, account = null) => ({
  phase: report ? 'unlocked' : 'idle',
  status: report ? '已完成' : '等待扫码',
  busy: false,
  error: '',
  qr: null,
  masked: false,
  events: [],
  connection: '',
  report,
  sample: false,
  runId: null,
  account,
});
function closeSubscription(run) {
  run.stopRequested = true;
  const unsubscribe = run.unsubscribe;
  run.unsubscribe = null;
  if (unsubscribe) { try { unsubscribe(); } catch { /* cleanup must still abort */ } }
}

/**
 * adapter: start({signal}) -> {runId}; subscribe(runId,onEvent,onConnection)
 * -> unsubscribe; getReport(runId,{signal}) -> report.
 * onComplete(report,{runId}) runs once after retrieval. renderReport(report,
 * {runId}) may replace ZzzReport. No login or transport credentials are props.
 *
 * sampleReport (optional): an already-prepared report shown by the intro's
 * 「看示例报表」button. It never touches the adapter, so nothing is logged in
 * and nothing is fetched; the sample lives only in this component's state.
 *
 * demoImages (optional): [{ key, label, src }] shown in the archive demo tabs.
 * agentPool (optional): [{ name, greeting, lines, icon, weight }] for the rotating greeter.
 * Both are purely illustrative; omitting them degrades to a plain header.
 *
 * urlState (optional): { read(): 'home'|'sample'|'scan', write(view), subscribe(fn) }
 * lets the host mirror the view into the URL so refresh/back work. The component
 * never touches history itself — that stays the host's decision.
 *
 * initialReport / initialAccount (optional): the previous sync, restored by the
 * host (server-side resume or a local cache). They seed the unlocked state, so a
 * refreshed page looks exactly like the moment the sync finished — report below,
 * the runner's nickname/avatar at the top. They may arrive after mount; late
 * values only fill an empty state and never override a running flow.
 */
export function ZzzStatsApp({ adapter, onComplete, renderReport, sampleReport, demoImages, agentPool, urlState, initialReport = null, initialAccount = null }) {
  const [state, setState] = useState(() => initialState(initialReport, initialAccount));
  const [previousAdapter, setPreviousAdapter] = useState(() => adapter);
  if (previousAdapter !== adapter) {
    setPreviousAdapter(() => adapter);
    setState(initialState(initialReport, initialAccount));
  }
  const [, tick] = useState(0);
  const active = useRef(null);
  /* 关闭浮窗时保留的扫码会话；过期或续不上就丢弃。 */
  const resume = useRef(null);
  /* 最近一次扫码得到的账号身份：报表的 meta 只有昵称/UID，头像只在这条事件里。 */
  const lastAccount = useRef(null);
  const mounted = useRef(true);
  const complete = useRef(onComplete);
  complete.current = onComplete;

  function dispose() {
    const old = active.current;
    active.current = null; // invalidate before abort/unsubscribe can call back
    if (old) { old.finished = true; closeSubscription(old); old.controller.abort(); }
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; dispose(); };
  }, [adapter]);

  /*
   * 恢复的档案是**异步**到达的：宿主要等 `zzz_resume` 回来，浏览器要等 IndexedDB。
   * 首帧就带上的那份由 `initialState` 直接落位；晚到的在这里补进去。
   *
   * 只补「还空着」的位置：页面已经进入扫码/同步、或已经有真实档案（含用户主动
   * 打开的示例）时，眼前这一条流程才是他要看的，不能被晚到的缓存顶掉。
   */
  useEffect(() => {
    if (!initialReport && !initialAccount) return;
    setState(previous => {
      if (previous.phase !== 'idle' || previous.report || previous.sample || previous.events.length) return previous;
      return {
        ...previous,
        phase: initialReport ? 'unlocked' : previous.phase,
        status: initialReport ? '已完成' : previous.status,
        report: initialReport ?? null,
        account: initialAccount ?? null,
      };
    });
  }, [initialReport, initialAccount]);

  // This effect never starts I/O. StrictMode's effect replay cannot create runs.
  useEffect(() => {
    if (!state.qr?.expiresAt || state.masked || !state.busy) return undefined;
    const timer = setInterval(() => {
      tick(value => value + 1);
      if (Date.now() >= state.qr.expiresAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [state.qr, state.masked, state.busy]);

  const current = run => mounted.current && active.current === run && !run.controller.signal.aborted;
  const update = (run, fn) => { if (current(run)) setState(previous => current(run) ? fn(previous) : previous); };

  /**
   * 显示示例报表：只改本地 state，不碰 adapter。
   * 先 dispose() 是为了让「正在扫码时点示例」也安全——否则后台 run 会继续跑。
   */
  function showSample() {
    if (!sampleReport) return;
    dispose();
    setState({ ...initialState(), sample: true, report: sampleReport, status: '示例报表' });
  }
  /**
   * 关掉浮窗/示例，回到落地页。
   *
   * 扫码不取消后端已发起的 run：服务端会继续等扫码，进度也都留在 run.events 里。
   * 这里只退订前端事件流，把 runId 与二维码存进 resume；再次点开始时若码未过期，
   * 直接续上原 run（SSE 重放历史事件），省掉一次「申请二维码」的往返。
   */
  function closeFlow() {
    const keep = active.current && !active.current.finished && active.current.runId
      ? { runId: active.current.runId, qr: state.qr, masked: state.masked }
      : null;
    dispose();
    resume.current = keep;
    /*
     * 关掉弹窗只回到 idle；**已有个人档案要留着**。
     * 否则「取消授权」会把上次同步好的档案清成示例。
     */
    setState(previous => ({
      ...initialState(),
      report: previous.sample ? null : previous.report,
      account: previous.sample ? null : previous.account,
      phase: previous.report && !previous.sample ? 'unlocked' : 'idle',
    }));
  }

  /*
   * URL 同步：视图（首页/示例/扫码）写进 URL，刷新与浏览器后退都能回到原处。
   * 组件本身不碰 history —— 通过 urlState 交给宿主，宿主可以换成 hash 或路由库。
   */
  const restored = useRef(false);
  const view = state.phase === 'scanning' ? 'scan' : state.report ? (state.sample ? 'sample' : 'report') : 'home';
  const urlApi = useRef(urlState);
  urlApi.current = urlState;
  /*
   * 首帧不写 URL：那时还没读 URL 还原视图，写了会把 ?view=sample 冲掉。
   * restore 完成后（restored.current 已置位）才允许回写。
   */
  useEffect(() => {
    if (!restored.current) return;
    try { urlApi.current?.write?.(view); } catch { /* 宿主 URL 写失败不影响功能 */ }
  }, [view]);
  /*
   * 首次挂载时按 URL 还原视图（刷新场景）。只在挂载时读一次，
   * 之后由 write 维护，避免和用户操作互相打架。
   */
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const initial = urlApi.current?.read?.();
      if (initial === 'sample') showSample();
    } catch { /* 读 URL 失败就保持首页 */ }
  }, []);

  useEffect(() => {
    const subscribe = urlApi.current?.subscribe;
    if (!subscribe) return undefined;
    // 浏览器后退/前进：只还原三个入口态，report 需要 runId 才能重建，交给宿主处理
    return subscribe(next => {
      if (next === 'home') closeFlow();
      else if (next === 'sample') showSample();
    });
  }, [urlState]);

  async function begin() {
    // A pending start has no QR to reissue. Guard rapid double-clicks without
    // relying on React's next render to disable buttons.
    if (!mounted.current || active.current?.starting) return;
    dispose();
    const run = { controller: new AbortController(), starting: true, finished: false, lastSeq: 0, unsubscribe: null, stopRequested: false, runId: null };
    active.current = run;
    setState(previous => ({ ...initialState(), phase: 'scanning', busy: true, status: '正在申请二维码…',
                          report: previous.sample ? null : previous.report,
                          sample: previous.sample, account: previous.account }));
    const fail = message => {
      if (!current(run)) return;
      run.finished = true;
      closeSubscription(run);
      update(run, s => ({ ...s, phase: s.report && !s.sample ? 'unlocked' : 'scanning', busy: false, status: '处理失败',
                          masked: Boolean(s.qr), connection: '', error: safeText(message, '操作失败，请重新开始') }));
    };
    const receive = event => {
      if (!current(run) || run.finished) return;
      const projected = projectEvent(event);
      if (!projected) return;
      const { type, data } = projected;
      if (data.seq && data.seq <= run.lastSeq) return;
      if (data.seq) run.lastSeq = data.seq;
      update(run, s => ({ ...s, events: [...s.events, projected] }));
      /*
       * 遮罩是单向的：一旦离开扫码前阶段就永不再揭开（同一次 run 内）。
       * 白名单判定 + 单向锁定，避免后端多推一个阶段名时把码又露出来。
       */
      if (type === 'stage') update(run, s => ({ ...s, status: data.label,
        masked: s.masked || !PRESCAN_STAGES.has(data.label),
        /* 离开扫码前阶段 = 授权已完成：弹窗收掉、卡片接管进度 */
        phase: PRESCAN_STAGES.has(data.label) ? s.phase : 'syncing' }));
      else if (type === 'qr') update(run, s => {
        /*
         * 新二维码只在「还没扫码」时揭开遮罩。
         * 已经扫码（masked 已置位）之后又来一张码，多半是失败重试——
         * 这时不该把旧码重新露出来让人再扫一次，状态文案会说明发生了什么。
         */
        const revealed = s.masked && s.qr;
        /*
         * 优先用服务端的 issuedAt：SSE 重放旧事件时，按「本地收到时刻 + TTL」算
         * 会让早已过期的码重新变成满倒计时。拿不到 issuedAt 才退回本地时间。
         */
        const issued = Number.isFinite(data.issuedAt) ? data.issuedAt : Date.now();
        return { ...s, qr: { dataUrl: data.dataUrl, ttlMs: data.ttlMs, expiresAt: data.ttlMs ? issued + data.ttlMs : null },
                 masked: revealed ? s.masked : false, status: revealed ? s.status : '等待扫码' };
      });
      else if (type === 'account') {
        lastAccount.current = { nickname: safeText(data.nickname), uid: safeText(data.uid), avatar: data.avatar ?? null };
        update(run, s => ({ ...s, phase: 'syncing', masked: true, status: '已登录并查到角色', account: lastAccount.current }));
      }
      else if (type === 'error') fail(data.message);
      else if (type === 'cancelled') {
        run.finished = true;
        closeSubscription(run);
        update(run, s => ({ ...s, phase: s.report && !s.sample ? 'unlocked' : 'idle', busy: false,
                          masked: Boolean(s.qr), status: '这次运行已取消', connection: '' }));
      } else if (type === 'done') {
        run.finished = true; // duplicate/replayed done cannot fetch twice
        closeSubscription(run);
        update(run, s => ({ ...s, phase: 'syncing', masked: true, status: '正在生成报表…', connection: '' }));
        Promise.resolve().then(() => {
          if (!current(run)) return undefined;
          return adapter.getReport(run.runId, { signal: run.controller.signal });
        }).then(report => {
          if (!current(run)) return;
          if (!report || typeof report !== 'object') { fail('没有收到有效报表，请重新开始'); return; }
          update(run, s => ({ ...s, phase: 'unlocked', busy: false, status: '已完成', report, sample: false }));
          /*
           * 账号身份要一起交给宿主：报表里没有头像，宿主想「下次刷新还显示这个人」
           * 只能在这里把它随报表一起存下来。
           * Host callback errors are not transport failures and must not trigger
           * another fetch, clear the report, or leak an arbitrary error message.
           */
          try { complete.current?.(report, { runId: run.runId, account: lastAccount.current }); } catch { /* host owns callback errors */ }
        }).catch(error => { if (current(run)) fail(error?.message); });
      }
    };
    /*
     * 续上刚才关掉的那次扫码：直接重订阅原 run，SSE 会重放 qr/stage 事件，
     * 二维码与进度原样回来，不必再申请一张新码。
     *
     * 判据只有一条：**已经过去三分之二就换新的**。
     * 剩最后三分之一还让用户扫，多半是扫了没反应、再重来一次；
     * 不纠结最后几秒的利用率。
     */
    const kept = resume.current;
    resume.current = null;
    const elapsedRatio = kept?.qr?.expiresAt && kept?.qr?.ttlMs
      ? (Date.now() - (kept.qr.expiresAt - kept.qr.ttlMs)) / kept.qr.ttlMs
      : 0;
    if (kept && elapsedRatio < 2 / 3) {
      run.runId = kept.runId;
      run.starting = false;
      setState(previous => ({ ...initialState(), phase: kept.masked ? 'syncing' : 'scanning', busy: !kept.masked,
                 qr: kept.qr ?? null, masked: Boolean(kept.masked),
                 status: kept.masked ? '已登录并查到角色' : '等待扫码',
                 report: previous.sample ? null : previous.report,
                 sample: previous.sample, account: previous.account }));
      try {
        const stop = adapter.subscribe(run.runId, receive, connection => {
          if (!current(run) || run.finished) return;
          update(run, s => ({ ...s, connection: ['connected', 'reconnecting', 'invalid-event'].includes(connection) ? connection : '' }));
        });
        if (typeof stop !== 'function') throw new Error('采集适配器没有提供取消订阅方法');
        run.unsubscribe = stop;
        if (run.stopRequested || !current(run)) closeSubscription(run);
        return;
      } catch {
        // 续不上就安静地开新 run，不把用户卡在这里
        dispose();
        active.current = run;
        setState(previous => ({ ...initialState(), phase: 'scanning', busy: true, status: '正在申请二维码…',
                          report: previous.sample ? null : previous.report,
                          sample: previous.sample, account: previous.account }));
      }
    }
    try {
      const result = await adapter.start({ signal: run.controller.signal });
      if (!current(run)) return;
      if (typeof result?.runId !== 'string' || !result.runId) throw new Error('服务没有返回有效 runId');
      run.runId = result.runId;
      run.starting = false;
      update(run, s => ({ ...s, runId: run.runId, status: '等待扫码' }));
      // subscribe is allowed to replay events synchronously, including done.
      const stop = adapter.subscribe(run.runId, receive, connection => {
        if (!current(run) || run.finished) return;
        update(run, s => ({ ...s, connection: ['connected', 'reconnecting', 'invalid-event'].includes(connection) ? connection : '' }));
      });
      if (typeof stop !== 'function') throw new Error('采集适配器没有提供取消订阅方法');
      run.unsubscribe = stop;
      if (run.stopRequested || !current(run)) closeSubscription(run);
    } catch (error) {
      run.starting = false;
      if (current(run)) fail(error?.message);
    }
  }

  const countdown = state.qr?.expiresAt ? Math.max(0, Math.ceil((state.qr.expiresAt - Date.now()) / 1000)) : null;
  /*
   * 右上角动作交给 ZzzReport 的 actions 插槽，落在标题行右端、与仓库链接同级
   * （早先「重新采集」单独占一整行，看起来像页面主操作，喧宾夺主）。
   * 示例态与真实采集态共用同一套渲染，只换按钮：示例给「返回扫码」。
   * 宿主自绘报表（renderReport）时也保留这个入口。
   */
  /*
   * 档案数据与 phase 分开：
   * - 有个人档案（unlocked）→ 下方渲染它，CTA 变「更新」
   * - 只有示例 → 下方渲染示例，CTA 是「开启」
   * - 同步中 → 下方继续显示上一次的（个人档案优先，否则示例），不渲染半成品
   * 所以这里不再有「用报表整页替换首页」的分支：报表就长在首页里。
   */
  const personal = state.report && !state.sample ? state.report : null;
  /*
   * archive 只表示**真实个人档案**。示例由 LoginPanel 自己从 demoImages 取，
   * 不要把示例塞进 archive——那会让 CTA 误判成「已解锁」。
   */
  const archive = personal;
  const phase = state.phase === 'unlocked' && !personal ? 'idle' : state.phase;
  function share() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', 'report');
      navigator.clipboard?.writeText?.(url.toString());
    } catch { /* 分享失败不影响页面 */ }
  }
  return <div className="zzz-login zzz-login-app" data-testid="zzz-stats-app" data-phase={phase}>
    <LoginPanel qr={state.qr} countdown={countdown} masked={state.masked} status={state.status} busy={state.busy}
                      error={state.error} started={phase === 'scanning'} events={state.events}
                      connection={state.connection} account={state.account} phase={phase} archive={archive}
      onStart={active.current?.starting ? undefined : begin}
      onReissue={active.current?.starting ? undefined : begin}
      onRestart={active.current?.starting ? undefined : begin}
      onClose={closeFlow}
      onShare={share}
      onSample={sampleReport ? showSample : undefined}
      demoImages={demoImages} agentPool={agentPool} sampleReport={sampleReport}/>
  </div>;
}
