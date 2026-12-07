/**
 * registry／两级资产解析：project > personal > builtin，按 id 整体替换，带来源标注。
 * 项目级不可删除内置条目——停用走个人级 `disabled` 登记。
 */

import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Domain, Rule, Spec, Validator, AssetSource } from '../../shared/model.js'
import { BUILTIN_SPECS } from '../../shared/specs.js'
import { readBundle, type AssetBundle } from '../store/assets.js'

export interface ResolvedSpec extends Spec { source: AssetSource }
export interface ResolvedRule extends Rule { source: AssetSource }
export interface ResolvedDomain extends Domain { source: AssetSource }
export interface ResolvedValidator extends Validator { source: AssetSource }

export interface RegistryBundle {
  specs: ResolvedSpec[]
  rules: ResolvedRule[]
  domains: ResolvedDomain[]
  validators: ResolvedValidator[]
}

function bundleFromTuples(
  builtin: AssetBundle,
  personal: AssetBundle | undefined,
  project: AssetBundle | undefined,
): RegistryBundle {
  const merge = <K extends keyof AssetBundle>(key: K): RegistryBundle[K] => {
    const map = new Map<string, AssetBundle[K][number] & { source: AssetSource }>()
    const add = (bundle: AssetBundle | undefined, source: AssetSource): void => {
      if (bundle === undefined) return
      for (const item of bundle[key] as Array<AssetBundle[K][number] & { id: string; disabled?: boolean }>) {
        const typed = item as AssetBundle[K][number] & { id: string; disabled?: boolean; source: AssetSource }
        if (typed.disabled === true) {
          map.delete(typed.id)
          continue
        }
        map.set(typed.id, { ...typed, source })
      }
    }
    add(builtin, 'builtin')
    add(personal, 'personal')
    add(project, 'project')
    return [...map.values()] as RegistryBundle[K]
  }
  return { specs: merge('specs'), rules: merge('rules'), domains: merge('domains'), validators: merge('validators') }
}

function readOptionalBundle(dir: string | undefined): AssetBundle | undefined {
  if (dir === undefined || dir === '' || !existsSync(dir)) return undefined
  return readBundle(dir)
}

export class Registry {
  readonly personalDir: string
  private cache: { bundle: RegistryBundle; stamp: string } | undefined

  constructor(personalDir: string, private readonly getProjectDir: () => string | undefined) {
    this.personalDir = personalDir
  }

  invalidate(): void {
    this.cache = undefined
  }

  /** 缓存键：目录集合 + 各资产文件 mtime 粗粒度戳。简化为每次 stat 四文件。 */
  private current(): RegistryBundle {
    const projectDir = this.getProjectDir()
    const stampDirs = `${this.personalDir}|${projectDir ?? ''}`
    const statDirs = [this.personalDir, projectDir].filter(Boolean) as string[]
    const mtimes = statDirs.map(dir => {
      return ['domains', 'specs', 'rules', 'validators'].map(kind => {
        try {
          return statSync(join(dir, `${kind}.json`)).mtimeMs
        } catch {
          return 0
        }
      }).join(',')
    }).join('|')
    const stamp = `${stampDirs}#${mtimes}`
    if (this.cache !== undefined && this.cache.stamp === stamp) return this.cache.bundle
    const bundle = bundleFromTuples(
      { domains: [], specs: BUILTIN_SPECS, rules: [], validators: [] },
      readOptionalBundle(this.personalDir),
      readOptionalBundle(projectDir),
    )
    this.cache = { bundle, stamp }
    return bundle
  }

  listSpecs(domainId?: string): ResolvedSpec[] {
    const list = this.current().specs.filter(spec => spec.disabled !== true)
    return domainId === undefined ? list : list.filter(spec => spec.domainId === domainId)
  }

  getSpec(id: string): ResolvedSpec | undefined {
    return this.listSpecs().find(spec => spec.id === id)
  }

  listRules(domainId?: string): ResolvedRule[] {
    const list = this.current().rules.filter(rule => rule.disabled !== true)
    return domainId === undefined ? list : list.filter(rule => rule.domainId === domainId || rule.domainId === '*')
  }

  getRule(id: string): ResolvedRule | undefined {
    return this.current().rules.find(rule => rule.id === id)
  }

  listDomains(): ResolvedDomain[] {
    return this.current().domains.filter(domain => domain.disabled !== true)
  }

  getDomain(id: string): ResolvedDomain | undefined {
    return this.current().domains.find(domain => domain.id === id)
  }

  listValidators(domainId: string): ResolvedValidator[] {
    return (this.current().validators as Array<ResolvedValidator & { disabled?: boolean }>)
      .filter(validator => validator.domainId === domainId && validator.disabled !== true)
  }
}

/** 判断目录是否可用于项目级资产（存在即可，内容由校验兜底）。 */
export function isValidProjectDir(dir: string | undefined): dir is string {
  return dir !== undefined && dir !== '' && existsSync(dir)
}

export function projectAssetDir(workspace: string): string {
  return join(workspace, '.dsh', 'prompt-studio')
}

/** 面板/请求携带的工作区路径白名单校验：必须是已存在目录且非根。 */
export function sanitizeWorkspace(input: string | undefined): string | undefined {
  if (input === undefined || input === '') return undefined
  try {
    const resolved = join(input)
    if (resolved === '/' || resolved === '') return undefined
    return existsSync(resolved) ? resolved : undefined
  } catch {
    return undefined
  }
}

export type { Spec, Rule, Domain, Validator }
