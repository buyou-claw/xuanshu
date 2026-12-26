/**
 * `xuanshu pu` 子命令集：list / get（纯只读）与 create / update / delete（两段式确认）。
 *
 * 纪律（ADR-0005 / ADR-0019）：
 *   - 绝不启动 `horosa-skill`；
 *   - 严守 `_base` 只读保护与路径越界拦截；
 *   - `--content-file` 与 `--mount` 统一经 `assertAgentSafePath` / `assertAgentSafeMountId` 守卫。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createPuStore, puSlug } from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import {
  consumeConfirmation,
  guardCommandMountFlag,
  guardSafePath,
  issueConfirmation,
  readConfirmFlag,
  resolveContextPaths,
} from './guards.mjs'

function requireNonBlankString(value, flagName) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `缺少有效参数 --${flagName}。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return value.trim()
}

function assertNotBaseToken(value, message) {
  if (String(value ?? '').trim().toLowerCase() === '_base') {
    throw new CliError({
      code: 'POLICY_BLOCKED',
      message: message || '底座谱 _base 只读，不能创建、修改或删除。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
}

function parseLevelFlag(raw, fallback = 'optional') {
  if (raw === undefined) return fallback
  const val = String(raw).trim()
  if (val !== 'base' && val !== 'optional') {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --level 仅支持 base 或 optional。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return val
}

function parseTagsFlag(raw) {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --tags 需为逗号分隔的字符串（如 --tags 工作,规划）。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (!raw.trim()) return []
  return [...new Set(raw.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 30)
}

function resolveBodyFromFlags(flags, { dataDir, env }) {
  const hasContent = flags.content !== undefined
  const hasFile = flags['content-file'] !== undefined
  if (hasContent && hasFile) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --content 与 --content-file 不能同时传入。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (hasContent) {
    if (typeof flags.content !== 'string') {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --content 缺少文本内容。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    return flags.content.trim()
  }
  if (hasFile) {
    const fileFlag = requireNonBlankString(flags['content-file'], 'content-file')
    const safePath = guardSafePath(fileFlag, { dataDir, env })
    if (!existsSync(safePath)) {
      throw new CliError({
        code: 'NOT_FOUND',
        message: `找不到内容文件：${fileFlag}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    const st = statSync(safePath)
    if (!st.isFile()) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --content-file 必须指向普通文件。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    return readFileSync(safePath, 'utf8').trim()
  }
  return undefined
}

function readPuSafe(puStore, rawSlug) {
  try {
    return puStore.read(rawSlug)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new CliError({
      code: 'INVALID_ARGS',
      message: msg,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
}

function deriveSlugFromName(name) {
  assertNotBaseToken(name)
  try {
    return puSlug(name)
  } catch (error) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: error instanceof Error ? error.message : String(error),
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
}

function formatSnippet(text, prefix, maxLines = 12) {
  const lines = String(text ?? '').split(/\r?\n/).slice(0, maxLines)
  return lines.map((line) => `${prefix}${line}`).join('\n')
}

function buildUpdateDiff(before, after) {
  const lines = []
  if (before.title !== after.title) lines.push(`- name: ${before.title}`, `+ name: ${after.title}`)
  if (before.level !== after.level) lines.push(`- level: ${before.level}`, `+ level: ${after.level}`)
  if (JSON.stringify(before.tags ?? []) !== JSON.stringify(after.tags ?? [])) {
    lines.push(`- tags: ${JSON.stringify(before.tags ?? [])}`, `+ tags: ${JSON.stringify(after.tags ?? [])}`)
  }
  if (before.body !== after.body) {
    lines.push(formatSnippet(before.body, '- ', 6), formatSnippet(after.body, '+ ', 6))
  }
  if (before.description !== after.description) {
    lines.push(`- description: ${before.description}`, `+ description: ${after.description}`)
  }
  if (before.summary !== after.summary) {
    lines.push(`- summary: ${before.summary}`, `+ summary: ${after.summary}`)
  }
  return lines.length > 0 ? lines.join('\n') : '（无字段变化）'
}

export function createPuCommands() {
  return [
    {
      name: 'pu.list',
      path: ['pu', 'list'],
      summary: '只读列出已维护的谱（不建库、不拉起 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'level', type: 'string', description: '按级别筛选：all / base / optional。' },
        { name: 'query', type: 'string', description: '按关键字过滤标题或正文。' },
      ],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const level = typeof ctx.flags.level === 'string' ? ctx.flags.level.trim() : undefined
        const query = typeof ctx.flags.query === 'string' ? ctx.flags.query.trim() : undefined
        const items = createPuStore(dataDir).list({ level, query })
        return createOkEnvelope({
          command: 'pu.list',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: {
            count: items.length,
            items: items.map(({ body: _body, rawSource: _raw, ...meta }) => meta),
          },
          facts: [`共找到 ${items.length} 份谱（只读，未启动 horosa-skill）。`],
          evidence: [{ source: 'pu-store', value: { count: items.length, level: level || 'all' } }],
        })
      },
    },
    {
      name: 'pu.get',
      path: ['pu', 'get'],
      summary: '只读读取指定 slug 的谱正文与元信息（允许只读查看 _base）。',
      tier: 1,
      requiresHorosa: false,
      flags: [{ name: 'slug', type: 'string', description: '谱标识 slug。' }],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const slug = requireNonBlankString(ctx.flags.slug, 'slug')
        const pu = readPuSafe(createPuStore(dataDir), slug)
        if (!pu) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到谱：${slug}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        return createOkEnvelope({
          command: 'pu.get',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { pu },
          facts: [`已读取谱「${pu.title}」（slug=${pu.slug}，${pu.charCount} 字，${pu.readonly ? '只读底座' : pu.level}）。`],
          evidence: [{ source: 'pu-store', value: { slug: pu.slug, updatedAt: pu.updatedAt } }],
        })
      },
    },
    {
      name: 'pu.create',
      path: ['pu', 'create'],
      summary: '新建谱（两段式确认：无 --confirm 仅返回预览与凭证，零落盘）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'name', type: 'string', description: '谱名称（禁止使用 _base）。' },
        { name: 'content', type: 'string', description: 'Markdown 正文（与 --content-file 互斥）。' },
        { name: 'content-file', type: 'string', description: 'Markdown 正文文件路径（硬拒藏库/凭据/~/.dsh）。' },
        { name: 'tags', type: 'string', description: '逗号分隔的签列表。' },
        { name: 'level', type: 'string', description: 'base 或 optional（默认 optional）。' },
        { name: 'description', type: 'string', description: '概览描述。' },
        { name: 'summary', type: 'string', description: '摘要。' },
        { name: 'confirm', type: 'string', description: '一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const name = requireNonBlankString(ctx.flags.name, 'name')
        const slug = deriveSlugFromName(name)
        const level = parseLevelFlag(ctx.flags.level, 'optional')
        const tags = parseTagsFlag(ctx.flags.tags) ?? []
        const rawBody = resolveBodyFromFlags(ctx.flags, { dataDir, env: ctx.env })
        const description = typeof ctx.flags.description === 'string' && ctx.flags.description.trim()
          ? ctx.flags.description.trim()
          : name
        const body = rawBody || `# ${name}\n\n${description}`
        const summary = typeof ctx.flags.summary === 'string' && ctx.flags.summary.trim()
          ? ctx.flags.summary.trim()
          : description.slice(0, 120)

        const puStore = createPuStore(dataDir)
        if (readPuSafe(puStore, slug)) {
          throw new CliError({
            code: 'ALREADY_EXISTS',
            message: `谱「${slug}」已存在，请改用 pu update。`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const payload = { slug, title: name, level, description, summary, body, tags }
        const preview = {
          op: 'create',
          slug,
          title: name,
          level,
          tags,
          charCount: body.length,
          diff: formatSnippet(body, '+ ', 12),
        }

        const confirmToken = readConfirmFlag(ctx.flags)
        if (!confirmToken) {
          const confirmation = issueConfirmation({
            dbPath,
            action: 'pu.create',
            targetId: slug,
            payload,
            preview,
          })
          return createOkEnvelope({
            command: 'pu.create',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { applied: false, slug, preview },
            facts: [
              `待确认新建谱「${name}」（slug=${slug}，${body.length} 字），本次未写入任何文件。`,
              '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
            ],
            confirmation,
          })
        }

        consumeConfirmation({
          dbPath,
          token: confirmToken,
          action: 'pu.create',
          targetId: slug,
          payload,
        })
        const saved = puStore.save(payload, { confirmed: true, source: 'manual' })
        return createOkEnvelope({
          command: 'pu.create',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { applied: true, pu: saved },
          facts: [`已新建谱「${saved.title}」（slug=${saved.slug}）。`],
          evidence: [{ source: 'pu-store', value: { slug: saved.slug, updatedAt: saved.updatedAt } }],
        })
      },
    },
    {
      name: 'pu.update',
      path: ['pu', 'update'],
      summary: '修改已有谱（两段式确认：无 --confirm 仅返回预览 diff 与凭证，零落盘）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'slug', type: 'string', description: '待修改的谱 slug（禁止 _base）。' },
        { name: 'name', type: 'string', description: '新的谱名称。' },
        { name: 'content', type: 'string', description: '新的 Markdown 正文。' },
        { name: 'content-file', type: 'string', description: '新的 Markdown 文件路径（硬拒藏库/凭据/~/.dsh）。' },
        { name: 'tags', type: 'string', description: '新的逗号分隔签列表。' },
        { name: 'level', type: 'string', description: 'base 或 optional。' },
        { name: 'description', type: 'string', description: '新的概览描述。' },
        { name: 'summary', type: 'string', description: '新的摘要。' },
        { name: 'confirm', type: 'string', description: '一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const slug = requireNonBlankString(ctx.flags.slug, 'slug')
        assertNotBaseToken(slug)

        const puStore = createPuStore(dataDir)
        const existing = readPuSafe(puStore, slug)
        if (!existing) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到谱：${slug}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const nextBody = resolveBodyFromFlags(ctx.flags, { dataDir, env: ctx.env })
        const nextTitle = ctx.flags.name !== undefined ? requireNonBlankString(ctx.flags.name, 'name') : existing.title
        const nextLevel = parseLevelFlag(ctx.flags.level, existing.level)
        const parsedTags = parseTagsFlag(ctx.flags.tags)
        const nextTags = parsedTags !== undefined ? parsedTags : (existing.tags ?? [])
        const nextDescription = ctx.flags.description !== undefined
          ? String(ctx.flags.description).trim() || nextTitle
          : existing.description
        const nextSummary = ctx.flags.summary !== undefined
          ? String(ctx.flags.summary).trim() || nextDescription.slice(0, 120)
          : existing.summary
        const effectiveBody = nextBody !== undefined ? (nextBody || `# ${nextTitle}\n\n${nextDescription}`) : existing.body

        const nothingSupplied =
          ctx.flags.name === undefined &&
          ctx.flags.content === undefined &&
          ctx.flags['content-file'] === undefined &&
          ctx.flags.tags === undefined &&
          ctx.flags.level === undefined &&
          ctx.flags.description === undefined &&
          ctx.flags.summary === undefined
        if (nothingSupplied) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '请至少指定一个待修改字段（--name / --content / --content-file / --tags / --level / --description / --summary）。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const payload = {
          slug: existing.slug,
          title: nextTitle,
          level: nextLevel,
          description: nextDescription,
          summary: nextSummary,
          body: effectiveBody,
          tags: nextTags,
        }
        const preview = {
          op: 'update',
          slug: existing.slug,
          title: nextTitle,
          level: nextLevel,
          tags: nextTags,
          beforeCharCount: existing.body.length,
          afterCharCount: effectiveBody.length,
          diff: buildUpdateDiff(existing, payload),
        }

        const confirmToken = readConfirmFlag(ctx.flags)
        if (!confirmToken) {
          const confirmation = issueConfirmation({
            dbPath,
            action: 'pu.update',
            targetId: existing.slug,
            payload,
            preview,
          })
          return createOkEnvelope({
            command: 'pu.update',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { applied: false, slug: existing.slug, preview },
            facts: [
              `待确认修改谱「${existing.title}」（slug=${existing.slug}），本次未写入任何文件。`,
              '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
            ],
            confirmation,
          })
        }

        consumeConfirmation({
          dbPath,
          token: confirmToken,
          action: 'pu.update',
          targetId: existing.slug,
          payload,
        })
        const saved = puStore.save(payload, { confirmed: true })
        return createOkEnvelope({
          command: 'pu.update',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { applied: true, pu: saved },
          facts: [`已更新谱「${saved.title}」（slug=${saved.slug}）。`],
          evidence: [{ source: 'pu-store', value: { slug: saved.slug, updatedAt: saved.updatedAt } }],
        })
      },
    },
    {
      name: 'pu.delete',
      path: ['pu', 'delete'],
      summary: '删除已有谱（两段式确认：无 --confirm 仅返回预览与凭证，零删除）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'slug', type: 'string', description: '待删除的谱 slug（禁止 _base）。' },
        { name: 'confirm', type: 'string', description: '一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const slug = requireNonBlankString(ctx.flags.slug, 'slug')
        assertNotBaseToken(slug)

        const puStore = createPuStore(dataDir)
        const existing = readPuSafe(puStore, slug)
        if (!existing) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到谱：${slug}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const payload = {
          slug: existing.slug,
          title: existing.title,
          updatedAt: existing.updatedAt,
          charCount: existing.charCount,
        }
        const preview = {
          op: 'delete',
          slug: existing.slug,
          title: existing.title,
          level: existing.level,
          charCount: existing.charCount,
          diff: `- 删除谱「${existing.title}」（slug=${existing.slug}，${existing.charCount} 字）`,
        }

        const confirmToken = readConfirmFlag(ctx.flags)
        if (!confirmToken) {
          const confirmation = issueConfirmation({
            dbPath,
            action: 'pu.delete',
            targetId: existing.slug,
            payload,
            preview,
          })
          return createOkEnvelope({
            command: 'pu.delete',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { applied: false, slug: existing.slug, preview },
            facts: [
              `待确认删除谱「${existing.title}」（slug=${existing.slug}），本次未删除。`,
              '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
            ],
            confirmation,
          })
        }

        consumeConfirmation({
          dbPath,
          token: confirmToken,
          action: 'pu.delete',
          targetId: existing.slug,
          payload,
        })
        puStore.remove(existing.slug)
        return createOkEnvelope({
          command: 'pu.delete',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { applied: true, removed: true, slug: existing.slug },
          facts: [`已删除谱「${existing.title}」（slug=${existing.slug}）。`],
          evidence: [{ source: 'pu-store', value: { slug: existing.slug, removed: true } }],
        })
      },
    },
  ]
}
