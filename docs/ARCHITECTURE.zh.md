# 提示词工作台 · 技术架构文档

> 版本 v0.5｜2026-11-25｜目标：`@deepseek-ai/dsh@0.2.2-rc.5`（Desktop profile）
> 关联：[产品设计](PRD.zh.md) · [可行性与技术分析](FEASIBILITY.zh.md)
> v0.5：落定六项决策（资产两级作用域、包含式触发、覆盖默认生效、补一轮按钮、进化频率、方向启用闸门），并统一 override / evolve 的接线。

## 1. 架构总览

```text
┌──────────────────────── 浏览器（Client 插件） ────────────────────────┐
│  面板六标签：优化 / 规则 / 规范 / 方向 / 产出 / 进化                   │
│  纯渲染 + fetch；不做匹配、装配、校验、缓存                            │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ 同源 HTTP（/prompt-studio-api/*）+ 守卫
┌───────────────────────────────┴──────────────────────────────────────┐
│                           Host 插件（Node）                           │
│  API    routes + guard（Origin / Sec-Fetch-Site / JSON / 自定义头）    │
│  编排    normalize → match → resolve(资产) → compose → override        │
│          →（LLM）→ validate → record →（可选）refill                   │
│  ┌───────┬────────┬────────┬────────┬────────┬────────┬───────────┐  │
│  匹配     资产解析   装配      覆盖      校验      起草      进化       │  │
│  match   registry  compose  override  validate  generate  evolve     │  │
│  纯函数   两级合并   五段式    条款二分   纯文本    1 次 LLM  摘要+提案   │  │
│  └───────┴────────┴────────┴────────┴────────┴────────┴───────────┘  │
│  资产  个人级 $DSH_HOME/prompt-studio/ + 项目级 <cwd>/.dsh/prompt-studio/ │
│  数据  outputs / overrides / stats / proposals / digests                │
│  DSH   ctx.llm · ctx.webServer · ctx.on · ctx.get('agents')            │
└───────────────────────────────────────────────────────────────────────┘
```

**边界**：装配的是「调用模型生成内容」那次请求的 system；**绝不注册或替换 DSH 的 `ctx.systemPrompt` 段**。DSH 侧只读。

## 2. 关键决策（v0.5 落定）

| 决策 | 结论 | 实现要点 | 代价 |
|---|---|---|---|
| 资产作用域 | 两级：个人 → 项目覆盖，内置兜底 | 解析时按 id 合并，记录 `source` | 面板要显示来源徽标 |
| 触发匹配 | 允许包含式，优先级最低 | `contains` 排最后，且必须过 `guards` | 需要防误伤配置 |
| 覆盖 | 默认生效 + 强提示 + 可退回 | 装配前编译条款，`overrides[]` 入库 | 面板要常驻覆盖条 |
| 校验失败 | 报告 + 「补一轮」按钮 | `POST /refill`，一次封顶 | 用户可能忘记点 |
| 进化频率 | 每 50 条 + 每日 1 次 | 计数器 + 日配额 + 并发锁 | 可能滞后于输入 |
| 方向启用 | 强制至少改一处 | `touchedByUser` 标记，服务端校验 | 少数"本来就好"的草稿被挡 |

其余既定决策（沿用 v0.4）：匹配与装配在 Host、规范存 JSON 资产、不进系统提示、校验纯文本、起草一次调用 + 确定性闸门、L2 封顶。

## 3. 与 DSH 的接口

| 用途 | DSH 面 | 读/写 | 备注 |
|---|---|---|---|
| 辅助模型调用 | `ctx.llm.prepareCall` → `call.stream` | 写 | 仅流式；终止原因在 `finish`；取消靠 `signal` 且每 chunk 复查 |
| 默认模型 | `ctx.get('agentDefaultModel').currentSelection()` | 只读 | 本机 `deepseek-account / deepseek-flash` |
| 面板 API | `ctx.webServer.register({ kind:'prefix', path, handler })` | 写 | 自带同源守卫 |
| 采集 | `ctx.on('session/event' / 'agent/pre-step' / 'subagent/start')` | 只读 | 三面采集 |
| 结构观测 | `ctx.on('system-prompt/assemble', …)` | 只读 | waterfall 必须 `next()` |
| 投递 | `ctx.get('agents').get(id).followup(msg)` | 写 | 仅活跃会话 |
| 会话目录 | 面板经 `useWorkspaces` 取当前工作区路径，随请求显式携带 | 只读 | Host 校验其为已注册工作区目录；采集侧另可从 pre-step 的会话头取 |

## 4. 模块分解

| 模块 | 职责 | 纯函数 |
|---|---|---|
| `host/match/engine` | 触发匹配、优先级、歧义返回 | ✅ |
| `host/match/vars` | 变量插值与 `unresolved` 标记 | ✅ |
| `host/registry/resolve` | 两级覆盖 + 内置兜底（project > personal > builtin）、来源标注 | ✅ |
| `host/compose/composer` | 五段式、预算裁剪、modelHints | ✅ |
| `host/compose/override` | 条款二分编译、覆盖应用、`notice` 文案 | ✅ |
| `host/validate/conformance` | 章节/字段/篇幅/形态/事实 | ✅ |
| `host/evolve/digest` | 滚动摘要增量更新 | 半纯 |
| `host/evolve/propose` | 窗口汇总 → 提案 → 闸门 | 半纯 |
| `host/evolve/shadow` | 双版装配 + 同稿校验 | ✅ |
| `host/evolve/scheduler` | 计数器、日配额、并发锁 | — |
| `host/generate/bootstrap` | 方向起草 + 闸门 + `touchedByUser` | 半纯 |
| `host/store/*` | 原子落盘、上限裁剪 | 读写 |
| `host/api/guard` | 同源、方法、体积白名单 | ✅ |
| `host/api/routes` | 分派与错误归一 | — |
| `host/collector` | 会话/子代理采集（复用 v1） | — |
| `client/panel/*` | 六标签、覆盖条、提案队列 | — |

## 5. 资产作用域与解析

### 5.1 位置

```text
个人级（默认值）
$DSH_HOME/prompt-studio/
  domains.json  specs.json  rules.json  validators.json
项目级（可选，跟仓库走）
<workspace>/.dsh/prompt-studio/
  specs.json  rules.json  domains.json
```

项目根 = 当前面板所选会话的 `cwd`；无会话时只用个人级。项目级文件建议提交 git（规范不含敏感信息），可在 `.gitignore` 中排除。

### 5.2 合并规则

```text
resolve(id) = project[id] ?? personal[id] ?? builtin[id]
```

- **整体替换，不做字段级合并**——否则"这条规范到底是谁定义的"不可回答。
- 返回时带 `source`，面板显示徽标。
- 项目级只允许覆盖**已存在**的 id 或新增；不允许删除内置（删除需在个人级 `disabled` 列表里登记）。

### 5.3 缓存与失效

解析结果按 `(workspace, mtime 集)` 缓存；文件变化（fs watcher 或每次请求 stat）即失效。规格：面板每次 `/state` 都会 stat 一次，成本可接受。

## 6. 数据模型

### 6.1 资产

```ts
type ClauseKind = 'form' | 'content'        // 底线不在 spec 内（编译期常量）

interface SpecSection {
  title: string
  guidance: string
  kind: ClauseKind                          // ★ 覆盖只作用于 'form'
  required?: boolean
  budget?: string
}

interface Spec {
  id: string; domainId: string; stage: 'discovery'|'design'|'build'|'verify'|'release'|'operate'
  title: string; summary: string; aliases: string[]
  sections: SpecSection[]
  formRules: string[]                       // 可覆盖
  contentRules: string[]                    // 只降级，不可删
  modelHints?: Array<{ match: string; hint: string }>
  order: number; version: number
}

interface RuleMatch {
  kind: 'exact'|'starts'|'contains'|'regex'
  value: string
  flags?: string
  /** contains 必填：防误伤 */
  guards?: { minChars?: number; maxChars?: number; mustInclude?: string[]; mustNotInclude?: string[] }
}

interface Rule {
  id: string; domainId: string | '*'; name: string
  match: RuleMatch
  template: string
  require?: { selection?: boolean; session?: boolean }
  priority: number; enabled: boolean
  example?: { input: string; output: string }
  version: number
}

interface Domain { id; name; summary; status: 'draft'|'active'|'archived'; version;
                   defaults: { specIds: string[]; ruleIds: string[] }
                   touchedByUser?: boolean;   // 启用闸门：草稿任一条目被编辑（diff 非空）即置位，服务端启用时校验
                   source: 'builtin'|'personal'|'project' }

// Spec / Rule / Domain 均带 disabled?: boolean
// —— 项目级不可删除内置条目，只能在个人级登记停用（见 §5.2）

interface Validator { id; domainId; kind: 'sections'|'fieldset'|'budget'|'banned-phrase'|'fact-placeholder'|'regex';
                      params; severity: 'block'|'warn' }
```

### 6.2 数据

```ts
interface OutputRecord {
  id; at; domainId; specId; specVersion; specSource; ruleId?
  model: { provider; model }; sessionId?
  validation: { passed: boolean; failures: Array<{ code; message; where? }>; refilled?: boolean }
  overrides?: OverrideRecord[]
  feedback?: 'adopted'|'edited'|'discarded'
}

interface OverrideRecord {
  id; at
  source: 'utterance'|'attachment'|'declaration'
  clauses: string[]        // section:<id> / form:<idx>
  reason: string
}

interface EvolveProposal {
  id; at; windowFrom; windowTo
  type: 'new-rule'|'rule-template'|'spec-section'|'spec-budget'|'model-hint'|'validator'|'few-shot'
  targetId?: string; before?: string; after?: string
  evidence: string[]; confidence: number
  expectedEffect?: { metric: string; delta: string }
  status: 'draft'|'accepted'|'rejected'
  shadow?: { samples: number; basePassRate: number; candidatePassRate: number }
}

interface RollingDigest {
  scope: { kind: 'domain'|'session'; id: string }
  text: string; lastInputId?: string; updatedAt: string
}
```

### 6.3 存储

```text
$DSH_HOME/prompt-studio/
├── specs.json rules.json domains.json validators.json     # 个人级资产
├── outputs.jsonl overrides.jsonl stats.json
├── proposals.json digests.json
└── state/            # 计数器、日配额、并发锁
```

覆盖事件双写约定：`overrides.jsonl` 是平铺事件流（供覆盖率统计与进化输入），`OutputRecord.overrides` 是该次产出的快照（供单条回溯）；以事件流为准做聚合，快照只读不聚合。

原子写（`tmp + rename`）、400ms 防抖、上限裁剪；资产修改前先写 `.bak`。

## 7. 匹配引擎（含 v0.5 决策）

### 7.1 索引

```ts
interface RuleIndex {
  exact: Map<string, Rule[]>
  starts: Array<{ token: string; rule: Rule }>    // 按 token 长度倒序
  regex: Array<{ re: RegExp; rule: Rule }>
  contains: Array<{ token: string; rule: Rule }>  // 最后匹配，必须过 guards
}
```

### 7.2 匹配顺序与优先级

```text
exact → starts → regex → contains
同一层命中后：priority 降序 → domain 精度（本方向 > 全局）→ 注册顺序
```

**contains 的硬规则**：保存时必须提供 `guards`（至少 `maxChars` 或 `mustInclude` 之一），否则拒绝保存。理由：包含式最容易误伤，宁可少命中。

### 7.3 歧义

同一层出现并列第一：返回 `ambiguous` + 候选列表，面板让用户选；**不猜**。用户的选择记入 `stats.ambiguousPicks`，连续三次选同一条则提示"要不要合并/提优先级"。

### 7.4 变量

| 变量 | 来源 | 缺失 |
|---|---|---|
| `{{input}}` | 去触发词后的剩余文本 | 空串 |
| `{{selection}}` | 面板选中记录 | 置空 + `unresolved` |
| `{{session}}` | 会话标题或 id 前 8 位 | 空串 |
| `{{date}}` | 本地日期（调用方传入） | 必有 |
| `{{spec.title}}` | 已解析规范 | 空串 |

## 8. 装配器

### 8.1 五段式

```text
① 底线 BASE_DOCTRINE（编译期常量，不可覆盖；含「不写前言后语、标题即章节」）
② 规范正文（章节标注 form/content + 验收口径）
③ 硬约束 formRules（可覆盖） + contentRules（只降级）
④ 模型适配 modelHints
⑤ 输出契约 OUTPUT_CONTRACT（「只输出成文」可被"按此格式输出"覆盖；「不写前言后语」不可覆盖）
```

### 8.2 预算与裁剪

≤1500 tokens（中文 1 字 ≈ 1.2 token）。超预算按序裁：可选 form 章节 guidance → modelHints → spec.summary；**必填章节、contentRules、底线永不裁**。裁剪进 `trimmed[]`。

### 8.3 override 层（默认开启）

```ts
applyOverrides(spec, overrideRecords) → {
  sections,            // content 保留；form 降级为「内容清单」
  formRules,           // 被覆盖的清空
  contentRules,        // 保留，文案标「建议」
  notice,              // 面板固定条与记录用
  overridden: string[] // 被关闭的条款 id
}
```

- `attachment`：形态以附件为准，form 章节全部转 content。
- `utterance | declaration`：只关命中条款。
- contentRules 不可删；底线与「不写前言后语」不可关。
- 默认**自动应用**，不询问；返回 `notice` 供面板展示，附 `canRevert: true`。

### 8.4 确定性与缓存

同一 `(specId@version, source, model, mode, ruleId, overrideHash)` 装配结果逐字节一致；LRU ≤200，任一维度变化即失效。

## 9. 校验与补一轮

### 9.1 顺序（短路）

```text
底线（废话前缀 / 代码围栏外层；不可覆盖） → 章节齐全 → 字段口径 → 篇幅 → 事实占位
```

`block` 进 `failures`，`warn` 只提示。底线类失败永远 block，不受 override 影响。

### 9.2 「补一轮」（用户触发）

- 响应里带 `canRefill: failures.length > 0`。
- 面板按钮 → `POST /refill { outputId }` → 只把失败项 `where` 与缺失章节名作为新 user 消息发送，要求"只补缺失部分"。
- 每个产出最多 1 次（`refilled` 标记），不自动重试。

## 10. 上下文总结与进化

### 10.1 调度（v0.5 决策）

```ts
onInputRecorded() {
  counter += 1
  if (counter >= 50 && dailyRuns < 1 && !running) → enqueue()
}
// 日配额用本地日期键；running 为进程内互斥锁；跨重启以 state/ 文件恢复计数
```

手动触发绕过计数器，但仍受"每小时最多 1 次"限流（防连点）。

### 10.2 输入与处理

```text
collect(window) → sanitize(路径/邮箱/密钥) → digest.update()（增量 ≤800 字）
→ 1 次 LLM（≤8k 输入 / ≤1.5k 输出，严格 JSON）→ 闸门 → proposals(draft)
```

只认用户侧信号（手改 diff、按原话发送、反复手补短语、overrides、feedback、校验失败分布）。**不接受模型自评。**

### 10.3 提案闸门

| 闸门 | 判据 |
|---|---|
| 证据 | ≥2 条输入 id |
| 白名单 | 六类提案 |
| 禁止 | 删底线 / 删 contentRules |
| 结构下限 | 规范 ≥3 节且 ≥1 必填 |
| 影响面 | 单次 ≤2 条改动 |
| 幂等 | 同 target+before+after 去重 |

### 10.4 采纳与影子 A/B

```text
accepted → 版本 +1（旧版 .bak）→ shadow：后续 N=10 次同方向任务
→ 双版装配、对同一份真实产出分别校验 → 只比结构指标 → 候选不发送
→ 指标不回退 → 提示启用；否则标「无改善」
```

L3（自动应用）不做。

## 11. 安全

| 风险 | 措施 |
|---|---|
| 任意页面调用接口（dsh-kb 已公开此坑） | `Origin`/`Referer` 与 `Host` 同源；`Sec-Fetch-Site` 必须 `same-origin` |
| 表单型 CSRF | 强制 `application/json` + 自定义头 `x-prompt-studio: 1` |
| 路径穿越 | 资产只按 id 查表；项目级路径固定为 `<cwd>/.dsh/prompt-studio/`，不接收任意路径 |
| 提示词注入 | 起草/提案闸门扫描注入样本；命中拒绝 |
| 项目级资产被篡改 | 生效前做 schema 校验；不合法则忽略该项目文件并提示 |
| 摘要与提案泄露 | 只本机；会话黑名单；可一键清空 digests/proposals |

## 12. 性能与降级

| 操作 | 目标 |
|---|---|
| 匹配 | <1 ms |
| 资产解析（含 stat） | <2 ms（缓存后） |
| 装配 + override | <6 ms |
| 校验 | <50 ms / 10k 字 |
| 起草 / 总结 | 3–15 s，超时 45 s |
| 影子 A/B | <20 ms（本地双版） |

| 失败 | 降级 |
|---|---|
| LLM 不可用 | 匹配/装配/覆盖/校验全部可用 |
| 项目级文件损坏 | 忽略并提示，回退个人级 |
| 个人级资产损坏 | `.bak` + 空库启动，内置仍在 |
| 路由未注册 | 采集与统计继续 |
| 摘要损坏 | 丢弃 digest，下次全量重建 |
| 会话不活跃 | 明确提示 |

## 13. 可测试性

| 层 | 测法 | 判据 |
|---|---|---|
| 匹配 | 真值表（含 contains guards 边界） | 100% |
| 资产解析 | 覆盖矩阵（project > personal > builtin） | 来源正确、整体替换 |
| 装配 | 黄金快照（18 规范 × 3 模型 × 有/无覆盖） | 逐字节一致 |
| override | 矩阵：form/content/底线 × 三触发 | 形态可关、内容降级、底线断言不可关 |
| 校验 | 合格/缺章节/缺列/超长/废话 | block/warn 正确 |
| 补一轮 | 缺章节 → 回填 → 再校验 | 只补缺失、最多 1 次 |
| 起草闸门 | 注入/数量不足/触发词重复/未改动 | 全部打回（含 touchedByUser） |
| 提案闸门 | 无证据/删底线/影响面大/重复 | 全部丢弃 |
| 调度 | 49 条不触发、50 条触发、日内第二次不触发 | 计数与配额正确 |
| 影子 A/B | 同稿双版 | 指标可复算、零发送 |
| API | mock ctx 直驱 | 状态码契约 |
| 守卫 | 伪造 Origin | 403 |
| 卸载 | 停用 bundle | 路由与监听消失 |

## 14. 代码组织

```text
src/
├── shared/  model.ts specs.ts rules.ts doctrine.ts
├── host/
│   ├── index.ts
│   ├── registry/   resolve.ts  load.ts  migrate.ts
│   ├── match/      engine.ts  vars.ts
│   ├── compose/    composer.ts  override.ts
│   ├── validate/   conformance.ts  refill.ts
│   ├── generate/   bootstrap.ts
│   ├── evolve/     digest.ts  propose.ts  shadow.ts  scheduler.ts
│   ├── store/      assets.ts  records.ts
│   ├── collector.ts
│   └── api/        guard.ts  routes.ts
└── client/  index.ts  panel/{optimize,rules,specs,domains,outputs,evolve}.ts
```

## 15. 与现有骨架的关系

| v1 已有 | 处理 |
|---|---|
| `host/store.ts` | 复用，拆成 assets / records 两类 |
| `host/collector.ts` | 复用，不改 |
| `host/api.ts` | 改造：guard + 资产/覆盖/提案/补一轮路由 |
| `host/optimizer.ts` | 复用，system 改装配结果 |
| `host/specs.ts` | 重写：Spec/Rule/Domain/Validator + 条款二分 + 两级解析 |
| `client/index.ts` | 改造：六标签 + 覆盖条 + 来源徽标 |
| `scripts/verify-bundle.mjs` | 扩展：守卫、覆盖矩阵、提案闸门、调度计数 |

## 16. 风险

| 风险 | 缓解 |
|---|---|
| 规范维护成本 > 收益 | 18 条内置 + 方向起草 |
| 规则误命中 | 命中可见、可退回、contains 强制 guards |
| 覆盖滥用 | 只关形态、无全局关闭、覆盖率做信号 |
| 进化改坏规范 | 用户信号 + 闸门 + 影子 A/B + 版本回滚 |
| 提案噪声 | ≤2 条改动 + 证据门槛 + 采纳率监控 |
| 项目级覆盖引入混乱 | 来源徽标 + 整体替换 + schema 校验 |
| 与同类插件互斥 | 检测 pre-step 监听并提示 |

## 17. 阶段与工作量

| 阶段 | 内容 | 估算 |
|---|---|---|
| P0 | 三份文档 + 规范草案 | 本次 |
| P1 | 资产两级 + 匹配 + 装配 + 覆盖 + 校验 + 守卫 + UI | 6–8 人日 |
| P2 | 方向起草 + 产出关联 + 补一轮 | 2–3 人日 |
| P3 | 总结调度 + 提案闸门 + few-shot | 3 人日 |
| P4 | 影子 A/B + 跨模型一致性 | 3 人日 |

## 18. 剩余分歧

1. 内置规范首批范围（18 条一次 / 先 2 条样板 / 先 10 条文档域）。
2. 项目级资产是否默认随 git 提交。
3. few-shot 注入是否对用户可见。
