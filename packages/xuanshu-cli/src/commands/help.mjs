/**
 * `xuanshu help` 命令：输出注册表内的全部命令与契约元数据（严格零藏库命令）。
 */
import { APP_ID, APP_NAME, APP_VERSION, HOROSA_PORT } from '@xuanshu/core'
import { CLI_SCHEMA, CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'

function buildGlobalFlags() {
  return [
    { name: 'home', type: 'string', description: '覆盖玄枢独立 home（硬拒 ~/.dsh）。' },
    { name: 'port', type: 'string', description: `覆盖 horosa-skill 回环端口（默认 ${HOROSA_PORT}）。` },
    { name: 'json', type: 'boolean', description: '可选兼容标志；所有命令默认且恒输出单个 JSON 对象。' },
    { name: 'ephemeral', type: 'boolean', description: '预留给按需底座命令：用完即退出（不适用于 horosa start）。' },
    { name: 'help', type: 'boolean', description: '显示命令列表或帮助信息。' },
  ]
}

export function createHelpCommand(registry) {
  return {
    name: 'help',
    path: ['help'],
    summary: '列出可用命令、全局参数、退出码与输出信封契约（可传命令名聚焦查看）。',
    tier: 1,
    requiresHorosa: false,
    flags: [],
    run(ctx) {
      const targetArgs = Array.isArray(ctx?.args) ? ctx.args.map(String).filter(Boolean) : []
      const globalFlags = buildGlobalFlags()
      if (targetArgs.length > 0) {
        const matched = registry.resolve(targetArgs)
        if (!matched || matched.rest.length > 0) {
          throw new CliError({
            code: 'UNKNOWN_COMMAND',
            message: `未知命令：${targetArgs.join(' ')}。请运行 xuanshu help 查看可用命令。`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: '运行 xuanshu help 获取已注册命令清单。',
          })
        }
        const cmd = matched.command
        return createOkEnvelope({
          command: 'help',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: {
            app: { id: APP_ID, name: APP_NAME, version: APP_VERSION },
            schema: CLI_SCHEMA,
            exitCodes: EXIT_CODES,
            globalFlags,
            command: {
              name: cmd.name,
              path: cmd.path,
              summary: cmd.summary,
              tier: cmd.tier,
              requiresHorosa: cmd.requiresHorosa,
              flags: cmd.flags,
            },
          },
          facts: [
            `命令 ${cmd.name}（Tier ${cmd.tier}，requiresHorosa=${cmd.requiresHorosa}）：${cmd.summary}`,
            cmd.flags.length > 0
              ? `支持参数：${cmd.flags.map((f) => `--${f.name}`).join('、')}。`
              : '该命令无专属参数（仍支持全局参数）。',
          ],
        })
      }

      const commands = registry.list()
      return createOkEnvelope({
        command: 'help',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data: {
          app: { id: APP_ID, name: APP_NAME, version: APP_VERSION },
          schema: CLI_SCHEMA,
          exitCodes: EXIT_CODES,
          globalFlags,
          commands,
        },
        facts: [
          `已注册 ${commands.length} 条命令，输出信封版本 ${CLI_SCHEMA}。`,
          '藏库在 Agent CLI 中彻底不可见（ADR-0003）。',
        ],
      })
    },
  }
}
