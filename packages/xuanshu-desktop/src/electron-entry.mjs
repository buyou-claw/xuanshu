#!/usr/bin/env node
/**
 * 玄枢 v2 真实 Electron 主进程入口（运行时动态加载 electron，零 npm 安装耦合）。
 * 启动方式示例：
 *   <electron.exe> packages/xuanshu-desktop/src/electron-entry.mjs
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveXuanshuHome } from '../../xuanshu-core/src/home.mjs'
import { createDesktopMain } from './desktop-main.mjs'
import { DEFAULT_SERVER_PORT } from './supervisor.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_SERVER_ENTRY = resolve(HERE, '..', '..', 'xuanshu-server', 'src', 'cli.mjs')
const DEFAULT_PRELOAD_PATH = join(HERE, 'preload.cjs')

export function resolveBundledNodeBin({
  env = process.env,
  resourcesPath = process.resourcesPath,
  execPath = process.execPath,
  platform = process.platform,
  hereDir = HERE,
  exists = existsSync,
} = {}) {
  const exeName = platform === 'win32' ? 'node.exe' : 'node'
  const candidates = []
  if (typeof resourcesPath === 'string' && resourcesPath.trim()) {
    candidates.push(join(resourcesPath.trim(), 'runtime', 'node', exeName))
  }
  const relativeBundled = resolve(hereDir, '..', '..', '..', '..', 'runtime', 'node', exeName)
  if (!candidates.includes(relativeBundled)) {
    candidates.push(relativeBundled)
  }
  for (const candidate of candidates) {
    if (exists(candidate)) {
      return candidate
    }
  }
  const envNode = typeof env?.XUANSHU_NODE_BIN === 'string' ? env.XUANSHU_NODE_BIN.trim() : ''
  if (envNode) {
    return envNode
  }
  return execPath
}

export function resolveDesktopNodeLaunch(options = {}) {
  const env = options.env ?? process.env
  const execPath = options.execPath ?? process.execPath
  const nodeBin = resolveBundledNodeBin({ ...options, env, execPath })
  if (nodeBin === execPath) {
    return { nodeBin, baseEnv: { ...env, ELECTRON_RUN_AS_NODE: '1' } }
  }
  const baseEnv = { ...env }
  delete baseEnv.ELECTRON_RUN_AS_NODE
  return { nodeBin, baseEnv }
}

export function resolveAutoStartArgs({
  defaultApp = process.defaultApp,
  execPath = process.execPath,
  entryUrl = import.meta.url,
} = {}) {
  const exeName = basename(String(execPath || '')).toLowerCase()
  if (defaultApp === true || exeName === 'electron' || exeName === 'electron.exe') {
    return [fileURLToPath(entryUrl)]
  }
  return undefined
}

export function shouldAutoRunElectronEntry({
  argv = process.argv,
  versions = process.versions,
  type = process.type,
  defaultApp = process.defaultApp,
  entryUrl = import.meta.url,
  platform = process.platform,
} = {}) {
  const entryPath = fileURLToPath(entryUrl)
  if (typeof argv?.[1] === 'string' && argv[1].trim()) {
    const invoked = resolve(argv[1])
    const same = platform === 'win32'
      ? invoked.toLowerCase() === entryPath.toLowerCase()
      : invoked === entryPath
    if (same) return true
  }
  return Boolean(versions?.electron) && !defaultApp && (!type || type === 'browser')
}

async function main() {
  const electronModule = await import('electron')
  const electron = electronModule.default ?? electronModule
  const { home } = resolveXuanshuHome({ env: process.env })
  const port = Number(process.env.XUANSHU_PORT || DEFAULT_SERVER_PORT)
  const serverEntry = process.env.XUANSHU_SERVER_ENTRY
    ? resolve(process.env.XUANSHU_SERVER_ENTRY)
    : DEFAULT_SERVER_ENTRY

  const { nodeBin, baseEnv } = resolveDesktopNodeLaunch({
    env: process.env,
    resourcesPath: process.resourcesPath,
    execPath: process.execPath,
  })

  const desktop = createDesktopMain({
    electron,
    spawn,
    home,
    serverEntry,
    preloadPath: DEFAULT_PRELOAD_PATH,
    port: Number.isInteger(port) && port > 0 ? port : DEFAULT_SERVER_PORT,
    nodeBin,
    baseEnv,
    execPath: process.execPath,
    autoStartArgs: resolveAutoStartArgs({
      defaultApp: process.defaultApp,
      execPath: process.execPath,
    }),
  })

  await desktop.start()
}

if (shouldAutoRunElectronEntry()) {
  main().catch((err) => {
    console.error(`[xuanshu-desktop] 启动失败：${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
}
