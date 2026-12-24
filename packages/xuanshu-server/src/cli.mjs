#!/usr/bin/env node
/**
 * 玄枢 v2 本地服务 CLI 入口。
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_HOST, DEFAULT_SERVER_PORT } from '@xuanshu/core'
import { createXuanshuServer } from './server.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_DIST = resolve(HERE, '..', '..', 'xuanshu-web', 'dist')

const args = process.argv.slice(2)
const hasFlag = (name) => args.includes(name)
const readFlag = (name, fallback) => {
  const idx = args.indexOf(name)
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback
}

const explicitHome = readFlag('--home', undefined)
const host = readFlag('--host', process.env.XUANSHU_HOST || DEFAULT_HOST)
const port = Number(readFlag('--port', process.env.XUANSHU_PORT || DEFAULT_SERVER_PORT))
const dev = hasFlag('--dev') || process.env.XUANSHU_DEV === '1'
const webDistDir = !dev && existsSync(DEFAULT_DIST) ? DEFAULT_DIST : undefined

try {
  const enableOsNotify = process.env.XUANSHU_DISABLE_OS_NOTIFY !== '1'
  const srv = await createXuanshuServer({ home: explicitHome, host, port, dev, webDistDir, enableScheduler: true, enableOsNotify })
  console.log(
    `[xuanshu-server] 已就绪：${srv.url} | home=${srv.home} | dataDir=${srv.dataDir} | schema=v${srv.schemaVersion} | fts=${srv.ftsEnabled ? 'on' : 'off'}`,
  )

  const shutdown = async () => {
    await srv.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
} catch (error) {
  console.error(`[xuanshu-server] 启动失败：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
