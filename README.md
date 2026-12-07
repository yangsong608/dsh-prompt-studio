# dsh-prompt-studio

DSH 的提示词工作台：**观测**系统 / 用户 / 子代理 / 人设提示词，**重写**用户草稿（依据本人历史与预期结果），**确认后**提交给会话。

> 设计判断、生态盘点与风险清单见 [`docs/FEASIBILITY.zh.md`](docs/FEASIBILITY.zh.md)。

## 能力边界（重要）

| 面 | 能做什么 | 不能做什么 |
|---|---|---|
| 系统提示词 | 采集结构化快照（sections / contexts / tools）与最终文本，做版本 diff | 静默替换（`complete` section 唯一，且「模型可见即已记录」） |
| 用户提示词 | 采集原文与提交后两态；会话开关下经 `agent/pre-step` 改写，可查原文 | 改写失败绝对不能阻断这一轮 |
| 子代理 | 采集 `subagent/start` 的启动 brief | 第三方专家团的提示词不在 DSH seam 上，只能采到最终送入会话的文本 |

## 开发

```sh
pnpm install
pnpm run bundle      # tsdown: src/host → lib/index.js, src/client → lib/client.js
node scripts/verify-bundle.mjs
```

本地安装（装进 desktop profile）：

```sh
dsh plugin --profile desktop add ./dsh-prompt-studio
```

安装后需重启 Desktop 才会加载新的宿主代际；面板位于 **主面板 `prompt-studio`**，输入框上方有「提示词」快捷入口。

## 接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/prompt-studio-api/state` | 会话索引 + 记录 + 开关 + 统计 |
| POST | `/prompt-studio-api/optimize` | `{ draft, goal?, sessionId?, historyIds?, mode? }` → 结构化改写结果 |
| POST | `/prompt-studio-api/submit` | `{ sessionId, text }` → 作为用户消息投给该会话 |
| POST | `/prompt-studio-api/arm` | `{ sessionId, armed }` → 会话内自动改写开关 |
| POST | `/prompt-studio-api/outcome` | `{ id, outcome }` → 采纳/弃用标注（偏好闭环的标签） |
| POST | `/prompt-studio-api/tag` | `{ id, tag }` |
| DELETE | `/prompt-studio-api/record/:id` | 删除单条记录 |

## 会话列表对账

会话选择器**不是**从采集记录反推的：每次 `/state` 都会与 DSH 真实会话库对账
（`ctx.sessionPersistence.list()` + `ctx.sessions.list()`），因此：

- 已删除的会话不会出现在列表里；
- `origin: 'subagent'` 的子代理会话默认隐藏（计入提示）；
- 结果缓存 20 秒；页头「刷新」按钮强制重扫；
- 若读不到会话库（服务缺失/报错），退化为不过滤，并在页头明确提示，不静默。

## 安全边界（务必知悉）

`/prompt-studio-api` 是 webServer 前缀路由，**不经过 DSH 自己的认证层**：

- ✅ 已拦截：跨站浏览器请求（`Origin`/`Referer` 与 `Host` 不同源 → 403；`Sec-Fetch-Site` 非 `same-origin` → 403；写操作缺 `x-prompt-studio: 1` → 403）。这覆盖了 dsh-kb 公开的那个坑——「浏览器里打开的任意网页可以调用它」。
- ⚠️ 未拦截：本机其他进程（`curl` 无 Origin 头，会通过）。这与「本机 shell 的信任边界」一致，但没有 token 层。
- 服务器只监听 127.0.0.1；不要在公网暴露此端口的部署里启用本插件。

## 数据

`$DSH_HOME/prompt-studio/library.json`（默认 `~/.dsh/prompt-studio/`），tmp + rename 原子写，防抖 400ms，上限 20,000 条自动裁剪最旧记录。
