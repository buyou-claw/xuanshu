#!/usr/bin/env node
/**
 * `scripts/dev-v2.mjs` —— 一条命令同时启动玄枢 v2 本地服务与 Vite 开发服务器。
 *
 * - 默认使用仓库内的隔离开发 home（`<repo>/.xuanshu-dev`），绝不触碰用户真实的 `~/.dsh`；
 * - 若调用方显式传入 `--home` 或设置 `XUANSHU_HOME`，原样透传给 `@xuanshu/server`（其内部仍有硬门拒绝 `~/.dsh`）；
 * - 任一子进程退出或收到 SIGINT / SIGTERM 时，干净终止另一方，不留孤儿进程。
 */
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_HOST, DEFAULT_SERVER_PORT, DEFAULT_WEB_PORT } from '../packages/xuanshu-core/src/constants.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')

const serverPortDefault = process.env.XUANSHU_PORT || String(DEFAULT_SERVER_PORT)
const webPortDefault = process.env.XUANSHU_WEB_PORT || String(DEFAULT_WEB_PORT)
const DEFAULT_DEV_HOME = process.env.XUANSHU_HOME || join(REPO_ROOT, '.xuanshu-dev')

const args = process.argv.slice(2)
const readFlag = (name, fallback) => {
  const idx = args.indexOf(name)
  if (idx !== -1 && args[idx + 1]) return args[idx + 1]
  return fallback
}

const serverPort = readFlag('--port', serverPortDefault)
const webPort = readFlag('--web-port', webPortDefault)
const devHome = readFlag('--home', DEFAULT_DEV_HOME)

const children = []
let shuttingDown = false

function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      /* already exited */
    }
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) killTree(child)
  setTimeout(() => process.exit(exitCode), 300).unref()
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

const serverEnv = {
  ...process.env,
  XUANSHU_HOME: devHome,
  XUANSHU_PORT: String(serverPort),
  XUANSHU_DEV: '1',
}

const server = spawn(process.execPath, [join(REPO_ROOT, 'packages', 'xuanshu-server', 'src', 'cli.mjs'), '--dev'], {
  cwd: REPO_ROOT,
  env: serverEnv,
  stdio: 'inherit',
})
children.push(server)

const viteBin = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
const webEnv = {
  ...process.env,
  VITE_API_TARGET: `http://${DEFAULT_HOST}:${serverPort}`,
}
const web = spawn(process.execPath, [viteBin, '--port', String(webPort), '--host', DEFAULT_HOST], {
  cwd: join(REPO_ROOT, 'packages', 'xuanshu-web'),
  env: webEnv,
  stdio: 'inherit',
})
children.push(web)

server.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev:v2] 本地服务退出（code=${code ?? 'signal'}），正在停止前端开发服务器…`)
    shutdown(code ?? 1)
  }
})

web.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev:v2] 前端开发服务器退出（code=${code ?? 'signal'}），正在停止本地服务…`)
    shutdown(code ?? 1)
  }
})

console.log(`[dev:v2] 玄枢 v2 启动中：隔离 home=${devHome} | 服务=http://127.0.0.1:${serverPort} | 界面=http://127.0.0.1:${webPort}`)
