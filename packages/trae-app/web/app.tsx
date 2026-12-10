/**
 * 应用页面：扫码同步 + 报表。
 *
 * 只做两件事：把 Kit 的 `callTool` 包成几个具名调用，然后按「空闲 / 扫码 / 完成 / 失败」
 * 四态渲染。报表本体直接用报表包的 React 组件 `ZzzReport`，不另做一套 UI ——
 * 本地 Web 服务、DSH 和这个 App 看到的都是同一份组件与口径。
 *
 * 二维码与完整报表只走 `visibility: ['app']` 的工具，模型那边拿不到。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MountedApp } from '@byted-trae/trae-app-kit/web';
import { ZzzReport } from '@atian25/zzz-stats-report';
import type { Report } from '@atian25/zzz-stats-report';
import type { AppState, PollPayload, RunEventPayload } from '../shared/schema.js';

/** 轮询间隔：一次采集约 1~2 分钟，1.5 秒已经够顺滑，也不至于把宿主刷爆。 */
const POLL_MS = 1500;
/** 扫码之前只有这两个阶段，之外的阶段都说明码已经用掉了。 */
const PRESCAN_STAGES = new Set(['申请二维码', '二维码已生成，等待扫码']);
const STAGE_TEXT: Record<string, string> = {
  申请二维码: '正在申请登录二维码…',
  '二维码已生成，等待扫码': '等待扫码：请用米游社 App 扫码授权',
  '已扫码，等待确认': '已收到扫码，请在手机上确认授权',
  '已登录并查到角色': '已登录，正在读取角色…',
  开始取数: '正在读取调频记录…',
  采集完成: '取数完成，正在整理档案…',
  构建报表: '正在生成调频档案…',
  完成: '完成',
  已取消: '已取消',
  失败: '同步失败',
};

type Phase = 'idle' | 'scanning' | 'ready' | 'failed';

/** 地址栏里那条数据的锚点：`#run=<runId>`。 */
const RUN_HASH = /(?:^|[#&])run=([A-Za-z0-9_-]{1,64})/;

const readRunFromHash = (): string | null => {
  const matched = RUN_HASH.exec(window.location.hash || '');
  return matched ? matched[1] : null;
};

/**
 * 把当前这条同步写进地址栏（或抹掉）。
 *
 * 扫码完成后地址栏就是这条数据的直链：刷新、收藏、**发给别人**都能打开同一份档案。
 * 已完成的报表不校验归属（`zzz_get_report` 走 `sharedReport`），所以这是一条
 * 真正的分享链接；但扫码期间的事件（含二维码）仍只回给发起人。
 *
 * 宿主是沙箱 iframe 时 `history` 可能被限制，失败就静默跳过——功能不受影响，
 * 只是地址栏不带锚点。
 */
const writeRunHash = (runId: string | null): void => {
  const next = runId ? `#run=${runId}` : '';
  if ((window.location.hash || '') === next) return;
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${next}`);
  } catch {
    // 沙箱里 replaceState 可能抛错：忽略，页面内的状态照旧。
  }
};

interface Client {
  callTool(args: { name: string; arguments: Record<string, unknown> }): Promise<unknown>;
}

const textOf = (error: unknown): string => (error instanceof Error ? error.message : String(error ?? '操作失败'));

function resultText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? [];
  for (const item of content) if (typeof item?.text === 'string' && item.text.trim()) return item.text.trim();
  return '工具调用失败';
}

/** 统一走 `structuredContent`：业务失败（isError）一律抛出，由面板显示成可读错误。 */
async function callTool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if ((result as { isError?: boolean }).isError) throw new Error(resultText(result));
  const structured = (result as { structuredContent?: unknown }).structuredContent;
  if (!structured || typeof structured !== 'object') throw new Error('宿主没有返回结构化结果');
  return structured as T;
}

const qrOf = (events: RunEventPayload[]): { dataUrl: string; issuedAt: number; ttlMs: number } | null => {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i].type !== 'qr') continue;
    const data = events[i].data ?? {};
    const dataUrl = typeof data.dataUrl === 'string' ? data.dataUrl : '';
    // 只认 SDK 本地编码出来的 PNG data URL，不加载任何远端图片。
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) continue;
    return {
      dataUrl,
      issuedAt: Number.isFinite(data.issuedAt) ? Number(data.issuedAt) : Date.now(),
      ttlMs: Number.isFinite(data.ttlMs) ? Number(data.ttlMs) : 0,
    };
  }
  return null;
};

const clock = (seconds: number): string => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function Root({ client, state }: { client: () => Client | null; state: AppState }) {
  const hashedRun = readRunFromHash();
  const [phase, setPhase] = useState<Phase>(
    hashedRun ? 'scanning' : state.status === 'ready' ? 'ready' : state.status === 'scanning' ? 'scanning' : 'idle',
  );
  const [runId, setRunId] = useState<string | null>(hashedRun ?? state.runId);
  /* 带着 #run 打开时，第一次轮询之前还不知道这条数据是「还在跑 / 已完成 / 已过期」。 */
  const [resuming, setResuming] = useState(Boolean(hashedRun));
  const [stage, setStage] = useState('');
  const [events, setEvents] = useState<RunEventPayload[]>([]);
  const [nickname, setNickname] = useState<string | null>(state.nickname);
  /* null=还不知道（第一次轮询前）；false=用分享链接打开的别人那一份，只读。 */
  const [owner, setOwner] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  const qr = useMemo(() => qrOf(events), [events]);
  const masked = Boolean(qr) && !PRESCAN_STAGES.has(stage);
  const remaining = qr ? Math.max(0, Math.round((qr.issuedAt + qr.ttlMs - Date.now()) / 1000)) : 0;

  useEffect(() => {
    if (!qr || masked) return undefined;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [qr, masked, tick]);

  const start = useCallback(async () => {
    const current = client();
    if (!current) { setError('应用还在连接宿主，请稍后再试。'); return; }
    setBusy(true);
    setError('');
    setReport(null);
    setEvents([]);
    setStage('申请二维码');
    seq.current = 0;
    try {
      if (runId) await callTool(current, 'zzz_cancel_run', { runId }).catch(() => undefined);
      const started = await callTool<{ runId: string | null; message: string }>(current, 'zzz_start_scan', {});
      if (!started?.runId) { setError(started?.message || '没能开始这次同步'); setPhase('failed'); return; }
      setRunId(started.runId);
      setResuming(false);
      writeRunHash(started.runId);
      setPhase('scanning');
    } catch (cause) {
      setError(textOf(cause));
      setPhase('failed');
    } finally {
      setBusy(false);
    }
  }, [client, runId]);

  const cancel = useCallback(async () => {
    const current = client();
    if (!current || !runId) return;
    setBusy(true);
    try {
      await callTool(current, 'zzz_cancel_run', { runId });
    } catch {
      // 取消失败不阻塞用户离开：run 会自己按 TTL 回收。
    } finally {
      setBusy(false);
      setPhase('idle');
      setResuming(false);
      setRunId(null);
      setEvents([]);
      setStage('');
      writeRunHash(null);
    }
  }, [client, runId]);

  /* 扫码期间的轮询：只取增量事件，完成后自动停止。 */
  useEffect(() => {
    if (phase !== 'scanning' || !runId) return undefined;
    const current = client();
    if (!current) return undefined;
    let alive = true;
    let timer = 0;
    const tickOnce = async () => {
      try {
        const snapshot = await callTool<PollPayload>(current, 'zzz_poll_run', { runId, afterSeq: seq.current });
        if (!alive) return;
        setOwner(snapshot.owner !== false);
        setResuming(false);
        if (snapshot.status === 'missing') {
          setError(snapshot.error || '这次同步已结束，请重新开始。');
          setPhase('failed');
          return;
        }
        const fresh = snapshot.events ?? [];
        if (fresh.length) {
          seq.current = Math.max(seq.current, ...fresh.map((event) => event.seq));
          setEvents((previous) => [...previous, ...fresh].slice(-200));
        }
        if (snapshot.stage) setStage(snapshot.stage);
        if (snapshot.nickname) setNickname(snapshot.nickname);
        if (snapshot.status === 'ready') { setPhase('ready'); return; }
        if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
          setError(snapshot.error || '同步没有成功，请重新开始。');
          setPhase('failed');
          return;
        }
        timer = window.setTimeout(tickOnce, POLL_MS);
      } catch (cause) {
        if (!alive) return;
        setError(textOf(cause));
        timer = window.setTimeout(tickOnce, POLL_MS * 2);
      }
    };
    void tickOnce();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [phase, runId, client]);

  /* 取报表：只在真正要渲染时取一次（完整报表可能上百 KB，别每 1.5 秒搬一遍）。 */
  useEffect(() => {
    if (phase !== 'ready' || !runId || report) return undefined;
    const current = client();
    if (!current) return undefined;
    let alive = true;
    void (async () => {
      try {
        const data = await callTool<{ report: Record<string, unknown> }>(current, 'zzz_get_report', { runId });
        if (alive) setReport(data.report as unknown as Report);
      } catch (cause) {
        if (alive) setError(textOf(cause));
      }
    })();
    return () => { alive = false; };
  }, [phase, runId, report, client]);

  const rows = useMemo(() => {
    const list: Array<{ key: string; text: string; tone?: string }> = [];
    for (const event of events) {
      if (event.type === 'stage' && event.data?.label) {
        list.push({ key: `s${event.seq}`, text: String(event.data.label), tone: event.data.tone ? String(event.data.tone) : undefined });
      } else if (event.type === 'error' && event.data?.message) {
        list.push({ key: `e${event.seq}`, text: String(event.data.message), tone: 'error' });
      }
    }
    return list.slice(-4);
  }, [events]);

  const head = (
    <div className="zzz-shell-head">
      <h1 className="zzz-shell-title">绝区零 · 调频档案</h1>
      {nickname && <span className="zzz-shell-sub">{nickname}</span>}
      <span className="zzz-grow" />
      {phase === 'ready' && owner !== false && (
        <button className="zzz-btn" type="button" onClick={() => { void start(); }} disabled={busy}>重新同步</button>
      )}
    </div>
  );

  return (
    <div className="zzz-shell">
      {head}
      {phase === 'idle' && (
        <section className="zzz-card">
          <p className="zzz-intro-eyebrow">ZENLESS ZONE ZERO</p>
          <h2 className="zzz-intro-title">绳匠专属调频档案</h2>
          <p className="zzz-intro-text">
            用米游社 App 扫码授权，读取你在《绝区零》里的调频记录：总抽数、出金、不歪率、
            每 UP 平均抽数，以及每个频道的出金明细。数据只在本次会话里使用，不会保存到别处。
          </p>
          <button className="zzz-btn zzz-btn-primary" type="button" onClick={() => { void start(); }} disabled={busy}>
            {busy ? '正在连接…' : '开启我的调频档案'}
          </button>
          {error && <p className="zzz-error" role="alert">{error}</p>}
        </section>
      )}

      {phase === 'scanning' && resuming && !qr && (
        <section className="zzz-card">
          <div className="zzz-loading"><span className="zzz-dot" aria-hidden="true" />正在找回这条档案…</div>
        </section>
      )}

      {/*
       * 分享链接打开的别人那一份：扫码期间只显示等待，不显示二维码——
       * 事件（含 qr）不外发，而且这张码是 TA 的登录凭据，不该给别人扫。
       */}
      {phase === 'scanning' && owner === false && (
        <section className="zzz-card">
          <div className="zzz-loading"><span className="zzz-dot" aria-hidden="true" />TA 还在同步这份档案，完成后会自动出现</div>
        </section>
      )}

      {phase === 'scanning' && owner !== false && (qr || !resuming) && (
        <section className="zzz-card">
          <div className="zzz-qr-area">
            <div className="zzz-qr-box" data-masked={masked ? 'true' : 'false'}>
              {qr ? <img src={qr.dataUrl} alt={masked ? '已失效的登录二维码' : '米游社登录二维码'} width={200} height={200} /> : null}
              {masked && <div className="zzz-qr-mask">{busy ? '处理中…' : '这张码已不再使用'}</div>}
            </div>
            <div className="zzz-qr-side">
              <p className="zzz-stage"><span className="zzz-dot" aria-hidden="true" />{STAGE_TEXT[stage] ?? (stage || '正在建立通讯…')}</p>
              {qr && !masked && (
                <p className="zzz-countdown" data-expired={remaining <= 0 ? 'true' : 'false'}>
                  {remaining > 0 ? `二维码有效期 ${clock(remaining)}` : '二维码已过期，请重新获取'}
                </p>
              )}
              <ol className="zzz-events">
                {rows.map((row) => (
                  <li key={row.key} data-tone={row.tone}>{STAGE_TEXT[row.text] ?? row.text}</li>
                ))}
              </ol>
              <div className="zzz-actions">
                <button className="zzz-btn" type="button" onClick={() => { void start(); }} disabled={busy}>重新获取二维码</button>
                <button className="zzz-btn" type="button" onClick={() => { void cancel(); }} disabled={busy}>取消</button>
              </div>
              {error && <p className="zzz-error" role="alert">{error}</p>}
            </div>
          </div>
        </section>
      )}

      {phase === 'failed' && (
        <section className="zzz-card">
          <p className="zzz-intro-text">
            {owner === false ? '这份档案暂时打不开：' : '这次同步没有成功：'}{error || '请重试一次。'}
          </p>
          {/* 分享链接的访客没有「重来」可点：那条 run 不是他的，要重新同步得从自己的入口开始。 */}
          {owner !== false && <button className="zzz-btn zzz-btn-primary" type="button" onClick={() => { void start(); }} disabled={busy}>重新开始</button>}
        </section>
      )}

      {phase === 'ready' && (
        report
          ? <div className="zzz-report-wrap"><ZzzReport report={report} /></div>
          : <div className="zzz-loading"><span className="zzz-dot" aria-hidden="true" />正在生成调频档案…{error && `（${error}）`}</div>
      )}
    </div>
  );
}
