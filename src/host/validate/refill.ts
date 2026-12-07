/**
 * 补一轮：只对失败项回填缺失章节，一次封顶。
 */

import type { OutputRecord } from '../../shared/model.js'

export function canRefill(output: OutputRecord): boolean {
  return output.validation.failures.length > 0 && output.validation.refilled !== true
}

/** 构造回填的用户消息：原文 + 缺失清单，要求只补缺失部分。 */
export function buildRefillMessage(output: OutputRecord): string {
  const missing = output.validation.failures
    .filter(item => item.code === 'missing-section')
    .map(item => item.message)
    .join('；')
  const other = output.validation.failures.filter(item => item.code !== 'missing-section').map(item => item.message).join('；')
  const parts = [
    '以下是上一版产出，请在其基础上修订：',
    '<previous>',
    output.optimized ?? '',
    '</previous>',
    `必须修订的问题：${missing === '' ? '无缺失章节' : `缺失章节——${missing}`}${other === '' ? '' : `；${other}`}。`,
    '只补写/修正缺失与不合格的部分，不要重写其他内容；保持原有正确部分逐字不变。',
  ]
  return parts.join('\n')
}
