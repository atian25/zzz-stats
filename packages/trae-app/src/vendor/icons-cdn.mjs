/**
 * CDN 图标解析器：直接用抽卡数据里自带的 `icon` URL，**不读本地 PNG、不下载**。
 *
 * 为什么要有这条路：
 *   图标 key 以前是「PNG 字节的 sha1」，所以必须先跑 sync-icons.mjs 把图下下来
 *   才能算出 key。但抽卡接口每条记录本来就带 `icon`（米哈游 CDN 的永久地址，
 *   无签名、无 Referer 校验、Cache-Control 一年），下载这一步纯属多余。
 *
 * 为什么默认用它：
 *   绝大多数场景是「当场打开看」——本地服务、宿主内嵌、看一次就关。
 *   这些场景后端已经在线，内联 1 MB base64 没有任何收益，只让首屏变慢。
 *   只有「要发出去给别人」才需要自包含（见 inline 模式），那是显式动作。
 *
 * key 的语义变了，但**消费端一行都不用改**：
 *   core 只把 key 字符串贴到 `avatarKey` / `iconKey` 上，`report.icons[key]` 取值，
 *   渲染层只当它是 `<img src>`。以前 key 是 sha1、值是 dataURL；
 *   现在 key 是 `dir/id`、值是 CDN URL，形状完全一致。
 *
 * 目录规则与 inline 模式**必须一致**，否则同一份数据在两种模式下会算出不同的 key，
 * 浏览器端复算就对不上了：
 *   - `encode(dir, id)`：严格按调用方给的 dir
 *   - `resolveId(id)`：先 avatars 再 items，都没有再 `encode('avatars', id)`
 *
 * 与 inline 模式的唯一区别是**缺图时没有占位图**：CDN 模式下没有 `_fallback.png` 可读。
 * 缺图时 key 为 null，渲染层按既有逻辑显示空框（`src ? <img> : <span>`）。
 * 实际极少发生——数据里每条记录都带 icon（fixtures 290 条记录实测 0 条缺失）。
 */



/**
 * 从 13 个响应文件里抽出 `item_id → icon URL`。
 * 与 core 的 `readJson` 同源：`retcode,data}` 与裸 `data` 两种形状都认，
 * 非零 retcode 跳过（那是采集失败，core 那里会抛错，这里不必重复报）。
 */
export function collectIconUrls(files) {
  const fileMap = files instanceof Map ? Object.fromEntries(files) : (files ?? {});
  const urlOf = new Map();
  for (const [file, body] of Object.entries(fileMap)) {
    if (!/^(cur|hist)_pool_stat_\d+\.json$/.test(file)) continue;
    if (body && body.retcode !== undefined && body.retcode !== 0) continue;
    const data = body?.data ?? body;
    for (const pool of data?.list ?? []) {
      for (const rec of [...(pool.cur_records ?? []), ...(pool.cur_item_list ?? [])]) {
        const id = String(rec?.item_id ?? '');
        const url = rec?.icon;
        if (!id || !url) continue;
        urlOf.set(id, url);
      }
    }
  }
  return urlOf;
}

/**
 * 造一个 CDN 解析器，返回形状与 inline 模式的 `makeIconResolver()` **完全一致**
 * （`encode` / `resolveId` / `finish`），所以 prepare.mjs 里能直接二选一。
 *
 * `finish()` 的返回也保持同形状：
 *   - `map`   ：`key → CDN URL`（渲染层直接当 `<img src>`）
 *   - `ids`   ：`key → key`（浏览器端复算用；CDN 模式下 key 自洽，不需要哈希表反查）
 *   - `files` ：恒为空 —— CDN 模式没有本地文件要让宿主托管
 *
 * @param {Record<string, unknown>|Map<string, unknown>} files 13 个响应文件
 */
export function makeCdnIconResolver(files, { assertIconId } = {}) {
  // 校验器**必须**由调用方给，不给就抛：静默跳过校验是最危险的失败模式
  // （产物照样生成，只是把非法 item_id 写进了 key）。宁可崩，不要悄悄放过。
  if (typeof assertIconId !== 'function') throw new Error('makeCdnIconResolver 需要 assertIconId');
  const urlOf = collectIconUrls(files);
  const keyOf = new Map(); // 'dir/id' → key|null（同时充当「已解析」缓存）
  let missing = 0;

  const encode = (dir, id) => {
    // 用调用方注入的同一条白名单，保证与 inline 模式完全一致（不各写一份）。
    // 这里虽不拼文件路径，但 item_id 会成为产物里的 key，必须同样把关。
    assertIconId(dir, id);
    const key = `${dir}/${id}`;
    if (keyOf.has(key)) return keyOf.get(key);
    // 有没有 URL 只取决于 item_id；dir 只影响 key 的形状，不影响取值。
    const resolved = urlOf.has(String(id)) ? key : null;
    if (resolved === null) missing += 1;
    keyOf.set(key, resolved);
    return resolved;
  };

  const resolveId = (id) => {
    // 与 inline 模式同序：先 avatars，再 items，都没有再 encode('avatars', id)
    for (const dir of ['avatars', 'items']) {
      if (urlOf.has(String(id))) return encode(dir, id);
    }
    return encode('avatars', id);
  };

  return {
    encode,
    resolveId,
    finish() {
      const map = {};
      const ids = {};
      for (const [key, resolved] of keyOf) {
        // 只为「真正解析成功」的 key 建表：null 的 key 渲染层自然取不到 src
        if (resolved === null) continue;
        const id = key.slice(key.indexOf('/') + 1);
        map[key] = urlOf.get(id);
        ids[key] = key;
      }
      return {
        map,
        ids,
        files: {},
        unique: Object.keys(map).length,
        used: keyOf.size,
        missing,
        mode: 'cdn',
      };
    },
  };
}
