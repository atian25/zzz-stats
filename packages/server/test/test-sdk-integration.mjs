#!/usr/bin/env node
/**
 * 隔离验证 core-service 的采集编排：真实 SDK → 事件 → 原始数据 → 宿主现渲染。
 *
 * 扫码要真人、CI 跑不了，但「登录 → 取数 → 补 meta → 校验 → 发 done」这条接线可以：
 * 注入假 fetch（SDK 支持 `dependencies`），其余全是真代码。
 *
 * 宿主替身只做两件事：订阅事件（等价于 server 的 SSE sink）与渲染（等价于 /report）。
 * **不 import serve.mjs**：编排已经搬进 core-service，抠源码切片那种写法就算了 ——
 * 它一旦找不到标记就是空串，vm 跑空脚本照样「通过」。
 *
 * ## 复用登录态的两条路径都要测
 *
 * 服务走 `login()` + `collect()` 两步（不是一个 `collectData()`），
 * 只有这样第二次才能跳过扫码。所以这里同时验：
 *   1. 首次：真的走登录、真的发二维码；
 *   2. 同一 sessionId 再来一次：**不再登录、不再发二维码**，但报表照样能渲染；
 *   3. 换一个 sessionId：又走登录；
 *   4. 复用失败（模拟 Cookie 过期）：自动回退成扫码一次，不是把错误抛给用户；
 *   5. 不注入 sessions（TRAE App 那种宿主）：每次都必须扫码。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { login as sdkLogin, collect as sdkCollect, SdkError } from '@atian25/zzz-stats-sdk';
import { buildReport } from '@atian25/zzz-stats-report/node';
import { createRunService, createSessionStore } from '@atian25/zzz-stats-core-service';

const CFG = JSON.parse(readFileSync(new URL('../../../skills/zzz-stats/config/report.json', import.meta.url), 'utf8'));
const coreSource = readFileSync(new URL('../../core-service/index.mjs', import.meta.url), 'utf8');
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

/**
 * 建一套「服务 + 假网络 + 事件记录」。
 *
 * `sessions` 传不传是**两种宿主**的差别：传了＝本地服务（同标签页复用登录态），
 * 不传＝TRAE App（每次都扫码）。这里两种都造得出来。
 */
const makeService = ({ reuseSessions = true, validate = true } = {}) => {
  let cfgNow = CFG;
  const calls = { login: 0, collect: 0, sessions: [] };
  const events = new Map();
  const sessions = reuseSessions ? createSessionStore({ ttlMs: 30 * 60 * 1000 }) : null;

  const sdk = {
    login: (options) => { calls.login += 1; return sdkLogin({ ...options, dependencies: deps }); },
    collect: (options) => {
      calls.collect += 1;
      calls.sessions.push(options.session);
      return sdkCollect({ ...options, dependencies: deps });
    },
  };

  const service = createRunService({
    sdk,
    sessions,
    // 宿主注入的「采集完先试构建一次」：真正的渲染在宿主那边，这里只取 fatal。
    validate: validate
      ? (files) => ({ fatal: buildReport({ files, cfg: cfgNow, logWarn: () => {} }).fatal })
      : null,
    logger: { log() {}, error() {} },
  });

  return {
    service, calls, events, sessions, sdk,
    setCfg(fn) { cfgNow = fn(); },
    /**
     * 跑完一轮并等到收流。
     *
     * 这里顺带验了 `subscribe` 的语义：**补放历史 + 挂监听在同一 tick**，
     * 已结束的 run 补放完直接 close。宿主（server 的 SSE、App 的 MCP）
     * 全是靠它拿到完整事件序列的。
     */
    async runOnce(sessionId) {
      const started = await service.start({ sessionId });
      assert.ok(started.ok, `start 应该成功：${started.message ?? started.code ?? ''}`);
      const list = [];
      events.set(started.runId, list);
      await new Promise((resolve) => {
        service.subscribe(started.runId, (ev) => list.push({ type: ev.type, data: ev.data }), resolve);
      });
      const state = await service.state(started.runId);
      const files = await service.files(started.runId);
      return { runId: started.runId, events: list, state, files, error: state?.error ?? undefined };
    },
  };
};

/** 按宿主 `/report` 的做法**现渲染**一份 HTML。 */
const render = (run) => {
  assert.ok(run.files, 'run 结束后必须有数据（否则宿主只能给等待页）');
  const built = buildReport({ files: run.files, cfg: CFG, logWarn: () => {} });
  assert.equal(built.fatal.length, 0, `渲染不该有 fatal：${built.fatal.join('；')}`);
  return built.html;
};

// ---------------------------------------------------------------- 首次采集

const h = makeService();
const first = await h.runOnce('tab-1');
if (first.error) console.error('run error:', first.error);

await test('真实 SDK 通过 core-service 完成内存报表', () => {
  assert.ok(first.files, '编排必须把原始数据留在 run 上');
  assert.equal(first.error, undefined);
  assert.equal(first.state.hasReport, true);
  assert.ok(render(first));
});
await test('首轮走的是扫码：login 一次、collect 一次', () => {
  assert.equal(h.calls.login, 1);
  assert.equal(h.calls.collect, 1);
});
await test('QR TTL 来自 SDK progress，不在编排里硬编码', () => {
  const qr = first.events.find(e => e.type === 'qr');
  assert.equal(qr.data.ttlMs, 120000);
  assert.equal(qr.data.dataUrl, 'data:image/png;base64,FAKE');
  assert.ok(!/ttlMs:\s*120000/.test(coreSource), 'TTL 不许在编排层硬编码');
});
await test('meta 注入后账号字段正确', () => {
  assert.equal(first.state.uid, '10000001');
  assert.equal(first.state.nickname, '绳匠A');
  const html = render(first);
  assert.ok(html.includes('10000001'));
  assert.ok(html.includes('绳匠A'));
});
await test('频道事件不会重复显示开始取数', () => {
  assert.equal(first.events.filter(e => e.type === 'stage' && e.data.label === '开始取数').length, 1);
});
await test('输出占位符命中数为零', () => {
  const html = render(first);
  const matches = html.match(/\/\*__[^\n]*|\{\{[A-Z_]+\}\}/g) || [];
  console.log(`占位符命中数：${matches.length}；HTML ${Buffer.byteLength(html)} bytes`);
  assert.equal(matches.length, 0);
});
await test('collect 必须收到 session', () => {
  assert.ok(h.calls.sessions.at(-1), 'collect 必须收到 session');
});

// ---------------------------------------------------------------- 复用登录态

const h2 = makeService();
const a = await h2.runOnce('tab-A');
await test('同 sessionId 第二次不再扫码', async () => {
  const before = { login: h2.calls.login, qr: a.events.filter(e => e.type === 'qr').length };
  const b = await h2.runOnce('tab-A');
  assert.equal(h2.calls.login, before.login, '第二次不许再调 login');
  assert.equal(b.events.filter(e => e.type === 'qr').length, 0, '第二次不许再发二维码');
  assert.ok(render(b), '复用路径也要能渲染出报表');
  assert.equal(b.error, undefined);
  // 第一轮与复用轮拿到的是同一个 session 对象
  assert.equal(h2.calls.sessions.at(-1), h2.calls.sessions.at(-2), '必须复用同一个 session');
  assert.ok(render(a));
  assert.equal(before.qr, 1, '首轮应当发过一张码');
});
await test('复用轮有明确提示，且不出现「申请二维码」阶段', () => {
  const labels = h2.events.get([...h2.events.keys()].at(-1)).filter(e => e.type === 'stage').map(e => e.data.label);
  assert.ok(labels.some(l => /复用/.test(l)), '应当有一条「复用登录态」的进度');
  assert.ok(!labels.includes('申请二维码'), '复用轮不该再申请二维码');
});
await test('换 sessionId 重新扫码', async () => {
  const before = h2.calls.login;
  await h2.runOnce('tab-B');
  assert.equal(h2.calls.login, before + 1, '不同标签页不许共享登录态');
});
await test('没有 sessionId 时回退到扫码（不猜全局最近一次）', async () => {
  const before = h2.calls.login;
  await h2.runOnce(null);
  assert.equal(h2.calls.login, before + 1);
});

// ---------------------------------------------------------------- 复用失效回退

const h3 = makeService();
await h3.runOnce('tab-X');
const deadSession = {
  channel: 'node',
  gameUid: '10000001',
  region: 'prod_gf_cn',
  nickname: '绳匠A',
  cookieHeader: 'cookie_token_v2=expired',
  async close() {},
};
// 把这次会话的登录态换成一份过期 Cookie（模拟「上次扫码留下的 session 已经不能用」）
h3.sessions.keep('tab-X', deadSession);
h3.sdk.collect = async (options) => {
  if (options.session === deadSession) {
    throw new SdkError('AUTH_EXPIRED', 'cur_pool_stat: 上游业务错误 -100', { stage: 'collect', retcode: -100 });
  }
  return sdkCollect({ ...options, dependencies: deps });
};
const recovered = await h3.runOnce('tab-X');
await test('复用失败会自动回退扫码一次，而不是把错误抛给用户', () => {
  assert.equal(recovered.error, undefined, `不该以错误收场：${recovered.error}`);
  assert.ok(render(recovered));
  assert.ok(recovered.events.some(e => e.type === 'stage' && /重新扫码/.test(e.data.label)), '应当告诉用户登录态过期了');
  assert.ok(recovered.events.some(e => e.type === 'qr'), '回退后必须给出新的二维码');
});

// ---------------------------------------------------------------- 不复用登录态的宿主（TRAE App）

const h4 = makeService({ reuseSessions: false });
await h4.runOnce('same-tab');
await h4.runOnce('same-tab');
await test('不注入 sessions 的宿主每次都扫码（App 的默认行为）', () => {
  assert.equal(h4.calls.login, 2, '同一个 sessionId 也不许复用');
});

// ---------------------------------------------------------------- 改模板/配置即生效

/*
 * 用户定的规则：「http server 就读取数据然后渲染，这时候如果改了模版，
 * 理论上用之前的 json 数据能看到最新的」。
 *
 * 这条用例直接验那件事：**同一个 run、同一份数据**，只换配置，
 * 重新渲染必须拿到不同的产物。它守的是「不要把产物预构建后缓存」这个结构决定——
 * 一旦有人把原始数据换回渲染结果，这里会因为两次渲染结果相同而失败。
 */
{
  let cfgNow = JSON.parse(JSON.stringify(CFG));
  h.setCfg(() => cfgNow);
  const run = await h.runOnce('tab-render');
  assert.equal(run.error, undefined, run.error);
  const before = render(run);
  assert.ok(before.includes('UP 池汇总'), '默认配置下的标题');

  // 只改文案，数据一个字节不动
  cfgNow = JSON.parse(JSON.stringify(CFG));
  cfgNow.copy.detailCharsTitle = '改过的标题';
  const after = buildReport({ files: run.files, cfg: cfgNow, logWarn: () => {} }).html;
  await test('改配置后同一个 run 重新渲染能拿到新产物', () => {
    assert.notEqual(before, after, '两次渲染相同 → 产物被缓存了，改模板不会生效');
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
}

// ---------------------------------------------------------------- 并发上限

{
  const h5 = makeService();
  // 不启动真实流程，直接验「满了返回 busy，不踢掉别人的 run」
  const results = await Promise.all([h5.service.start(), h5.service.start(), h5.service.start()]);
  assert.ok(results.every(r => r.ok), '默认上限 8，三个应当都成功');
  await test('并发上限满了返回 busy 而不是顶掉别人', async () => {
    const small = createRunService({ sdk: h5.sdk, maxRuns: 1, logger: { log() {}, error() {} } });
    const one = await small.start();
    const two = await small.start();
    assert.equal(one.ok, true);
    assert.equal(two.ok, false);
    assert.equal(two.code, 'busy');
    assert.equal(two.max, 1);
    assert.ok(two.message.includes('上限'));
    // 已经跑起来的那个不能被顶掉
    assert.ok(await small.has(one.runId));
    await small.dispose();
  });
}

console.log(`结果：通过 ${pass} / 失败 ${fail}`);
process.exitCode = fail ? 1 : 0;
