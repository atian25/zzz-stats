/**
 * Landing「代理人邀请区」的角色数据说明。
 *
 * 角色名单、问候语、对话与头像路径都在 `assets/intro/agents.json`，
 * 由宿主注入为 `agentPool`。**全部角色都参与轮播**（不再随机抽样）：
 * 想找谁就点圆点或用箭头翻过去，而不是「这次没抽到他」。
 *
 * `pinned: true` 的角色排在最前（薇薇安），首屏默认展示第一位。
 * 头像来自米游社 wiki 的方形图，由 `scripts/fetch-agent-avatars.mjs` 抓取压缩。
 */
export const AGENTS_CONFIG_PATH = 'assets/intro/agents.json';
