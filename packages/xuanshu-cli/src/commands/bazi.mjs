/**
 * `xuanshu bazi` 子命令集：主视角「自己」冷启动建档、无状态查他人与合盘对照。
 *
 * 纪律（ADR-0019 / Spec #113 T04）：
 *   - 主视角默认锚定 `'self'`：inspect/compare 仅当次生效，信封显式声明 `autoReset: true`，绝不改写持久 `activeId` / `snapshot.json`；
 *   - 纯本地命令（cities / profiles / get / inspect / delete 预览）绝不拉起 `horosa-skill`；
 *   - 修改已有档案出生信息或删除任何档案，一律走两段式预览 → 一次性确认凭证硬门；
 *   - 命盘解读与合盘对照输出 `responseStyle: 'four-part'`，严格把客观 `facts` / `evidence` 与待 AI 推断内容分开。
 */
import {
  HOROSA_PORT,
  PROFILE_ID_RE,
  TIME_ALG_LABELS,
  buildSynastryComparison,
  castOrSaveBazi,
  deleteBaziProfile,
  readBaziProfile,
  readBaziProfilesMeta,
  searchCities,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import {
  consumeConfirmation,
  guardCommandMountFlag,
  issueConfirmation,
  peekConfirmation,
  readConfirmFlag,
  resolveContextPaths,
} from './guards.mjs'
import { withHorosaLease } from './horosa.mjs'

function parseLimitFlag(raw, fallback = 20) {
  if (raw === undefined || raw === null) return fallback
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法参数 --limit：${String(raw)}（应为 1～50 整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const n = Number(s)
  if (!Number.isInteger(n) || n < 1 || n > 50) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --limit 超出范围：${n}（应为 1～50）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return n
}

function buildChartFactsAndEvidence(snapshot) {
  const profileId = snapshot?.profile?.id || 'self'
  const label = snapshot?.profile?.label || (profileId === 'self' ? '本人' : profileId)
  const relation = snapshot?.profile?.relation || (profileId === 'self' ? '本人' : '他人')
  const birth = snapshot?.birth || {}
  const timeAlg = Number(birth.timeAlg) === 1 ? 1 : 0
  const timeAlgLabel = snapshot?.basis?.timeAlgLabel || TIME_ALG_LABELS[timeAlg] || TIME_ALG_LABELS[0]
  const pillars = snapshot?.pillars || null

  const facts = [
    `档案：${label}（id=${profileId}，关系=${relation}，性别=${birth.gender || '未填'}）`,
    `出生：${birth.date || ''} ${birth.time || ''} · ${birth.place || '自定义坐标'}（${birth.zone || '未知时区'}，${timeAlgLabel}）`,
  ]
  if (pillars) {
    facts.push(`四柱：年柱 ${pillars.year} · 月柱 ${pillars.month} · 日柱 ${pillars.day} · 时柱 ${pillars.hour}`)
  } else {
    facts.push('四柱：尚未由玄学底座完成出盘（pillars=null）。')
  }
  if (snapshot?.basis?.trueSolar) {
    facts.push(`真太阳时：${snapshot.basis.trueSolar}`)
  }
  if (snapshot?.pattern) {
    facts.push(`格局：${snapshot.pattern}`)
  }
  if (snapshot?.dayMasterDesc) {
    facts.push(`日主：${snapshot.dayMasterDesc}`)
  }

  const evidence = [
    {
      source: 'bazi-snapshot',
      value: {
        profileId,
        generatedAt: snapshot?.generatedAt ?? null,
        birth,
        basis: snapshot?.basis ?? null,
        horosa: snapshot?.horosa ?? null,
      },
    },
  ]
  if (pillars) {
    evidence.push({
      source: 'horosa_cn_bazi_birth',
      value: {
        version: snapshot?.horosa?.version ?? null,
        pillars,
        pillarMeta: snapshot?.pillarMeta ?? null,
        pattern: snapshot?.pattern ?? null,
      },
    })
  }
  return { facts, evidence }
}

function summarizeProfilesReadOnly(dataDir) {
  const meta = readBaziProfilesMeta(dataDir)
  const profiles = meta.profiles.map((entry) => {
    const read = readBaziProfile(dataDir, entry.id)
    const snap = read.state === 'ready' ? read.snapshot : null
    return {
      id: entry.id,
      label: entry.label || snap?.profile?.label || entry.id,
      relation: entry.relation || snap?.profile?.relation || (entry.id === 'self' ? '本人' : '他人'),
      gender: snap?.birth?.gender || null,
      birthDate: snap?.birth?.date || '',
      birthTime: snap?.birth?.time || '',
      place: snap?.birth?.place || '',
      dayPillar: snap?.pillars?.day || '',
      pillarsReady: Boolean(snap?.pillars?.year && snap?.pillars?.month && snap?.pillars?.day && snap?.pillars?.hour),
      updatedAt: snap?.generatedAt || entry.updatedAt || '',
      active: entry.id === meta.activeId,
    }
  })
  return { activeId: meta.activeId ?? null, profiles }
}

function readStringFlag(flags, name) {
  const val = flags?.[name]
  return typeof val === 'string' && val.trim() ? val.trim() : undefined
}

function readAliasFlag(flags, primary, alias) {
  const a = readStringFlag(flags, primary)
  const b = readStringFlag(flags, alias)
  if (a !== undefined && b !== undefined && a !== b) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${primary} 与 --${alias} 取值冲突。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return a ?? b
}

function parseProfileId(raw, { defaultId } = {}) {
  const id = raw === undefined ? defaultId : String(raw ?? '').trim()
  if (!id || !PROFILE_ID_RE.test(id)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `无效的命盘档案标识：${String(raw ?? '')}（仅支持字母、数字、下划线或短横线，最长 48 位）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return id
}

function isValidCalendarDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

function parseClockTime(raw) {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw)
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  const ss = m[3] !== undefined ? Number(m[3]) : 0
  if (hh > 23 || mm > 59 || ss > 59) return null
  return `${m[1]}:${m[2]}`
}

function normalizeGender(raw) {
  const val = String(raw || '').trim().toLowerCase()
  if (val === '男' || val === 'male' || val === 'm' || val === '1') return '男'
  if (val === '女' || val === 'female' || val === 'f' || val === '0') return '女'
  return null
}

function parseTimeAlg(raw) {
  if (raw === undefined) return 0
  const val = String(raw).trim().toLowerCase()
  if (val === '0' || val === 'true-solar') return 0
  if (val === '1' || val === 'clock') return 1
  return null
}

function resolveCastInput(flags, profileId, existingSnapshot) {
  const missingFields = []
  const questions = []
  let candidates = null
  const perspective = { id: 'self', autoReset: true, targetId: profileId }

  const rawDate = readStringFlag(flags, 'date')
  const rawTime = readStringFlag(flags, 'time')
  const rawGender = readStringFlag(flags, 'gender')
  const rawCity = readStringFlag(flags, 'city')
  const rawLat = readAliasFlag(flags, 'lat', 'latitude')
  const rawLon = readAliasFlag(flags, 'lon', 'longitude')
  const rawZone = readAliasFlag(flags, 'zone', 'timezone')
  const rawTimeAlg = readStringFlag(flags, 'time-alg')
  const clarificationNotes = readAliasFlag(flags, 'note', 'clarification-notes')

  if (!rawDate) {
    missingFields.push('date')
    questions.push('请确认出生公历日期（--date YYYY-MM-DD）。')
  } else if (!isValidCalendarDate(rawDate)) {
    missingFields.push('date')
    questions.push(`出生日期「${rawDate}」格式或日期无效，请提供合法的 YYYY-MM-DD。`)
  }

  const parsedTime = rawTime ? parseClockTime(rawTime) : null
  if (!rawTime) {
    missingFields.push('time')
    questions.push('请确认出生时间（--time HH:mm，24 小时制）；不确定时不要猜测。')
  } else if (!parsedTime) {
    missingFields.push('time')
    questions.push(`出生时间「${rawTime}」格式无效，请提供 HH:mm（00:00～23:59）。`)
  }

  const gender = rawGender ? normalizeGender(rawGender) : null
  if (!rawGender) {
    missingFields.push('gender')
    questions.push('请确认性别（--gender 男 或 --gender 女）。')
  } else if (!gender) {
    missingFields.push('gender')
    questions.push(`无法识别性别「${rawGender}」，请明确为 男 或 女。`)
  }

  const timeAlg = parseTimeAlg(rawTimeAlg)
  if (timeAlg === null) {
    missingFields.push('timeAlg')
    questions.push('时间算法 --time-alg 仅支持 0（真太阳时）或 1（钟表时）。')
  }

  let place = rawCity || ''
  let latitude = null
  let longitude = null
  let zone = rawZone || null

  const hasLat = rawLat !== undefined
  const hasLon = rawLon !== undefined
  if (hasLat || hasLon) {
    if (!hasLat) {
      missingFields.push('lat')
      questions.push('已提供经度，请补充纬度（--lat）。')
    } else if (!Number.isFinite(Number(rawLat)) || Number(rawLat) < -90 || Number(rawLat) > 90) {
      missingFields.push('lat')
      questions.push(`纬度「${rawLat}」无效（范围 -90～90）。`)
    } else {
      latitude = Number(rawLat)
    }

    if (!hasLon) {
      missingFields.push('lon')
      questions.push('已提供纬度，请补充经度（--lon）。')
    } else if (!Number.isFinite(Number(rawLon)) || Number(rawLon) < -180 || Number(rawLon) > 180) {
      missingFields.push('lon')
      questions.push(`经度「${rawLon}」无效（范围 -180～180）。`)
    } else {
      longitude = Number(rawLon)
    }

    if (!zone) {
      missingFields.push('zone')
      questions.push('使用自定义经纬度时请明确提供时区（--zone，如 Asia/Shanghai 或 +08:00）。')
    }
    if (!place) place = '自定义坐标'
  } else if (rawCity) {
    const matches = searchCities(rawCity, 50)
    let picked = matches.length === 1 ? matches[0] : null
    if (!picked && matches.length > 1) {
      const normalized = rawCity.toLowerCase()
      const exact = matches.filter((c) => {
        const label = c.label.toLowerCase()
        const tail = label.includes('·') ? label.split('·').pop().trim() : label
        return label === normalized || tail === normalized
      })
      if (exact.length === 1) picked = exact[0]
    }

    if (!picked) {
      missingFields.push('location')
      if (matches.length === 0) {
        candidates = searchCities('', 20).map((c) => c.label)
        questions.push(`未在内置城市列表中找到「${rawCity}」，请从候选城市中选择，或直接提供 --lat、--lon 与 --zone。`)
      } else {
        candidates = matches.map((c) => ({ label: c.label, latitude: c.latitude, longitude: c.longitude, timezone: c.timezone }))
        questions.push(`城市「${rawCity}」存在多个匹配，请向用户确认具体城市。`)
      }
    } else {
      place = picked.label
      latitude = picked.latitude
      longitude = picked.longitude
      if (!zone) zone = picked.timezone
    }
  } else {
    missingFields.push('location')
    questions.push('请确认出生城市（--city）或提供经纬度与时区（--lat/--lon/--zone）。')
  }

  if (missingFields.length > 0) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `缺少或存在歧义的出生信息（${[...new Set(missingFields)].join(', ')}），未猜测默认值且未落盘。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      recoveryHint: '请先向用户澄清缺失或歧义字段后重新调用 bazi cast。',
      clarification: {
        required: true,
        source: 'input',
        missingFields: [...new Set(missingFields)],
        questions,
        ...(candidates ? { candidates } : {}),
      },
      perspective,
    })
  }

  const label = readStringFlag(flags, 'label')
    ?? existingSnapshot?.profile?.label
    ?? (profileId === 'self' ? '本人' : profileId)
  const relation = readStringFlag(flags, 'relation')
    ?? existingSnapshot?.profile?.relation
    ?? (profileId === 'self' ? '本人' : '他人')

  return {
    profileId,
    label,
    relation,
    date: rawDate,
    time: parsedTime,
    gender,
    place,
    longitude,
    latitude,
    zone,
    timeAlg,
    clarificationNotes: clarificationNotes ?? '',
  }
}

function buildBaziUpdateDiff(existingSnapshot, nextPayload) {
  const before = existingSnapshot?.birth || {}
  const beforeLabel = existingSnapshot?.profile?.label || ''
  const beforeRelation = existingSnapshot?.profile?.relation || ''
  const lines = []
  const fields = [
    ['label', beforeLabel, nextPayload.label],
    ['relation', beforeRelation, nextPayload.relation],
    ['date', before.date ?? '', nextPayload.date],
    ['time', String(before.time ?? '').slice(0, 5), nextPayload.time],
    ['gender', before.gender ?? '', nextPayload.gender],
    ['place', before.place ?? '', nextPayload.place],
    ['latitude', before.latitude ?? '', nextPayload.latitude],
    ['longitude', before.longitude ?? '', nextPayload.longitude],
    ['zone', before.zone ?? '', nextPayload.zone],
    ['timeAlg', Number(before.timeAlg) === 1 ? 1 : 0, nextPayload.timeAlg],
  ]
  for (const [key, prevVal, nextVal] of fields) {
    if (String(prevVal) !== String(nextVal)) {
      lines.push(`- ${key}: ${prevVal}`, `+ ${key}: ${nextVal}`)
    }
  }
  if (!existingSnapshot) {
    lines.push('（现有档案文件异常，确认后将按新参数覆盖重算）')
  }
  return lines.length > 0 ? lines.join('\n') : '（出生参数无变化，确认后将按当前参数重新出盘）'
}

export function createBaziCommands() {
  return [
    {
      name: 'bazi.cities',
      path: ['bazi', 'cities'],
      summary: '离线检索内置城市及经纬度/时区（不触碰 horosa-skill，不落盘）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'query', type: 'string', description: '城市名称关键字。' },
        { name: 'limit', type: 'string', description: '返回上限（1～50，默认 20）。' },
      ],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const query = typeof ctx.flags.query === 'string' ? ctx.flags.query.trim() : ''
        const limit = parseLimitFlag(ctx.flags.limit, 20)
        const cities = searchCities(query, limit)
        return createOkEnvelope({
          command: 'bazi.cities',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { query, count: cities.length, cities },
          facts: [
            cities.length > 0
              ? `离线匹配到 ${cities.length} 个城市${query ? `（关键字「${query}」）` : ''}。`
              : `未在内置城市列表中匹配到「${query}」，可提供经纬度（--lat/--lon）与时区（--zone）。`,
          ],
          evidence: [{ source: 'builtin-cities', value: { query, count: cities.length } }],
        })
      },
    },
    {
      name: 'bazi.profiles',
      path: ['bazi', 'profiles'],
      summary: '只读列出命盘档案与主视角标记（不触发迁移写入，不拉起 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const listed = summarizeProfilesReadOnly(dataDir)
        return createOkEnvelope({
          command: 'bazi.profiles',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: {
            activeId: listed.activeId,
            count: listed.profiles.length,
            profiles: listed.profiles,
          },
          facts: [
            listed.profiles.length > 0
              ? `共读取 ${listed.profiles.length} 份命盘档案（主视角仍默认锚定 self，只读未启动 horosa-skill）。`
              : '当前尚无命盘档案，可先执行 bazi cities 与 bazi cast 完成 self 建档。',
          ],
          evidence: [{ source: 'bazi-profiles-meta', value: { activeId: listed.activeId, count: listed.profiles.length } }],
        })
      },
    },
    {
      name: 'bazi.get',
      path: ['bazi', 'get'],
      summary: '只读读取主视角 self 命盘（兼容未迁移旧 snapshot.json，不写入不迁移）。',
      tier: 1,
      requiresHorosa: false,
      flags: [],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        if (ctx.flags.profile !== undefined && String(ctx.flags.profile).trim() !== 'self') {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '`bazi get` 仅用于读取主视角 self；查看他人命盘请改用 `bazi inspect --profile <id>`。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: `运行 xuanshu bazi inspect --profile ${String(ctx.flags.profile).trim()}。`,
          })
        }
        const read = readBaziProfile(dataDir, 'self')
        if (read.state === 'error') {
          throw new CliError({
            code: 'PROFILE_CORRUPTED',
            message: read.reason || '主视角 self 命盘档案读取失败。',
            exitCode: EXIT_CODES.RUNTIME_ERROR,
          })
        }
        if (read.state === 'empty' || !read.snapshot) {
          return createOkEnvelope({
            command: 'bazi.get',
            mode: 'deterministic',
            responseStyle: 'receipt',
            perspective: { id: 'self', autoReset: true, targetId: 'self' },
            data: { state: 'empty', snapshot: null },
            facts: ['尚未建立本人（self）命盘档案，请先收集出生日期、时间、地点与性别并执行 bazi cast。'],
            evidence: [{ source: 'bazi-snapshot', value: { profileId: 'self', state: 'empty' } }],
          })
        }
        const { facts, evidence } = buildChartFactsAndEvidence(read.snapshot)
        return createOkEnvelope({
          command: 'bazi.get',
          mode: 'deterministic',
          responseStyle: 'four-part',
          perspective: { id: 'self', autoReset: true, targetId: 'self' },
          data: { state: 'ready', snapshot: read.snapshot },
          facts,
          evidence,
        })
      },
    },
    {
      name: 'bazi.inspect',
      path: ['bazi', 'inspect'],
      summary: '无状态只读查看指定命盘档案（绝不改写持久 activeId 或 snapshot.json，查完自动回到 self）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'profile', type: 'string', description: '待查看的命盘档案标识。' },
      ],
      run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const profileId = parseProfileId(ctx.flags.profile)
        const perspective = { id: 'self', autoReset: true, targetId: profileId }
        const read = readBaziProfile(dataDir, profileId)
        if (read.state === 'error') {
          throw new CliError({
            code: 'PROFILE_CORRUPTED',
            message: read.reason || `命盘档案「${profileId}」读取失败。`,
            exitCode: EXIT_CODES.RUNTIME_ERROR,
            perspective,
          })
        }
        if (read.state === 'empty' || !read.snapshot) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到命盘档案：${profileId}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            perspective,
          })
        }
        const { facts, evidence } = buildChartFactsAndEvidence(read.snapshot)
        return createOkEnvelope({
          command: 'bazi.inspect',
          mode: 'deterministic',
          responseStyle: 'four-part',
          perspective,
          data: { state: 'ready', snapshot: read.snapshot },
          facts,
          evidence,
        })
      },
    },
    {
      name: 'bazi.cast',
      path: ['bazi', 'cast'],
      summary: '录入或修改命盘档案并调用 horosa-skill 出盘（新档案直写；缺口/闸门返 clarification）。',
      tier: 1,
      requiresHorosa: true,
      flags: [
        { name: 'profile', type: 'string', description: '档案标识（默认 self）。' },
        { name: 'label', type: 'string', description: '档案显示名称。' },
        { name: 'relation', type: 'string', description: '与本人关系。' },
        { name: 'date', type: 'string', description: '公历出生日期（YYYY-MM-DD）。' },
        { name: 'time', type: 'string', description: '出生时间（HH:mm 或 HH:mm:ss）。' },
        { name: 'gender', type: 'string', description: '性别（男/女）。' },
        { name: 'city', type: 'string', description: '内置城市名（与 --lat/--lon 配合时作为地点名）。' },
        { name: 'lat', aliases: ['latitude'], type: 'string', description: '纬度（-90～90，别名 --latitude）。' },
        { name: 'lon', aliases: ['longitude'], type: 'string', description: '经度（-180～180，别名 --longitude）。' },
        { name: 'zone', aliases: ['timezone'], type: 'string', description: '时区（如 Asia/Shanghai 或 +08:00，别名 --timezone）。' },
        { name: 'time-alg', type: 'string', description: '0=真太阳时（默认），1=钟表时。' },
        { name: 'note', aliases: ['clarification-notes'], type: 'string', description: '澄清备注（别名 --clarification-notes）。' },
        { name: 'confirm', type: 'string', description: '覆盖已有档案时所需的一次性确认凭证。' },
        { name: 'port', type: 'string', description: `horosa-skill 回环端口（默认 ${HOROSA_PORT}）。` },
      ],
      async run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const profileId = parseProfileId(ctx.flags.profile, { defaultId: 'self' })
        const perspective = { id: 'self', autoReset: true, targetId: profileId }
        const existing = readBaziProfile(dataDir, profileId)
        const existingExists = existing.state === 'ready' || existing.state === 'error'
        const payload = resolveCastInput(ctx.flags, profileId, existing.snapshot)

        let pendingConsume = null
        if (existingExists) {
          const preview = {
            op: 'update',
            profileId,
            label: payload.label,
            relation: payload.relation,
            before: existing.snapshot?.birth ?? null,
            after: {
              date: payload.date,
              time: payload.time,
              gender: payload.gender,
              place: payload.place,
              latitude: payload.latitude,
              longitude: payload.longitude,
              zone: payload.zone,
              timeAlg: payload.timeAlg,
            },
            diff: buildBaziUpdateDiff(existing.snapshot, payload),
          }
          const confirmToken = readConfirmFlag(ctx.flags)
          if (!confirmToken) {
            const confirmation = issueConfirmation({
              dbPath,
              action: 'bazi.update',
              targetId: profileId,
              payload,
              preview,
            })
            return createOkEnvelope({
              command: 'bazi.cast',
              mode: 'deterministic',
              responseStyle: 'receipt',
              perspective,
              data: { applied: false, created: false, profileId, preview },
              facts: [
                `待确认覆盖命盘档案「${payload.label}」（id=${profileId}），本次未改写且未启动 horosa-skill。`,
                '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
              ],
              confirmation,
            })
          }

          peekConfirmation({
            dbPath,
            token: confirmToken,
            action: 'bazi.update',
            targetId: profileId,
            payload,
          })
          pendingConsume = () => consumeConfirmation({
            dbPath,
            token: confirmToken,
            action: 'bazi.update',
            targetId: profileId,
            payload,
          })
        }

        const result = await withHorosaLease(ctx, async (lease) => (
          castOrSaveBazi(
            dataDir,
            {
              ...payload,
              setActive: profileId === 'self',
            },
            {
              horosaPort: lease.port,
              autoStart: false,
              ...(pendingConsume ? { beforePersist: pendingConsume } : {}),
            },
          )
        ))

        if (result?.clarification) {
          throw new CliError({
            code: 'HOROSA_CLARIFICATION_REQUIRED',
            message: result.message || '玄学底座要求进一步确认出生口径（本次未落盘）。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: '请将 clarification.message 展示给用户确认后重新调用 bazi cast。',
            clarification: {
              required: true,
              source: 'horosa-gate',
              message: result.message,
              recovery: result.envelope?.error?.details?.agent_recovery ?? null,
            },
            perspective,
          })
        }

        const { facts, evidence } = buildChartFactsAndEvidence(result.snapshot)
        if (!result.horosaUsed) {
          facts.push(result.message || '玄学底座未返回完整四柱，仅已保存出生信息。')
        }
        return createOkEnvelope({
          command: 'bazi.cast',
          mode: 'deterministic',
          responseStyle: 'four-part',
          perspective,
          data: {
            applied: true,
            created: !existingExists,
            horosaUsed: Boolean(result.horosaUsed),
            profileId,
            activeId: result.activeId ?? null,
            snapshot: result.snapshot,
          },
          facts,
          evidence,
        })
      },
    },
    {
      name: 'bazi.delete',
      path: ['bazi', 'delete'],
      summary: '删除指定命盘档案（两段式确认：无 --confirm 仅返回预览与凭证，零删除且不启动 horosa-skill）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'profile', type: 'string', description: '待删除的档案标识。' },
        { name: 'confirm', type: 'string', description: '一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const profileId = parseProfileId(ctx.flags.profile)
        const perspective = { id: 'self', autoReset: true, targetId: profileId }
        const existing = readBaziProfile(dataDir, profileId)
        if (existing.state === 'empty') {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到命盘档案：${profileId}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            perspective,
          })
        }

        const snap = existing.snapshot
        const label = snap?.profile?.label || profileId
        const relation = snap?.profile?.relation || (profileId === 'self' ? '本人' : '他人')
        const payload = {
          profileId,
          label,
          relation,
          birth: snap?.birth ?? null,
          pillars: snap?.pillars ?? null,
          generatedAt: snap?.generatedAt ?? null,
        }
        const preview = {
          op: 'delete',
          profileId,
          label,
          relation,
          birth: snap?.birth ?? null,
          pillars: snap?.pillars ?? null,
          diff: `- 删除命盘档案「${label}」（id=${profileId}，关系=${relation}${snap?.birth?.date ? `，出生 ${snap.birth.date} ${snap.birth.time || ''}` : ''}）`,
        }

        const confirmToken = readConfirmFlag(ctx.flags)
        if (!confirmToken) {
          const confirmation = issueConfirmation({
            dbPath,
            action: 'bazi.delete',
            targetId: profileId,
            payload,
            preview,
          })
          return createOkEnvelope({
            command: 'bazi.delete',
            mode: 'deterministic',
            responseStyle: 'receipt',
            perspective,
            data: { applied: false, profileId, preview },
            facts: [
              `待确认删除命盘档案「${label}」（id=${profileId}），本次未删除且未启动 horosa-skill。`,
              '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
            ],
            confirmation,
          })
        }

        consumeConfirmation({
          dbPath,
          token: confirmToken,
          action: 'bazi.delete',
          targetId: profileId,
          payload,
        })
        const deleted = deleteBaziProfile(dataDir, profileId, { promoteFallback: false })
        return createOkEnvelope({
          command: 'bazi.delete',
          mode: 'deterministic',
          responseStyle: 'receipt',
          perspective,
          data: {
            applied: true,
            deleted: true,
            profileId,
            activeId: deleted.activeId ?? null,
          },
          facts: [`已删除命盘档案「${label}」（id=${profileId}）。`],
          evidence: [{ source: 'bazi-profiles', value: { deletedId: profileId, activeId: deleted.activeId ?? null } }],
        })
      },
    },
    {
      name: 'bazi.compare',
      path: ['bazi', 'compare'],
      summary: '基于两份完整命盘执行只读合盘对照（复用 horosa-relative 语义，不污染双方档案与 activeId）。',
      tier: 1,
      requiresHorosa: true,
      flags: [
        { name: 'a', type: 'string', description: '甲盘档案标识（默认 self）。' },
        { name: 'b', type: 'string', description: '乙盘档案标识（与 --with 等价）。' },
        { name: 'with', type: 'string', description: '与主视角或 --a 对照的目标档案标识。' },
        { name: 'port', type: 'string', description: `horosa-skill 回环端口（默认 ${HOROSA_PORT}）。` },
      ],
      async run(ctx) {
        const { dataDir } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const idA = parseProfileId(ctx.flags.a, { defaultId: 'self' })
        const rawB = readAliasFlag(ctx.flags, 'b', 'with')
        if (!rawB) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '请通过 --with <id> 或 --b <id> 指定待对照的另一份命盘档案。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            perspective: { id: 'self', autoReset: true, targetId: idA },
          })
        }
        const idB = parseProfileId(rawB)
        const perspective = { id: 'self', autoReset: true, targetId: `${idA}:${idB}` }
        if (idA === idB) {
          throw new CliError({
            code: 'INVALID_ARGS',
            message: '合盘对照需要两份不同的命盘档案。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            perspective,
          })
        }

        // 前置校验双盘完整度，避免缺盘时无效拉起 horosa-skill
        const missing = []
        for (const id of [idA, idB]) {
          const read = readBaziProfile(dataDir, id)
          const p = read.snapshot?.pillars
          if (read.state !== 'ready' || !read.snapshot) {
            missing.push({ id, reason: read.reason || '档案不存在或已被删除' })
          } else if (!p?.year || !p?.month || !p?.day || !p?.hour) {
            missing.push({ id, reason: '尚未完成出盘（缺少完整四柱）' })
          }
        }
        if (missing.length > 0) {
          throw new CliError({
            code: 'INCOMPLETE_PROFILES',
            message: `合盘对照所需档案缺失或四柱不完整：${missing.map((m) => `${m.id}（${m.reason}）`).join('、')}。`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            details: { missing },
            recoveryHint: '请先使用 bazi cast 补录并完成双方出盘后再执行合盘对照。',
            perspective,
          })
        }

        const compared = await withHorosaLease(ctx, async (lease) => (
          buildSynastryComparison(dataDir, [idA, idB], { horosaPort: lease.port, useHorosa: true })
        ))
        if (!compared.ok) {
          throw new CliError({
            code: compared.error || 'SYNASTRY_FAILED',
            message: compared.message || '合盘对照生成失败。',
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            details: compared.missing ? { missing: compared.missing } : null,
            perspective,
          })
        }

        const { synastry } = compared
        const facts = [
          ...synastry.summaryLines,
          ...synastry.participants.map(
            (p) => `${p.label}（${p.id}）：年${p.pillars.year} · 月${p.pillars.month} · 日${p.pillars.day} · 时${p.pillars.hour}`,
          ),
          ...synastry.branchInteractions.map((b) => b.note),
          ...synastry.basisDifferences.map((d) => `口径差异：${d.message}`),
        ]
        if (synastry.horosaRelative?.summary) {
          facts.push(`底座关系盘：${synastry.horosaRelative.summary}`)
        }
        if (synastry.fallbackReason) {
          facts.push(`降级说明：${synastry.fallbackReason}`)
        }

        const evidence = [
          {
            source: synastry.basis,
            basis: synastry.basis,
            tool: synastry.engine?.tool ?? null,
            version: synastry.engine?.version ?? null,
            fallbackReason: synastry.fallbackReason ?? null,
          },
          { source: 'day-master-relations', value: synastry.dayMasterRelations },
          { source: 'branch-interactions', value: synastry.branchInteractions },
          { source: 'basis-differences', value: synastry.basisDifferences },
        ]
        if (synastry.horosaRelative) {
          evidence.push({ source: 'horosa_astro_relative', value: synastry.horosaRelative })
        }

        return createOkEnvelope({
          command: 'bazi.compare',
          mode: 'deterministic',
          responseStyle: 'four-part',
          perspective,
          data: { synastry },
          facts,
          evidence,
        })
      },
    },
  ]
}
