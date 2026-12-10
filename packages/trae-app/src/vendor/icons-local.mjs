/**
 * 同源图标解析器：把报表的图标 key 指向本 App 自己的 `/icons/<dir>/<id>.png`。
 *
 * 为什么不用报表包默认的 CDN 模式：
 *   宿主给 MCP App 页面的 CSP 只有 `img-src 'self' data: blob: <站点 origin>`，
 *   米哈游 CDN 的地址会被整批拦掉（柱状图顶上、代理人列表里全是破图）。
 *   而试图在 `ui.meta.ui.csp.resourceDomains` 里加白名单，会被客户端的策略引擎判成
 *   `policy_denied`（`reason: load`）——应用**直接打不开**，客户端日志实测过。
 *   宿主默认白名单本来就有站点 origin，所以把图标搬到自己域名下最稳。
 *
 * 接口与 `icons-cdn.mjs` / inline 模式**完全一致**（`encode` / `resolveId` / `finish`），
 * 目录规则也一致，所以 `report.ts` 只要换个工厂。
 *
 * 相对路径能落到站点 origin，是因为 runtime 给 mcp-app.html 注入了 `<base href="<origin>/">`；
 * 独立网页（index.html）本来就在站点根上，同样解析得到。
 */
import { collectIconUrls } from './icons-cdn.mjs';

/**
 * @param files 13 个响应文件（Map 或普通对象）
 * @param options.assertIconId 图标标识白名单（调用方注入，必给）
 * @param options.hasIcon 这张 PNG 是否真的在构建期内联的表里（必给）
 * @param options.basePath 路由前缀，默认 `/icons`
 */
export function makeLocalIconResolver(files, { assertIconId, hasIcon, basePath = '/icons' } = {}) {
  // 两个依赖都必须由调用方给：静默跳过校验/静默放行缺图都是最难查的失败模式。
  if (typeof assertIconId !== 'function') throw new Error('makeLocalIconResolver 需要 assertIconId');
  if (typeof hasIcon !== 'function') throw new Error('makeLocalIconResolver 需要 hasIcon');
  const urlOf = collectIconUrls(files);
  const keyOf = new Map(); // 'dir/id' → key|null（同时充当「已解析」缓存）
  let missing = 0;

  const available = (dir, id) => urlOf.has(String(id)) && hasIcon(dir, id);

  const encode = (dir, id) => {
    assertIconId(dir, id);
    const key = `${dir}/${id}`;
    if (keyOf.has(key)) return keyOf.get(key);
    const resolved = available(dir, id) ? key : null;
    if (resolved === null) missing += 1;
    keyOf.set(key, resolved);
    return resolved;
  };

  const resolveId = (id) => {
    // 与 CDN/inline 模式同序：先 avatars，再 items，都没有再 encode('avatars', id)
    for (const dir of ['avatars', 'items']) {
      if (available(dir, id)) return encode(dir, id);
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
        map[key] = `${basePath}/${key}.png`;
        ids[key] = key;
      }
      return {
        map,
        ids,
        files: {},
        unique: Object.keys(map).length,
        used: keyOf.size,
        missing,
        mode: 'local',
      };
    },
  };
}
