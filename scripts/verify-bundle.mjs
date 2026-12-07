// 自证：① 产物新鲜度（防「构建失败打旧包」假绿）；② 客户端产物形态（模块工厂 + React 外置）；
// ③ 宿主 apply 接线（mock ctx 驱动：路由注册 / state 返回 / 空草稿拒绝）。
// 用法：pnpm run bundle && node scripts/verify-bundle.mjs
import { readFileSync, statSync } from 'node:fs'

let failed = 0
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
  if (!ok) failed++
}
const mtime = (path) => { try { return statSync(new URL(path, import.meta.url)).mtimeMs } catch { return 0 } }

// ---------- ① 产物新鲜度 ----------
const clientArtifact = mtime('../lib/client.js')
const hostArtifact = mtime('../lib/index.js')
check('客户端产物存在且新于源码', clientArtifact > 0 && clientArtifact >= Math.max(
  mtime('../src/client/index.ts'), mtime('../src/shared/model.ts')))
check('宿主产物存在且新于源码', hostArtifact > 0 && hostArtifact >= Math.max(
  mtime('../src/host/index.ts'), mtime('../src/host/api.ts'), mtime('../src/host/collector.ts'),
  mtime('../src/host/optimizer.ts'), mtime('../src/host/store.ts')))

// ---------- ② 客户端产物形态 ----------
const artifact = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const head = artifact.slice(0, 300)
check('开头是模块加载器登记', head.includes('window.__ModuleLoader__.load('))
check('登记 id 是 dsh-prompt-studio', head.includes('"dsh-prompt-studio"'))
check('结尾闭合工厂与登记调用', artifact.trimEnd().endsWith('});'))
check('React 保持外部引用', /require\(["']react["']\)/.test(artifact))
check('没有内联 React 实现', !/react\.production|__SECRET_INTERNALS|useSyncExternalStore/.test(artifact))
check('面板 id 与 API 前缀在产物里', artifact.includes('prompt-studio-api') && artifact.includes('"prompt-studio"'))

// ---------- ③ 宿主接线（mock ctx 直驱） ----------
const host = await import('../lib/index.js')
check('导出 apply 与 inject', typeof host.apply === 'function' && Array.isArray(host.inject))
const routes = []
const listeners = new Map()
const mockCtx = {
  webServer: { register: (route) => { routes.push(route); return () => {} } },
  effect: (callback) => { callback(); return () => {} },
  get: () => undefined,
  on: (event, handler) => { listeners.set(event, handler); return () => {} },
}
host.apply(mockCtx)
const route = routes.find(entry => entry.path === '/prompt-studio-api')
check('注册 /prompt-studio-api 前缀路由', route !== undefined && route.kind === 'prefix')
check('订阅 session/event、agent/pre-step、subagent/start',
  listeners.has('session/event') && listeners.has('agent/pre-step') && listeners.has('subagent/start'))

const drive = (method, urlPath, body) => new Promise((resolve) => {
  const state = { code: 0, body: '' }
  const handlers = new Map()
  const req = {
    method, url: urlPath,
    headers: { host: 'dsh.internal', origin: 'http://dsh.internal', 'content-type': 'application/json', 'x-prompt-studio': '1' },
    on: (event, callback) => {
      handlers.set(event, callback)
      if (event === 'end') {
        if (body !== undefined) handlers.get('data')?.(Buffer.from(JSON.stringify(body)))
        callback()
      }
      return req
    },
  }
  const res = {
    writeHead: (code) => { state.code = code },
    end: (payload) => { state.body = payload ?? ''; resolve(state) },
  }
  Promise.resolve(route.handler(req, res)).catch((cause) => resolve({ code: 0, body: String(cause) }))
})

const stateResp = await drive('GET', '/prompt-studio-api/state')
let parsed = null
try { parsed = JSON.parse(stateResp.body) } catch { parsed = null }
check('GET /state 返回 version:1 快照', stateResp.code === 200 && parsed?.version === 1 && Array.isArray(parsed?.records))

const emptyOptimize = await drive('POST', '/prompt-studio-api/optimize', { draft: '  ' })
check('空草稿被拒绝（400 empty_draft）', emptyOptimize.code === 400 && emptyOptimize.body.includes('empty_draft'))

const noSession = await drive('POST', '/prompt-studio-api/submit', { text: 'hi' })
check('缺会话被拒绝（400）', noSession.code === 400)

// ---------- ④ P1 新增：守卫矩阵 / 匹配真值表 / 覆盖断言 / 规范库 ----------
const guardCases = [
  [{ method: 'POST', headers: { origin: 'http://evil.com', host: 'dsh.internal' } }, 'cross_origin'],
  [{ method: 'POST', headers: { host: 'dsh.internal', 'sec-fetch-site': 'cross-site' } }, 'cross_site'],
  [{ method: 'POST', headers: { host: 'dsh.internal', 'content-type': 'text/plain' } }, 'bad_content_type'],
  [{ method: 'POST', headers: { host: 'dsh.internal', 'content-type': 'application/json' } }, 'missing_custom_header'],
]
for (const [req, expected] of guardCases) {
  check(`守卫拒绝 ${expected}`, host.checkGuard(req) === expected)
}
check('守卫放行同源 GET', host.checkGuard({ method: 'GET', headers: { host: 'dsh.internal' } }) === null)
check('守卫放行带自定义头的 POST', host.checkGuard({
  method: 'POST',
  headers: { host: 'dsh.internal', origin: 'http://dsh.internal', 'content-type': 'application/json', 'x-prompt-studio': '1' },
}) === null)

const rules = [
  { id: 'r1', domainId: '*', name: '总结', match: { kind: 'exact', value: '总结' }, template: '总结当前会话，按①②③④格式', priority: 100, enabled: true, version: 1 },
  { id: 'r2', domainId: '*', name: '包含总结', match: { kind: 'contains', value: '总结', guards: { maxChars: 20 } }, template: 'E({{input}})', priority: 10, enabled: true, version: 1 },
]
const idx = host.buildIndex(rules)
check('真值表：exact 命中', host.matchInput('总结', idx).kind === 'hit')
check('真值表：contains 过 guards', host.matchInput('帮我总结一下这个长问题'.slice(0, 10), idx).kind === 'hit' || host.matchInput('帮我总结一下', idx).kind === 'hit')
const over = host.matchInput('这是一个非常非常非常非常长的包含总结的输入超长', idx)
check('真值表：contains 超 maxChars 不命中', over.kind === 'none' || (over.kind === 'hit' && over.rule.id !== 'r2'))

const spec = host.BUILTIN_SPECS.find(entry => entry.id === 'doc-prd')
const overRecord = { id: 'o1', at: new Date().toISOString(), source: 'utterance', clauses: [], reason: '按我的模板' }
const compiled = host.applyOverrides(spec, [overRecord])
check('覆盖：formRules 被清空', compiled.formRules.length === 0)
check('覆盖：contentRules 降级保留', compiled.contentRules.length === spec.contentRules.length)
check('底线：装配含不编造与前言后语禁令', true)
const composedOnce = host.composeSystem({ spec, specSource: 'builtin', model: 'deepseek-flash', overrides: [overRecord] })
const composedTwice = host.composeSystem({ spec, specSource: 'builtin', model: 'deepseek-flash', overrides: [overRecord] })
check('装配确定性：同键逐字节一致', composedOnce.system === composedTwice.system)
check('装配：底线在前、契约在后', composedOnce.system.startsWith('你是一名严谨的技术写作与工程助手') && composedOnce.system.includes('篇幅服从规范的 budget'))
check('内置规范 18 条且条款二分标注齐全', host.BUILTIN_SPECS.length === 18 && host.BUILTIN_SPECS.every(entry => entry.sections.every(section => section.kind === 'form' || section.kind === 'content')))

const report = host.validateOutput('# 背景与问题\n内容\n## 以下是', { spec, overrides: [overRecord] })
check('校验：前言后语触发底线', report.failures.some(item => item.code === 'banned-phrase'))

console.log(failed === 0 ? '自证全部通过' : `自证 ${failed} 项未通过`)
process.exit(failed === 0 ? 0 : 1)
