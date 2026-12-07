/**
 * dsh-prompt-studio · 浏览器半侧（六标签面板）
 * 纯渲染 + fetch；匹配/装配/校验/缓存全在宿主。
 */

import { createElement as h, useEffect, useState, type ReactElement } from 'react'

const API = '/prompt-studio-api'
const PANEL_ID = 'prompt-studio'

interface Spec { id: string; domainId: string; title: string; summary: string; version: number; source: string; sections: Array<{ title: string; kind: string; required?: boolean; guidance: string }> }
interface Rule { id: string; name: string; domainId: string; match: { kind: string; value: string }; template: string; enabled: boolean; priority: number }
interface Domain { id: string; name: string; summary: string; status: string; version: number; source: string }
interface Output { id: string; at: string; specId: string; specVersion: number; model: { provider: string; model: string }; validation: { passed: boolean; failures: Array<{ code: string; message: string }>; refilled?: boolean }; optimized?: string; feedback?: string; overrides?: unknown[] }
interface Proposal { id: string; at: string; type: string; targetId?: string; before?: string; after?: string; evidence: string[]; confidence: number; status: string; shadow?: { samples: number; basePassRate: number; candidatePassRate: number; verdict?: string } }
interface RecordRow { id: string; surface: string; sessionId?: string; at: string; text: string; chars: number }
interface State {
  directory?: { ok: boolean; total: number; at: number; stale: number; hiddenSubagent: number; pendingTitles: number }
  sessions: Array<{ sessionId: string; title: string; titleSource: string; workspace?: string; cwd?: string; lastAt: string; userCount: number; systemCount: number }>
  records: RecordRow[]
  outputs: Output[]
  armed: Record<string, boolean>
  stats: { records: number; outputs: number; sessions: number; chars: number }
  proposals: Proposal[]
  coverage: Array<{ clauseId: string; overridden: number; total: number; rate: number }>
}
interface OptResult { optimized: string; rationale: string; assumptions: string[]; questions: string[]; composed?: { used: Array<{ id: string; title: string }>; reason: string; notice?: string } }

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-prompt-studio': '1', ...init?.headers },
    credentials: 'same-origin',
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body?.message ?? body?.error ?? `HTTP ${response.status}`)
  return body as T
}

const CSS = `
.ps-root{
  display:flex;flex-direction:column;height:100%;min-height:0;
  font:13px/1.6 var(--dsw-font-family,inherit);
  color:var(--dsw-alias-label-primary,inherit);
  background:transparent;
}
.ps-head{
  display:flex;align-items:center;gap:8px;padding:10px 14px;flex-wrap:wrap;
  border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2));
}
.ps-tabs{display:flex;gap:4px;margin-left:auto;flex-wrap:wrap}
.ps-tab{
  border:0;background:transparent;color:inherit;font:inherit;
  padding:4px 10px;border-radius:var(--dsw-radius-sm,6px);cursor:pointer;
  opacity:.7;transition:background .12s ease,opacity .12s ease;
}
.ps-tab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));opacity:1}
.ps-tab[data-on="1"]{
  background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 16%,transparent);
  color:var(--dsw-alias-label-primary,inherit);opacity:1;
}
.ps-body{display:flex;min-height:0;flex:1}
.ps-list{
  width:320px;flex:none;overflow:auto;
  border-right:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.2));
}
.ps-row{
  padding:8px 12px;cursor:pointer;
  border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.12));
  transition:background .12s ease;
}
.ps-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}
.ps-row[data-on="1"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 14%,transparent)}
.ps-meta{
  opacity:.68;font-size:11px;display:flex;gap:6px;flex-wrap:wrap;
  color:var(--dsw-alias-label-secondary,inherit);
}
.ps-detail{flex:1;overflow:auto;padding:14px 18px}
.ps-pre{
  white-space:pre-wrap;word-break:break-word;font-size:12.5px;
  background:color-mix(in srgb,currentColor 7%,transparent);
  border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));
  border-radius:var(--dsw-radius-md,8px);padding:10px 12px;
  color:var(--dsw-alias-label-primary,inherit);
}
.ps-actions{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0;align-items:center}
.ps-btn{
  border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.32));
  background:transparent;color:inherit;font:inherit;
  padding:5px 12px;border-radius:var(--dsw-radius-sm,7px);cursor:pointer;
  transition:background .12s ease,border-color .12s ease;
}
.ps-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.ps-btn[data-primary="1"]{
  background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));
  border-color:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));
  color:var(--dsw-alias-brand-primary-invert,#fff);
}
.ps-btn[data-primary="1"]:hover:not(:disabled){
  background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe)) 86%,#000);
}
.ps-btn:disabled{opacity:.45;cursor:not-allowed}
.ps-field{
  width:100%;box-sizing:border-box;font:inherit;
  border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.32));
  border-radius:var(--dsw-radius-md,8px);padding:8px 10px;
  background:color-mix(in srgb,currentColor 4%,transparent);
  color:var(--dsw-alias-label-primary,inherit);resize:vertical;
}
.ps-field::placeholder{color:var(--dsw-alias-label-caption,currentColor);opacity:.55}
.ps-field:focus-visible,.ps-select:focus-visible{
  outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px;
}
.ps-hint{opacity:.72;font-size:12px;margin:6px 0;color:var(--dsw-alias-label-secondary,inherit)}
.ps-empty{padding:24px;opacity:.6;text-align:center;color:var(--dsw-alias-label-secondary,inherit)}
.ps-notice{
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#e03131) 12%,transparent);
  border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#e03131) 38%,transparent);
  color:var(--dsw-alias-label-primary,inherit);
  border-radius:var(--dsw-radius-sm,7px);padding:6px 10px;margin:8px 0;font-size:12px;
  display:flex;gap:8px;align-items:center;flex-wrap:wrap;
}
.ps-select{
  border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.32));
  border-radius:var(--dsw-radius-sm,7px);padding:5px 8px;max-width:320px;min-width:180px;
  background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary,inherit);font:inherit;
}
.ps-err{color:var(--dsw-alias-state-error-primary,#e03131);padding:0 14px}
.ps-ok{color:var(--dsw-alias-state-success-primary,#2f9e44)}
`

function injectCss(): void {
  if (document.getElementById('dsh-prompt-studio-css') !== null) return
  const style = document.createElement('style')
  style.id = 'dsh-prompt-studio-css'
  style.textContent = CSS
  document.head.appendChild(style)
}

const SURFACE_LABEL: Record<string, string> = { system: '系统', user: '用户', 'user-draft': '草稿', subagent: '子代理', persona: '人设' }
const SOURCE_LABEL: Record<string, string> = { builtin: '内置', personal: '个人', project: '项目' }

function Studio(): ReactElement {
  const [tab, setTab] = useState<'optimize' | 'rules' | 'specs' | 'domains' | 'outputs' | 'evolve'>('optimize')
  const [state, setState] = useState<State | null>(null)
  const [specs, setSpecs] = useState<Spec[]>([])
  const [rules, setRules] = useState<Rule[]>([])
  const [domains, setDomains] = useState<Domain[]>([])
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = async (force = false): Promise<void> => {
    try {
      const next = await api<State>(force ? '/state?refresh=1' : '/state')
      setState(next)
      // 当前选中的会话若已被删除，自动清空选择
      setSessionId(current => (current !== null && !next.sessions.some(entry => entry.sessionId === current)) ? null : current)
    } catch (cause) { setError(String((cause as Error).message ?? cause)) }
  }
  useEffect(() => {
    injectCss()
    void refresh()
    void api<{ specs: Spec[] }>('/specs').then(body => setSpecs(body.specs)).catch(() => undefined)
    void api<{ rules: Rule[] }>('/rules').then(body => setRules(body.rules)).catch(() => undefined)
    void api<{ domains: Domain[] }>('/domains').then(body => setDomains(body.domains)).catch(() => undefined)
    const timer = setInterval(() => { void refresh() }, 8000)
    return () => clearInterval(timer)
  }, [])

  const arm = state !== null && sessionId !== null && state.armed[sessionId] === true
  const tabButton = (key: string, label: string): ReactElement =>
    h('button', { key, className: 'ps-tab', 'data-on': tab === key ? '1' : '0', onClick: () => setTab(key as typeof tab) }, label)

  return h('div', { className: 'ps-root' },
    h('div', { className: 'ps-head' },
      h('strong', null, '提示词工作台'),
      h('select', { className: 'ps-select', value: sessionId ?? '', onChange: (event: any) => setSessionId(event.target.value === '' ? null : event.target.value) },
        h('option', { value: '' }, '全部会话'),
        ...(state?.sessions ?? []).slice(0, 40).map(entry =>
          h('option', {
            key: entry.sessionId,
            value: entry.sessionId,
            title: `${entry.workspace ?? entry.cwd ?? '（无工作区）'}\n${entry.title}\n${entry.sessionId}`,
          },
            `${entry.workspace !== undefined ? `[${entry.workspace}] ` : ''}${entry.title} · ${entry.lastAt.slice(5, 16).replace('T', ' ')}`)),
      ),
      h('button', { className: 'ps-btn', 'data-primary': arm ? '1' : '0', onClick: async () => {
        if (sessionId === null) return
        try { await api('/arm', { method: 'POST', body: JSON.stringify({ sessionId, armed: !arm }) }); await refresh() } catch (cause) { setError(String((cause as Error).message ?? cause)) }
      } }, arm ? '自动改写：开' : '自动改写：关'),
      h('button', {
        className: 'ps-btn',
        type: 'button',
        title: '重新扫描 DSH 会话库（已删除的会话会被移出列表）',
        onClick: () => { void refresh(true) },
      }, '刷新'),
      h('div', { className: 'ps-tabs' },
        tabButton('optimize', '优化'), tabButton('rules', '规则'), tabButton('specs', '规范'),
        tabButton('domains', '方向'), tabButton('outputs', '产出'), tabButton('evolve', '进化')),
    ),
    state?.directory !== undefined && (state.directory.ok === false || state.directory.stale > 0)
      ? h('div', { className: 'ps-hint', style: { padding: '0 14px' } },
        state.directory.ok
          ? [
            state.directory.stale > 0 ? `已隐藏 ${state.directory.stale} 个已删除的会话` : '',
            state.directory.hiddenSubagent > 0 ? `${state.directory.hiddenSubagent} 个子代理会话` : '',
            state.directory.pendingTitles > 0 ? `${state.directory.pendingTitles} 个标题待解析（点「刷新」立即补全）` : '',
          ].filter(Boolean).join(' · ') || '会话列表已与 DSH 会话库同步'
          : '未能读取 DSH 会话库，列表可能包含已删除的会话（点「刷新」重试）')
      : null,
    error !== null ? h('div', { className: 'ps-err' }, error) : null,
    h('div', { className: 'ps-body' }, renderTab(tab, { state, specs, rules, domains, sessionId, setError, refresh, setSessionId })),
  )
}

function renderTab(tab: string, ctx: { state: State | null; specs: Spec[]; rules: Rule[]; domains: Domain[]; sessionId: string | null; setError: (value: string | null) => void; refresh: () => Promise<void>; setSessionId: (value: string | null) => void }): ReactElement {
  if (tab === 'rules') return h(RulesTab, { rules: ctx.rules, setError: ctx.setError, refresh: ctx.refresh })
  if (tab === 'specs') return h(SpecsTab, { specs: ctx.specs, coverage: ctx.state?.coverage ?? [] })
  if (tab === 'domains') return h(DomainsTab, { domains: ctx.domains, sessionId: ctx.sessionId, setError: ctx.setError, refresh: ctx.refresh })
  if (tab === 'outputs') return h(OutputsTab, { state: ctx.state, setError: ctx.setError, refresh: ctx.refresh })
  if (tab === 'evolve') return h(EvolveTab, { state: ctx.state, setError: ctx.setError, refresh: ctx.refresh })
  return h(OptimizeTab, { state: ctx.state, specs: ctx.specs, sessionId: ctx.sessionId, setError: ctx.setError, refresh: ctx.refresh })
}

interface TabCtx {
  state: State | null
  specs: Spec[]
  rules: Rule[]
  domains: Domain[]
  sessionId: string | null
  setError: (value: string | null) => void
  refresh: () => Promise<void>
}

function OptimizeTab(props: Omit<TabCtx, 'rules' | 'domains'>): ReactElement {
  const { specs, sessionId, setError, refresh } = props
  const [draft, setDraft] = useState('')
  const [goal, setGoal] = useState('')
  const [specId, setSpecId] = useState<string | null>(null)
  const [result, setResult] = useState<OptResult | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [outputId, setOutputId] = useState<string | null>(null)
  const [validation, setValidation] = useState<State['outputs'][number]['validation'] | null>(null)
  const [canRefill, setCanRefill] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async (): Promise<void> => {
    setBusy(true); setError(null)
    try {
      const body = await api<{ result: OptResult; composed: { notice?: string }; validation: State['outputs'][number]['validation']; outputId: string; canRefill: boolean }>('/optimize', {
        method: 'POST',
        body: JSON.stringify({ draft, goal, sessionId, mode: 'normal', specIds: specId === null ? undefined : [specId] }),
      })
      setResult(body.result); setNotice(body.composed?.notice ?? null); setValidation(body.validation)
      setOutputId(body.outputId); setCanRefill(body.canRefill)
      void refresh()
    } catch (cause) { setError(String((cause as Error).message ?? cause)) } finally { setBusy(false) }
  }
  const refill = async (): Promise<void> => {
    if (outputId === null) return
    setBusy(true)
    try {
      const body = await api<{ output: { optimized?: string; validation: State['outputs'][number]['validation'] } }>('/refill', { method: 'POST', body: JSON.stringify({ outputId }) })
      setResult(current => current === null ? null : { ...current, optimized: body.output.optimized ?? current.optimized })
      setValidation(body.output.validation); setCanRefill(false)
      void refresh()
    } catch (cause) { setError(String((cause as Error).message ?? cause)) } finally { setBusy(false) }
  }
  const send = async (): Promise<void> => {
    if (result === null || sessionId === null) { setError('请先在页头选择一个会话'); return }
    setBusy(true)
    try {
      const outcome = await api<{ ok: boolean; reason?: string }>('/submit', { method: 'POST', body: JSON.stringify({ sessionId, text: result.optimized }) })
      if (!outcome.ok) setError(`未发送：${outcome.reason ?? 'unknown'}`)
      else { setDraft(''); setResult(null) }
    } catch (cause) { setError(String((cause as Error).message ?? cause)) } finally { setBusy(false) }
  }

  return h('div', { className: 'ps-detail' },
    h('div', { className: 'ps-hint' }, '一句话草稿 + 预期结果；命中触发规则会自动展开（可在规则页试跑）。'),
    h('textarea', { className: 'ps-field', rows: 4, value: draft, placeholder: '例如：把登录页改成移动端优先', onChange: (event: any) => setDraft(event.target.value) }),
    h('div', { style: { height: 8 } }),
    h('textarea', { className: 'ps-field', rows: 2, value: goal, placeholder: '预期结果（可选）：要交付什么、验收标准', onChange: (event: any) => setGoal(event.target.value) }),
    h('div', { className: 'ps-actions' },
      h('select', { className: 'ps-select', value: specId ?? '', onChange: (event: any) => setSpecId(event.target.value === '' ? null : event.target.value) },
        h('option', { value: '' }, '自动挑规范'),
        ...specs.map(spec => h('option', { key: spec.id, value: spec.id }, `${spec.title}（${spec.domainId}）`))),
      h('button', { className: 'ps-btn', 'data-primary': '1', disabled: busy || draft.trim() === '', onClick: () => { void run() } }, busy ? '优化中…' : '优化'),
      result !== null ? h('button', { className: 'ps-btn', disabled: busy || sessionId === null, onClick: () => { void send() } }, '发送到会话') : null,
    ),
    notice !== null ? h('div', { className: 'ps-notice' }, `${notice} · [仍按规范]`) : null,
    validation !== null && validation.failures.length > 0 ? h('div', { className: 'ps-notice' },
      `校验未过：${validation.failures.map(item => item.message).join('；')}`,
      canRefill ? h('button', { className: 'ps-btn', disabled: busy, onClick: () => { void refill() } }, '补一轮') : null) : null,
    result === null ? null : h('div', null,
      h('div', { className: 'ps-hint' }, result.rationale),
      h('div', { className: 'ps-pre' }, result.optimized),
      result.questions.length > 0 ? h('div', null, h('div', { className: 'ps-hint' }, '需要你回答'), ...result.questions.map(question => h('div', { key: question }, `· ${question}`))) : null,
    ),
  )
}

function RulesTab(props: { rules: Rule[]; setError: (value: string | null) => void; refresh: () => Promise<void> }): ReactElement {
  const [input, setInput] = useState('总结')
  const [debug, setDebug] = useState<string | null>(null)
  const test = async (): Promise<void> => {
    try {
      const body = await api<{ kind: string; expanded?: string; candidates?: Array<{ name: string }> }>('/match', { method: 'POST', body: JSON.stringify({ input }) })
      setDebug(body.kind === 'hit' ? `命中 → 展开为：\n${body.expanded}` : body.kind === 'ambiguous' ? `歧义：${(body.candidates ?? []).map(candidate => candidate.name).join(' / ')}` : '未命中')
    } catch (cause) { setDebug(String((cause as Error).message ?? cause)) }
  }
  return h('div', { className: 'ps-detail' },
    h('div', { className: 'ps-hint' }, '规则：触发词 → 展开模板。调试台不发网络请求、不调模型。'),
    h('div', { className: 'ps-actions' },
      h('input', { className: 'ps-field', style: { maxWidth: 260 }, value: input, onChange: (event: any) => setInput(event.target.value) }),
      h('button', { className: 'ps-btn', 'data-primary': '1', onClick: () => { void test() } }, '试跑')),
    debug !== null ? h('div', { className: 'ps-pre' }, debug) : null,
    h('div', { style: { height: 10 } }),
    ...props.rules.map(rule => h('div', { key: rule.id, className: 'ps-row' },
      h('div', { className: 'ps-meta' }, h('span', null, rule.match.kind), h('span', null, `优先级 ${rule.priority}`), rule.enabled ? h('span', null, '启用') : h('span', null, '停用')),
      h('div', null, `${rule.name}：${rule.match.value} → ${rule.template.slice(0, 80)}`),
    )),
    props.rules.length === 0 ? h('div', { className: 'ps-empty' }, '还没有规则（P2 起草方向时会自动生成）') : null,
  )
}

function SpecsTab(props: { specs: Spec[]; coverage: Array<{ clauseId: string; overridden: number; total: number; rate: number }> }): ReactElement {
  const [open, setOpen] = useState<string | null>(null)
  const opened = props.specs.find(spec => spec.id === open) ?? null
  return h('div', { className: 'ps-detail' },
    h('div', { className: 'ps-hint' }, '规范决定产出形态与验收口径；点开看章节与条款类型。'),
    ...props.specs.map(spec => h('div', { key: spec.id },
      h('div', { className: 'ps-row', 'data-on': open === spec.id ? '1' : '0', onClick: () => setOpen(open === spec.id ? null : spec.id) },
        h('div', { className: 'ps-meta' },
          h('span', null, SOURCE_LABEL[spec.source] ?? spec.source),
          h('span', null, `v${spec.version}`),
          h('span', null, spec.domainId)),
        h('div', null, spec.title),
        h('div', { className: 'ps-hint' }, spec.summary))),
    ),
    opened === null ? null : h('div', null,
      h('div', { className: 'ps-hint' }, '章节（形态=可被用户覆盖；内容=不可删）'),
      ...opened.sections.map(section => h('div', { key: section.title },
        `· ${section.title}〔${section.kind === 'form' ? '形态' : '内容'}${section.required === true ? '·必填' : ''}〕：${section.guidance}`)),
    ),
  )
}

function DomainsTab(props: { domains: Domain[]; sessionId: string | null; setError: (value: string | null) => void; refresh: () => Promise<void> }): ReactElement {
  const [name, setName] = useState('')
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)
  const [drafted, setDrafted] = useState<{ domain: Domain; specs: Spec[]; rules: Rule[] } | null>(null)
  const draft = async (): Promise<void> => {
    setBusy(true); props.setError(null)
    try {
      const body = await api<{ result: { domain: Domain; specs: Spec[]; rules: Rule[] } }>('/draft-domain', { method: 'POST', body: JSON.stringify({ name, summary }) })
      setDrafted(body.result)
      void props.refresh()
    } catch (cause) { props.setError(String((cause as Error).message ?? cause)) } finally { setBusy(false) }
  }
  const enable = async (id: string): Promise<void> => {
    try {
      await api('/enable-domain', { method: 'POST', body: JSON.stringify({ id }) })
      void props.refresh()
    } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
  }
  return h('div', { className: 'ps-detail' },
    h('div', { className: 'ps-hint' }, '新建方向：填名称与一句话描述，系统起草规范/规则/校验为草稿；至少修改一处后才能启用。'),
    h('input', { className: 'ps-field', value: name, placeholder: '方向名，如：运营文案', onChange: (event: any) => setName(event.target.value) }),
    h('div', { style: { height: 6 } }),
    h('textarea', { className: 'ps-field', rows: 2, value: summary, placeholder: '面向谁、要达成什么', onChange: (event: any) => setSummary(event.target.value) }),
    h('div', { className: 'ps-actions' },
      h('button', { className: 'ps-btn', 'data-primary': '1', disabled: busy || name.trim() === '', onClick: () => { void draft() } }, busy ? '起草中…' : '自动起草')),
    drafted !== null ? h('div', null,
      h('div', { className: 'ps-hint' }, `草稿：${drafted.domain.id}（${drafted.specs.length} 规范 / ${drafted.rules.length} 规则）——请在下方确认或修改后启用`),
      ...drafted.specs.map(spec => h('div', { key: spec.id, className: 'ps-row' },
        h('div', { className: 'ps-meta' }, h('span', null, `${spec.sections.length} 节`)),
        h('div', null, spec.title),
        h('div', { className: 'ps-hint' }, spec.summary))),
      h('div', { className: 'ps-actions' },
        h('button', { className: 'ps-btn', 'data-primary': '1', onClick: async () => {
          try {
            await api('/domain', { method: 'POST', body: JSON.stringify({ domain: { ...drafted.domain, touchedByUser: true } }) })
            await enable(drafted.domain.id)
          } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
        } }, '确认并启用')),
    ) : null,
    h('div', { style: { height: 12 } }),
    h('div', { className: 'ps-hint' }, '已有方向'),
    ...props.domains.map(domain => h('div', { key: domain.id, className: 'ps-row' },
      h('div', { className: 'ps-meta' }, h('span', null, domain.status), h('span', null, `v${domain.version}`), h('span', null, SOURCE_LABEL[domain.source] ?? domain.source)),
      h('div', null, domain.name),
      h('div', { className: 'ps-hint' }, domain.summary))),
    props.domains.length === 0 ? h('div', { className: 'ps-empty' }, '还没有方向') : null,
  )
}

function OutputsTab(props: { state: State | null; setError: (value: string | null) => void; refresh: () => Promise<void> }): ReactElement {
  const outputs = props.state?.outputs ?? []
  const [open, setOpen] = useState<string | null>(null)
  const opened = outputs.find(output => output.id === open) ?? null
  const mark = async (id: string, outcome: string): Promise<void> => {
    try { await api('/outcome', { method: 'POST', body: JSON.stringify({ id, outcome }) }); void props.refresh() } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
  }
  const refill = async (id: string): Promise<void> => {
    try { await api('/refill', { method: 'POST', body: JSON.stringify({ outputId: id }) }); void props.refresh() } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
  }
  return h('div', { className: 'ps-detail' },
    outputs.length === 0 ? h('div', { className: 'ps-empty' }, '还没有产出记录') : null,
    ...outputs.map(output => h('div', { key: output.id },
      h('div', { className: 'ps-row', 'data-on': open === output.id ? '1' : '0', onClick: () => setOpen(open === output.id ? null : output.id) },
        h('div', { className: 'ps-meta' },
          h('span', null, output.at.slice(5, 16).replace('T', ' ')),
          h('span', null, `${output.specId}@v${output.specVersion}`),
          h('span', null, `${output.model.model}`),
          output.validation.passed ? h('span', null, '✅') : h('span', null, `❌ ${output.validation.failures.length}`),
          output.feedback !== undefined ? h('span', null, output.feedback) : null),
        h('div', null, (output.optimized ?? '').slice(0, 100)))),
    opened === null ? null : h('div', null,
      h('div', { className: 'ps-actions' },
        h('button', { className: 'ps-btn', onClick: () => { void navigator.clipboard.writeText(opened.optimized ?? '') } }, '复制'),
        h('button', { className: 'ps-btn', onClick: () => { void mark(opened.id, 'adopted') } }, '有效'),
        h('button', { className: 'ps-btn', onClick: () => { void mark(opened.id, 'discarded') } }, '无效'),
        opened.validation.failures.length > 0 && opened.validation.refilled !== true
          ? h('button', { className: 'ps-btn', onClick: () => { void refill(opened.id) } }, '补一轮') : null),
      opened.validation.failures.length > 0 ? h('div', { className: 'ps-notice' },
        opened.validation.failures.map(item => item.message).join('；')) : null,
      h('div', { className: 'ps-pre' }, opened.optimized ?? ''),
    )),
  )
}

function EvolveTab(props: { state: State | null; setError: (value: string | null) => void; refresh: () => Promise<void> }): ReactElement {
  const proposals = props.state?.proposals ?? []
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Array<{ specId: string; model: string; count: number; passed: number; missing: Record<string, number> }> | null>(null)
  const summarize = async (): Promise<void> => {
    setBusy(true); props.setError(null)
    try {
      const body = await api<{ proposals: Proposal[]; dropped: Array<{ reason: string }> }>('/summarize', { method: 'POST', body: '{}' })
      props.setError(`总结完成：采纳候选 ${body.proposals.length} 条，闸门丢弃 ${body.dropped.length} 条`)
      void props.refresh()
    } catch (cause) { props.setError(String((cause as Error).message ?? cause)) } finally { setBusy(false) }
  }
  const loadReport = async (): Promise<void> => {
    try { setReport((await api<{ groups: typeof report }>('/report')).groups) } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
  }
  return h('div', { className: 'ps-detail' },
    h('div', { className: 'ps-hint' }, '进化只认你的使用痕迹（手改/误命中/覆盖/标注）；每 50 条输入或手动总结一次，提案需人审。'),
    h('div', { className: 'ps-actions' },
      h('button', { className: 'ps-btn', 'data-primary': '1', disabled: busy, onClick: () => { void summarize() } }, busy ? '总结中…' : '总结我最近的输入'),
      h('button', { className: 'ps-btn', onClick: () => { void loadReport() } }, '跨模型一致性报告')),
    h('div', { className: 'ps-hint' }, '提案队列'),
    ...proposals.map(proposal => h('div', { key: proposal.id, className: 'ps-row' },
      h('div', { className: 'ps-meta' },
        h('span', null, proposal.type),
        h('span', null, `置信 ${Math.round(proposal.confidence * 100)}%`),
        h('span', null, proposal.status),
        proposal.shadow !== undefined ? h('span', null, `影子 ${proposal.shadow.candidatePassRate}/${proposal.shadow.basePassRate}`) : null),
      h('div', null, `${proposal.before ?? '(新增)'} → ${proposal.after ?? '(无)'}`),
      h('div', { className: 'ps-hint' }, `证据：${proposal.evidence.join('、')}`),
      proposal.status === 'draft' ? h('div', { className: 'ps-actions' },
        h('button', { className: 'ps-btn', 'data-primary': '1', onClick: async () => {
          try { await api('/proposal-decide', { method: 'POST', body: JSON.stringify({ id: proposal.id, decision: 'accepted' }) }); void props.refresh() } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
        } }, '采纳'),
        h('button', { className: 'ps-btn', onClick: async () => {
          try { await api('/proposal-decide', { method: 'POST', body: JSON.stringify({ id: proposal.id, decision: 'rejected' }) }); void props.refresh() } catch (cause) { props.setError(String((cause as Error).message ?? cause)) }
        } }, '驳回')) : null)),
    proposals.length === 0 ? h('div', { className: 'ps-empty' }, '暂无提案——用一段时间后会自动出现') : null,
    report !== null ? h('div', null,
      h('div', { className: 'ps-hint' }, '跨模型一致性（章节齐全率）'),
      ...report.map(entry => h('div', { key: `${entry.specId}${entry.model}` },
        `${entry.specId} × ${entry.model}：${entry.count} 份，通过 ${entry.passed}`)),
    ) : null,
  )
}

interface ClientContext {
  slots: { inject(slot: string, contribute: () => unknown): unknown; register(options: Record<string, unknown>, component: unknown): unknown }
}

export const inject = ['slots']

/** 侧栏图标：单字方块，颜色跟随主题。 */
function StudioIcon(): ReactElement {
  return h('span', {
    style: {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      width: '18px', height: '18px', borderRadius: '4px',
      fontSize: '11px', fontWeight: 600, letterSpacing: '-0.5px',
      border: '1px solid currentColor', opacity: 0.9,
    },
  }, '提')
}

export function apply(ctx: ClientContext): void {
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, inject: () => ({}) }, Studio))
  // 入口放在侧栏面板列表（与「门户」「短剧」同座位），不占输入框
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 30,
    label: () => '提示词工作台',
  }, StudioIcon))
}
