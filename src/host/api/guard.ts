/** 同源守卫：Origin/Sec-Fetch-Site/自定义头三重校验（dsh-kb 教训：路由必须自带访问检查）。 */

export interface GuardRequestLike {
  method?: string
  headers?: Record<string, unknown>
}

function header(req: GuardRequestLike, name: string): string | undefined {
  const headers = req.headers ?? {}
  const value = headers[name] ?? headers[name.toLowerCase()]
  return value === undefined || value === null ? undefined : String(value)
}

/** 返回 null 表示通过；否则返回拒绝原因。 */
export function checkGuard(req: GuardRequestLike): string | null {
  const host = header(req, 'host')
  const origin = header(req, 'origin')
  const referer = header(req, 'referer')
  const secFetchSite = header(req, 'sec-fetch-site')

  if (secFetchSite !== undefined && secFetchSite !== '' && secFetchSite !== 'same-origin') return 'cross_site'
  if (origin !== undefined && origin !== '' && origin !== 'null') {
    const originHost = origin.replace(/^https?:\/\//, '').replace(/\/$/, '')
    if (host === undefined || originHost !== host) return 'cross_origin'
  } else if (referer !== undefined && referer !== '') {
    try {
      if (host !== undefined && new URL(referer).host !== host) return 'cross_origin'
    } catch { /* 非法 referer 忽略 */ }
  }

  const method = (req.method ?? 'GET').toUpperCase()
  if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
    const contentType = header(req, 'content-type') ?? ''
    if (!contentType.includes('application/json')) return 'bad_content_type'
    if (header(req, 'x-prompt-studio') !== '1') return 'missing_custom_header'
  }
  return null
}
