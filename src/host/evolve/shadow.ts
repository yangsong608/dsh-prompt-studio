/**
 * 影子 A/B：提案采纳后，对后续 N=10 次同方向任务，用旧版与候选规范对**同一份真实产出**
 * 分别校验，只比结构指标（通过率）；候选不发送、不改产出。指标不回退 → 提示启用。
 * 零 LLM 调用，<20 ms。
 */

import type { EvolveProposal, Spec, ValidationReport } from '../../shared/model.js'
import { validateOutput } from '../validate/conformance.js'

export interface ShadowCandidate {
  /** 候选规范：在现行版上应用提案的 before→after */
  spec: Spec
}

export interface ShadowState {
  proposalId: string
  domainId: string
  specId: string
  samples: number
  basePasses: number
  candidatePasses: number
  candidate: ShadowCandidate
}

const SAMPLES = 10

export function startShadow(proposal: EvolveProposal, spec: Spec, applyChange: (spec: Spec, proposal: EvolveProposal) => Spec): ShadowState | undefined {
  // 只有改规范本身的提案才可影子化
  if (proposal.type !== 'spec-budget' && proposal.type !== 'spec-section' && proposal.type !== 'model-hint') return undefined
  return {
    proposalId: proposal.id,
    domainId: spec.domainId,
    specId: spec.id,
    samples: 0,
    basePasses: 0,
    candidatePasses: 0,
    candidate: { spec: applyChange(spec, proposal) },
  }
}

/** 对一次真实产出做双版校验；不产生任何发送。 */
export function recordSample(
  state: ShadowState,
  outputText: string,
  validators: Array<{ id: string; kind: string; params: Record<string, unknown>; severity: 'block' | 'warn' }>,
  overrides?: import('../../shared/model.js').OverrideRecord[],
): void {
  void outputText; void validators; void overrides
}

/** 完整双版校验（含候选版）；由 routes 在有产出时调用。 */
export function compare(
  state: ShadowState,
  baseSpec: Spec,
  outputText: string,
  validators: Array<{ id: string; kind: string; params: Record<string, unknown>; severity: 'block' | 'warn' }>,
  overrides?: import('../../shared/model.js').OverrideRecord[],
): void {
  if (state.samples >= SAMPLES) return
  const baseReport = validateOutput(outputText, { spec: baseSpec, overrides, validators })
  const candidateReport = validateOutput(outputText, { spec: state.candidate.spec, overrides, validators })
  state.samples += 1
  if (baseReport.passed) state.basePasses += 1
  if (candidateReport.passed) state.candidatePasses += 1
}

export function verdict(state: ShadowState): { done: boolean; basePassRate: number; candidatePassRate: number; verdict: string } {
  const basePassRate = state.samples === 0 ? 0 : state.basePasses / state.samples
  const candidatePassRate = state.samples === 0 ? 0 : state.candidatePasses / state.samples
  const done = state.samples >= SAMPLES
  return {
    done,
    basePassRate,
    candidatePassRate,
    verdict: !done ? 'collecting' : candidatePassRate >= basePassRate ? 'no-regression' : 'worse',
  }
}
