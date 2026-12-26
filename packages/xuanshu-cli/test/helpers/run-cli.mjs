/**
 * Real-subprocess CLI runner for `@xuanshu/cli` tests.
 *
 * Uses a Node 24 ESM `module.registerHooks` import hook so `@xuanshu/core`
 * (and its subpath exports) always resolve to the current worktree's source
 * even inside a junctioned worktree whose `node_modules` points at the main repo.
 */
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const WORKTREE_ROOT = resolve(HERE, '..', '..', '..', '..')
export const CLI_ENTRY = join(WORKTREE_ROOT, 'packages', 'xuanshu-cli', 'src', 'cli.mjs')
const CORE_SRC = join(WORKTREE_ROOT, 'packages', 'xuanshu-core', 'src')

function buildCoreHookImportUrl() {
  const specifierMap = {
    '@xuanshu/core': pathToFileURL(join(CORE_SRC, 'index.mjs')).href,
    '@xuanshu/core/home': pathToFileURL(join(CORE_SRC, 'home.mjs')).href,
    '@xuanshu/core/db': pathToFileURL(join(CORE_SRC, 'db.mjs')).href,
    '@xuanshu/core/constants': pathToFileURL(join(CORE_SRC, 'constants.mjs')).href,
  }
  const hookSource = [
    "import { registerHooks } from 'node:module'",
    `const SPECIFIER_MAP = ${JSON.stringify(specifierMap)}`,
    'registerHooks({',
    '  resolve(specifier, context, nextResolve) {',
    '    if (Object.hasOwn(SPECIFIER_MAP, specifier)) {',
    '      return { url: SPECIFIER_MAP[specifier], shortCircuit: true }',
    '    }',
    '    return nextResolve(specifier, context)',
    '  },',
    '})',
  ].join('\n')
  return `data:text/javascript;base64,${Buffer.from(hookSource, 'utf8').toString('base64')}`
}

const CORE_HOOK_URL = buildCoreHookImportUrl()

/**
 * Spawn `node packages/xuanshu-cli/src/cli.mjs ...args` and parse stdout.
 * @param {string[]} args
 * @param {{ env?: Record<string, string | undefined>, cwd?: string, timeoutMs?: number }} [options]
 */
export function runCli(args = [], { env = {}, cwd = WORKTREE_ROOT, timeoutMs = 15_000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const childEnv = { ...process.env }
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete childEnv[key]
      else childEnv[key] = value
    }

    const child = spawn(
      process.execPath,
      ['--import', CORE_HOOK_URL, CLI_ENTRY, ...args],
      {
        cwd,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )

    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill('SIGKILL') } catch { /* ignore */ }
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })

    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })

    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      if (timedOut) {
        reject(new Error(`xuanshu CLI timed out after ${timeoutMs}ms: ${args.join(' ')}`))
        return
      }
      const trimmed = stdout.trim()
      const lines = trimmed ? trimmed.split(/\r?\n/) : []
      let json = null
      let parseError = null
      try {
        json = JSON.parse(trimmed)
      } catch (err) {
        parseError = err instanceof Error ? err.message : String(err)
      }
      resolvePromise({
        exitCode: code,
        signal,
        stdout,
        stderr,
        lines,
        json,
        parseError,
      })
    })
  })
}
