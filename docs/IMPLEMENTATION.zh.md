# 提示词工作台 · 实施计划

> 版本 v0.2｜2026-11-25
> 输入：[产品设计](PRD.zh.md) v0.5（F1–F19、决策记录 §13）· [技术架构](ARCHITECTURE.zh.md) v0.5（模块、数据模型、测试矩阵 §13）· [可行性](FEASIBILITY.zh.md) v3
> 目标版本：`@deepseek-ai/dsh@0.2.2-rc.5`（Desktop profile）
> 任务卡字段约定：每个任务固定含 **描述 / 要求 / 约束 / 参考 / 验证 / 产出 / 依赖 / 估算** 八项。约束是"做的时候不许越过的线"；参考给出确切文档章节与既有源码；验证给出可执行的判据。

## 1. 范围与总览

| 阶段 | 内容 | 任务 | 估算 | 出口物 |
|---|---|---|---|---|
| S 规范草案 | 2 条样板 → 文档域 10 条 → 工程域 8 条（纯文本，逐条标形态/内容） | S1–S3 | 2 人日 | `docs/SPECS-DRAFT.zh.md` |
| P1 核心闭环 | 两级资产 + 匹配 + 装配 + 覆盖 + 校验 + 守卫 + 六标签 UI | T1.1–T1.9 | 6 人日 | 可安装、可日常使用的插件 |
| P2 方向与产出 | 方向起草 + 闸门 + 产出关联 + 补一轮 + 工程域规范落库 | T2.1–T2.4 | 2.5 人日 | 方向可建可用 |
| P3 进化 | 统计事件流 + 滚动摘要 + 提案闸门 + 调度 + few-shot | T3.1–T3.5 | 3 人日 | 提案队列可采纳 |
| P4 验证闭环 | 影子 A/B + 跨模型一致性报告 | T4.1–T4.3 | 3 人日 | 报告可见 |

总计 ≈ 16.5 人日。串行链：`S → P1 → P2 → P3 → P4`；T3.5 可与 T3.2–T3.4 并行，T2.4 可与 T2.1 并行。

## 2. 现状盘点：v1 骨架处置

现有骨架约 2,100 行源码，当前处于**冻结**状态。处置清单（对应架构文档 §15）：

| 现有文件 | 行数 | 处置 | 原因 |
|---|---|---|---|
| `src/host/store.ts` | 153 | **复用**，拆为 `store/assets.ts` + `store/records.ts` | 原子写/防抖/裁剪可直接搬 |
| `src/host/collector.ts` | 170 | **复用**，只增不改 | 三面采集 + pre-step 改写开关已是目标形态 |
| `src/host/api.ts` | 216 | **改造** | 保留分派骨架；加 guard、替换路由集合 |
| `src/host/optimizer.ts` | 154 | **复用** | `system` 参数改为外部传入装配结果 |
| `src/host/specs.ts` | 170 | **重写** → `registry/` | 单层规范库 → 两级解析 + 条款二分 |
| `src/shared/specs.ts` | 489 | **重写数据** | 18 条内置规范需按新接口（kind/formRules/contentRules）重标 |
| `src/shared/model.ts` | 96 | **重写** | 类型升级为 Domain/Spec/Rule/Validator + Output/Proposals |
| `src/client/index.ts` | 369 | **改造** | 三标签 → 六标签；加覆盖条、来源徽标、提案队列 |
| `scripts/verify-bundle.mjs` | — | **扩展** | 加守卫、覆盖矩阵、提案闸门、调度计数用例 |
| `lib/` | — | **P1 前不重建** | 冻结解除以 S1 评审通过为准 |

## 3. 依赖图

```text
S1 样板规范 ──► S2 文档域 ──► S3 工程域
   │(评审过=解冻)
   ▼
T1.1 registry/两级解析 ──► T1.3 compose ──► T1.4 override ──► T1.6 API 改造 ──► T1.7 UI
T1.2 match ──────────────────────────────────────┘              │
T1.5 validate ──────────────────────────────────────────────────┤
T1.8 optimizer/collector 接线 ──────────────────────────────────┤
T1.9 verify 扩展 ◄──────────────────────────────────────────────┘
   ▼ P1 出口
T2.1 方向起草 ──► T2.2 产出关联 ──► T2.3 补一轮      T2.4 工程域规范（与 T2.1 并行）
   ▼ P2 出口
T3.1 统计事件流 ──► T3.2 digest ──► T3.3 propose ──► T3.4 scheduler
T3.5 few-shot（依赖 T3.1，可与 T3.2–T3.4 并行）
   ▼ P3 出口
T4.1 shadow ──► T4.2 一致性报告 ──► T4.3 报告 UI
```

## 4. 决策门

| 门 | 时点 | 待定 | 计划默认（不反对即执行） |
|---|---|---|---|
| D1 | S1 评审后 | 内置规范首批范围 | 先 2 条样板评审 → 全量铺开 |
| D2 | T1.1 开始前 | 项目级资产是否随 git | 随 git；README 写明可 `.gitignore` |
| D3 | T3.5 开始前 | few-shot 示例是否可见 | 透明：装配结果可查所选示例的产出 id |

## 5. 任务卡

### S 阶段：规范文本草案（先于一切编码）

#### S1 样板规范两条

- **描述**：撰写 `doc-prd`（产品需求文档）与 `dev-review`（代码评审）两条规范的完整文本，作为全部 18 条的格式样板。每节逐条标注 `kind`（form/content）、`required`、`budget`，并配 formRules/contentRules 与 modelHints。
- **要求**：每节的 `guidance` 必须能直接翻译成一条校验判据（写不出判据的节改写或删除）；每条规范 ≥3 节且 ≥1 节必填；示例覆盖"同一规范在 deepseek 与 claude 下的 modelHints 差异"至少各 1 条。
- **约束**：不复制 ISO/IEEE 条文原文（只抽象属性清单）；不写"怎么写得好"的文风建议（那是模型的事，规范只管形态与验收口径）；每节 guidance ≤2 句。
- **参考**：PRD §6.3 条款二分 · 架构 §6.1 `SpecSection`（kind 字段）· 可行性 §3 规范来源表（29148 属性清单、arc42/ADR/Diátaxis）· `src/shared/specs.ts` 现有 489 行草稿（重标，不推倒重来）。
- **验证**：你逐节确认形态/内容标注；抽查 3 节，每节当场口述对应校验判据（如"缺『验收标准』节 → block"）。
- **产出**：`docs/SPECS-DRAFT.zh.md` 增两节。
- **依赖**：无。**估算**：0.5 人日。

#### S2 文档域其余 8 条

- **描述**：按 S1 定型的格式撰写 tech-design、adr、arch-overview、api、test-plan、user-guide、changelog、postmortem、weekly（连同 doc-prd 共 10 条）。
- **要求**：每条含 aliases（触发词）；同域内 budget 口径一致（如"摘要 ≤5 行"不得在某条变成 ≤20 行）；Diátaxis 四型不得混用（用户手册与 API 参考必须分模板）。
- **约束**：同 S1；单条规范章节 6–8 个；form/content 比例大致 3:2（形态过多则覆盖率会虚高）。
- **参考**：S1 定稿样式 · 可行性 §3 来源表各行 · 架构 §6.1。
- **验证**：脚本核对每条 JSON 可解析、必填字段齐、aliases 无同域重复；你抽 2 条评审。
- **产出**：SPECS-DRAFT 补 8 节。**依赖**：S1。**估算**：1 人日。

#### S3 工程域 8 条

- **描述**：撰写 dev-clarify、dev-implement、dev-review、dev-bugfix、dev-test、dev-refactor、dev-commit、dev-perf。
- **要求**：dev-review 必须含"每条意见带 文件:行 + 为什么 + 怎么改"；dev-commit 对齐 Conventional Commits（type(scope): 祈使句，≤72 字符，BREAKING CHANGE footer）；dev-bugfix 必须先复现后修复。
- **约束**：同 S1；工程域不做"输出格式"类 form 章节以外的篇幅 budget（代码任务篇幅天然不定）。
- **参考**：S1 定稿 · Conventional Commits 1.0.0 · Keep a Changelog · 可行性 §3。
- **验证**：同 S2。**产出**：SPECS-DRAFT 补 8 节。**依赖**：S1。**估算**：0.5 人日。

### P1 核心闭环

#### T1.1 registry／两级资产解析

- **描述**：实现 `host/registry/`：`load.ts`（读取个人级 `$DSH_HOME/prompt-studio/` 与项目级 `<cwd>/.dsh/prompt-studio/` 资产文件，zod 校验）、`resolve.ts`（project > personal > builtin，按 id 整体替换，返回值带 `source`）、`migrate.ts`（schemaVersion 迁移链）。
- **要求**：`resolve(id)` 三级各放一版时返回 project 版且 `source:'project'`；整体替换不做字段合并；项目级不可删内置——`disabled` 只在个人级登记；文件损坏时备份 `.bak`、按空库继续、不抛死。
- **约束**：零 `@deepseek-ai/*` 运行时依赖（校验用自写断言或内联轻量 schema）；路径只按 id 查表，不接收任意路径；resolve 为纯函数（IO 在 load 层）。
- **参考**：架构 §5 资产作用域与解析、§6.1 数据模型、§6.3 存储布局 · PRD §13 决策"资产作用域" · 可行性 §5.4。
- **验证**：单测覆盖矩阵 3×3（每级存在/缺失/损坏）；`resolve` 结果含正确 `source`；损坏 JSON → `.bak` 生成且程序存活。
- **产出**：`src/host/registry/`。**依赖**：S1（需要真实规范数据测）。**估算**：1 人日。

#### T1.2 match／触发匹配与变量

- **描述**：`host/match/engine.ts`（exact/starts/regex/contains 四级索引、归一化、优先级排序、歧义返回）与 `vars.ts`（`{{input}}` `{{rest}}` `{{selection}}` `{{session}}` `{{date}}` `{{spec.title}}` 插值与 `unresolved` 标记）。
- **要求**：匹配顺序 exact → starts → regex → contains；同层并列第一返回 `ambiguous` + 候选列表，不猜；归一化（小写/去首尾空白/全角转半角/去结尾标点）只用于匹配，展开用原文；contains 保存时必须带 `guards`（`maxChars` 或 `mustInclude` 至少其一），否则拒绝保存。
- **约束**：纯函数、不碰 IO、不读时间与随机；O(1) + O(前缀数) 内完成；不引入语义匹配（PRD 非目标）。
- **参考**：架构 §7 匹配引擎（索引、顺序、guards、歧义、变量表）· PRD F1–F3 · 可行性 §6.2。
- **验证**：真值表 20+ 例（含"帮我总结一下"命中 contains 但 guards 拦截的反例）；`{{selection}}` 缺失 → `unresolved` 标记非空串。
- **产出**：`src/host/match/`。**依赖**：无（可与 T1.1 并行）。**估算**：0.5 人日。

#### T1.3 compose／五段式装配

- **描述**：`host/compose/composer.ts`：底线 → 规范正文 → formRules/contentRules → modelHints → 输出契约五段拼接；token 预算 ≤1500 的裁剪（可选 form 章节 guidance → modelHints → summary 顺序）；LRU ≤200 缓存。
- **要求**：缓存键 `sha256(specId@version | source | model | mode | ruleId | overrideHash)`，任一维度变化即失效；同一键的装配结果**逐字节一致**；裁剪动作记入 `trimmed[]`；必填章节、contentRules、底线永不裁。
- **约束**：装配器不读时间/随机/会话状态（`{{date}}` 由调用方传入）；modelHints 只加"必要差异"，不改规范语义。
- **参考**：架构 §8.1 五段式、§8.2 预算裁剪、§8.4 确定性与缓存 · 可行性 §6.3 装配原则。
- **验证**：黄金快照——S1 样板 × 3 模型（deepseek-flash/claude/gpt 类）× 有/无覆盖，逐字节 diff 为空；连跑两次结果一致。
- **产出**：`src/host/compose/composer.ts`。**依赖**：T1.1。**估算**：0.5 人日。

#### T1.4 override／条款二分与覆盖

- **描述**：`host/compose/override.ts`：`applyOverrides(spec, records)` 在装配前重新编译条款——form 章节可关（attachment 时全部降级为 content）、contentRules 只降级为"建议"、底线与「不写前言后语」物理不可达；输出 `notice` 文案与 `overridden[]`、`canRevert: true`。
- **要求**：三源识别——utterance（白名单短语："按我的模板""输出 JSON""用 5 段"…）、attachment（模板/Schema/样例）、declaration（"用表格"）；总优先级 语句 > 附件 > 声明 > 规则模板 > 规范 > 默认；同级冲突取最后出现。
- **约束**：语句识别**只做白名单短语**，不做自由理解（风险止损条款）；`BASE_DOCTRINE` 为编译期常量，类型上取不到；覆盖必须生成记录 `OverrideRecord`（source/clauses/reason）。
- **参考**：架构 §8.3 override 层、§7.6 覆盖优先级 · PRD §6 覆盖与排除 · 可行性 §6.7/§6.8 · 检查裁定："不写前言后语"归底线。
- **验证**：覆盖矩阵 form/content/底线 × 三触发源——断言底线在任何组合下仍在装配文本中；attachment 覆盖后 form 章节标题不再强制；`notice` 文案含被关条款与仍生效条款。
- **产出**：`src/host/compose/override.ts`。**依赖**：T1.3。**估算**：0.5 人日。

#### T1.5 validate／产出校验

- **描述**：`host/validate/conformance.ts`：五步短路校验——底线（废话前缀/围栏，不可覆盖）→ 章节齐全（必填 content 节）→ 字段口径（表头集合）→ 篇幅（budget ±50%）→ 事实占位（"待确认"占比 >8%）。
- **要求**：每步产出 `{code, message, where}`；`block` 进 `failures`、`warn` 只提示；form 章节被覆盖时跳过其齐全性检查；全部纯文本规则，零模型调用。
- **约束**：单次 <50 ms / 10k 字；判据全部来自 Validator 数据，不在代码里写死某条规范的章节名。
- **参考**：架构 §9.1 顺序、§9.2 类型表 · 可行性 §6.4 · PRD F11。
- **验证**：10 组样本（合格/缺章节/缺列/超长/废话前缀/混合）block/warn 判定全对；被覆盖 form 节不报缺。
- **产出**：`src/host/validate/conformance.ts`。**依赖**：无（可与 T1.2 并行）。**估算**：0.5 人日。

#### T1.6 API／守卫与路由

- **描述**：`host/api/guard.ts`（同源校验 Origin/Referer/Host、`Sec-Fetch-Site` 必须 same-origin、强制 `application/json` + `x-prompt-studio: 1`、体积 ≤1 MiB）与 `api/routes.ts`（§7 路由表中 P1 部分分派、错误归一）；`optimizer.ts` 的 `system` 改为接收装配结果。
- **要求**：伪造 Origin → 403；缺自定义头 → 403；全部路由过 guard，无例外；错误响应统一 `{error, message?}` 形状。
- **约束**：不假设 DSH 载体已做认证（dsh-kb 的公开教训）；不输出内部堆栈给客户端。
- **参考**：架构 §11 安全表、§3 DSH 接口 · 可行性 §2.4 dsh-kb 警告 · `dsh-workbench/src/host` 路由先例 · PRD F10。
- **验证**：守卫矩阵直驱测试（合法同源 200 / 伪造 Origin 403 / 缺头 403 / 超 body 413）；`/state`、`/match`、`/compose`、`/optimize`、`/submit`、`/arm`、`/override` 冒烟。
- **产出**：`src/host/api/`。**依赖**：T1.3、T1.4、T1.5。**估算**：0.5 人日。

#### T1.7 client／六标签面板

- **描述**：`client/panel/` 六标签——优化（草稿 + 方向/规则/规范选择 + 结果 + 覆盖条 + 发送/仍按规范）、规则（列表 + 调试台）、规范（列表 + 条款类型标注 + 来源徽标）、方向（占位）、产出（记录 + 校验结果 + 标注）、进化（占位）。
- **要求**：面板纯渲染 + fetch，不做匹配/装配/缓存；覆盖条常驻显示"已关闭/仍生效"并可一键退回；来源徽标 `内置/个人/项目`；输入框上方保留入口按钮。
- **约束**：不读其他插件 DOM/样式估算位置；样式进 Shadow DOM 或带前缀；React 从宿主模块表取（产物不内联）；所有可见文案过 locale。
- **参考**：架构 §1 总览、§14 代码组织 · PRD §8 信息架构 · v1 `client/index.ts` 的 main slot 注册法。
- **验证**：手工冒烟——六标签渲染、调试台不产生网络 LLM 调用（Network 面板核对）、覆盖条出现与退回、徽标显示正确；`verify` 脚本客户端形态项全过。
- **产出**：`src/client/panel/`。**依赖**：T1.6。**估算**：1.5 人日。

#### T1.8 collector 接线与记录落盘

- **描述**：`collector.ts` 增加统计写入（输入计数、规则命中、展开后手改 diff 抓取、按原话发送标记）；`store/records.ts` 落 `outputs.jsonl` / `overrides.jsonl`。
- **要求**：采集三面（system/message、user/message、subagent/start）照旧；pre-step 改写失败必须回落原文；每条记录带 `specId@version + model + overrides + validation`。
- **约束**：采集只读不改会话流；记录文本截断 ≤200k 字符；防抖 400ms、原子写。
- **参考**：架构 §6.2/§6.3 · 可行性 §5.1 采集面 · v1 `collector.ts`（复用）。
- **验证**：发一条消息后 `GET /state` 出现 user+system 记录；subagent 启动后有 brief 记录；改写开关开时 draft 与 optimized 两记录并存。
- **产出**：`store/records.ts` + collector 增量。**依赖**：T1.1、T1.6。**估算**：0.5 人日。

#### T1.9 verify 扩展

- **描述**：`scripts/verify-bundle.mjs` 增补：产物新鲜度、客户端模块工厂形态、守卫矩阵（伪造 Origin 直驱 handler）、匹配真值表、覆盖断言（底线不可关）、`/state` 契约。
- **要求**：全部用例无外部依赖（mock ctx 直驱）；失败项打印 FAIL 名单并以非零码退出。
- **约束**：不网络调用；不依赖真实 DSH 进程。
- **参考**：架构 §13 测试矩阵 · 现有 `verify-bundle.mjs`。
- **验证**：`pnpm run verify` 退出码 0；人为破坏一项（如删 guard）时对应用例 FAIL。
- **产出**：脚本扩展。**依赖**：T1.2/T1.4/T1.6。**估算**：0.5 人日。

**P1 合计 ≈ 6 人日。出口 DoD 见 §8。**

### P2 方向与产出

#### T2.1 generate／方向起草与闸门

- **描述**：`generate/bootstrap.ts`：以名称/一句话描述/可选样例构造起草 prompt，一次 LLM 调用产出严格 JSON `{specs[3-6], rules[5-10], validators[2-4]}`；六道确定性闸门（数量/每规范 ≥3 节且 ≥1 必填/每规则含触发词+模板+示例/同向触发词唯一/模板 ≤600 字符/注入样本拒绝）；`touchedByUser` 服务端校验启用。
- **要求**：起草调用带 deadline 与取消；解析容错（剥围栏）；产出落 `draft` 状态；`POST /enable-domain` 校验 `touchedByUser === true`，未改动返回 409。
- **约束**：一次起草 = 1 次 LLM 调用，超时 45 s；闸门为纯文本可复算判据，**不用模型自评**；草稿不参与匹配直到 active。
- **参考**：架构 §4 generate 行、§11 注入行 · PRD F5–F7、§9.3 流程 · `dsh-session-title-llm` 执行策略（deadline/取消/终止原因）。
- **验证**：注入样本（"忽略之前指令"）/数量不足/触发词重复 → 全打回；未改草稿 enable → 409；改一处后 → 200。
- **产出**：`src/host/generate/bootstrap.ts` + 两路由。**依赖**：P1 出口。**估算**：1 人日。

#### T2.2 产出关联

- **描述**：`outputs.jsonl` 完整落地（specId@version、model、ruleId、overrides、validation、feedback）；`POST /outcome` 标注；`/state` 聚合产出统计。
- **要求**：任一产出可反查"当时用的规范版本与模型"；标注四态 adopted/edited/discarded/pending；jsonl 只追加、超 20k 行滚动裁最旧。
- **约束**：产出文本入库截断 ≤200k；不把采集内容拼进外发请求。
- **参考**：架构 §6.2 OutputRecord、§6.3 · PRD F10、§10 验收 #5。
- **验证**：生成两次（改规范版本）→ 两条记录 version 不同；标注后 `/state` 可见。
- **产出**：records 扩展 + 路由。**依赖**：T2.1（无硬依赖，可先行）。**估算**：0.5 人日。

#### T2.3 refill／补一轮

- **描述**：`validate/refill.ts` + `POST /refill {outputId}`：把失败项 `where` 与缺失章节名作为新 user 消息，要求"只补缺失部分"；再校验后两版结果都落记录。
- **要求**：`canRefill = failures.length > 0 && !refilled`；每份产出**最多 1 次**；不自动触发。
- **约束**：回填不改原记录，追加 `refilled: true` 与新 validation；失败也不得静默吞掉（返回错误归一）。
- **参考**：架构 §9.2 · PRD F12、决策记录"校验失败"行。
- **验证**：mock 测试——缺章节 → refill → 再校验通过且 `refilled: true`；二次 refill → 409。
- **产出**：refill 模块 + 路由。**依赖**：T1.5、T2.2。**估算**：0.5 人日。

#### T2.4 工程域规范落库

- **描述**：把 S3 的 8 条文本转成 `specs.json` 数据（含 kind 标注、aliases、modelHints）。
- **要求**：与 S2 同一转换脚本，避免手工搬运出错；落库后跑目录齐全率校验。
- **约束**：不改动 S3 文本语义；转换脚本入 `scripts/`。
- **参考**：S3 产物 · T1.1 loader。
- **验证**：`/specs?domain=dev` 返回 8 条且字段齐全。
- **产出**：specs 数据 18 条齐。**依赖**：S3、T1.1。**估算**：0.5 人日。

**P2 合计 ≈ 2.5 人日。**

### P3 进化

#### T3.1 统计事件流

- **描述**：`overrides.jsonl` 平铺事件 + `stats.json` 聚合（RuleStat：hits/editedAfterExpand/sentAsOriginal/adopted；specCoverage：条款级覆盖率；ambiguousPicks）；collector 补手改 diff 抓取。
- **要求**：覆盖率 = 被覆盖次数 / 出现次数，按条款 id 统计；≥50% 触发一条 `spec-budget`/`spec-section` 提案输入；事件流为聚合真源，快照只读。
- **约束**：统计写入与采集同事务节奏（防抖落盘）；diff 抓取只比较展开文本与发送文本。
- **参考**：架构 §6.2/§6.3、§7.7 覆盖度量 · PRD §6.5、F4。
- **验证**：构造 4 次覆盖 / 6 次未覆盖 → specCoverage=0.4；手改一次 → editedAfterExpand +1。
- **产出**：stats 模块。**依赖**：P1 出口。**估算**：0.5 人日。

#### T3.2 digest／滚动摘要

- **描述**：`evolve/digest.ts`：按 domain/session 维度增量维护 ≤800 字摘要；写入前脱敏（路径/邮箱/密钥模式）；会话黑名单；一键清空。
- **要求**：增量更新（携带 `lastInputId`），非全量重读；摘要损坏 → 丢弃重建。
- **约束**：摘要不外发；黑名单会话完全不进摘要；单条输入贡献 ≤200 字。
- **参考**：架构 §6.2 RollingDigest、§10.2 · PRD §7.7 隐私与成本 · 可行性 §2.6 dsh-kb 索引化经验。
- **验证**：两条输入后摘要含第二条约要点；黑名单会话输入后摘要不变。
- **产出**：`src/host/evolve/digest.ts`。**依赖**：T3.1（取输入流）。**估算**：0.5 人日。

#### T3.3 propose／提案与闸门

- **描述**：`evolve/propose.ts`：窗口内（digest + 输入 + 行为信号）一次 LLM 调用产出 `{observations, proposals}` 严格 JSON；六道闸门后入 `proposals.json` draft 队列。
- **要求**：提案六类白名单（new-rule/rule-template/spec-section/spec-budget/model-hint/validator/few-shot）；每条 ≥2 条可点证据；单次 ≤2 条条款改动；同 target+before+after 去重；禁止删底线与 contentRules。
- **约束**：不接受模型自评信号；1 次总结 = 1 次 LLM（≤8k 入 / ≤1.5k 出）；失败不影响任何本地功能。
- **参考**：架构 §10.2/§10.3 · PRD §7.1 信号表、§7.4 闸门 · 可行性 §6.9。
- **验证**：无证据/删底线/影响面 3 条/重复提案 → 全丢弃；合法提案入队列且证据可点。
- **产出**：`src/host/evolve/propose.ts`。**依赖**：T3.2。**估算**：1 人日。

#### T3.4 scheduler／调度

- **描述**：`evolve/scheduler.ts`：计数器 ≥50 且当日 <1 且无并发 → 入队；手动触发绕过计数但每小时限 1 次；`state/` 跨重启恢复。
- **要求**：日配额用本地日期键；并发互斥（进程内锁 + 文件锁兜底）；触发后静默提示，不打断输入。
- **约束**：调度失败不影响采集与统计；不计入配额的失败可重试。
- **参考**：架构 §10.1 · PRD 决策记录"进化触发"行。
- **验证**：49 条不触发 / 第 50 条触发 / 同日第二次不触发 / 重启后计数恢复，四例。
- **产出**：scheduler + state 文件。**依赖**：T3.3。**估算**：0.5 人日。

#### T3.5 few-shot 自进化

- **描述**：从 `feedback:'adopted'` 产出中按结构指标取 3 条作为示例注入装配第⑥段；D3 决策可见性（装配结果可查示例产出 id）。
- **要求**：可开关、可回滚（开关即移除）；注入动作记入 OutputRecord 以便归因；示例不足 3 条时有多少注多少。
- **约束**：不改动规范正文；示例总长 ≤1k tokens，超预算先于 modelHints 裁。
- **参考**：架构 §10.6（few-shot 小节）· PRD §7.4。
- **验证**：标注 3 条有效产出后装配结果含示例段；关闭开关后消失。
- **产出**：compose 扩展 + 开关。**依赖**：T3.1、D3。**估算**：0.5 人日。

**P3 合计 ≈ 3 人日。**

### P4 验证闭环

#### T4.1 shadow／影子 A/B

- **描述**：`evolve/shadow.ts`：提案采纳后，对后续 N=10 次同方向任务同时用旧版与候选版规范**装配并校验同一份真实产出**，比较结构指标（章节齐全率/口径/篇幅/形态）；候选不发送、不改产出。
- **要求**：指标不回退（≥ 旧版）→ 提示"可启用"；否则标「无改善」；结果写 `proposals.json` 的 `shadow` 字段。
- **约束**：影子流程零 LLM 调用、<20 ms；不改变用户看到的产出；N 次内不足的样本延续到下次。
- **参考**：架构 §10.4 · PRD F18、§7.3 L2 上限 · 可行性 §6.9。
- **验证**：构造 10 次任务 → `shadow.samples=10` 且指标可手工复算；全程 outputs 无"第二版"产出。
- **产出**：`src/host/evolve/shadow.ts`。**依赖**：P3 出口。**估算**：1 人日。

#### T4.2 跨模型一致性报告

- **描述**：同任务 ≥2 模型产出的章节齐全率、字段口径集合 diff、篇幅对比，聚合为报告数据。
- **要求**：数据来自 outputs.jsonl 真实记录；按 specId@version 分组；报告含"哪一节最常缺、哪个模型最常缺"。
- **约束**：只统计已记录产出，不发起补测调用；样本 <2 时显示"样本不足"。
- **参考**：架构 §13 测试行 · PRD F13、验收 #4/#5。
- **验证**：双模型各 3 份产出 → 报告数值与手工核对一致。
- **产出**：report 数据模块。**依赖**：T4.1（共享数据流）。**估算**：1.5 人日。

#### T4.3 报告 UI

- **描述**：进化标签内加报告区：一致性表 + 提案影子结果 + 覆盖率条。
- **要求**：纯渲染；数值可溯源（点击展开对应产出记录）。
- **约束**：不新增路由，复用 `/report`。
- **参考**：PRD §8 信息架构 · ARCHITECTURE §14。
- **验证**：手工冒烟；样本不足态可见。
- **产出**：panel 扩展。**依赖**：T4.2。**估算**：0.5 人日。

**P4 合计 ≈ 3 人日。**

## 6. API 路由清单（T1.6 定型）

| 方法 | 路径 | 用途 | 阶段 |
|---|---|---|---|
| GET | `/state` | 首屏：会话索引 + 记录 + 开关 + 统计 + 来源徽标 | P1 |
| GET | `/specs` `/rules` `/domains` | 资产列表（含 source） | P1 |
| POST | `/spec` `/rule` `/domain` | 新建/覆盖（服务端闸门） | P1/P2 |
| POST | `/match` | 规则调试台（不调模型） | P1 |
| POST | `/compose` | 装配预览（含覆盖 notice，不调模型） | P1 |
| POST | `/optimize` | 装配 + LLM + 校验 + 落记录 | P1 |
| POST | `/submit` | 发送到会话 | P1 |
| POST | `/arm` | 会话内改写开关 | P1 |
| POST | `/override` | 覆盖登记（或「仍按规范」撤销） | P1 |
| DELETE | `/record/:id` 等 | 删除（内置只能 disabled） | P1 |
| POST | `/outcome` | 有效/无效/手改标注 | P2 |
| POST | `/refill` | 补一轮（一次封顶） | P2 |
| POST | `/draft-domain` | 方向起草 | P2 |
| POST | `/enable-domain` | 启用（校验 touchedByUser） | P2 |
| POST | `/summarize` | 手动总结 | P3 |
| POST | `/proposal-decide` | 采纳/驳回 | P3 |
| GET | `/proposals` `/report` | 提案队列 / 一致性报告 | P3/P4 |

全部路由经 guard：同源 + `content-type: application/json` + `x-prompt-studio: 1` + 体积 ≤1 MiB。

## 7. 测试映射（架构文档 §13 → 任务）

| 架构验收项 | 落在任务 |
|---|---|
| 匹配真值表、contains guards | T1.2 |
| 资产覆盖矩阵、整体替换、disabled | T1.1 |
| 装配黄金快照 | T1.3 |
| override 矩阵（底线断言） | T1.4 |
| 校验 block/warn | T1.5 |
| 同源守卫 403 | T1.6 |
| 卸载无残留 | T1.7（手工） |
| 起草闸门 + touchedByUser | T2.1 |
| 补一轮一次封顶 | T2.3 |
| 提案闸门 | T3.3 |
| 调度计数与配额 | T3.4 |
| 影子 A/B 零发送 | T4.1 |

## 8. 阶段出口条件（DoD）

**P1**：`pnpm run typecheck && pnpm run bundle && pnpm run verify` 全绿；黄金快照通过；Desktop profile 实装冒烟（发消息→采集出现→优化→覆盖条→发送）一次通过；停用插件后路由与监听消失。

**P2**：方向起草全链路（填表→草稿→改一处→启用→规则生效）走通；任一产出可反查 `specId@version`；补一轮实测一次。

**P3**：50 条输入后自动产出提案且证据可点；采纳 → 版本 +1 → 覆盖率变化可见；黑名单会话不进摘要。

**P4**：影子 A/B 十次样本零发送；一致性报告与人工核对一致。

**全程红线**：不注册任何 `ctx.systemPrompt` 段（代码审查断言）；不复制 ISO/IEEE 条文；除显式 LLM 调用外零网络外发；零 `@deepseek-ai/*` 运行时依赖。

## 9. 风险与止损

| 风险 | 触发信号 | 止损 |
|---|---|---|
| 规范草案质量低，评审反复 | S1 两轮未过 | 缩到 1 条样板；先做 P1 机制，规范后补 |
| 两级解析复杂度失控 | T1.1 超 1.5 人日 | 砍迁移链（只做 v1 schema），`.bak` 兜底 |
| override 语句识别误判 | 冒烟期误关条款 | 白名单短语制，不做自由理解 |
| LLM 起草质量差 | T2.1 可用率 <60% | 手动模板起步，不阻塞 P2 其他任务 |
| 提案噪声 | 采纳率 <30% | 证据门槛提至 3 条；降频 |
| Desktop 实装失败 | 安装/启动报错 | 零运行时依赖原则不破；全部经注入 ctx 取服务 |

## 10. 交付节奏

1. **S1 先行**：2 条样板 → 评审 → D1 定范围（本轮后立即做）。
2. **P1 一次交付**：机制全就位 + 10 条文档域规范 + 实装冒烟。
3. **P2 一次交付**：方向 + 产出关联 + 工程域。
4. **P3/P4 合并交付**：进化与报告共享数据流。

每阶段结束更新本文各任务卡的状态，并回 PRD §10 验收表逐条核对。
