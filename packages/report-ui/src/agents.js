/**
 * Landing「代理人邀请区」的角色池：抽 5–6 位展示、点圆点切换。
 *
 * 配置由宿主注入（`agents` prop），内容在 `packages/report-ui/assets/intro/agents.json`：
 * 每位代理人有 name / greeting / lines / icon / weight。
 * 这样文案与名单是**数据**，改字不用动组件；头像走静态 URL，不内嵌。
 */

/**
 * 加权、不放回地抽 count 位。不做持久化 —— 要的就是「这次随到谁」的新鲜感。
 *
 * `pinned: true` 的角色**必定入选且排在最前**（目前是薇薇安）：
 * 从 24 位里随机取 6 位时她只有 25% 会露面，而她是这套页面的主角。
 */
export function pickAgents(config, count = 6) {
  const pinned = (config ?? []).filter(a => a.pinned);
  const rest = (config ?? []).filter(a => !a.pinned);
  const picked = pinned.slice(0, count);
  const target = Math.min(count, pinned.length + rest.length);
  while (picked.length < target && rest.length > 0) {
    const total = rest.reduce((sum, a) => sum + (a.weight ?? 1), 0);
    let r = Math.random() * total;
    let idx = rest.length - 1;
    for (let i = 0; i < rest.length; i += 1) {
      r -= rest[i].weight ?? 1;
      if (r <= 0) { idx = i; break; }
    }
    picked.push(rest.splice(idx, 1)[0]);
  }
  return picked;
}
