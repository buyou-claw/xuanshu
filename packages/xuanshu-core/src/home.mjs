/**
 * 玄枢 v2 home 解析与隔离硬门（ADR-0006 / ADR-0014 / ADR-0018）。
 *
 * 与 v1 不同，v2 不再认 `DSH_HOME` —— 只认 `XUANSHU_HOME`（兼容旧变量 `XUANSHU_DSH_HOME`）
 * 与默认 `~/.xuanshu`；且任何路径只要等于或落在用户真实 `~/.dsh` 内，立刻抛出可读的
 * `HomeIsolationError` 拒绝启动与写入。
 */
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { canonicalizePathWithAncestor, containsPath } from './paths.mjs'

export const PRODUCT_HOME_DIR_NAME = '.xuanshu'
export const XUANSHU_HOME_ENV = 'XUANSHU_HOME'
export const LEGACY_XUANSHU_HOME_ENV = 'XUANSHU_DSH_HOME'
export const REAL_DSH_HOME_DIR_NAME = '.dsh'
export const DATA_DIR_NAME = 'xuanshu'

const isNonBlank = (value) => typeof value === 'string' && value.trim() !== ''

export class HomeIsolationError extends Error {
  constructor(targetPath, realDshPath) {
    super(
      `拒绝使用用户真实的 DSH 目录（${targetPath}，真实边界：${realDshPath}）。`
        + `玄枢 v2 与 DSH 桌面版零交集，请将 ${XUANSHU_HOME_ENV} 指向独立目录（如 ~/.xuanshu 或项目内 .xuanshu-dev）。`,
    )
    this.name = 'HomeIsolationError'
    this.code = 'HOME_POINTS_TO_REAL_DSH'
    this.targetPath = targetPath
    this.realDshPath = realDshPath
  }
}

export function realDshHome({ homedirPath = homedir() } = {}) {
  return join(homedirPath, REAL_DSH_HOME_DIR_NAME)
}

export function pointsAtRealDshHome(candidatePath, { homedirPath = homedir(), realHome } = {}) {
  if (!isNonBlank(candidatePath)) return false
  const realRaw = resolve(realHome ?? realDshHome({ homedirPath }))
  const realCanon = canonicalizePathWithAncestor(realRaw)
  const candRaw = resolve(candidatePath)
  const candCanon = canonicalizePathWithAncestor(candRaw)

  return (
    containsPath(realRaw, candRaw) ||
    containsPath(realCanon, candCanon) ||
    containsPath(realRaw, candCanon)
  )
}

export function assertIsolatedHome(candidatePath, { homedirPath = homedir(), realHome } = {}) {
  const real = resolve(realHome ?? realDshHome({ homedirPath }))
  if (pointsAtRealDshHome(candidatePath, { homedirPath, realHome: real })) {
    throw new HomeIsolationError(resolve(candidatePath), real)
  }
  return resolve(candidatePath)
}

/**
 * 解析玄枢独立 home：`explicitHome` > `XUANSHU_HOME` > `XUANSHU_DSH_HOME` > `~/.xuanshu`。
 * 若最终落到或处于真实 `~/.dsh` 内，直接抛 `HomeIsolationError`。
 */
export function resolveXuanshuHome({
  explicitHome,
  env = process.env,
  homedirPath = homedir(),
  realHome,
} = {}) {
  let candidate
  let source
  if (isNonBlank(explicitHome)) {
    candidate = explicitHome.trim()
    source = 'explicit'
  } else if (isNonBlank(env?.[XUANSHU_HOME_ENV])) {
    candidate = env[XUANSHU_HOME_ENV].trim()
    source = XUANSHU_HOME_ENV
  } else if (isNonBlank(env?.[LEGACY_XUANSHU_HOME_ENV])) {
    candidate = env[LEGACY_XUANSHU_HOME_ENV].trim()
    source = LEGACY_XUANSHU_HOME_ENV
  } else {
    candidate = join(homedirPath, PRODUCT_HOME_DIR_NAME)
    source = 'product-default'
  }

  const safeHome = assertIsolatedHome(candidate, { homedirPath, realHome })
  return { home: safeHome, source, realDsh: false }
}

/**
 * 数据目录：`<home>/xuanshu`（先过隔离硬门）。
 */
export function resolveDataDir({ home, explicitHome, env = process.env, homedirPath = homedir(), realHome } = {}) {
  const targetHome = isNonBlank(home)
    ? assertIsolatedHome(home.trim(), { homedirPath, realHome })
    : resolveXuanshuHome({ explicitHome, env, homedirPath, realHome }).home
  return join(targetHome, DATA_DIR_NAME)
}
