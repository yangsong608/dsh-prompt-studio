/** 内置规范 · 软件工程域 8 条。条款二分见 shared/specs.ts 头注。 */

import type { Spec } from './model.js'

const OUT = '只输出最终成文，不要写「以下是」「希望对你有帮助」这类前言后语，也不要解释你做了什么。'

export const DEV_SPECS: Spec[] = [
  {
    id: 'dev-clarify', domainId: 'dev', stage: 'discovery', order: 200, version: 1,
    title: '需求澄清',
    summary: '一句话需求信息不足、要先问对问题再动手时用',
    aliases: ['澄清', '需求分析'],
    sections: [
      { title: '我的理解', guidance: '用一句话复述目标 + 一条验收标准。', kind: 'content', required: true, budget: '≤3 行' },
      { title: '关键未知', guidance: '最多 3 个、每个带选项与影响。', kind: 'content', required: true },
      { title: '默认假设', guidance: '若无人回答，你将按什么假设推进。', kind: 'content', required: true },
    ],
    formRules: ['最多问 3 个问题'],
    contentRules: [
      '每个问题都必须会改变实现方案；问不出这种问题就直接给方案并标注假设。',
      '禁止提「你想怎么做」式的开放问题，要给二选一或具体选项。',
      '先复述你理解的目标与验收，再提问。',
      OUT,
    ],
  },
  {
    id: 'dev-implement', domainId: 'dev', stage: 'build', order: 210, version: 1,
    title: '功能实现',
    summary: '要在既有代码库里落一个可合并的改动时用',
    aliases: ['实现', '开发', '写代码'],
    sections: [
      { title: '改动点', guidance: '涉及的文件与职责，一句话一个。', kind: 'content', required: true },
      { title: '实现', guidance: '关键代码片段或 diff 摘要，说明为什么这样写。', kind: 'content', required: true },
      { title: '验证', guidance: '执行的命令、测试结果、手工复核步骤。', kind: 'content', required: true },
      { title: '风险与回滚', guidance: '可能的破坏面与回滚方式。', kind: 'content', required: true },
    ],
    formRules: ['先读后写：动笔前说明你读了哪些文件、据此判断改动点在哪'],
    contentRules: [
      '只改与目标相关的代码；顺手重构要单独提出，不混进本次改动。',
      '必须给验证方式：跑了什么命令、预期输出是什么。',
      '不得编造 API、配置项或测试结果。',
      OUT,
    ],
    modelHints: [{ match: 'deepseek', hint: '给 diff 时省略未改动上下文，超过 40 行的改动分段说明。' }],
  },
  {
    id: 'dev-review', domainId: 'dev', stage: 'verify', order: 220, version: 1,
    title: '代码评审',
    summary: '要评审一个 diff 并给可执行的修改意见时用',
    aliases: ['review', '代码审查', '评审'],
    sections: [
      { title: '结论', guidance: '通过 / 需修改 / 需讨论，一句话理由。', kind: 'content', required: true, budget: '≤2 行' },
      { title: '阻断问题', guidance: '必须改的，逐条带 文件:行、问题、为什么、怎么改。', kind: 'content', required: true },
      { title: '建议', guidance: '可改可不改，说明收益。', kind: 'content' },
      { title: '存疑', guidance: '需要作者或运行验证的点。', kind: 'content' },
    ],
    formRules: ['每条意见必须给：文件:行、问题、为什么是问题、怎么改', '按严重度排序：正确性 > 安全 > 性能 > 可维护性 > 风格'],
    contentRules: ['风格问题不阻断合并。', '没把握的地方写「存疑」并说明要验证什么，不要断言。', OUT],
  },
  {
    id: 'dev-bugfix', domainId: 'dev', stage: 'build', order: 230, version: 1,
    title: '缺陷修复',
    summary: '有个可复现的 bug 要定位并修掉时用',
    aliases: ['bug', '修复', '排障'],
    sections: [
      { title: '复现', guidance: '最小步骤 + 现象 + 环境。', kind: 'content', required: true },
      { title: '根因', guidance: '触发条件、代码路径、为什么以前没暴露。', kind: 'content', required: true },
      { title: '修复', guidance: '改动点与为什么这样修。', kind: 'content', required: true },
      { title: '回归验证', guidance: '新增/修改的测试与结果。', kind: 'content', required: true },
    ],
    formRules: ['先复现再改：给出最小复现路径或失败用例'],
    contentRules: [
      '根因要写到机制层（哪一行、哪个条件），不接受「可能是缓存问题」这种猜测结论。',
      '修复必须带回归测试；没有测试框架时给可重复的手工步骤。',
      OUT,
    ],
  },
  {
    id: 'dev-test', domainId: 'dev', stage: 'verify', order: 240, version: 1,
    title: '测试编写',
    summary: '要给已有行为补测试或补覆盖时用',
    aliases: ['测试用例', '单测', '补测试'],
    sections: [
      { title: '覆盖目标', guidance: '要锁住哪些行为、为什么值得锁。', kind: 'content', required: true },
      { title: '用例', guidance: '用例名 + 输入 + 预期；按 happy/edge/failure 分组。', kind: 'content', required: true },
      { title: '实现要点', guidance: '夹具、替身、隔离方式。', kind: 'content', required: true },
      { title: '运行结果', guidance: '命令与输出。', kind: 'content', required: true },
    ],
    formRules: ['一个用例只断言一个行为，测试名写清「给定…当…则…」'],
    contentRules: ['必须覆盖失败路径，不只测 happy path。', '不 mock 被测对象本身；mock 边界要说明为什么它是边界。', OUT],
  },
  {
    id: 'dev-refactor', domainId: 'dev', stage: 'build', order: 250, version: 1,
    title: '重构',
    summary: '行为不变但要改善结构时用',
    aliases: ['重构', 'refactor'],
    sections: [
      { title: '目标与不动点', guidance: '要改善什么，哪些行为绝对不变。', kind: 'content', required: true },
      { title: '步骤', guidance: '可独立验证的小步，每步的验证方式。', kind: 'content', required: true },
      { title: '验证', guidance: '测试命令与结果。', kind: 'content', required: true },
      { title: '未做项', guidance: '本次刻意不做的部分及原因。', kind: 'content' },
    ],
    formRules: ['每一步都要可独立回滚，禁止「顺手一起改」'],
    contentRules: ['先证明行为不变：重构前已有的测试必须先全部通过。', '改动规模超过 5 个文件时先给计划再动手。', OUT],
  },
  {
    id: 'dev-commit', domainId: 'dev', stage: 'release', order: 260, version: 1,
    title: '提交信息',
    summary: '要把一坨改动写成一条可回溯的提交时用',
    aliases: ['commit', '提交', 'commit message'],
    sections: [
      { title: '提交信息', guidance: '类型化标题 + 正文 + footer。', kind: 'content', required: true },
      { title: '影响面', guidance: '受影响的包/模块/用户行为。', kind: 'content', required: true },
    ],
    formRules: ['遵循 Conventional Commits：`type(scope): 祈使句摘要`，摘要 ≤72 字符、不带句号'],
    contentRules: ['正文说明「为什么」与「影响面」，不复述 diff。', '破坏性变更在 footer 写 `BREAKING CHANGE:` 并给迁移说明。', OUT],
  },
  {
    id: 'dev-perf', domainId: 'dev', stage: 'verify', order: 270, version: 1,
    title: '性能优化',
    summary: '有明确的慢点或成本问题要降到目标值内时用',
    aliases: ['性能', '优化', 'profiling'],
    sections: [
      { title: '基线与目标', guidance: '当前值、目标值、测量环境与方法。', kind: 'content', required: true },
      { title: '瓶颈定位', guidance: 'profiling 证据指向哪里，排除掉什么。', kind: 'content', required: true },
      { title: '优化方案', guidance: '改了什么、为什么能降。', kind: 'content', required: true },
      { title: '结果', guidance: '优化后数字与回归检查。', kind: 'content', required: true },
    ],
    formRules: ['一次只改一个变量，否则无法归因'],
    contentRules: ['先有基线数字再优化；没有测量就不许改。', '明确目标值与可接受回归，写清测量方法。', OUT],
  },
]
