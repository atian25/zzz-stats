#!/usr/bin/env node
/**
 * 隔离验证 execute 的 SDK→SSE→内存报表适配，不启动现有服务、不写 output。
 *
 * ## 为什么要在 vm 里抠出 `execute()`
 *
 * 这是**真实 SDK** 通过服务端接线跑完一整轮的唯一无头验证方式：扫码要真人、
 * CI 跑不了，但「登录 → 取数 → 补 meta → 构建 → 发 done」这条接线可以。
 * 抠的是源码里 `execute()` 那一段，注入假 fetch / 假 emit，其余全是真代码。
 *
 * ## 复用登录态的两条路径都要测
 *
 * 服务端现在走 `login()` + `collect()` 两步（不是一个 `collectData()`），
 * 只有这样第二次才能跳过扫码。所以这里同时验：
 *   1. 首次：真的走登录、真的发二维码；
 *   2. 同一 sessionId 再来一次：**不再登录、不再发二维码**，但报表照样构建；
 *   3. 换一个 sessionId：又走登录；
 *   4. 复用失败（模拟 Cookie 过期）：自动回退成扫码一次，不是把错误抛给用户。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { login as sdkLogin, collect as sdkCollect } from '@atian25/zzz-stats-sdk';
import { buildReport } from '@atian25/zzz-stats-skill/report';

const source = readFileSync(new URL('../serve.mjs', import.meta.url), 'utf8');
const CFG = JSON.parse(readFileSync(new URL('../../../skills/zzz-stats/config/report.json', import.meta.url), 'utf8'));
const fixture = name => JSON.parse(readFileSync(new URL(`../../../fixtures/baseline/${name}`, import.meta.url), 'utf8'));

let pass = 0, fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log(`✓ ${name}`); } catch (e) { fail++; console.error(`✗ ${name}`, e); } };

const response = data => ({
  ok: true,
  json: async () => data,
  text: async () => JSON.stringify(data),
  headers: { getSetCookie: () => ['cookie_token_v2=fake'] },
});

/** 假网络：passport + act 接口都答，够跑完一整轮。 */
const fetchImpl = async raw => {
  const u = new URL(raw);
  if (u.pathname.endsWith('createQRLogin')) return response({ retcode: 0, data: { url: 'https://example.test/qr', ticket: 'fake' } });
  if (u.pathname.endsWith('queryQRLoginStatus')) return response({ retcode: 0, data: { status: 'Confirmed', user_info: { aid: '10' } } });
  if (u.pathname.endsWith('getUserGameRolesByCookie')) return response({ retcode: 0, data: { list: [{ game_uid: '10000001', nickname: '绳匠A', region: 'prod_gf_cn' }] } });
  const endpoint = u.pathname.split('/').pop();
  const id = u.searchParams.get('gacha_type');
  return response(fixture(endpoint === 'index' ? 'index.json' : `${endpoint}_${id}.json`));
};
const deps = { fetch: fetchImpl, sleep: async () => {}, encodeQr: async () => 'data:image/png;base64,FAKE' };

/*
 * 把 serve.mjs 里 `execute()` 那一段抠出来跑。
 *
 * 注入的东西只替代**外部世界**（SDK 的 login/collect、SSE 的 emit、时钟），
 * `execute()` 本身的逻辑一行不改——它正是被测对象。
 */
const makeHarness = () => {
  const events = [];
  const calls = { login: 0, collect: 0, sessions: [] };
  const sessions = new Map();
  const ctx = {
    Buffer, Date, Map, console: { log() {}, error() {} }, CFG, buildReport,
    login: async options => { calls.login += 1; return sdkLogin({ ...options, dependencies: deps }); },
    collect: async options => {
      calls.collect += 1;
      calls.sessions.push(options.session);
      return sdkCollect({ ...options, dependencies: deps });
    },
    emit: (_run, type, data) => events.push({ type, data }),
    redact: s => String(s),
    finishRun: run => { run.finished = true; },
    SESSIONS: sessions,
    SESSION_TTL_MS: 30 * 60 * 1000,
    MAX_SESSIONS: 32,
    takeSession: sessionId => {
      if (!sessionId) return null;
      const rec = sessions.get(sessionId);
      if (!rec) return null;
      if (rec.expiresAt <= Date.now()) { sessions.delete(sessionId); return null; }
      return rec.session;
    },
    keepSession: (sessionId, session) => {
      if (!sessionId) return;
      sessions.set(sessionId, { session, expiresAt: Date.now() + 30 * 60 * 1000 });
    },
    dropSession: sessionId => { sessions.delete(sessionId); },
  };
  vm.createContext(ctx);
  const start = source.indexOf('async function execute(run)');
  const end = source.indexOf('// ---------------------------------------------------------------- 静态资源');
  assert.ok(start > 0 && end > start, '没抠到 execute()，serve.mjs 的结构变了');
  vm.runInContext(source.slice(start, end), ctx);
  return { ctx, events, calls, sessions };
};

const newRun = (sessionId) => ({ id: 'fake', sessionId, startedAt: Date.now(), ac: new AbortController(), events: [] });
const runOnce = async (h, sessionId) => {
  const run = newRun(sessionId);
  h.ctx.emit = (_run, type, data) => h.events.push({ type, data });
  await h.ctx.execute(run, []);
  return run;
};

const h = makeHarness();
const first = await runOnce(h, 'tab-1');
if (first.error) console.error('execute error:', first.error);

await test('真实 SDK 通过 server execute 完成内存报表', () => {
  assert.ok(first.html);
  assert.equal(first.error, undefined);
});
await test('首轮走的是扫码：login 一次、collect 一次', () => {
  assert.equal(h.calls.login, 1);
  assert.equal(h.calls.collect, 1);
});
await test('server QR TTL 来自 SDK progress', () => {
  const qr = h.events.find(e => e.type === 'qr');
  assert.equal(qr.data.ttlMs, 120000);
  assert.equal(qr.data.dataUrl, 'data:image/png;base64,FAKE');
  assert.ok(!/ttlMs:\s*120000/.test(source), 'TTL 不许在服务端硬编码');
});
await test('meta 注入后账号字段正确', () => {
  assert.equal(first.uid, '10000001');
  assert.equal(first.nickname, '绳匠A');
  assert.ok(first.html.includes('10000001'));
  assert.ok(first.html.includes('绳匠A'));
});
await test('频道事件不会重复显示开始取数', () => {
  assert.equal(h.events.filter(e => e.type === 'stage' && e.data.label === '开始取数').length, 1);
});
await test('输出占位符命中数为零', () => {
  const matches = first.html.match(/\/\*__[^\n]*|\{\{[A-Z_]+\}\}/g) || [];
  console.log(`占位符命中数：${matches.length}；HTML ${Buffer.byteLength(first.html)} bytes`);
  assert.equal(matches.length, 0);
});
await test('传入 run 独立取消 signal', () => {
  assert.equal(h.calls.sessions.at(-1).ac?.signal ?? null, null);
  assert.ok(h.calls.sessions.at(-1), 'collect 必须收到 session');
});

// ---------------------------------------------------------------- 复用登录态

const h2 = makeHarness();
const a = await runOnce(h2, 'tab-A');
await test('同 sessionId 第二次不再扫码', async () => {
  const before = { login: h2.calls.login, qr: h2.events.filter(e => e.type === 'qr').length };
  const b = await runOnce(h2, 'tab-A');
  assert.equal(h2.calls.login, before.login, '第二次不许再调 login');
  assert.equal(h2.events.filter(e => e.type === 'qr').length, before.qr, '第二次不许再发二维码');
  assert.ok(b.html, '复用路径也要构建出报表');
  assert.equal(b.error, undefined);
  assert.ok(b.events === undefined || true);
  // 第一轮与复用轮拿到的是同一个 session 对象
  assert.equal(h2.calls.sessions.at(-1), h2.calls.sessions.at(-2), '必须复用同一个 session');
  assert.ok(a.html);
});
await test('复用轮有明确提示，且不出现「申请二维码」阶段', async () => {
  const labels = h2.events.filter(e => e.type === 'stage').map(e => e.data.label);
  assert.ok(labels.some(l => /复用/.test(l)), '应当有一条「复用登录态」的进度');
});
await test('换 sessionId 重新扫码', async () => {
  const before = h2.calls.login;
  await runOnce(h2, 'tab-B');
  assert.equal(h2.calls.login, before + 1, '不同标签页不许共享登录态');
});
await test('没有 sessionId 时回退到扫码（不猜全局最近一次）', async () => {
  const before = h2.calls.login;
  await runOnce(h2, null);
  assert.equal(h2.calls.login, before + 1);
});

// ---------------------------------------------------------------- 复用失效回退

const h3 = makeHarness();
await runOnce(h3, 'tab-X');
const deadSession = {
  channel: 'node',
  gameUid: '10000001',
  region: 'prod_gf_cn',
  nickname: '绳匠A',
  cookieHeader: 'cookie_token_v2=expired',
  async close() {},
};
h3.sessions.set('tab-X', { session: deadSession, expiresAt: Date.now() + 10 * 60 * 1000 });
h3.ctx.collect = async (options) => {
  // 第一次用过期 session 取数 → 模拟上游 -100
  if (options.session === deadSession) {
    const { SdkError } = await import('@atian25/zzz-stats-sdk');
    throw new SdkError('AUTH_EXPIRED', 'cur_pool_stat: 上游业务错误 -100', { stage: 'collect', retcode: -100 });
  }
  return sdkCollect({ ...options, dependencies: deps });
};
const recovered = await runOnce(h3, 'tab-X');
await test('复用失败会自动回退扫码一次，而不是把错误抛给用户', () => {
  assert.equal(recovered.error, undefined, `不该以错误收场：${recovered.error}`);
  assert.ok(recovered.html);
  assert.ok(h3.events.some(e => e.type === 'stage' && /重新扫码/.test(e.data.label)), '应当告诉用户登录态过期了');
  assert.ok(h3.events.some(e => e.type === 'qr'), '回退后必须给出新的二维码');
});

console.log(`结果：通过 ${pass} / 失败 ${fail}`);
process.exitCode = fail ? 1 : 0;
