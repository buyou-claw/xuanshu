/**
 * `xuanshu consult` 子命令集（默认零内部 LLM：确定性上下文包、落库/检索、沉淀确认与显式多 AI 合参）。
 *
 * 纪律（ADR-0003 / ADR-0005 / ADR-0019 / Spec #113 T06）：
 *   - 默认路径零内部 LLM 调用，不启动 horosa-skill；
 *   - 主视角默认锚定 `'self'`：显式 `--profile <id>` 仅当次生效且绝不改写 activeId / snapshot.json；
 *   - 随记严格按目标 `profileId` 隔离并受预算上限约束；
 *   - 所有挂载项硬拒藏库（cang-* / 藏库路径）、凭据、~/.dsh 与未登记挂载项。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_SUIJI_BUDGET,
  PROFILE_ID_RE,
  appendMessage,
  assertAgentSafeMountId,
  buildLlmHistory,
  buildTurnContext,
  commitSediment,
  computePayloadHash,
  consumeConfirmToken,
  createCangStore,
  createPuStore,
  createRecipeStore,
  createSedimentDraft,
  createSession,
  formatLocalDate,
  getDefaultProviderWithSecret,
  getSessionDetail,
  isProviderReady,
  issueConfirmToken,
  listAvailableMounts,
  listProviders,
  listSessions,
  listSuijiEntries,
  openXuanshuDb,
  planSediment,
  readBaziProfile,
  runBestOfRound,
  runHorosaHecan,
  updateSessionSelections,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import { guardCommandMountFlag, guardSafePath, readConfirmFlag, resolveContextPaths, rethrowAsCliError } from './guards.mjs'
import { readLoopbackTokenForScrub, scrubTokenDeep, withHorosaLease } from './horosa.mjs'

const DEFAULT_SUIJI_DAYS = 7
const DEFAULT_SUIJI_LIMIT = 50
const MAX_SUIJI_DAYS = 365

function parseCsvFlag(raw, flagName) {
  if (raw === undefined) return []
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 缺少有效取值。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const items = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))]
  if (items.length === 0) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 至少需要一个有效项。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return items
}

function parseBooleanFlag(raw, flagName) {
  if (raw === undefined) return false
  if (raw === true || raw === 'true') return true
  if (raw === false || raw === 'false') return false
  throw new CliError({
    code: 'INVALID_ARGS',
    message: `布尔参数 --${flagName} 仅支持 true/false 或不带值。`,
    exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
  })
}

function parseProfileId(raw) {
  if (raw === undefined) return 'self'
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --profile 缺少有效取值。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const id = raw.trim()
  if (!PROFILE_ID_RE.test(id)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `无效的命盘档案标识：${id}（仅支持字母、数字、下划线或短横线，最长 48 位）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return id
}

function parseSuijiDays(flags) {
  const hasDays = flags?.['suiji-days'] !== undefined
  const includeSuiji = parseBooleanFlag(flags?.['include-suiji'], 'include-suiji')
  if (!hasDays) return includeSuiji ? DEFAULT_SUIJI_DAYS : null
  const s = String(flags['suiji-days']).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法参数 --suiji-days：${String(flags['suiji-days'])}（应为 1～${MAX_SUIJI_DAYS} 整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const days = Number(s)
  if (!Number.isInteger(days) || days < 1 || days > MAX_SUIJI_DAYS) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --suiji-days 超出范围：${days}（应为 1～${MAX_SUIJI_DAYS}）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return days
}

function computeFromDate(days) {
  const d = new Date()
  d.setDate(d.getDate() - (days - 1))
  return formatLocalDate(d)
}

function validateAndResolveMounts(mountIds, { db, recipeStore, cangStore, dataDir, env }) {
  if (mountIds.length === 0) return []
  const available = listAvailableMounts({ db, recipeStore, cangStore })
  const availableById = new Map(available.map((item) => [item.id, item]))
  const accepted = []
  for (const rawId of mountIds) {
    try {
      assertAgentSafeMountId(rawId)
    } catch (error) {
      rethrowAsCliError(error)
    }
    if (/[\\/:]|^(?:~|\.|file:\/\/)/i.test(rawId)) {
      guardSafePath(rawId, { dataDir, env })
      throw new CliError({
        code: 'POLICY_BLOCKED',
        message: `未登记的挂载路径被拒绝：${rawId}（仅允许已登记的工作区或已导出配方挂载 ID）。`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        recoveryHint: '请先在玄枢中登记工作区或导出配方后，使用对应的 mnt-proj-* / mnt-recipe-* ID。',
      })
    }
    const found = availableById.get(rawId)
    if (!found) {
      throw new CliError({
        code: 'POLICY_BLOCKED',
        message: `未登记或不可用的挂载项被拒绝：${rawId}。`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        recoveryHint: '仅允许挂载已登记且未命中藏库隔离的工作区/配方 ID。',
      })
    }
    if (cangStore.isBlockedForAi(found.path)) {
      throw new CliError({
        code: 'POLICY_BLOCKED',
        message: `挂载项「${rawId}」命中藏库隔离边界（ADR-0003），已拦截。`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    guardSafePath(found.path, { dataDir, env })
    accepted.push(found.id)
  }
  return accepted
}

function validateCheckedPus(puSlugs, puStore) {
  const checked = []
  for (const slug of puSlugs) {
    let pu
    try {
      pu = puStore.read(slug)
    } catch (error) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: error instanceof Error ? error.message : String(error),
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    if (!pu) {
      throw new CliError({
        code: 'NOT_FOUND',
        message: `未找到谱：${slug}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    if (pu.readonly) {
      throw new CliError({
        code: 'POLICY_BLOCKED',
        message: '底座谱 _base 已默认随命盘装配，无需在 --pu 中重复勾选。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    checked.push(pu.slug)
  }
  return checked
}

function requireNonBlankFlag(flags, name) {
  if (typeof flags?.[name] !== 'string' || !flags[name].trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `缺少有效参数 --${name}。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return flags[name].trim()
}

function parsePositiveIntFlag(raw, flagName, { fallback, max }) {
  if (raw === undefined || raw === null) return fallback
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法参数 --${flagName}：${String(raw)}（应为 1～${max} 整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const n = Number(s)
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 超出范围：${n}（应为 1～${max}）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return n
}

function parseNonNegativeIntFlag(raw, flagName) {
  if (raw === undefined || raw === null) return null
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法参数 --${flagName}：${String(raw)}（应为非负整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return Number(s)
}

function parseToolCallsFlag(raw) {
  if (raw === undefined) return null
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --tool-calls 需为合法 JSON 数组或对象。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  let parsed
  try {
    parsed = JSON.parse(raw.trim())
  } catch {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --tool-calls 不是合法 JSON。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (!parsed || (typeof parsed !== 'object')) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --tool-calls 必须是 JSON 数组或信封对象。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return parsed
}

function openConsultReadOnly(dbPath) {
  if (!existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    const hasTable = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'").get(),
    )
    if (!hasTable) {
      db.close()
      return null
    }
    return db
  } catch (error) {
    try { db?.close() } catch { /* ignore */ }
    throw error
  }
}

function resolveSedimentAddition(flags, session, { dataDir, env }) {
  const hasSummary = flags?.summary !== undefined
  const hasBullets = flags?.bullets !== undefined
  const hasFile = flags?.['content-file'] !== undefined
  const modes = [hasSummary, hasBullets, hasFile].filter(Boolean).length
  if (modes > 1) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --summary / --bullets / --content-file 不能同时传入。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const header = `## 问事沉淀（${today} · ${session.title}）`

  if (hasSummary) {
    const summary = requireNonBlankFlag(flags, 'summary')
    return summary.startsWith('## ') ? summary : `${header}\n\n${summary}`
  }
  if (hasBullets) {
    if (typeof flags.bullets !== 'string' || !flags.bullets.trim()) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --bullets 必须是 JSON 字符串数组。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    let parsed
    try {
      parsed = JSON.parse(flags.bullets.trim())
    } catch {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --bullets 不是合法 JSON 数组。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((x) => typeof x !== 'string' || !x.trim())) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --bullets 必须是非空字符串数组。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    return `${header}\n\n${parsed.map((item) => `- ${item.trim()}`).join('\n')}`
  }
  if (hasFile) {
    const fileFlag = requireNonBlankFlag(flags, 'content-file')
    const safePath = guardSafePath(fileFlag, { dataDir, env })
    if (!existsSync(safePath)) {
      throw new CliError({
        code: 'NOT_FOUND',
        message: `找不到沉淀草稿文件：${fileFlag}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    if (!statSync(safePath).isFile()) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --content-file 必须指向普通文件。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    const content = readFileSync(safePath, 'utf8').trim()
    if (!content) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '沉淀草稿文件内容为空。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    return content.startsWith('## ') ? content : `${header}\n\n${content}`
  }

  const cleanHistory = buildLlmHistory(session, 8)
  const transcript = cleanHistory
    .map((m) => `${m.role === 'user' ? '用户' : '玄枢'}：${m.content.slice(0, 600)}`)
    .join('\n')
  const excerpt = cleanHistory.filter((m) => m.role === 'assistant').pop()?.content.slice(0, 260) || transcript.slice(0, 260)
  return `${header}\n\n${excerpt || '（本次会话暂无可摘录正文）'}`
}

export function createConsultCommands() {
  return [
    {
      name: 'consult.start',
      path: ['consult', 'start'],
      summary: '确定性装配问事上下文包并创建 SQLite 会话（默认零内部 LLM、不拉起 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'title', type: 'string', description: '会话标题（默认取 --query 摘要或「新问事」）。' },
        { name: 'pu', type: 'string', description: '逗号分隔的待加载谱 slug 列表。' },
        { name: 'mount', type: 'string', description: '逗号分隔的已登记挂载 ID（硬拒藏库/未登记挂载）。' },
        { name: 'profile', type: 'string', description: '当次目标命盘档案 ID（默认 self；查完自动回到 self）。' },
        { name: 'suiji-days', type: 'string', description: `纳入近 N 天且仅属目标档案的随记（1～${MAX_SUIJI_DAYS}）。` },
        { name: 'include-suiji', type: 'boolean', description: `纳入近 ${DEFAULT_SUIJI_DAYS} 天且仅属目标档案的随记。` },
        { name: 'query', type: 'string', description: '可选首轮问题文本（原样放入上下文包，不触发内部 LLM）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        const targetId = parseProfileId(ctx.flags?.profile)
        const perspective = { id: 'self', autoReset: true, targetId }
        const requestedPus = parseCsvFlag(ctx.flags?.pu, 'pu')
        const requestedMounts = parseCsvFlag(ctx.flags?.mount, 'mount')
        const suijiDays = parseSuijiDays(ctx.flags)
        const query = typeof ctx.flags?.query === 'string' ? ctx.flags.query.trim() : ''
        const rawTitle = typeof ctx.flags?.title === 'string' ? ctx.flags.title.trim() : ''
        const title = rawTitle || (query ? (query.length > 22 ? `${query.slice(0, 22)}…` : query) : '新问事')

        // 先做非 DB 敏感挂载/路径拦截，确保被拒请求不产生脏会话
        for (const m of requestedMounts) {
          try {
            assertAgentSafeMountId(m)
          } catch (error) {
            rethrowAsCliError(error)
          }
          if (/[\\/:]|^(?:~|\.|file:\/\/)/i.test(m)) {
            guardSafePath(m, { dataDir, env: ctx.env })
          }
        }

        // 显式指定他人档案时必须存在且可读
        if (targetId !== 'self') {
          const profileRead = readBaziProfile(dataDir, targetId)
          if (profileRead.state === 'empty') {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到命盘档案：${targetId}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
              perspective,
            })
          }
          if (profileRead.state === 'error') {
            throw new CliError({
              code: 'PROFILE_CORRUPTED',
              message: profileRead.reason || `命盘档案「${targetId}」读取失败。`,
              exitCode: EXIT_CODES.RUNTIME_ERROR,
              perspective,
            })
          }
        }

        const puStore = createPuStore(dataDir)
        const checkedPus = validateCheckedPus(requestedPus, puStore)
        const recipeStore = createRecipeStore(dataDir)
        const cangStore = createCangStore(dataDir)

        const handle = openXuanshuDb({ dbPath })
        try {
          const mountedIds = validateAndResolveMounts(requestedMounts, {
            db: handle.db,
            recipeStore,
            cangStore,
            dataDir,
            env: ctx.env,
          })

          const fromDate = suijiDays !== null ? computeFromDate(suijiDays) : null
          const suijiEntries = fromDate
            ? listSuijiEntries(handle.db, {
                profileId: targetId,
                fromDate,
                includeDeleted: false,
                limit: DEFAULT_SUIJI_LIMIT,
              })
            : []

          const built = buildTurnContext({
            db: handle.db,
            dataDir,
            puStore,
            recipeStore,
            cangStore,
            checkedPus,
            mountedIds,
            includeMounts: mountedIds.length > 0,
            profileId: targetId,
            suijiEntries,
            suijiBudgetChars: DEFAULT_SUIJI_BUDGET,
          })

          const session = createSession(handle.db, { title, checkedPus, mountedIds })
          const contextPackage = {
            systemPrompt: built.systemPrompt,
            snapshot: built.snapshot,
            suiji: {
              ...built.suiji,
              windowDays: suijiDays,
              fromDate,
            },
            query: query || null,
          }

          const facts = [
            `已创建问事会话「${session.title}」（sessionId=${session.id}，零内部 LLM 调用）。`,
            `上下文装配：命盘=${built.snapshot.baseplateIncluded ? `已加载（${targetId}）` : '未建档'}，底稿=${built.snapshot.digaoIncluded ? '已加载' : '无'}，谱=${built.snapshot.puTitles.length} 份，挂载=${built.snapshot.mounts.length} 项，随记=${built.suiji.count} 条（仅限 ${targetId}）。`,
            targetId !== 'self' ? '本次定向加载已完成，主视角仍锚定 self。' : '未启动 horosa-skill，未读取任何藏库路径。',
          ]

          return createOkEnvelope({
            command: 'consult.start',
            mode: 'deterministic',
            perspective,
            responseStyle: 'four-part',
            data: {
              sessionId: session.id,
              session: {
                id: session.id,
                title: session.title,
                checkedPus: session.checkedPus,
                mountedIds: session.mountedIds,
                createdAt: session.updatedAt,
              },
              contextPackage,
            },
            facts,
            evidence: [
              {
                source: 'consult-context',
                value: {
                  sessionId: session.id,
                  profileId: targetId,
                  baseplateIncluded: built.snapshot.baseplateIncluded,
                  digaoIncluded: built.snapshot.digaoIncluded,
                  puCount: built.snapshot.puTitles.length,
                  mountCount: built.snapshot.mounts.length,
                  suijiCount: built.suiji.count,
                  suijiTruncated: built.suiji.truncated,
                },
              },
            ],
          })
        } finally {
          handle.close()
        }
      },
    },
    {
      name: 'consult.log',
      path: ['consult', 'log'],
      summary: '记录问事问答与工具依据卡到 SQLite messages（自动触发 FTS5 索引，零内部 LLM）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'session', type: 'string', description: '目标问事会话 ID。' },
        { name: 'user', type: 'string', description: '用户提问正文。' },
        { name: 'assistant', type: 'string', description: 'BOT 答复正文。' },
        { name: 'tool-calls', type: 'string', description: '可选工具依据卡 JSON 数组（或 xuanshu-turn-tools 信封对象）。' },
        { name: 'context-chars', type: 'string', description: '可选上下文字符数记录（非负整数）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const sessionId = requireNonBlankFlag(ctx.flags, 'session')
        const userText = typeof ctx.flags?.user === 'string' && ctx.flags.user.trim()
          ? ctx.flags.user.trim()
          : null
        const assistantText = typeof ctx.flags?.assistant === 'string' && ctx.flags.assistant.trim()
          ? ctx.flags.assistant.trim()
          : null
        if (!userText && !assistantText) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '请至少提供 --user 或 --assistant 之一。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        const toolCalls = parseToolCallsFlag(ctx.flags?.['tool-calls'])
        if (toolCalls && !assistantText) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '传入 --tool-calls 时必须同时提供 --assistant 以便将依据卡挂在答复回合上。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        const contextChars = parseNonNegativeIntFlag(ctx.flags?.['context-chars'], 'context-chars')

        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到问事会话：${sessionId}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        const handle = openXuanshuDb({ dbPath })
        try {
          const existing = handle.db.prepare('SELECT id, title FROM sessions WHERE id = ?').get(sessionId)
          if (!existing) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到问事会话：${sessionId}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          if (userText && (!existing.title || existing.title === '新问事')) {
            const nextTitle = userText.length > 22 ? `${userText.slice(0, 22)}…` : userText
            updateSessionSelections(handle.db, sessionId, { title: nextTitle })
          }

          let userMessageId = null
          let assistantMessageId = null
          const messageIds = []
          if (userText) {
            userMessageId = appendMessage(handle.db, {
              sessionId,
              role: 'user',
              content: userText,
            })
            messageIds.push(userMessageId)
          }
          if (assistantText) {
            assistantMessageId = appendMessage(handle.db, {
              sessionId,
              role: 'assistant',
              content: assistantText,
              ...(toolCalls ? { toolCalls } : {}),
            })
            messageIds.push(assistantMessageId)
          }

          const toolCallCount = Array.isArray(toolCalls)
            ? toolCalls.length
            : (Array.isArray(toolCalls?.toolCalls) ? toolCalls.toolCalls.length : 0)
          const facts = [
            `已记录 ${messageIds.length} 条问事消息至会话 ${sessionId}（FTS5 自动同步，零内部 LLM 调用）。`,
            ...(toolCallCount > 0 ? [`已附带 ${toolCallCount} 张工具依据卡。`] : []),
            ...(contextChars !== null ? [`记录上下文长度：${contextChars} 字。`] : []),
          ]
          return createOkEnvelope({
            command: 'consult.log',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: {
              sessionId,
              messageIds,
              userMessageId,
              assistantMessageId,
              toolCallCount,
              contextChars,
            },
            facts,
            evidence: [
              { source: 'consult-ledger', value: { sessionId, messageIds, toolCallCount, contextChars } },
            ],
          })
        } finally {
          handle.close()
        }
      },
    },
    {
      name: 'consult.list',
      path: ['consult', 'list'],
      summary: '纯只读列出或通过 FTS5 检索问事会话（绝不建库、不启动 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'query', type: 'string', description: '可选检索关键词（支持 FTS5 与中文子串）。' },
        { name: 'limit', type: 'string', description: '返回上限（1～200，默认 50）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const query = typeof ctx.flags?.query === 'string' ? ctx.flags.query.trim() : ''
        const limit = parsePositiveIntFlag(ctx.flags?.limit, 'limit', { fallback: 50, max: 200 })

        const db = openConsultReadOnly(dbPath)
        if (!db) {
          return createOkEnvelope({
            command: 'consult.list',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { initialized: false, query, count: 0, items: [] },
            facts: ['SQLite 问事表尚未初始化，当前返回 0 条（只读未建库）。'],
            evidence: [{ source: 'consult-ledger', value: { initialized: false, query, count: 0 } }],
          })
        }
        try {
          const all = listSessions(db, query)
          const items = all.slice(0, limit)
          return createOkEnvelope({
            command: 'consult.list',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { initialized: true, query, total: all.length, count: items.length, items },
            facts: [
              query
                ? `按「${query}」检索到 ${items.length} 条问事会话（共 ${all.length} 条匹配）。`
                : `共列出 ${items.length} 条问事会话（共 ${all.length} 条）。`,
            ],
            evidence: [{ source: 'consult-ledger', value: { initialized: true, query, count: items.length, total: all.length } }],
          })
        } finally {
          try { db.close() } catch { /* ignore */ }
        }
      },
    },
    {
      name: 'consult.get',
      path: ['consult', 'get'],
      summary: '纯只读回读单个问事会话详情、消息正文与工具依据卡（绝不建库）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'session', type: 'string', description: '问事会话 ID。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const sessionId = requireNonBlankFlag(ctx.flags, 'session')
        const db = openConsultReadOnly(dbPath)
        if (!db) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到问事会话：${sessionId}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        try {
          const session = getSessionDetail(db, sessionId)
          if (!session) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到问事会话：${sessionId}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          const evidenceCards = session.messages.flatMap((m) => Array.isArray(m.toolCalls) ? m.toolCalls : [])
          return createOkEnvelope({
            command: 'consult.get',
            mode: 'deterministic',
            responseStyle: 'four-part',
            data: { session },
            facts: [
              `已读取问事会话「${session.title}」（sessionId=${session.id}，共 ${session.messages.length} 条消息，依据卡 ${evidenceCards.length} 张）。`,
            ],
            evidence: [
              { source: 'consult-ledger', value: { sessionId: session.id, messageCount: session.messages.length, evidenceCount: evidenceCards.length } },
              ...evidenceCards,
            ],
          })
        } finally {
          try { db.close() } catch { /* ignore */ }
        }
      },
    },
    {
      name: 'consult.sediment-plan',
      path: ['consult', 'sediment-plan'],
      summary: '生成沉淀草稿与 diff 预览并签发一次性确认凭证（默认零内部 LLM，可选 --with-ai）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'session', type: 'string', description: '来源问事会话 ID。' },
        { name: 'target', type: 'string', description: '目标可写谱 slug（硬拒 _base）。' },
        { name: 'summary', type: 'string', description: 'BOT 提炼的沉淀摘要正文（零 LLM）。' },
        { name: 'bullets', type: 'string', description: 'BOT 提炼的 JSON 字符串数组要点（零 LLM）。' },
        { name: 'content-file', type: 'string', description: '沉淀草稿 Markdown 文件路径（硬拒藏库/凭据/~/.dsh）。' },
        { name: 'with-ai', type: 'boolean', description: '显式启用玄枢内部已配模型起草（默认关闭）。' },
      ],
      async run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const sessionId = requireNonBlankFlag(ctx.flags, 'session')
        const targetSlug = requireNonBlankFlag(ctx.flags, 'target')
        if (targetSlug.toLowerCase() === '_base') {
          throw new CliError({
            code: 'POLICY_BLOCKED',
            message: '底座谱 _base 只读，禁止沉淀写入。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        const withAi = parseBooleanFlag(ctx.flags?.['with-ai'], 'with-ai')
        const hasManualInput =
          ctx.flags?.summary !== undefined ||
          ctx.flags?.bullets !== undefined ||
          ctx.flags?.['content-file'] !== undefined
        if (withAi && hasManualInput) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '启用 --with-ai 时请勿同时传入 --summary / --bullets / --content-file。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        // 在打开 DB 前先拦截敏感 --content-file
        if (ctx.flags?.['content-file'] !== undefined) {
          const rawFile = requireNonBlankFlag(ctx.flags, 'content-file')
          guardSafePath(rawFile, { dataDir, env: ctx.env })
        }

        const puStore = createPuStore(dataDir)
        let targetPu
        try {
          targetPu = puStore.read(targetSlug)
        } catch (error) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: error instanceof Error ? error.message : String(error),
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        if (!targetPu) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到目标谱：${targetSlug}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        if (targetPu.readonly) {
          throw new CliError({
            code: 'POLICY_BLOCKED',
            message: '底座谱 _base 只读，禁止沉淀写入。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到问事会话：${sessionId}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const handle = openXuanshuDb({ dbPath })
        try {
          const session = getSessionDetail(handle.db, sessionId)
          if (!session) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到问事会话：${sessionId}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }

          let draft
          if (withAi) {
            const provider = getDefaultProviderWithSecret(handle.db, dataDir)
            if (!provider) {
              throw new CliError({
                code: 'NO_PROVIDER_CONFIGURED',
                message: '未配置可用的内部 AI 模型，无法使用 --with-ai 起草沉淀。',
                exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
                recoveryHint: '请先配置并启用可用模型，或去掉 --with-ai 改用默认零 LLM 沉淀预览（支持 --summary / --bullets / --content-file）。',
              })
            }
            draft = await planSediment({
              db: handle.db,
              dataDir,
              puStore,
              sessionId,
              targetSlug: targetPu.slug,
            })
          } else {
            const addition = resolveSedimentAddition(ctx.flags, session, { dataDir, env: ctx.env })
            draft = createSedimentDraft({
              db: handle.db,
              puStore,
              sessionId,
              targetSlug: targetPu.slug,
              addition,
              aiUsed: false,
            })
          }

          const diffHash = computePayloadHash({
            targetSlug: draft.targetSlug,
            baseUpdatedAt: draft.baseUpdatedAt,
            diffLines: draft.diffLines,
          })
          const preview = {
            draftId: draft.draftId,
            targetSlug: draft.targetSlug,
            targetTitle: draft.targetTitle,
            aiUsed: draft.aiUsed,
            diffHash,
            beforeChars: draft.beforeChars,
            afterChars: draft.afterChars,
            addition: draft.addition,
            diffLines: draft.diffLines,
          }
          const confirmation = issueConfirmToken(handle.db, {
            action: 'consult.sediment-commit',
            targetId: draft.draftId,
            payload: { draftId: draft.draftId, targetSlug: draft.targetSlug, diffHash },
            preview,
          })

          return createOkEnvelope({
            command: 'consult.sediment-plan',
            mode: draft.aiUsed ? 'hybrid' : 'deterministic',
            responseStyle: 'receipt',
            data: {
              applied: false,
              draftId: draft.draftId,
              targetSlug: draft.targetSlug,
              targetTitle: draft.targetTitle,
              aiUsed: draft.aiUsed,
              diffHash,
              beforeChars: draft.beforeChars,
              afterChars: draft.afterChars,
              addition: draft.addition,
              diffLines: draft.diffLines,
            },
            facts: [
              `已生成沉淀草稿（draftId=${draft.draftId}，目标谱=${draft.targetTitle}，aiUsed=${draft.aiUsed}），尚未修改任何谱文件。`,
              '经用户确认后，请执行 `xuanshu consult sediment-commit --draft <draftId> --confirm <token>` 原子写谱。',
            ],
            evidence: [{ source: 'sediment-draft', value: { draftId: draft.draftId, targetSlug: draft.targetSlug, diffHash, aiUsed: draft.aiUsed } }],
            confirmation,
          })
        } finally {
          handle.close()
        }
      },
    },
    {
      name: 'consult.sediment-commit',
      path: ['consult', 'sediment-commit'],
      summary: '持有效一次性确认凭证后原子写入沉淀草稿至目标谱（缺/错/重放凭证退出码 2 且零写入）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'draft', type: 'string', description: '待提交的沉淀草稿 ID。' },
        { name: 'confirm', type: 'string', description: '必填：sediment-plan 签发的一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const draftId = requireNonBlankFlag(ctx.flags, 'draft')
        const confirmToken = readConfirmFlag(ctx.flags)
        if (!confirmToken) {
          throw new CliError({
            code: 'CONFIRM_REQUIRED',
            message: '提交沉淀写谱必须持有有效确认凭证（--confirm <token>），本次未改写谱。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: '请先执行 consult sediment-plan 获取 diff 预览与一次性确认凭证。',
          })
        }
        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'CONFIRM_INVALID',
            message: '确认凭证无效或不存在，本次未改写谱。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: '请先执行 consult sediment-plan 获取 diff 预览与一次性确认凭证。',
          })
        }

        const puStore = createPuStore(dataDir)
        const handle = openXuanshuDb({ dbPath })
        try {
          const row = handle.db.prepare('SELECT * FROM sediment_drafts WHERE id = ?').get(draftId)
          if (!row) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到沉淀草稿：${draftId}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          const summary = JSON.parse(row.summary_json)
          const diffHash = computePayloadHash({
            targetSlug: summary.targetSlug,
            baseUpdatedAt: summary.baseUpdatedAt,
            diffLines: summary.diffLines,
          })
          try {
            consumeConfirmToken(handle.db, {
              token: confirmToken,
              action: 'consult.sediment-commit',
              targetId: row.id,
              payload: { draftId: row.id, targetSlug: summary.targetSlug, diffHash },
            })
          } catch (error) {
            rethrowAsCliError(error)
          }

          let committed
          try {
            committed = commitSediment({ db: handle.db, puStore, draftId: row.id, confirmed: true })
          } catch (error) {
            throw new CliError({
              code: 'SEDIMENT_COMMIT_CONFLICT',
              message: error instanceof Error ? error.message : String(error),
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
              recoveryHint: '请重新执行 consult sediment-plan 生成最新预览后再确认写入。',
            })
          }

          return createOkEnvelope({
            command: 'consult.sediment-commit',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: {
              applied: true,
              draftId: row.id,
              pu: committed.pu,
            },
            facts: [
              `已原子沉淀至谱「${committed.pu.title}」（slug=${committed.pu.slug}，source=${committed.pu.rawSource}）。`,
            ],
            evidence: [{ source: 'sediment-commit', value: { draftId: row.id, slug: committed.pu.slug, updatedAt: committed.pu.updatedAt } }],
          })
        } finally {
          handle.close()
        }
      },
    },
    {
      name: 'consult.hecan',
      path: ['consult', 'hecan'],
      summary: '显式 opt-in 多 AI 合参（可选叠加 --tools 底座多技法合参；未配模型诚实返错且绝不编造）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'session', type: 'string', description: '目标问事会话 ID。' },
        { name: 'question', type: 'string', description: '合参问题内容。' },
        { name: 'pu', type: 'string', description: '可选逗号分隔的谱 slug（默认沿用会话已选谱）。' },
        { name: 'tools', type: 'string', description: '可选逗号分隔的底座只读技法名，启用证据层多技法合参。' },
        { name: 'lanes', type: 'string', description: '多 AI 并列路数（2～4，默认 2）。' },
        { name: 'with-judge', type: 'boolean', description: '显式标注启用判官汇总与降级保护。' },
        { name: 'profile', type: 'string', description: '可选证据层出生参数档案 ID（默认 self）。' },
        { name: 'port', type: 'string', description: '指定底座回环端口（仅当传入 --tools 时使用）。' },
      ],
      async run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const sessionId = requireNonBlankFlag(ctx.flags, 'session')
        const question = requireNonBlankFlag(ctx.flags, 'question')
        const explicitPus = parseCsvFlag(ctx.flags?.pu, 'pu')
        const tools = parseCsvFlag(ctx.flags?.tools, 'tools')
        const laneCount = ctx.flags?.lanes !== undefined
          ? parsePositiveIntFlag(ctx.flags.lanes, 'lanes', { fallback: 2, max: 4 })
          : 2
        if (laneCount < 2) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '参数 --lanes 至少为 2（2～4）。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }
        const withJudge = ctx.flags?.['with-judge'] === undefined
          ? true
          : parseBooleanFlag(ctx.flags['with-judge'], 'with-judge')
        const profileId = parseProfileId(ctx.flags?.profile)

        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'NO_PROVIDER_CONFIGURED',
            message: '尚未初始化数据库或配置任何可用 AI 模型，无法执行多 AI 合参。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: '请先在桌面端「设置 → AI 模型」添加并启用至少一个提供商后重试。',
          })
        }

        const puStore = createPuStore(dataDir)
        const recipeStore = createRecipeStore(dataDir)
        const cangStore = createCangStore(dataDir)
        const handle = openXuanshuDb({ dbPath })
        try {
          const readyProviders = listProviders(handle.db, dataDir).filter((p) => isProviderReady(p))
          if (readyProviders.length === 0) {
            throw new CliError({
              code: 'NO_PROVIDER_CONFIGURED',
              message: '未配置或未启用任何可用内部 AI 模型，无法执行多 AI 合参。',
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
              recoveryHint: '请先在桌面端「设置 → AI 模型」配置并启用可用提供商（OpenAI 兼容 / Anthropic / 本地服务）后重试。',
            })
          }

          const session = getSessionDetail(handle.db, sessionId)
          if (!session) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到问事会话：${sessionId}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }

          const checkedPus = explicitPus.length > 0
            ? validateCheckedPus(explicitPus, puStore)
            : (Array.isArray(session.checkedPus) ? session.checkedPus : [])
          const mountedIds = Array.isArray(session.mountedIds) ? session.mountedIds : []

          let horosaHecan = null
          if (tools.length > 0) {
            try {
              const hecanOutcome = await withHorosaLease(ctx, async (lease) => (
                runHorosaHecan({
                  db: handle.db,
                  dataDir,
                  puStore,
                  recipeStore,
                  cangStore,
                  sessionId,
                  query: question,
                  tools,
                  profileId,
                  horosaPort: lease.port,
                  checkedPus,
                  mountedIds,
                })
              ))
              horosaHecan = hecanOutcome.hecan
            } catch (error) {
              if (error instanceof CliError) throw error
              if (error?.code === 'POLICY_BLOCKED' || error?.code === 'INVALID_QUERY') {
                throw new CliError({
                  code: error.code,
                  message: error.message,
                  exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
                  recoveryHint: '请仅指定只读玄学技法并避免包含藏库、凭据或 ~/.dsh 路径。',
                })
              }
              throw error
            }
          }

          const bestOfRaw = await runBestOfRound({
            db: handle.db,
            dataDir,
            puStore,
            recipeStore,
            cangStore,
            sessionId,
            prompt: question,
            laneCount,
            checkedPus,
            mountedIds,
            profileId,
            withJudge,
          })

          const token = readLoopbackTokenForScrub(dataDir)
          const cleanHecan = scrubTokenDeep(horosaHecan, token)
          const cleanBestOf = scrubTokenDeep(bestOfRaw, token)

          const doneCount = cleanBestOf.candidates.filter((c) => c.status === 'done' && c.content).length
          const failedCount = cleanBestOf.candidates.length - doneCount
          const convergence = {
            state: doneCount === 0 ? 'degraded' : (failedCount > 0 ? 'partial' : 'multi-lane-ready'),
            totalLanes: cleanBestOf.candidates.length,
            succeededLanes: doneCount,
            failedLanes: failedCount,
            judgeMode: cleanBestOf.judgeMode,
            ...(cleanHecan ? {
              horosaState: cleanHecan.convergenceState,
              horosaLabel: cleanHecan.convergenceLabel,
              horosaSummary: cleanHecan.convergenceSummary,
            } : {}),
          }
          const divergences = [
            ...(cleanHecan?.divergences || []),
            ...(cleanBestOf.judgeMode === 'fallback' ? [`判官已降级回落：${cleanBestOf.judgeReason}`] : []),
          ]
          const laneEvidenceCards = cleanBestOf.candidates.map((c) => ({
            source: `bestof-lane-${c.laneIndex + 1}`,
            id: c.id,
            status: c.status,
            durationMs: c.durationMs ?? 0,
            ...(c.error ? { error: c.error } : {}),
            summary: c.content ? c.content.slice(0, 140) : (c.error || '未返回'),
          }))
          const horosaEvidenceCards = (cleanHecan?.lanes || []).map((l) => l.evidenceCard).filter(Boolean)

          const facts = [
            `多 AI 合参完成：${doneCount}/${cleanBestOf.candidates.length} 路成功，判官模式=${cleanBestOf.judgeMode}。`,
            cleanBestOf.judgeReason,
            ...(cleanHecan ? [`底座多技法合参（证据层）：${cleanHecan.convergenceLabel} · ${cleanHecan.convergenceSummary}`] : []),
          ]

          return createOkEnvelope({
            command: 'consult.hecan',
            mode: 'multi-ai',
            perspective: { id: 'self', autoReset: true, targetId: profileId },
            responseStyle: 'four-part',
            data: {
              sessionId,
              convergence,
              divergences,
              bestOf: cleanBestOf,
              horosaHecan: cleanHecan,
            },
            facts,
            evidence: [...laneEvidenceCards, ...horosaEvidenceCards],
          })
        } finally {
          handle.close()
        }
      },
    },
  ]
}
