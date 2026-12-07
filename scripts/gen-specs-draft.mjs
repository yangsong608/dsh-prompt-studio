// 从 lib 产物导出 18 条内置规范，生成可评审的 SPECS-DRAFT.zh.md（单一数据源，防漂移）。
import { writeFileSync } from 'node:fs'
import { BUILTIN_SPECS } from '../lib/index.js'

const KIND_LABEL = { form: '形态·可覆盖', content: '内容·不可删' }
const lines = ['# 内置规范草案（S1–S3 产物）', '', '> 由 scripts/gen-specs-draft.mjs 从 src/shared/specs*.ts 自动生成——改数据，不改本文件。', '']
let index = 0
for (const spec of BUILTIN_SPECS) {
  index += 1
  lines.push(`## ${index}. ${spec.title}（${spec.id} v${spec.version}）`)
  lines.push('')
  lines.push(`- 方向：${spec.domainId} · 环节：${spec.stage} · 触发词：${spec.aliases.join('、') || '（无）'}`)
  lines.push(`- 用途：${spec.summary}`)
  lines.push('')
  lines.push('| # | 章节 | 类型 | 必填 | budget | 要求 |')
  lines.push('|---|---|---|---|---|---|')
  spec.sections.forEach((section, i) => {
    lines.push(`| ${i + 1} | ${section.title} | ${KIND_LABEL[section.kind]} | ${section.required === true ? '是' : '—'} | ${section.budget ?? '—'} | ${section.guidance} |`)
  })
  lines.push('')
  lines.push('**硬约束（可覆盖）**：' + spec.formRules.join('；'))
  lines.push('')
  lines.push('**内容条款（不可删）**：' + spec.contentRules.join('；'))
  if (spec.modelHints !== undefined && spec.modelHints.length > 0) {
    lines.push('')
    lines.push('**模型提示**：' + spec.modelHints.map(hint => `${hint.match === '' ? '全部模型' : hint.match}→${hint.hint}`).join('；'))
  }
  lines.push('')
}
writeFileSync('docs/SPECS-DRAFT.zh.md', lines.join('\n'), 'utf8')
console.log(`SPECS-DRAFT.zh.md 已生成：${index} 条规范`)
