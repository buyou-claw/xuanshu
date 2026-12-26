/**
 * `xuanshu help` 命令：输出注册表内的全部命令与契约元数据（严格零藏库命令）。
 */
import { APP_ID, APP_NAME, APP_VERSION, HOROSA_PORT } from '@xuanshu/core'
import { CLI_SCHEMA, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'

export function createHelpCommand(registry) {
  return {
    name: 'help',
    path: ['help'],
    summary: '列出可用命令、全局参数、退出码与输出信封契约。',
    tier: 1,
    requiresHorosa: false,
    flags: [],
    run() {
      const commands = registry.list()
      return createOkEnvelope({
        command: 'help',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data: {
          app: { id: APP_ID, name: APP_NAME, version: APP_VERSION },
          schema: CLI_SCHEMA,
          exitCodes: EXIT_CODES,
          globalFlags: [
            { name: 'home', type: 'string', description: '覆盖玄枢独立 home（硬拒 ~/.dsh）。' },
            { name: 'port', type: 'string', description: `覆盖 horosa-skill 回环端口（默认 ${HOROSA_PORT}）。` },
            { name: 'json', type: 'boolean', description: '可选兼容标志；所有命令默认且恒输出单个 JSON 对象。' },
            { name: 'ephemeral', type: 'boolean', description: '预留给按需底座命令：用完即退出（不适用于 horosa start）。' },
            { name: 'help', type: 'boolean', description: '显示命令列表或帮助信息。' },
          ],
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
