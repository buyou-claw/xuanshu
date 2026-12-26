/**
 * `@xuanshu/cli` 库入口：供 `src/cli.mjs` 与测试/后续波次直接复用。
 */
import { HomeIsolationError, resolveDataDir, resolveXuanshuHome } from '@xuanshu/core'
import { parseArgs } from './args.mjs'
import { guardCommandMountFlag } from './commands/guards.mjs'
import { createBaziCommands } from './commands/bazi.mjs'
import { createConsultCommands } from './commands/consult.mjs'
import { createDigaoCommands } from './commands/digao.mjs'
import { createDoctorCommand } from './commands/doctor.mjs'
import { createHelpCommand } from './commands/help.mjs'
import { createPuCommands } from './commands/pu.mjs'
import { createScheduleCommands } from './commands/schedule.mjs'
import { createShijiCommands } from './commands/shiji.mjs'
import { createSuijiCommands } from './commands/suiji.mjs'
import { createTouchCommands } from './commands/touch.mjs'
import {
  createHorosaCallCommand,
  createHorosaSearchCommand,
  createHorosaStartCommand,
  createHorosaStatusCommand,
  createHorosaStopCommand,
  withHorosaLease,
} from './commands/horosa.mjs'
import {
  CLI_SCHEMA,
  CliError,
  DEFAULT_PERSPECTIVE,
  EXIT_CODES,
  createEnvelope,
  createErrorEnvelope,
  createOkEnvelope,
} from './envelope.mjs'
import { createCommandRegistry } from './registry.mjs'

export {
  CLI_SCHEMA,
  CliError,
  DEFAULT_PERSPECTIVE,
  EXIT_CODES,
  createCommandRegistry,
  createEnvelope,
  createErrorEnvelope,
  createOkEnvelope,
  parseArgs,
  withHorosaLease,
}

export function createDefaultRegistry() {
  const registry = createCommandRegistry()
  registry.register(createDoctorCommand())
  for (const cmd of createBaziCommands()) registry.register(cmd)
  for (const cmd of createPuCommands()) registry.register(cmd)
  for (const cmd of createDigaoCommands()) registry.register(cmd)
  for (const cmd of createShijiCommands()) registry.register(cmd)
  for (const cmd of createSuijiCommands()) registry.register(cmd)
  for (const cmd of createConsultCommands()) registry.register(cmd)
  for (const cmd of createTouchCommands()) registry.register(cmd)
  for (const cmd of createScheduleCommands()) registry.register(cmd)
  registry.register(createHelpCommand(registry))
  registry.register(createHorosaStatusCommand())
  registry.register(createHorosaStartCommand())
  registry.register(createHorosaStopCommand())
  registry.register(createHorosaSearchCommand())
  registry.register(createHorosaCallCommand())
  return registry
}

/**
 * 执行一次无头 CLI 调用，永不抛异常；始终返回 `{ exitCode, envelope }`。
 * @param {string[]} argv
 * @param {{ env?: NodeJS.ProcessEnv, registry?: ReturnType<typeof createCommandRegistry> }} [options]
 */
export async function runCli(argv = [], { env = process.env, registry = createDefaultRegistry() } = {}) {
  let commandName = 'unknown'
  try {
    const preParsed = parseArgs(argv)
    const resolvedHome = resolveXuanshuHome({
      explicitHome: preParsed.globals.home,
      env,
    })

    if (preParsed.positionals.length === 0) {
      const helpCmd = registry.resolve(['help'])
      const envelope = await helpCmd.command.run({
        args: [],
        flags: preParsed.flags,
        globals: preParsed.globals,
        home: resolvedHome,
        env,
        registry,
      })
      return { exitCode: EXIT_CODES.OK, envelope }
    }

    const matched = registry.resolve(preParsed.positionals)
    if (!matched) {
      commandName = preParsed.positionals.join('.')
      throw new CliError({
        code: 'UNKNOWN_COMMAND',
        message: `未知命令：${preParsed.positionals.join(' ')}。请运行 xuanshu help 查看可用命令。`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        recoveryHint: '运行 xuanshu help 获取已注册命令清单。',
      })
    }

    commandName = matched.command.name
    if (preParsed.globals.help && commandName !== 'help') {
      const helpCmd = registry.resolve(['help'])
      const envelope = await helpCmd.command.run({
        args: [commandName],
        flags: preParsed.flags,
        globals: preParsed.globals,
        home: resolvedHome,
        env,
        registry,
      })
      return { exitCode: EXIT_CODES.OK, envelope }
    }

    const booleanFlags = []
    const valueFlags = []
    for (const flagDef of matched.command.flags || []) {
      const names = [flagDef.name, ...(Array.isArray(flagDef.aliases) ? flagDef.aliases : [])]
      if (flagDef.type === 'boolean') booleanFlags.push(...names)
      else valueFlags.push(...names)
    }

    // ADR-0003：任何命令携带藏库/敏感 --mount 参数时，优先返回 POLICY_BLOCKED 而非 UNKNOWN FLAG
    if (preParsed.flags.mount !== undefined && !valueFlags.includes('mount')) {
      const dataDir = resolveDataDir({ home: resolvedHome.home, env })
      guardCommandMountFlag(preParsed.flags, { dataDir, env })
    }

    const parsed = parseArgs(argv, { booleanFlags, valueFlags, strict: true })
    const resolvedCall = registry.resolve(parsed.positionals) || matched

    if (resolvedCall.command.name !== 'help' && resolvedCall.rest.length > 0) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: `命令 ${resolvedCall.command.name} 不接受多余位置参数：${resolvedCall.rest.join(' ')}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        recoveryHint: `请运行 xuanshu help ${resolvedCall.command.name} 查看可用参数。`,
      })
    }

    const envelope = await resolvedCall.command.run({
      args: resolvedCall.rest,
      flags: parsed.flags,
      globals: parsed.globals,
      home: resolvedHome,
      env,
      registry,
    })
    return { exitCode: EXIT_CODES.OK, envelope }
  } catch (error) {
    if (error instanceof HomeIsolationError) {
      return {
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        envelope: createErrorEnvelope({
          command: commandName,
          error: {
            code: error.code || 'HOME_POINTS_TO_REAL_DSH',
            message: error.message,
            recoveryHint: '请将 --home 或 XUANSHU_HOME 指向独立目录（如 ~/.xuanshu 或临时目录）。',
          },
        }),
      }
    }
    if (error instanceof CliError) {
      return {
        exitCode: error.exitCode,
        envelope: createErrorEnvelope({
          command: commandName,
          error,
          ...(error.clarification ? { clarification: error.clarification } : {}),
          ...(error.perspective ? { perspective: error.perspective } : {}),
        }),
      }
    }
    return {
      exitCode: EXIT_CODES.RUNTIME_ERROR,
      envelope: createErrorEnvelope({
        command: commandName,
        error: {
          code: 'RUNTIME_ERROR',
          message: error instanceof Error ? error.message : String(error),
        },
      }),
    }
  }
}
