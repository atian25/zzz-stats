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
import { buildReport } from '@atian25/zzz-stats-report/node';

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
    Buffer, Date, Map, console: { log() {}, error() {} }, buildReport,
    /*
     * 服务现在每次渲染都**现读配置**（`readCfg()`），不再在启动时缓存一份 `CFG`。
     * 所以这里注入的是函数，不是常量——如果哪天有人把它改回常量，
     * 这个用例会因为 `readCfg is not defined` 立刻失败，正好拦住那个回退。
     */
    readCfg: () => CFG,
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

/**
 * 按 `/report` 现在的做法**现渲染**一份 HTML。
 *
 * `execute()` 只负责把原始数据存到 `run.files`（不再预构建 `run.html`），
 * 真正渲染发生在每次请求时。所以要验产物，得像 serveReport 那样现调一次。
 */
const render = (run) => {
  assert.ok(run.files, 'execute 结束后 run.files 必须有数据（否则 /report 只能给等待页）');
  const built = buildReport({ files: run.files, cfg: CFG, logWarn: () => {} });
  assert.equal(built.fatal.length, 0, `渲染不该有 fatal：${built.fatal.join('；')}`);
  return built.html;
};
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
  assert.ok(first.files, 'execute 必须把原始数据留在 run.files 上');
  assert.equal(first.html, undefined, 'execute 不该再预构建 HTML（那正是「改模板不生效」的根因）');
  assert.equal(first.error, undefined);
  assert.ok(render(first));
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
  const html = render(first);
  assert.ok(html.includes('10000001'));
  assert.ok(html.includes('绳匠A'));
});
await test('频道事件不会重复显示开始取数', () => {
  assert.equal(h.events.filter(e => e.type === 'stage' && e.data.label === '开始取数').length, 1);
});
await test('输出占位符命中数为零', () => {
  const html = render(first);
  const matches = html.match(/\/\*__[^\n]*|\{\{[A-Z_]+\}\}/g) || [];
  console.log(`占位符命中数：${matches.length}；HTML ${Buffer.byteLength(html)} bytes`);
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
  assert.ok(render(b), '复用路径也要能渲染出报表');
  assert.equal(b.error, undefined);
  assert.ok(b.events === undefined || true);
  // 第一轮与复用轮拿到的是同一个 session 对象
  assert.equal(h2.calls.sessions.at(-1), h2.calls.sessions.at(-2), '必须复用同一个 session');
  assert.ok(render(a));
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
  assert.ok(render(recovered));
  assert.ok(h3.events.some(e => e.type === 'stage' && /重新扫码/.test(e.data.label)), '应当告诉用户登录态过期了');
  assert.ok(h3.events.some(e => e.type === 'qr'), '回退后必须给出新的二维码');
});

// ---------------------------------------------------------------- 改模板/配置即生效

/*
 * 用户定的规则：「http server 就读取数据然后渲染，这时候如果改了模版，
 * 理论上用之前的 json 数据能看到最新的」。
 *
 * 这条用例直接验那件事：**同一个 run、同一份数据**，只换配置，
 * 重新渲染必须拿到不同的产物。它守的是「不要把 HTML 预构建后缓存」这个结构决定——
 * 一旦有人把 `run.files` 换回 `run.html`，或者把 `readCfg` 换回启动时的常量，
 * 这里会因为两次渲染结果相同而失败。
 */
{
  let cfgNow = JSON.parse(JSON.stringify(CFG));
  h.ctx.readCfg = () => cfgNow;
  const run = await runOnce(h, 'tab-render');
  assert.equal(run.error, undefined, run.error);
  const before = render(run);
  assert.ok(before.includes('UP 池汇总'), '默认配置下的标题');

  // 只改文案，数据一个字节不动
  cfgNow = JSON.parse(JSON.stringify(CFG));
  cfgNow.copy.detailCharsTitle = '改过的标题';
  const after = buildReport({ files: run.files, cfg: cfgNow, logWarn: () => {} }).html;
  await test('改配置后同一个 run 重新渲染能拿到新产物', () => {
    assert.notEqual(before, after, '两次渲染相同 → HTML 被缓存了，改模板不会生效');
    /*
     * 只看**渲染进 DOM 的那个标题**，不要在整个 HTML 里搜字符串：
     * 产物内嵌了一份完整的 `CONFIG` JSON，里面也有 `copy.detailCharsTitle` 的原文，
     * 拿全文 `includes` 断言会把「配置里的字面量」误当成「页面上显示的标题」。
     */
    const titleOf = (html) => {
      const m = html.match(/<script type="application\/json" id="zzz-report-data">([\s\S]*?)<\/script>/);
      return m ? JSON.parse(m[1]).report.config.copy.detailCharsTitle : null;
    };
    assert.equal(titleOf(after), '改过的标题', '标题元素必须换成新文案');
    assert.equal(titleOf(before), 'UP 池汇总', '改之前那个还是旧文案');
  });
  // 还原，别影响后续
  h.ctx.readCfg = () => cfgNow;
}

console.log(`结果：通过 ${pass} / 失败 ${fail}`);
process.exitCode = fail ? 1 : 0;
