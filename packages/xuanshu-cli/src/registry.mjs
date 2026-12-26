/**
 * 可扩展命令注册表（T02–T07 统一在此挂载子命令）。
 *
 * 结构性安全门（ADR-0003）：严禁注册任何以 `cang` / `藏` 命名的命令或子命令。
 */
import { CliError, EXIT_CODES } from './envelope.mjs'

const FORBIDDEN_CANG_RE = /^(?:cang|藏)/i

export function isForbiddenCangCommand(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return false
  return raw
    .split(/[.\s/:-]+/)
    .filter(Boolean)
    .some((segment) => FORBIDDEN_CANG_RE.test(segment))
}

export function createCommandRegistry() {
  const byName = new Map()
  const entries = []

  return {
    /**
     * @param {{
     *   name: string,
     *   path?: string[],
     *   summary: string,
     *   tier?: 0 | 1 | 2,
     *   requiresHorosa?: boolean,
     *   flags?: Array<{ name: string, type: 'string' | 'boolean', description: string }>,
     *   run: (ctx: any) => Promise<any> | any,
     * }} def
     */
    register(def) {
      const name = String(def?.name ?? '').trim()
      if (!name) throw new Error('Command name is required')
      const path = Array.isArray(def.path) && def.path.length > 0 ? def.path.map(String) : name.split('.')
      if (isForbiddenCangCommand(name) || path.some((segment) => isForbiddenCangCommand(segment))) {
        throw new Error(`ADR-0003 prohibits registering any cang/藏 command: ${name}`)
      }
      if (typeof def.run !== 'function') {
        throw new Error(`Command "${name}" must provide a run() handler`)
      }
      if (byName.has(name)) {
        throw new Error(`Duplicate command registration: ${name}`)
      }

      const record = {
        name,
        path,
        summary: String(def.summary ?? ''),
        tier: def.tier ?? 1,
        requiresHorosa: Boolean(def.requiresHorosa),
        flags: Array.isArray(def.flags) ? def.flags : [],
        run: def.run,
      }
      byName.set(name, record)
      entries.push(record)
      entries.sort((a, b) => b.path.length - a.path.length || a.name.localeCompare(b.name))
      return this
    },

    /**
     * 从位置参数中解析命令；若触及 `cang`/`藏` 则直接抛 POLICY_BLOCKED（退出码 2）。
     * @param {string[]} positionals
     */
    resolve(positionals = []) {
      if (positionals.length === 0) return null
      const head = positionals[0]
      if (isForbiddenCangCommand(head)) {
        const attempted = positionals.join(' ')
        throw new CliError({
          code: 'POLICY_BLOCKED',
          message: `藏库永远不上 AI（ADR-0003），CLI 不提供且禁止调用任何藏库命令（${attempted}）。`,
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          recoveryHint: '请在桌面端本地管理藏库。',
        })
      }

      if (byName.has(head)) {
        return { command: byName.get(head), rest: positionals.slice(1) }
      }

      for (const entry of entries) {
        if (entry.path.length > positionals.length) continue
        const matched = entry.path.every((segment, idx) => positionals[idx] === segment)
        if (matched) {
          return { command: entry, rest: positionals.slice(entry.path.length) }
        }
      }

      return null
    },

    list() {
      return [...byName.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ name, path, summary, tier, requiresHorosa, flags }) => ({
          name,
          path,
          summary,
          tier,
          requiresHorosa,
          flags,
        }))
    },
  }
}
