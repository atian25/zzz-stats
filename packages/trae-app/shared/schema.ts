/**
 * 服务端与页面共用的契约。
 *
 * `state` 是 Kit 的「主状态」：`show_app` / `open_app` / `read_state` 都按它渲染。
 * 业务工具各自声明 `output`，返回自己的结构（进度、报表、摘要），不写进主状态。
 */
import { z } from 'zod';

export const stateSchema = z.object({
  /** idle=还没同步过；scanning=有 run 在跑；ready=最近一次成功；failed=最近一次失败。 */
  status: z.enum(['idle', 'scanning', 'ready', 'failed']),
  runId: z.string().max(64).nullable(),
  nickname: z.string().max(64).nullable(),
});
export type AppState = z.infer<typeof stateSchema>;

export const initial: AppState = { status: 'idle', runId: null, nickname: null };

export const runStatusSchema = z.enum(['missing', 'running', 'ready', 'failed', 'cancelled']);

/** 进度事件：`data` 是执行内核原样的载荷（stage/qr/account/log/...）。 */
export const runEventSchema = z.object({
  seq: z.number(),
  type: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type RunEventPayload = z.infer<typeof runEventSchema>;

export const startOutput = z.object({
  runId: z.string().nullable(),
  message: z.string(),
});

export const pollOutput = z.object({
  status: runStatusSchema,
  runId: z.string(),
  stage: z.string(),
  events: z.array(runEventSchema),
  nickname: z.string().nullable(),
  uid: z.string().nullable(),
  error: z.string().nullable(),
  liveCount: z.number(),
  /** true=本人；false=用分享链接打开的别人那一份（只读，事件与二维码不外发）。 */
  owner: z.boolean(),
  /** 加密登录票据（只有本人、且已经登录过才有）：页面存起来，下次免扫码。 */
  ticket: z.string().nullable().optional(),
});
export type PollPayload = z.infer<typeof pollOutput>;

export const progressOutput = z.object({
  status: runStatusSchema,
  stage: z.string(),
  nickname: z.string().nullable(),
  error: z.string().nullable(),
});

export const summaryOutput = z.object({
  summary: z.string(),
});

export const cancelOutput = z.object({
  ok: z.boolean(),
  message: z.string(),
});

/**
 * 宿主里恢复上一次同步：页面刷新后用它把 run 与页面会话 token 拿回来。
 *
 * 宿主 iframe 的 origin 是 `trae-mcp-app://<实例 id>`，每次打开/刷新都会变，
 * localStorage 跟着清空——所以恢复只能走账号侧，不能指望页面自己的存储。
 */
export const resumeOutput = z.object({
  runId: z.string().nullable(),
  status: runStatusSchema,
  nickname: z.string().nullable(),
  /** 这条 run 原来的页面会话 token（`x-zzz-session`）：还回去才能对上身份与登录态。 */
  session: z.string().nullable(),
  /** 加密登录票据，配合同一个 token 才解的开，用于服务重启后免扫码。 */
  ticket: z.string().nullable(),
  /**
   * 采集时的账号身份：刷新后顶部绳匠格要还原成已绑定的样子（头像 + 昵称）。
   * 头像只在登录会话/票据里，报表的 `meta` 没有这个字段。
   */
  account: z.object({
    nickname: z.string().nullable(),
    uid: z.string().nullable(),
    avatar: z.string().nullable(),
  }).nullable(),
});

/** 把浏览器里刚完成的 run 挂到 TRAE 账号（宿主内页面采集完成后调一次）。 */
export const attachOutput = z.object({
  ok: z.boolean(),
  message: z.string(),
  nickname: z.string().nullable(),
});
