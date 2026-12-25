#!/usr/bin/env node
/**
 * 玄枢 v2 真实 Electron 主进程入口（运行时动态加载 electron，零 npm 安装耦合）。
 * 启动方式示例：
 *   <electron.exe> packages/xuanshu-desktop/src/electron-entry.mjs
 */
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveXuanshuHome } from '../../xuanshu-core/src/home.mjs'
import { createDesktopMain } from './desktop-main.mjs'
import { DEFAULT_SERVER_PORT } from './supervisor.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_SERVER_ENTRY = resolve(HERE, '..', '..', 'xuanshu-server', 'src', 'cli.mjs')
const DEFAULT_PRELOAD_PATH = join(HERE, 'preload.cjs')

async function main() {
  const electronModule = await import('electron')
  const electron = electronModule.default ?? electronModule
  const { home } = resolveXuanshuHome({ env: process.env })
  const port = Number(process.env.XUANSHU_PORT || DEFAULT_SERVER_PORT)
  const serverEntry = process.env.XUANSHU_SERVER_ENTRY
    ? resolve(process.env.XUANSHU_SERVER_ENTRY)
    : DEFAULT_SERVER_ENTRY

  const nodeBin = process.env.XUANSHU_NODE_BIN || process.execPath
  const baseEnv = nodeBin === process.execPath
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    : { ...process.env }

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
  })

  await desktop.start()
}

main().catch((err) => {
  console.error(`[xuanshu-desktop] 启动失败：${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
