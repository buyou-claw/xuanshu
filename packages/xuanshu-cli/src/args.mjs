/**
 * 零依赖命令行参数解析器（供 `xuanshu` 各子命令复用）。
 */
import { CliError, EXIT_CODES } from './envelope.mjs'

const GLOBAL_VALUE_FLAGS = new Set(['home', 'port'])
const GLOBAL_BOOLEAN_FLAGS = new Set(['json', 'ephemeral', 'help'])

/**
 * 解析全局标志、子命令标志与位置参数。
 * @param {string[]} argv
 * @param {{ booleanFlags?: Iterable<string>, valueFlags?: Iterable<string> }} [options]
 */
export function parseArgs(argv = [], { booleanFlags = [], valueFlags = [] } = {}) {
  const knownBool = new Set([...GLOBAL_BOOLEAN_FLAGS, ...booleanFlags])
  const knownValue = new Set([...GLOBAL_VALUE_FLAGS, ...valueFlags])
  const flags = {}
  const positionals = []
  let stopFlags = false

  for (let i = 0; i < argv.length; i += 1) {
    const token = String(argv[i])
    if (stopFlags) {
      positionals.push(token)
      continue
    }
    if (token === '--') {
      stopFlags = true
      continue
    }
    if (token === '-h') {
      flags.help = true
      continue
    }
    if (!token.startsWith('--') || token === '--') {
      positionals.push(token)
      continue
    }

    const eqIndex = token.indexOf('=')
    const rawKey = eqIndex === -1 ? token.slice(2) : token.slice(2, eqIndex)
    const inlineValue = eqIndex === -1 ? undefined : token.slice(eqIndex + 1)

    if (!rawKey) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: `非法参数：${token}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }

    if (knownBool.has(rawKey)) {
      if (inlineValue !== undefined) {
        if (inlineValue !== 'true' && inlineValue !== 'false') {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: `布尔参数 --${rawKey} 仅接受 true/false 或不带值。`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        flags[rawKey] = inlineValue === 'true'
      } else {
        flags[rawKey] = true
      }
      continue
    }

    if (inlineValue !== undefined) {
      if (knownValue.has(rawKey) && inlineValue.trim() === '') {
        throw new CliError({
          code: 'INVALID_ARGS',
          message: `参数 --${rawKey} 不能为空。`,
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        })
      }
      flags[rawKey] = inlineValue
      continue
    }

    if (knownValue.has(rawKey)) {
      const next = argv[i + 1]
      if (next === undefined || String(next).startsWith('--') || String(next).trim() === '') {
        throw new CliError({
          code: 'INVALID_ARGS',
          message: `参数 --${rawKey} 缺少有效取值。`,
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        })
      }
      flags[rawKey] = String(next)
      i += 1
      continue
    }

    const next = argv[i + 1]
    if (next !== undefined && !String(next).startsWith('-')) {
      flags[rawKey] = String(next)
      i += 1
    } else {
      flags[rawKey] = true
    }
  }

  return {
    positionals,
    flags,
    globals: {
      home: typeof flags.home === 'string' ? flags.home : undefined,
      port: typeof flags.port === 'string' ? flags.port : undefined,
      json: Boolean(flags.json),
      ephemeral: Boolean(flags.ephemeral),
      help: Boolean(flags.help),
    },
  }
}
