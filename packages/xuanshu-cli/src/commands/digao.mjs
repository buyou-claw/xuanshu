/**
 * `xuanshu digao get` 命令：纯只读读取派生底稿（不建库、不拉起 horosa-skill）。
 */
import { readDigao } from '@xuanshu/core'
import { createOkEnvelope } from '../envelope.mjs'
import { guardCommandMountFlag, resolveContextPaths } from './guards.mjs'

export function createDigaoCommands() {
  return [
    {
      name: 'digao.get',
      path: ['digao', 'get'],
      summary: '纯只读读取纯派生底稿（不建库、不拉起 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const digao = readDigao(dataDir)
        const segmentCount = Array.isArray(digao.segments) ? digao.segments.length : 0
        return createOkEnvelope({
          command: 'digao.get',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: digao,
          facts: [
            digao.updatedAt
              ? `已读取纯派生底稿（更新于 ${digao.updatedAt}，共 ${segmentCount} 段，aiUsed=${Boolean(digao.aiUsed)}）。`
              : '尚未生成底稿，当前返回空骨架（只读，未启动 horosa-skill）。',
          ],
          evidence: [{ source: 'digao-store', value: { updatedAt: digao.updatedAt, segmentCount } }],
        })
      },
    },
  ]
}
