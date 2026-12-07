/**
 * 路由第二部分：POST 写操作与进化（match/compose/optimize/refill/submit/arm/outcome/draft/summarize）。
 * 合并进 routes.ts 的 extendRoutes；由 index.ts 调用。
 */

import { randomUUID } from 'node:crypto'
import type { OptimizeRequest, OverrideRecord, Spec } from '../../shared/model.js'
import { buildIndex, matchInput } from '../match/engine.js'
import { interpolate, restAfterTrigger } from '../match/vars.js'
import { composeSystem, detectOverridesFromDraft } from '../compose/composer.js'
import { validateOutput } from '../validate/conformance.js'
import { canRefill, buildRefillMessage } from '../validate/refill.js'
import { draftDomain } from '../generate/bootstrap.js'
import { writeBundleFile, readBundle } from '../store/assets.js'
import { startShadow, compare, verdict as shadowVerdict, type ShadowState } from '../evolve/shadow.js'
import { propose } from '../evolve/propose.js'
import { checkGuard } from './guard.js'
import type { Req, Res, RouteServices } from './routes.js'

function send(res: Res, code: number, payload: unknown): void {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(payload))
}

async function readBody(req: Req): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk?: Buffer) => {
      if (chunk === undefined) return
      size += chunk.length
      if (size > 1_048_576) { reject(new Error('body too large')); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw.trim() === '') return resolve({})
      try { resolve(JSON.parse(raw)) } catch (cause) { reject(new Error(`bad json: ${String(cause)}`)) }
    })
    req.on('error', (error?: unknown) => reject(error instanceof Error ? error : new Error(String(error))))
  })
}

let activeShadow: ShadowState | undefined

export function extendRoutes(services: RouteServices, handler: (req: Req, res: Res) => Promise<void>): (req: Req, res: Res) => Promise<void> {
  return async function extended(req: Req, res: Res): Promise<void> {
    const denied = checkGuard(req)
    if (denied !== null) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'forbidden', reason: denied }))
      return
    }
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const path = url.pathname.slice('/prompt-studio-api'.length) || '/'
    const method = (req.method ?? 'GET').toUpperCase()

    if (method === 'POST' && path === '/match') {
      const body = await readBody(req)
      const input = String(body?.input ?? '')
      const rules = services.registry.listRules(typeof body?.domain === 'string' ? body.domain : undefined)
      const result = matchInput(input, buildIndex(rules))
      if (result.kind === 'hit') {
        const rest = restAfterTrigger(input, result.rule.match.value)
        const expanded = interpolate(result.rule.template, {
          input: rest, rest, date: new Date().toISOString().slice(0, 10), session: String(body?.sessionId ?? ''),
        })
        send(res, 200, { kind: 'hit', rule: { id: result.rule.id, name: result.rule.name }, expanded: expanded.text, unresolved: expanded.unresolved })
      } else if (result.kind === 'ambiguous') {
        send(res, 200, { kind: 'ambiguous', candidates: result.candidates.map(rule => ({ id: rule.id, name: rule.name })) })
      } else {
        send(res, 200, { kind: 'none' })
      }
      return
    }

    if (method === 'POST' && path === '/compose') {
      const body = await readBody(req)
      const draft = String(body?.draft ?? '')
      const spec = pickSpecFor(services, body, draft)
      if (spec === undefined) { send(res, 200, { composed: null, reason: 'none' }); return }
      const overrides = collectOverrides(body, draft)
      const composed = composeSystem({
        spec, specSource: services.registry.getSpec(spec.id)?.source ?? 'builtin',
        model: typeof body?.model === 'string' ? body.model : services.model.model,
        mode: 'normal', overrides,
      })
      services.records.markCoverageSeen(spec.sections.map((section: { kind: string }, index: number) => section.kind === 'form' ? `section:${index}` : '').filter(Boolean))
      send(res, 200, { system: composed.system, used: composed.used, reason: composed.reason, notice: composed.notice, overridden: composed.overridden, trimmed: composed.trimmed })
      return
    }

    if (method === 'POST' && path === '/optimize') {
      const body = await readBody(req)
      const draft = String(body?.draft ?? '')
      if (draft.trim() === '') { send(res, 400, { error: 'empty_draft' }); return }
      const spec = pickSpecFor(services, body, draft)
      if (spec === undefined) { send(res, 400, { error: 'no_spec' }); return }

      let effectiveDraft = draft
      let ruleId: string | undefined
      const rules = services.registry.listRules(typeof body?.domain === 'string' ? body.domain : undefined)
      const matched = matchInput(draft, buildIndex(rules))
      if (matched.kind === 'hit') {
        ruleId = matched.rule.id
        const rest = restAfterTrigger(draft, matched.rule.match.value)
        effectiveDraft = interpolate(matched.rule.template, {
          input: rest, rest, date: new Date().toISOString().slice(0, 10), session: String(body?.sessionId ?? ''), 'spec.title': spec.title,
        }).text
        services.records.bumpRule(matched.rule.id, 'hits')
      } else if (matched.kind === 'ambiguous') {
        send(res, 409, { error: 'ambiguous', candidates: matched.candidates.map(rule => ({ id: rule.id, name: rule.name })) })
        return
      }

      const overrides = collectOverrides(body, draft)
      const adopted = services.records.listOutputs().filter(output => output.feedback === 'adopted' && output.optimized !== undefined).slice(0, 3)
      const composed = composeSystem({
        spec, specSource: services.registry.getSpec(spec.id)?.source ?? 'builtin',
        model: services.model.model, mode: 'normal', ruleId, overrides,
        fewShot: adopted.map(output => ({ id: output.id, text: output.optimized ?? '' })),
      })
      services.records.markCoverageSeen(spec.sections.map((section: { kind: string }, index: number) => section.kind === 'form' ? `section:${index}` : '').filter(Boolean))
      if (composed.notice !== '') services.records.addOverrideEvent({
        id: randomUUID().slice(0, 8), at: new Date().toISOString(),
        source: overrides[0]?.source ?? 'utterance', clauses: composed.overridden, reason: overrides[0]?.reason ?? '',
      })

      const historyIds: string[] = Array.isArray(body?.historyIds) ? body.historyIds.map(String) : []
      const history = historyIds.length > 0
        ? services.records.listPrompts().filter(record => historyIds.includes(record.id))
        : services.records.listPrompts().filter(record => record.surface === 'user').slice(0, 6)

      const request: OptimizeRequest = {
        draft: effectiveDraft,
        goal: body?.goal === undefined ? undefined : String(body.goal),
        sessionId: body?.sessionId === undefined ? undefined : String(body.sessionId),
        mode: 'normal',
      }
      const outcome = await services.optimize(request, history, { system: composed.system, used: composed.used, reason: composed.reason })
      const validation = validateOutput(outcome.result.optimized, {
        spec,
        overrides: composed.overridden.length > 0 ? overrides : [],
        validators: services.registry.listValidators(spec.domainId).map(validator => ({ id: validator.id, kind: validator.kind, params: validator.params, severity: validator.severity })),
      })
      const output = {
        id: randomUUID().slice(0, 8), at: new Date().toISOString(), domainId: spec.domainId,
        specId: spec.id, specVersion: spec.version, specSource: services.registry.getSpec(spec.id)?.source ?? 'builtin',
        ruleId, model: outcome.usedRoute, sessionId: request.sessionId,
        inputChars: draft.length, outputChars: outcome.result.optimized.length,
        optimized: outcome.result.optimized, validation,
        overrides: overrides.length > 0 ? overrides : undefined,
        feedback: 'pending' as const,
      }
      services.records.addOutput(output)
      if (activeShadow !== undefined && activeShadow.domainId === spec.domainId) {
        const candidates = services.registry.listValidators(spec.domainId).map(validator => ({ id: validator.id, kind: validator.kind, params: validator.params, severity: validator.severity }))
        compare(activeShadow, spec, outcome.result.optimized, candidates)
        const result = shadowVerdict(activeShadow)
        if (result.done) {
          const proposal = services.records.listProposals().find(item => item.id === activeShadow!.proposalId)
          if (proposal !== undefined) services.records.updateProposal(proposal.id, { shadow: { samples: activeShadow.samples, basePassRate: result.basePassRate, candidatePassRate: result.candidatePassRate, verdict: result.verdict } })
          activeShadow = undefined
        }
      }
      send(res, 200, {
        ok: true, outputId: output.id, result: outcome.result,
        composed: { used: composed.used, reason: composed.reason, notice: composed.notice },
        validation, canRefill: canRefill(output),
      })
      return
    }

    if (method === 'POST' && path === '/refill') {
      const body = await readBody(req)
      const output = services.records.findOutput(String(body?.outputId ?? ''))
      if (output === undefined) { send(res, 404, { error: 'not_found' }); return }
      if (!canRefill(output)) { send(res, 409, { error: 'not_refillable' }); return }
      const spec = services.registry.getSpec(output.specId)
      if (spec === undefined) { send(res, 404, { error: 'spec_not_found' }); return }
      const composed = composeSystem({ spec, specSource: output.specSource, model: `${output.model.provider}/${output.model.model}` })
      const text = await services.callLLM(buildRefillMessage(output), composed.system, output.sessionId)
      const validation = validateOutput(text, {
        spec, validators: services.registry.listValidators(spec.domainId).map(validator => ({ id: validator.id, kind: validator.kind, params: validator.params, severity: validator.severity })),
      })
      const updated = services.records.updateOutput(output.id, { optimized: text, validation: { ...validation, refilled: true } })
      send(res, 200, { ok: true, output: updated })
      return
    }

    if (method === 'POST' && path === '/submit') {
      const body = await readBody(req)
      const sessionId = String(body?.sessionId ?? '')
      const text = String(body?.text ?? '')
      if (sessionId === '' || text.trim() === '') { send(res, 400, { error: 'missing_session_or_text' }); return }
      const outcome = await services.submit(sessionId, text)
      send(res, outcome.ok ? 200 : 409, outcome)
      return
    }

    if (method === 'POST' && path === '/arm') {
      const body = await readBody(req)
      const sessionId = String(body?.sessionId ?? '')
      if (sessionId === '') { send(res, 400, { error: 'missing_session' }); return }
      services.records.setArmed(sessionId, body?.armed === true)
      send(res, 200, { ok: true, armed: services.records.isArmed(sessionId) })
      return
    }

    if (method === 'POST' && path === '/outcome') {
      const body = await readBody(req)
      const id = String(body?.id ?? '')
      const feedback = String(body?.outcome ?? '')
      if (!['adopted', 'edited', 'discarded', 'pending'].includes(feedback)) { send(res, 400, { error: 'bad_outcome' }); return }
      const output = services.records.updateOutput(id, { feedback: feedback as 'adopted' })
      if (output?.ruleId !== undefined && feedback === 'adopted') services.records.bumpRule(output.ruleId, 'adopted')
      send(res, 200, { ok: true })
      return
    }

    if (method === 'POST' && path === '/spec') {
      const body = await readBody(req)
      const spec = body?.spec ?? body
      if (typeof spec?.id !== 'string' || !Array.isArray(spec?.sections) || spec.sections.length === 0) {
        send(res, 400, { error: 'invalid_spec' })
        return
      }
      const bundle = readBundle(services.personalDir)
      writeBundleFile(services.personalDir, 'specs', [
        ...bundle.specs.filter(item => item.id !== spec.id),
        { ...spec, version: Number(spec.version ?? 1), disabled: false },
      ])
      services.registry.invalidate()
      send(res, 200, { ok: true, note: 'saved to personal specs' })
      return
    }

    if (method === 'POST' && path === '/draft-domain') {
      const body = await readBody(req)
      const name = String(body?.name ?? '').trim()
      const summary = String(body?.summary ?? '').trim()
      if (name === '' || summary === '') { send(res, 400, { error: 'missing_name_or_summary' }); return }
      const outcome = await draftDomain({
        name, summary,
        samples: Array.isArray(body?.samples) ? body.samples.map(String) : undefined,
      }, { callLLM: services.callLLM, hasRuleTrigger: () => false })
      if (!outcome.ok) { send(res, 422, { error: 'gate_failed', errors: outcome.errors }); return }
      const bundle = readBundle(services.personalDir)
      writeBundleFile(services.personalDir, 'domains', [...bundle.domains, { ...outcome.result.domain, source: 'personal' }])
      writeBundleFile(services.personalDir, 'specs', [...bundle.specs, ...outcome.result.specs])
      writeBundleFile(services.personalDir, 'rules', [...bundle.rules, ...outcome.result.rules])
      writeBundleFile(services.personalDir, 'validators', [...bundle.validators, ...outcome.result.validators])
      services.registry.invalidate()
      send(res, 200, { ok: true, result: outcome.result })
      return
    }

    if (method === 'POST' && path === '/domain') {
      const body = await readBody(req)
      const domain = body?.domain ?? body
      if (typeof domain?.id !== 'string' || domain.id === '') { send(res, 400, { error: 'invalid_domain' }); return }
      const bundle = readBundle(services.personalDir)
      const existing = bundle.domains.find(item => item.id === domain.id)
      const merged = { ...existing, ...domain, touchedByUser: true }
      writeBundleFile(services.personalDir, 'domains', [
        ...bundle.domains.filter(item => item.id !== domain.id),
        merged,
      ])
      services.registry.invalidate()
      send(res, 200, { ok: true, note: 'domain saved（touchedByUser 已置位）', domain: merged })
      return
    }

    if (method === 'POST' && path === '/enable-domain') {
      const body = await readBody(req)
      const domain = services.registry.getDomain(String(body?.id ?? ''))
      if (domain === undefined) { send(res, 404, { error: 'not_found' }); return }
      if (domain.touchedByUser !== true) { send(res, 409, { error: 'not_touched', message: '需要至少修改一处后才能启用' }); return }
      const bundle = readBundle(services.personalDir)
      writeBundleFile(services.personalDir, 'domains', [...bundle.domains.filter(item => item.id !== domain.id), { ...domain, status: 'active', touchedByUser: true }])
      services.registry.invalidate()
      send(res, 200, { ok: true, note: 'domain enabled' })
      return
    }

    if (method === 'POST' && path === '/summarize') {
      if (!services.scheduler.canRunManually()) { send(res, 429, { error: 'rate_limited' }); return }
      if (!services.scheduler.begin('manual')) { send(res, 409, { error: 'already_running' }); return }
      try {
        const prompts = services.records.listPrompts().filter(record => record.surface === 'user').slice(0, 50)
        const digest = services.digests.get('session', prompts[0]?.sessionId ?? 'default')
        const failures = services.records.listOutputs().flatMap(output => output.validation.failures)
        const window = {
          from: prompts[prompts.length - 1]?.at ?? new Date().toISOString(),
          to: prompts[0]?.at ?? new Date().toISOString(),
          digestText: digest?.text ?? '',
          inputs: prompts.map(record => ({ id: record.id, at: record.at, text: record.text })),
          stats: services.records.getStats(),
          coverage: services.records.coverage(),
          validationFailures: Object.entries(failures.reduce<Record<string, number>>((acc, failure) => {
            acc[failure.code] = (acc[failure.code] ?? 0) + 1
            return acc
          }, {})).map(([code, count]) => ({ code, count })),
        }
        const outcome = await propose(window, { callLLM: services.callLLM })
        for (const proposal of outcome.proposals) services.records.addProposal(proposal)
        send(res, 200, { ok: true, observations: outcome.observations, proposals: outcome.proposals, dropped: outcome.dropped })
      } finally {
        services.scheduler.end()
      }
      return
    }

    if (method === 'POST' && path === '/proposal-decide') {
      const body = await readBody(req)
      const id = String(body?.id ?? '')
      const decision = String(body?.decision ?? '')
      if (!['accepted', 'rejected'].includes(decision)) { send(res, 400, { error: 'bad_decision' }); return }
      const updated = services.records.updateProposal(id, { status: decision as 'accepted' })
      if (updated === undefined) { send(res, 404, { error: 'not_found' }); return }
      if (decision === 'accepted' && updated.targetId !== undefined) {
        const spec = services.registry.getSpec(updated.targetId)
        if (spec !== undefined) {
          activeShadow = startShadow(updated, spec, (candidate, proposal) => {
            const next = { ...candidate }
            if (proposal.type === 'spec-budget' && proposal.after !== undefined) {
              next.sections = next.sections.map(section =>
                section.budget === proposal.before ? { ...section, budget: proposal.after } : section)
            }
            return next
          })
        }
      }
      send(res, 200, { ok: true, proposal: updated })
      return
    }

    await handler(req, res)
  }
}

function pickSpecFor(services: RouteServices, body: any, draft: string): Spec | undefined {
  const specIds = Array.isArray(body?.specIds) ? body.specIds.map(String) : undefined
  if (specIds !== undefined && specIds.length > 0) {
    for (const id of specIds) {
      const spec = services.registry.getSpec(id)
      if (spec !== undefined) return spec
    }
  }
  const domain = body?.domain === 'doc' || body?.domain === 'dev' ? String(body.domain) : undefined
  const pool = services.registry.listSpecs(domain)
  const kind = typeof body?.kind === 'string' && body.kind !== '' ? body.kind : undefined
  if (kind !== undefined) {
    const target = kind.toLowerCase().replace(/\s+/g, '')
    const found = pool.find(spec =>
      spec.id.toLowerCase() === target
      || spec.title.replace(/\s+/g, '').toLowerCase() === target
      || spec.aliases.some(alias => alias.toLowerCase().replace(/\s+/g, '') === target))
    if (found !== undefined) return found
  }
  if (draft.trim() !== '') {
    const text = draft.toLowerCase()
    let best: { spec: Spec; score: number } | undefined
    for (const spec of pool) {
      let score = 0
      for (const alias of spec.aliases) if (text.includes(alias.toLowerCase())) score += 3
      if (text.includes(spec.title.toLowerCase())) score += 3
      if (best === undefined || score > best.score) best = { spec, score }
    }
    if (best !== undefined && best.score > 0) return best.spec
  }
  return pool[0]
}

function collectOverrides(body: any, draft: string): OverrideRecord[] {
  const overrides: OverrideRecord[] = []
  const detected = detectOverridesFromDraft(draft)
  if (detected !== undefined) overrides.push(detected)
  if (body?.ignoreSpec === true) {
    overrides.push({
      id: randomUUID().slice(0, 8), at: new Date().toISOString(),
      source: 'utterance', clauses: [], reason: '面板手动开启',
    })
  }
  return overrides
}
