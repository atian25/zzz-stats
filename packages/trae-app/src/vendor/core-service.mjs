/**
 * zzz-stats 的「一次采集」编排内核 —— **宿主无关**。
 *
 * 这里放的是从本地 HTTP 服务里抽出来的公共部分：run 表、登录/取数流程、
 * 进度事件、登录态复用、TTL 回收、凭据脱敏。宿主（`packages/server`、TRAE App、
 * DSH）只负责三件事：起自己的传输、决定报表怎么渲染、解析自己的参数。
 *
 * ## 这里不许出现的东西
 *
 * 没有 `node:http`、没有 MCP、没有 React、没有 `process.argv` / `process.exit`。
 * 宿主需要的能力全部靠注入：
 *
 *   - `sdk`      —— `{ login, collect }`，采集层（唯一允许的外部依赖）
 *   - `validate` —— 采集完先试构建一次，把 fatal 抛出来，别等用户点开报表才发现模板坏了
 *   - `sessions` —— 要不要复用登录态；**不传就等于关掉复用**（TRAE App 每次扫码）
 *   - `logger`   —— 日志出口
 *
 * ## 为什么读接口是 async，`subscribe` 不是
 *
 * run 表现在是内存 Map，同步就够；但换持久化存储是既定方向（多实例部署需要），
 * 那时 `start` / `state` / `files` 全都要变成异步。现在就把形状定成 async，
 * 免得将来所有宿主跟着改签名。
 *
 * **只有 `subscribe` / `has` / `liveCount` 保持同步**，而且不是图省事：
 * `subscribe` 必须在与 `emit` 同一个 tick 里完成「补放历史 + 挂上监听」，
 * 中间一旦让出事件循环，那一瞬间发出的事件就永久丢了 —— 而 SPA 刷新
 * 正好卡在这个窗口上。另外两个只是计数和查表，没有 I/O 可言。
 */

/** 结束的 run 默认保留多久（供「刚跑完那一瞬间的刷新」）。 */
export const TTL_MS_DEFAULT = 30 * 60 * 1000;
/** 登录态默认保留多久。超过就当过期，宁可让用户重扫。 */
export const SESSION_TTL_MS_DEFAULT = 30 * 60 * 1000;
/** 同时保留多少个会话登录态，防止长期运行把内存吃满。 */
export const MAX_SESSIONS_DEFAULT = 32;
/** 同时最多几个 run 在跑。它只是防 OOM 的上限，不是「单人独占」。 */
export const MAX_RUNS_DEFAULT = 8;

const noop = () => {};

/**
 * 抹掉可能的凭据。
 *
 * SDK 现在的日志里没有 cookie/ticket，但这条链路一旦有人改 SDK、把请求头打进
 * 日志，凭据就会顺着 SSE 和终端漏出去。所以这里不赌「上游不会打」，
 * 而是把已知的 cookie 名、ticket、二维码 data URL 直接替换掉。
 *
 * 宿主也是靠它给错误页兜底的 —— 上游报错里可能带着本地构建路径。
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function redact(raw) {
  const value = String(raw ?? '');
  // Fail closed for credential-shaped messages, including JSON, headers and short tokens.
  if (/cookie|authorization|bearer|(?:token|ticket|stoken|ltoken|password|验证码|密码)\s*["']?\s*[:=]/i.test(value)) return '敏感诊断信息已隐藏';
  return value
    .replace(/(?:\/Users\/|\/home\/|\/private\/tmp\/|\/tmp\/)[^\s"'<>]+/g, '<本地路径>')
    .replace(/\b(cookie_token_v2|ltoken_v2|account_id_v2|account_mid_v2|ltuid_v2|ltmid_v2|account_id|ltuid|uni_web_token)=[^;\s"']+/gi, '$1=<已隐藏>')
    .replace(/\b(ticket|stoken|token)=[A-Za-z0-9._~+/=-]{12,}/g, '$1=<已隐藏>')
    .replace(/data:image\/(?:png|svg\+xml);base64,[A-Za-z0-9+/=]+/g, '<二维码图片>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

/**
 * 「同一次浏览器会话」的登录态缓存。
 *
 * 键是宿主自己给的 sessionId（本地服务用前端 sessionStorage 里那个随机串）。
 * 三条约束：
 *   1. 只按 sessionId 取，**不存在任何全局「最近一次登录」的槽位** ——
 *      有的话 B 点一下就能不扫码看到 A 的数据；
 *   2. 过期/失效就整条丢弃，回退到扫码，不做无限重试；
 *   3. 宿主看不到 Cookie：这里只存 SDK 的 session 对象，不外泄 `cookieHeader`。
 *
 * **TRAE App 不注入这个 store**，所以它天然「每次都扫码」，不会因为共用一份
 * 服务端缓存而串台。
 */
export function createSessionStore({ ttlMs = SESSION_TTL_MS_DEFAULT, max = MAX_SESSIONS_DEFAULT } = {}) {
  const records = new Map();

  /** 关掉一份不再复用的登录态。拿不到 close 也无所谓（借入的 session 可能没有）。 */
  const closeQuietly = (session) => {
    try {
      void session?.close?.()?.catch?.(noop);
    } catch { /* 关闭失败不影响后续 */ }
  };

  return {
    /** 取一份还能用的登录态；过期的顺手删掉并 close，免得躺在内存里等下次被误用。 */
    take(sessionId) {
      if (!sessionId) return null;
      const rec = records.get(sessionId);
      if (!rec) return null;
      if (rec.expiresAt <= Date.now()) {
        records.delete(sessionId);
        closeQuietly(rec.session);
        return null;
      }
      return rec.session;
    },

    keep(sessionId, session) {
      if (!sessionId) return;
      const prev = records.get(sessionId);
      if (prev && prev.session !== session) closeQuietly(prev.session);
      records.set(sessionId, { session, expiresAt: Date.now() + ttlMs });
      // 超上限时淘汰最早进来那条（Map 迭代顺序 = 插入顺序，够用且不引入额外依赖）
      while (records.size > max) {
        const [oldest] = records.keys();
        const rec = records.get(oldest);
        records.delete(oldest);
        closeQuietly(rec?.session);
      }
    },

    drop(sessionId) {
      if (!sessionId) return;
      const rec = records.get(sessionId);
      records.delete(sessionId);
      closeQuietly(rec?.session);
    },

    size() {
      return records.size;
    },

    closeAll() {
      for (const rec of records.values()) closeQuietly(rec.session);
      records.clear();
    },
  };
}

/**
 * 建一个运行服务。
 *
 * @param {object} options
 * @param {{ login: Function, collect: Function }} options.sdk 采集层
 * @param {{ take: Function, keep: Function, drop: Function }} [options.sessions] 不传＝关闭登录态复用
 * @param {number} [options.maxRuns] 并发上限，满了 `start()` 返回 busy，**不踢掉别人的 run**
 * @param {number} [options.ttlMs] 结束的 run 保留多久
 * @param {'node'|'browser'} [options.channel] 采集通道。这里**不降级**，选哪个就是哪个
 * @param {((files: Map) => { fatal?: string[], note?: string }) | null} [options.validate]
 *        采集完先试构建一次。返回的 fatal 非空就按失败处理
 * @param {Console} [options.logger]
 * @param {() => number} [options.now]
 */
export function createRunService({
  sdk,
  sessions = null,
  maxRuns = MAX_RUNS_DEFAULT,
  ttlMs = TTL_MS_DEFAULT,
  channel = 'node',
  validate = null,
  logger = console,
  now = Date.now,
} = {}) {
  if (!sdk?.login || !sdk?.collect) {
    throw new TypeError('createRunService 需要注入 sdk.login 与 sdk.collect（采集层）');
  }
  if (!Number.isInteger(maxRuns) || maxRuns <= 0) {
    throw new TypeError(`maxRuns 必须是正整数，收到 ${maxRuns}`);
  }

  /**
   * 所有 run。
   *
   * **这里不参与任何流程判断**：不是「当前 run」，也没有「上一个 run」的概念。
   * 它只是 `id → run` 的查表，供宿主按 runId 找自己那一份。
   */
  const runs = new Map();
  let runCounter = 0;

  const makeRunId = () => {
    runCounter += 1;
    // 短、可读、单进程内唯一。不用随机数：重启后旧 runId 失效本来就想让人重新开始。
    return `r${runCounter.toString(36)}-${now().toString(36)}`;
  };

  const get = (runId) => runs.get(String(runId ?? ''));

  /** 活着的（还没结束的）run 数量。并发上限只看这个。 */
  const liveCount = () => {
    let n = 0;
    for (const r of runs.values()) if (!r.finished) n += 1;
    return n;
  };

  /** 回收：结束超过 TTL 的、以及已经结束且没人连着看的，释放内存。 */
  const reap = () => {
    const at = now();
    for (const [id, r] of runs) {
      if (!r.finished) continue;
      if (r.listeners.size > 0) continue;          // 还有人在看事件流，先留着
      if (at - r.finishedAt < ttlMs) continue;     // 还在「刚跑完可刷新」的窗口里
      runs.delete(id);
    }
  };

  /**
   * 记一条事件：编号、留档、推给所有监听者。
   *
   * `seq` 是宿主做去重用的（SSE 重连会把缓冲区从头重放，不去重就会看到重复的进度行）。
   */
  function emit(run, type, data = {}) {
    const ev = { seq: ++run.seq, type, data };
    run.events.push(ev);
    for (const listener of [...run.listeners]) {
      try {
        listener.event?.(ev);
      } catch {
        run.listeners.delete(listener);
      }
    }
    return ev;
  }

  /** 标记一次运行结束：通知所有监听者收流。 */
  function finish(run) {
    if (run.finished) return;
    run.finished = true;
    run.finishedAt = now();
    for (const listener of [...run.listeners]) {
      try {
        listener.close?.();
      } catch { /* 对端已断开 */ }
    }
    run.listeners.clear();
  }

  function cancel(run, reason) {
    if (!run || run.finished || run.cancelled) return;
    run.cancelled = reason;
    /*
     * abort 会让 SDK 里正在进行的 fetch 立刻抛 AbortError，登录轮询随之退出。
     * 这是「同一个人点了重新开始」时唯一正确的做法：旧的那张码继续轮询下去，
     * 一旦有人扫了它，就会在后台静默登录成功并开始取数 —— 用户完全不知道。
     *
     * 注意：**只有同一个 run 的发起者自己点重来才会走到这里**，
     * 不同人的 run 之间永远不会互相 cancel。
     */
    try {
      run.ac.abort();
    } catch { /* 已中止 */ }
  }

  const cancelAllRuns = (reason) => {
    for (const r of runs.values()) if (!r.finished) cancel(r, reason);
  };

  /**
   * 一次完整流程：登录 → 取数 → 校验（全在内存里）。
   *
   * 阶段名：申请二维码 / 已登录并查到角色 / 开始取数 / 采集完成 / 构建报表。
   * SDK 的 `onProgress` 只有 login/collect/done 三个，「已登录并查到角色」没有独立事件 ——
   * 但拿到 `collect` 那一刻登录**必然已经完成**（SDK 是顺序 await 的），
   * 所以在那时补一条，不靠解析日志文本。
   *
   * ## 复用登录态：同一次浏览器会话内不再扫码
   *
   * 用户原话：「不要重复扫码的情况下可以重新爬取最新的数据」。范围是
   * **「同一次浏览器会话」**（用户明确选定，不是「服务端全局缓存」）：
   *
   *   - 宿主给一个 `sessionId`（本地服务用前端 sessionStorage 里那个随机串）；
   *   - 服务按 `sessionId` 存一份已登录的 session（含 Cookie），**只在这一个 id 上复用**；
   *   - 换个浏览器 / 关掉标签页再开 = 新 sessionId = 重新扫码；
   *   - 不传 `sessions` 的宿主（TRAE App）永远走扫码。
   *
   * 为什么不按账号或全局缓存：这是多人同时用的服务，只要有一个全局
   * 「最近一次登录」的槽位，B 打开页面点一下就能不扫码拉到 A 账号的数据。
   * 那等于绕过了扫码这个授权动作。
   *
   * ## 失效与回退
   *
   * Cookie 会在服务端过期（`-100` → `SdkError.code === 'AUTH_EXPIRED'`）。
   * 复用失败时**必须换一张新码让用户扫**，不能把「登录过期」显示成一个死错误：
   * 丢弃这份 session，再完整走一次登录。用户只看到一次新的二维码。
   */
  async function execute(run) {
    const stage = (label, tone) => emit(run, 'stage', { label, tone, elapsed: now() - run.startedAt });
    const log = (msg) => {
      const text = redact(msg);
      if (!text) return;
      logger.log?.(`[zzz ${run.id}]`, text);
      emit(run, 'log', { text });
    };

    /**
     * 扫码登录。**只在需要（首次 / 复用失效）时调用。**
     *
     * 抽成函数而不是在两处各写一遍：这两条路径必须一模一样
     * （同样的二维码推送、同样的 TTL、同样的取消绑定），
     * 复制一份迟早会在「回退那次忘了推二维码」这种地方漂移。
     */
    const loginWithQr = async () => {
      stage('申请二维码');
      let qrDataUrl;
      return sdk.login({
        channel,
        log,
        signal: run.ac.signal,
        login: {
          method: 'qr',
          onQr: async ({ dataUrl }) => {
            qrDataUrl = dataUrl; // 等 SDK 的 qr-issued 提供协议 TTL 再发送
          },
        },
        onProgress: (ev) => {
          if (ev.stage === 'login' && ev.status === 'qr-issued' && qrDataUrl) {
            /*
             * issuedAt 是**服务端**记的签发时刻，不是发送时刻。
             * 断线重连或关掉再进来时事件会被重放，客户端必须按
             * `issuedAt + ttlMs` 算剩余时间 —— 否则旧码会被当成刚生成的新码，
             * 倒计时回到满值，用户扫一个已经失效的码。
             */
            emit(run, 'qr', { dataUrl: qrDataUrl, ttlMs: ev.ttlMs, issuedAt: now() });
            qrDataUrl = undefined;
            stage('二维码已生成，等待扫码');
          } else if (ev.stage === 'login' && ev.status === 'scanned') {
            stage('已扫码，等待确认');
          }
        },
      });
    };

    try {
      /*
       * 复用判断必须在「申请二维码」这个阶段之前完成：
       * 能复用就不该先给用户看一张等着被扫的码。
       */
      const reusable = takeSession(run.sessionId);
      const collectOpts = {
        // 采集频道由 SDK 内置；配置只供宿主渲染报表用，不进采集层。
        log,
        signal: run.ac.signal,
        onProgress: (ev) => {
          if (ev.stage === 'collect' && ev.status === 'started') {
            stage('开始取数');
          } else if (ev.stage === 'done') {
            stage('采集完成', 'ok');
          }
        },
      };

      let result;
      let session;
      /**
       * 头像在**登录成功那一刻**就有了，而正式的 `account` 事件要等 `collect()` 跑完
       * （6 个频道，通常几十秒）。卡片上的绳匠头像没必要等这么久，先发一条只带头像的
       * `account` 事件把脸显示出来；采集结束后那条会带着昵称与 UID 覆盖它。
       *
       * 只发头像、不发昵称：昵称来自采集结果，这里编不出来。渲染层对空昵称会退回「绳匠」。
       */
      const announceAvatar = (active) => {
        if (active?.avatar) emit(run, 'account', { uid: null, nickname: null, avatar: active.avatar });
      };
      try {
        if (reusable) {
          /*
           * 走复用：不申请二维码、不碰 login 阶段，直接把上一次的 session 交给 collect。
           * 沿用同一个 run.ac.signal —— 用户点「重新开始」仍然能中止这一次。
           */
          session = reusable;
          stage('复用本次会话的登录态', 'ok');
          log('复用本次浏览器会话的登录态，跳过扫码');
          stage('已登录并查到角色', 'ok');
          announceAvatar(session);
          result = await sdk.collect({ ...collectOpts, session });
        } else {
          session = await loginWithQr();
          stage('已登录并查到角色', 'ok');
          // 登录成功立刻留档：扫码这一步已经付过代价了，别让它白费
          keepSession(run.sessionId, session);
          announceAvatar(session);
          result = await sdk.collect({ ...collectOpts, session });
        }
      } catch (e) {
        /*
         * 复用失败（最常见是 Cookie 过期：`AUTH_EXPIRED`，对应上游 -100）。
         *
         * 这里**只回退一次**：丢掉这份登录态，重新走一遍扫码。
         * 不无限重试——如果新登录也失败，那是真失败，把错误交给外层。
         *
         * 判据是「这一次走的是复用」，不是「错误码等于 AUTH_EXPIRED」：
         * 网络抖动导致的失败同样说明这份 session 不可靠，重扫一次最省事；
         * 而刚扫完的码如果立刻失败，外层会把真实错误显示出来，不会死循环。
         */
        if (!reusable) throw e;
        dropSession(run.sessionId);
        log(`复用的登录态已失效（${e?.code ?? '错误'}），需要重新扫码`);
        stage('登录态已过期，重新扫码', 'bad');

        session = await loginWithQr();
        stage('已登录并查到角色', 'ok');
        keepSession(run.sessionId, session);
        announceAvatar(session);
        result = await sdk.collect({ ...collectOpts, session });
      }

      // collect 不关闭借入的 session；这里也不关 —— 它已经进 store 供下次复用。
      // 真正关闭发生在：过期、被替换、被丢弃、宿主退出。

      run.uid = result.gameUid;
      run.nickname = result.nickname ?? null;
      run.avatar = result.avatar ?? null;
      emit(run, 'account', { uid: run.uid, nickname: run.nickname, avatar: run.avatar });

      stage('构建报表');
      /*
       * 内存直通：SDK 的 files（Map）就是 run 的真身，**不预构建 HTML**。
       *
       * **必须先把 meta 塞进 files**：SDK 返回的 `files` 只有 13 个键，
       * **`meta.json` 不在里面** —— 它是单独一个 `meta` 字段。
       * 少了它，报表拿不到昵称/UID/采集时间：产物照样能构建、`fatal` 是空的，
       * 只是**页面上昵称和 UID 全是空的**。CLI 那边是写盘时手动补的，
       * 这里内存直通必须自己补同样这一步。
       *
       * 键序也对齐 CLI 读盘时的顺序（index → meta → 各频道）：产物里内嵌的就是
       * `files`，键序不同，同样数据的报文就不一样了。
       */
      const ordered = new Map();
      if (result.files.has('index.json')) ordered.set('index.json', result.files.get('index.json'));
      ordered.set('meta.json', result.meta);
      for (const [k, v] of result.files) {
        if (k === 'index.json' || k === 'meta.json') continue;
        ordered.set(k, v);
      }
      run.files = ordered;

      /*
       * 先**试构建一次**：不带这一步，模板写坏时要等到用户点开报表才发现，
       * 而那时进度条已经走到「完成」，看起来像成功。
       *
       * 但宿主的校验**只校验、不保存产物** —— 真正的渲染发生在每次取报表时，
       * 这样改模板/口径后刷新即可生效。校验由宿主注入，因为怎么渲染是宿主的事。
       */
      if (validate) {
        const checked = validate(ordered) ?? {};
        if (checked.fatal?.length) {
          throw new Error(`构建失败（${checked.fatal.length} 个致命问题）：\n${checked.fatal.join('\n')}`);
        }
        log(checked.note || '报表数据已就绪（每次请求现渲染）');
      }

      emit(run, 'done', { nickname: run.nickname, uid: run.uid });
      stage('完成', 'ok');
    } catch (e) {
      /*
       * 被自己点「重新开始」顶掉的运行不算失败：它本来就不该有结果。
       * 单独发一个 cancelled，让还连着的那一页知道「你这次不用等了」，
       * 而不是看到一个吓人的 AbortError。
       */
      if (run.cancelled || e?.name === 'AbortError' || e?.code === 'ABORT_ERR' || e?.code === 'ABORTED') {
        emit(run, 'cancelled', { reason: run.cancelled ?? '已取消' });
        stage('已取消', 'muted');
        return;
      }
      const message = redact(e?.message ?? String(e)) || '未知错误';
      run.error = message;
      logger.error?.(`[zzz ${run.id}] 失败：`, message);
      emit(run, 'error', { message });
      stage('失败', 'bad');
    } finally {
      finish(run);
    }
  }

  const takeSession = (sessionId) => (sessions ? sessions.take(sessionId) : null);
  const keepSession = (sessionId, session) => { sessions?.keep(sessionId, session); };
  const dropSession = (sessionId) => { sessions?.drop(sessionId); };

  return {
    /**
     * 新建一个 run 并开始执行。**不碰任何别的 run。**
     *
     * 满了返回 `{ ok: false, code: 'busy' }`，**绝不踢掉别人的 run** ——
     * 上一版「启动新任务时 cancel 前一个」让第二个人把第一个人的扫码顶掉，
     * 那是多人场景下最直接的串台。
     */
    async start({ sessionId = null } = {}) {
      const live = liveCount();
      if (live >= maxRuns) {
        return {
          ok: false,
          code: 'busy',
          live,
          max: maxRuns,
          message: `服务当前已有 ${maxRuns} 个采集在跑，达到上限。等其中一个跑完再试（每个约 1~2 分钟）。`,
        };
      }
      reap();

      const run = {
        id: makeRunId(),
        seq: 0,
        events: [],
        /** `{ event, close }`：宿主自己决定怎么把事件送出去（SSE、MCP、内存）。 */
        listeners: new Set(),
        finished: false,
        finishedAt: 0,
        cancelled: null,
        ac: new AbortController(),
        startedAt: now(),
        uid: null,
        nickname: null,
        /** 米游社账号头像（米哈游 CDN 的 https 地址）；拿不到就是 null。 */
        avatar: null,
        /** 宿主给的「这次浏览器会话」标识；null 表示没给，那就老老实实扫码。 */
        sessionId: typeof sessionId === 'string' && sessionId ? sessionId : null,
        /**
         * 采集到的**原始数据**（含 meta 的 Map）。这是 run 的真身。
         *
         * **不预先构建产物**（这条改错过一次）：早先把构建结果存成 `run.html`
         * 直接返回，于是「改模板 / 改口径」对已经采过的 run 永远无效 ——
         * 刷新看到的是那份冻结的产物。用户原话：「http server 就读取数据然后渲染，
         * 这时候如果改了模版，理论上用之前的 json 数据能看到最新的」。
         */
        files: null,
        error: null,
      };
      runs.set(run.id, run);

      // 不 await：宿主立刻拿到 runId，进度走事件。错误在 execute() 内部收口。
      void execute(run);
      return { ok: true, runId: run.id, live: liveCount() };
    },

    /** 某个 run 的公开状态。找不到返回 null（宿主据此回 404，**不要猜「最近一个」**）。 */
    async state(runId) {
      const run = get(runId);
      if (!run) return null;
      return {
        runId: run.id,
        startedAt: run.startedAt,
        finished: run.finished,
        finishedAt: run.finishedAt || null,
        hasReport: Boolean(run.files),
        cancelled: run.cancelled,
        error: run.error,
        uid: run.uid,
        nickname: run.nickname,
        avatar: run.avatar,
        stages: run.events.filter((e) => e.type === 'stage').map((e) => e.data.label),
      };
    },

    /** 已发生的事件（按 seq 升序）。run 不存在返回 null。 */
    async events(runId) {
      const run = get(runId);
      return run ? run.events.slice() : null;
    },

    /** 采集到的原始数据。没采到（还在跑 / 失败）返回 null。 */
    async files(runId) {
      return get(runId)?.files ?? null;
    },

    /** 有没有这个 run。同步：宿主写响应头之前要立刻知道，不该有 await 间隙。 */
    has(runId) {
      return runs.has(String(runId ?? ''));
    },

    /**
     * 订阅一个 run：**先补放已有事件，再挂监听，全程同一 tick**。
     *
     * 顺序刻意是「挂上再补放」：中间没有 await，所以不会重复；
     * 反过来（先补放再挂）在单线程里也不会丢，但一旦将来有人给这里加个 await，
     * 那个缝隙正好吞掉「刷新页面时的那条进度」。
     *
     * 已结束的 run 补放完直接 `close()`，不留监听者。
     *
     * @returns {null | (() => void)} run 不存在返回 null
     */
    subscribe(runId, onEvent, onClose) {
      const run = get(runId);
      if (!run) return null;
      const listener = { event: onEvent, close: onClose };
      run.listeners.add(listener);
      for (const ev of run.events) {
        try {
          onEvent?.(ev);
        } catch {
          run.listeners.delete(listener);
          return () => {};
        }
      }
      if (run.finished) {
        run.listeners.delete(listener);
        onClose?.();
        return () => {};
      }
      return () => {
        run.listeners.delete(listener);
      };
    },

    /** 取消一个 run（用户自己点「重新开始」/ 宿主收到关闭信号）。 */
    async cancel(runId, reason) {
      const run = get(runId);
      if (!run) return false;
      cancel(run, reason);
      return true;
    },

    async cancelAll(reason) {
      cancelAllRuns(reason);
    },

    async reap() {
      reap();
    },

    liveCount,

    /**
     * 收摊：停掉所有在跑的 run，并关掉缓存的登录态。
     *
     * 进程退出时宿主必须调它 —— 不然借来的 session 不会被 close，
     * 那份 Cookie 就留在内存里直到进程被回收。
     *
     * **函数体里没有 await，整段同步执行**：信号回调里不能等微任务，
     * 宿主紧接着就 `process.exit()` 了，写到这里 `await` 等于没关。
     */
    async dispose() {
      cancelAllRuns('服务关闭');
      sessions?.closeAll?.();
      runs.clear();
    },
  };
}
