#!/usr/bin/env node
/**
 * 仓库契约与单真源一致性检查门禁（零外部依赖，纯 Node 24 ESM）。
 *
 * 检查项：
 *   (a) CLI 注册表与 `.agents/skills/xuanshu-agent/SKILL.md` 命令零漂移，且零 `cang`/`藏` 命令；
 *   (b) 单真源常量：`HOROSA_LEASE_SCHEMA` / `HOROSA_LEASE_OWNER` 仅定义于 `horosa-lease.mjs`，`APP_VERSION` 仅定义于 `constants.mjs`；
 *   (c) 版本号对齐：根 `package.json` === 全部 `packages/` 子包 `package.json` === `APP_VERSION`；
 *   (d) 文档相对链接可达性：`AGENTS.md`、`docs/agents/*.md`、`docs/runbook/*.md`、`.agents/skills/` 下 `SKILL.md`；
 *   (e) `packages/xuanshu-cli/src/commands/*.mjs` 中无明显未使用的 `parse*()` 绑定或丢弃的 `parseBooleanFlag()` 调用。
 *
 * 退出码：0 全部通过；1 存在契约违规。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const CORE_SRC = join(REPO_ROOT, 'packages', 'xuanshu-core', 'src')
const SELF_REL = 'scripts/check-contracts.mjs'

const CANONICAL_LEASE_FILE = 'packages/xuanshu-core/src/horosa-lease.mjs'
const CANONICAL_CONSTANTS_FILE = 'packages/xuanshu-core/src/constants.mjs'
const CANONICAL_PATHS_FILE = 'packages/xuanshu-core/src/paths.mjs'
const CANONICAL_NET_FILE = 'packages/xuanshu-core/src/net.mjs'
const SKILL_REL = '.agents/skills/xuanshu-agent/SKILL.md'
const CLI_COMMANDS_DIR = join(REPO_ROOT, 'packages', 'xuanshu-cli', 'src', 'commands')

const SOURCE_EXT_RE = /\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/
const TEST_FILE_RE = /(?:^|\/)test\/|\.test\.[cm]?[jt]sx?$/
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', '.git', '.scratch'])
const FORBIDDEN_CANG_RE = /^(?:cang|藏)/i

const SPECIFIER_MAP = {
  '@xuanshu/core': pathToFileURL(join(CORE_SRC, 'index.mjs')).href,
  '@xuanshu/core/home': pathToFileURL(join(CORE_SRC, 'home.mjs')).href,
  '@xuanshu/core/db': pathToFileURL(join(CORE_SRC, 'db.mjs')).href,
  '@xuanshu/core/constants': pathToFileURL(join(CORE_SRC, 'constants.mjs')).href,
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(SPECIFIER_MAP, specifier)) {
      return { url: SPECIFIER_MAP[specifier], shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

function toPosix(filePath) {
  return filePath.replace(/\\/g, '/')
}

function relPath(absPath) {
  return toPosix(relative(REPO_ROOT, absPath))
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function walkFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out)
    } else if (entry.isFile() && predicate(full)) {
      out.push(full)
    }
  }
  return out
}

function lineNumberAt(text, index) {
  let line = 1
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1
  }
  return line
}

/**
 * 剥离单行/块级注释但保留换行符（用于保证报错行号与源文件一致）；
 * 可选将字符串字面量与模板字面量静态文本替换为空格（保留 `${...}` 表达式）。
 */
function sanitizeJs(source, { blankStrings = false } = {}) {
  let out = ''
  let i = 0
  const len = source.length
  const templateBraceStack = []

  const pushBlank = (ch) => {
    out += ch === '\n' || ch === '\r' ? ch : ' '
  }

  const readTemplateText = () => {
    while (i < len) {
      const ch = source[i]
      const next = source[i + 1]
      if (ch === '\\' && i + 1 < len) {
        if (blankStrings) {
          pushBlank(ch)
          pushBlank(next)
        } else {
          out += ch + next
        }
        i += 2
        continue
      }
      if (ch === '`') {
        out += blankStrings ? ' ' : ch
        i += 1
        return
      }
      if (ch === '$' && next === '{') {
        out += blankStrings ? '${' : '${'
        i += 2
        templateBraceStack.push(0)
        return
      }
      if (blankStrings) pushBlank(ch)
      else out += ch
      i += 1
    }
  }

  while (i < len) {
    const ch = source[i]
    const next = source[i + 1]

    if (ch === '/' && next === '/') {
      while (i < len && source[i] !== '\n') {
        out += ' '
        i += 1
      }
      continue
    }

    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          out += '  '
          i += 2
          break
        }
        pushBlank(source[i])
        i += 1
      }
      continue
    }

    if (ch === "'" || ch === '"') {
      const quote = ch
      out += blankStrings ? ' ' : ch
      i += 1
      while (i < len) {
        const sc = source[i]
        if (sc === '\\' && i + 1 < len) {
          if (blankStrings) {
            pushBlank(sc)
            pushBlank(source[i + 1])
          } else {
            out += sc + source[i + 1]
          }
          i += 2
          continue
        }
        out += blankStrings ? ' ' : sc
        i += 1
        if (sc === quote) break
      }
      continue
    }

    if (ch === '`') {
      out += blankStrings ? ' ' : ch
      i += 1
      readTemplateText()
      continue
    }

    if (templateBraceStack.length > 0) {
      if (ch === '{') {
        templateBraceStack[templateBraceStack.length - 1] += 1
        out += ch
        i += 1
        continue
      }
      if (ch === '}') {
        const depth = templateBraceStack[templateBraceStack.length - 1]
        if (depth === 0) {
          templateBraceStack.pop()
          out += ch
          i += 1
          readTemplateText()
          continue
        }
        templateBraceStack[templateBraceStack.length - 1] -= 1
        out += ch
        i += 1
        continue
      }
    }

    out += ch
    i += 1
  }

  return out
}

function isForbiddenCangCommand(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return false
  return raw
    .split(/[.\s/:-]+/)
    .filter(Boolean)
    .some((segment) => FORBIDDEN_CANG_RE.test(segment))
}

async function checkCliSkillContract() {
  const { createDefaultRegistry } = await import('../packages/xuanshu-cli/src/index.mjs')
  const skillPath = join(REPO_ROOT, SKILL_REL)
  const errors = []

  if (!existsSync(skillPath)) {
    return {
      ok: false,
      summary: `缺少 ${SKILL_REL}`,
      errors: [`文件不存在：${SKILL_REL}`],
    }
  }

  const skillText = readFileSync(skillPath, 'utf8')
  const commands = createDefaultRegistry().list()
  if (commands.length === 0) {
    errors.push('createDefaultRegistry() 未注册任何命令。')
  }

  const cangLeaks = []
  const missingInSkill = []
  for (const cmd of commands) {
    const label = cmd.path.join(' ')
    if (isForbiddenCangCommand(cmd.name) || cmd.path.some((seg) => isForbiddenCangCommand(seg))) {
      cangLeaks.push(cmd.name)
    }
    const pattern = new RegExp(`(?:^|[^A-Za-z0-9_-])${escapeRegExp(label)}(?=$|[^A-Za-z0-9_-])`)
    if (!pattern.test(skillText)) {
      missingInSkill.push(`${label} (${cmd.name})`)
    }
  }

  if (cangLeaks.length > 0) {
    errors.push(`检测到禁止注册的藏库命令（ADR-0003）：${cangLeaks.join(', ')}`)
  }
  if (missingInSkill.length > 0) {
    errors.push(`${SKILL_REL} 缺少已注册命令：${missingInSkill.join(', ')}`)
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `${commands.length} 条命令与 ${SKILL_REL} 对齐，零 cang/藏 命令`
      : `${errors.length} 项违规`,
    errors,
  }
}

function checkSingleSourceConstants() {
  const errors = []
  const leaseAbs = join(REPO_ROOT, CANONICAL_LEASE_FILE)
  const constantsAbs = join(REPO_ROOT, CANONICAL_CONSTANTS_FILE)

  if (!existsSync(leaseAbs)) {
    return { ok: false, summary: `缺少 ${CANONICAL_LEASE_FILE}`, errors: [`文件不存在：${CANONICAL_LEASE_FILE}`] }
  }
  if (!existsSync(constantsAbs)) {
    return { ok: false, summary: `缺少 ${CANONICAL_CONSTANTS_FILE}`, errors: [`文件不存在：${CANONICAL_CONSTANTS_FILE}`] }
  }

  const leaseSrc = sanitizeJs(readFileSync(leaseAbs, 'utf8'))
  const constantsSrc = sanitizeJs(readFileSync(constantsAbs, 'utf8'))

  const leaseSchemaMatch = leaseSrc.match(/export\s+const\s+HOROSA_LEASE_SCHEMA\s*=\s*(['"`])([^'"`]+)\1/)
  const leaseOwnerMatch = leaseSrc.match(/export\s+const\s+HOROSA_LEASE_OWNER\s*=\s*(['"`])([^'"`]+)\1/)
  const appVersionMatch = constantsSrc.match(/export\s+const\s+APP_VERSION\s*=\s*(['"`])([^'"`]+)\1/)

  if (!leaseSchemaMatch) errors.push(`${CANONICAL_LEASE_FILE} 缺少 export const HOROSA_LEASE_SCHEMA 字面量定义。`)
  if (!leaseOwnerMatch) errors.push(`${CANONICAL_LEASE_FILE} 缺少 export const HOROSA_LEASE_OWNER 字面量定义。`)
  if (!appVersionMatch) errors.push(`${CANONICAL_CONSTANTS_FILE} 缺少 export const APP_VERSION 字面量定义。`)

  const leaseSchemaValue = leaseSchemaMatch?.[2] ?? null
  const leaseOwnerValue = leaseOwnerMatch?.[2] ?? null

  const files = [
    ...walkFiles(join(REPO_ROOT, 'packages'), (f) => SOURCE_EXT_RE.test(f)),
    ...walkFiles(join(REPO_ROOT, 'scripts'), (f) => SOURCE_EXT_RE.test(f)),
  ].filter((f) => relPath(f) !== SELF_REL)

  const leaseDeclRe = /\b(?:const|let|var)\s+(HOROSA_LEASE_SCHEMA|HOROSA_LEASE_OWNER)\b/g
  const appVersionDeclRe = /\b(?:const|let|var)\s+APP_VERSION\b/g
  const leaseSchemaLitRe = leaseSchemaValue
    ? new RegExp(`(['"\`])${escapeRegExp(leaseSchemaValue)}\\1`, 'g')
    : null
  const leaseOwnerLitRe = leaseOwnerValue
    ? new RegExp(`\\bowner\\s*(?::|===?|!==?)\\s*(['"\`])${escapeRegExp(leaseOwnerValue)}\\1`, 'g')
    : null

  for (const file of files) {
    const rel = relPath(file)
    const stripped = sanitizeJs(readFileSync(file, 'utf8'))
    const isTest = TEST_FILE_RE.test(rel)

    if (rel !== CANONICAL_LEASE_FILE) {
      for (const m of stripped.matchAll(leaseDeclRe)) {
        errors.push(`${rel}:${lineNumberAt(stripped, m.index)} 重复声明 ${m[1]}（真源仅限 ${CANONICAL_LEASE_FILE}）。`)
      }
      if (!isTest) {
        if (leaseSchemaLitRe) {
          for (const m of stripped.matchAll(leaseSchemaLitRe)) {
            errors.push(`${rel}:${lineNumberAt(stripped, m.index)} 硬编码 HOROSA_LEASE_SCHEMA 字面量 '${leaseSchemaValue}'（请从 ${CANONICAL_LEASE_FILE} 导入）。`)
          }
        }
        if (leaseOwnerLitRe) {
          for (const m of stripped.matchAll(leaseOwnerLitRe)) {
            errors.push(`${rel}:${lineNumberAt(stripped, m.index)} 硬编码 HOROSA_LEASE_OWNER 字面量 '${leaseOwnerValue}'（请从 ${CANONICAL_LEASE_FILE} 导入）。`)
          }
        }
      }
    }

    if (rel !== CANONICAL_CONSTANTS_FILE) {
      for (const m of stripped.matchAll(appVersionDeclRe)) {
        errors.push(`${rel}:${lineNumberAt(stripped, m.index)} 重复声明 APP_VERSION（真源仅限 ${CANONICAL_CONSTANTS_FILE}）。`)
      }
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `已扫描 ${files.length} 个源文件，HOROSA_LEASE_SCHEMA / HOROSA_LEASE_OWNER / APP_VERSION 均保持单真源`
      : `${errors.length} 项违规`,
    errors,
  }
}

async function checkVersionAlignment() {
  const { APP_VERSION } = await import('@xuanshu/core/constants')
  const errors = []

  if (typeof APP_VERSION !== 'string' || !APP_VERSION.trim()) {
    errors.push(`${CANONICAL_CONSTANTS_FILE} 的 APP_VERSION 必须是非空字符串。`)
  }

  const rootPkgPath = join(REPO_ROOT, 'package.json')
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, 'utf8'))
  if (rootPkg.version !== APP_VERSION) {
    errors.push(`package.json version (${String(rootPkg.version)}) !== APP_VERSION (${String(APP_VERSION)})`)
  }

  const packagesDir = join(REPO_ROOT, 'packages')
  const pkgDirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(packagesDir, d.name, 'package.json')))
    .sort((a, b) => a.name.localeCompare(b.name))

  if (pkgDirs.length === 0) {
    errors.push('packages/ 下未找到任何子包 package.json。')
  }

  for (const dir of pkgDirs) {
    const pkgPath = join(packagesDir, dir.name, 'package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    if (pkg.version !== APP_VERSION) {
      errors.push(`${relPath(pkgPath)} version (${String(pkg.version)}) !== APP_VERSION (${String(APP_VERSION)})`)
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `根包 + ${pkgDirs.length} 个子包 + APP_VERSION 均对齐为 ${APP_VERSION}`
      : `${errors.length} 项违规`,
    errors,
  }
}

function stripMarkdownCode(markdown) {
  const lines = markdown.split(/\r?\n/)
  const out = []
  let fence = null

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!fence) {
        fence = marker[0]
        out.push('')
        continue
      }
      if (marker[0] === fence) {
        fence = null
        out.push('')
        continue
      }
    }
    if (fence) {
      out.push('')
    } else {
      out.push(line.replace(/`+[^`]*`+/g, (seg) => ' '.repeat(seg.length)))
    }
  }

  return out.join('\n')
}

function checkMarkdownLinks() {
  const errors = []
  const targets = []

  const agentsFile = join(REPO_ROOT, 'AGENTS.md')
  if (existsSync(agentsFile)) targets.push(agentsFile)

  for (const sub of ['docs/agents', 'docs/runbook']) {
    const dir = join(REPO_ROOT, sub)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isFile() && entry.name.endsWith('.md')) targets.push(join(dir, entry.name))
    }
  }

  const skillsDir = join(REPO_ROOT, '.agents', 'skills')
  if (existsSync(skillsDir)) {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const skillFile = join(skillsDir, entry.name, 'SKILL.md')
      if (entry.isDirectory() && existsSync(skillFile)) targets.push(skillFile)
    }
  }

  const linkRe = /\[[^\]]*\]\(([^)]+)\)/g
  let checkedLinks = 0

  for (const file of targets) {
    const rel = relPath(file)
    const cleaned = stripMarkdownCode(readFileSync(file, 'utf8'))
    for (const m of cleaned.matchAll(linkRe)) {
      let dest = m[1].trim()
      if (!dest) continue
      if (dest.startsWith('<')) {
        const end = dest.indexOf('>')
        if (end !== -1) dest = dest.slice(1, end).trim()
      } else {
        dest = dest.split(/\s+/)[0]
      }
      if (/^(?:https?:|mailto:|#)/i.test(dest)) continue
      const withoutFragment = dest.split('#')[0].split('?')[0]
      if (!withoutFragment) continue

      let decoded = withoutFragment
      try {
        decoded = decodeURI(withoutFragment)
      } catch {
        // 保留原始字符串交由 existsSync 判定
      }
      const absTarget = resolve(dirname(file), decoded)
      checkedLinks += 1
      if (!existsSync(absTarget)) {
        errors.push(`${rel}:${lineNumberAt(cleaned, m.index)} 断链：${dest} -> ${relPath(absTarget)}`)
      }
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `${targets.length} 份文档、${checkedLinks} 条相对链接全部可达`
      : `${errors.length} 条断链`,
    errors,
  }
}

function findEnclosingBlock(code, pos) {
  let depth = 0
  let start = 0
  for (let i = pos - 1; i >= 0; i -= 1) {
    const ch = code[i]
    if (ch === '}') depth += 1
    else if (ch === '{') {
      if (depth === 0) {
        start = i
        break
      }
      depth -= 1
    }
  }

  if (start === 0 && code[0] !== '{') {
    return { start: 0, end: code.length }
  }

  depth = 0
  let end = code.length
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        end = i + 1
        break
      }
    }
  }
  return { start, end }
}

function checkCliUnusedParse() {
  const errors = []
  const files = existsSync(CLI_COMMANDS_DIR)
    ? readdirSync(CLI_COMMANDS_DIR, { withFileTypes: true })
        .filter((d) => d.isFile() && d.name.endsWith('.mjs'))
        .map((d) => join(CLI_COMMANDS_DIR, d.name))
        .sort((a, b) => a.localeCompare(b))
    : []

  const discardedBoolRe = /^[ \t]*parse(?:Strict|Optional)?BooleanFlag\s*\(/gm
  const assignedParseRe = /\b(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*parse[A-Za-z0-9_]*\s*\(/g

  for (const file of files) {
    const rel = relPath(file)
    const raw = readFileSync(file, 'utf8')
    const code = sanitizeJs(raw, { blankStrings: true })

    for (const m of code.matchAll(discardedBoolRe)) {
      errors.push(`${rel}:${lineNumberAt(code, m.index)} 疑似丢弃 parseBooleanFlag 返回值：${raw.split(/\r?\n/)[lineNumberAt(code, m.index) - 1].trim()}`)
    }

    for (const m of code.matchAll(assignedParseRe)) {
      const varName = m[1]
      const block = findEnclosingBlock(code, m.index)
      const scopeSlice = code.slice(block.start, block.end)
      const idRe = new RegExp(`(?<!\\.)\\b${escapeRegExp(varName)}\\b`, 'g')
      const matches = scopeSlice.match(idRe) || []
      if (matches.length <= 1) {
        errors.push(`${rel}:${lineNumberAt(code, m.index)} 疑似未使用的 parse* 绑定：${varName}`)
      }
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `已检查 ${files.length} 个 CLI 命令文件，无未使用 parse* 绑定或丢弃的布尔解析调用`
      : `${errors.length} 项违规`,
    errors,
  }
}

function checkSingleSourcePathHelpers() {
  const errors = []
  const pathsAbs = join(REPO_ROOT, CANONICAL_PATHS_FILE)
  if (!existsSync(pathsAbs)) {
    return { ok: false, summary: `缺少 ${CANONICAL_PATHS_FILE}`, errors: [`文件不存在：${CANONICAL_PATHS_FILE}`] }
  }

  const files = [
    ...walkFiles(join(REPO_ROOT, 'packages', 'xuanshu-core', 'src'), (f) => SOURCE_EXT_RE.test(f)),
    ...walkFiles(join(REPO_ROOT, 'packages', 'xuanshu-server', 'src'), (f) => SOURCE_EXT_RE.test(f)),
  ]

  const dupHelperRe = /\b(?:function\s+(canonicalizeWithAncestor|canonicalizePath|overlapsEitherWay|safeCanonical|safeCanon|containsPath|isValidAbsolutePath)\b|(?:const|let)\s+(fold|safeCanonical|safeCanon)\s*=)/g

  for (const file of files) {
    const rel = relPath(file)
    if (rel === CANONICAL_PATHS_FILE) continue
    const stripped = sanitizeJs(readFileSync(file, 'utf8'))
    for (const m of stripped.matchAll(dupHelperRe)) {
      const name = m[1] || m[2]
      errors.push(`${rel}:${lineNumberAt(stripped, m.index)} 重复定义路径辅助 ${name}（请统一从 ${CANONICAL_PATHS_FILE} 导入）。`)
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `已扫描 ${files.length} 个核心/服务源文件，路径规范化与包含判定保持单真源（${CANONICAL_PATHS_FILE}）`
      : `${errors.length} 项重复路径辅助`,
    errors,
  }
}

function checkVerifySkillsSync() {
  const errors = []
  const v2FeaturesDir = join(REPO_ROOT, '.agents', 'skills', 'verify-xuanshu-v2', 'features')
  const v2Readme = join(v2FeaturesDir, 'README.md')
  if (!existsSync(v2Readme)) {
    errors.push('缺少 .agents/skills/verify-xuanshu-v2/features/README.md')
  } else {
    const readmeText = readFileSync(v2Readme, 'utf8')
    const featureFiles = readdirSync(v2FeaturesDir)
      .filter((f) => f.endsWith('.md') && f !== 'README.md')
      .sort()
    for (const f of featureFiles) {
      if (!readmeText.includes(`./${f}`)) {
        errors.push(`.agents/skills/verify-xuanshu-v2/features/README.md 漏登功能地图：./${f}`)
      }
    }
  }

  const journeysFile = join(REPO_ROOT, '.agents', 'skills', 'verify-xuanshu-v2', 'scripts', 'run-v2-journeys.mjs')
  if (!existsSync(journeysFile)) {
    errors.push('缺少 run-v2-journeys.mjs')
  } else {
    const jSrc = readFileSync(journeysFile, 'utf8')
    if (!jSrc.includes('registerHooks')) {
      errors.push('run-v2-journeys.mjs 缺少 registerHooks 工作树 @xuanshu/core 源码绑定。')
    }
    if (!jSrc.includes('isUnsafeBrowserPort') || !jSrc.includes('listenAvoidingUnsafePorts')) {
      errors.push('run-v2-journeys.mjs 缺少浏览器禁用端口守卫（isUnsafeBrowserPort / listenAvoidingUnsafePorts）。')
    }
  }

  const formalSkill = join(REPO_ROOT, '.agents', 'skills', 'verify-xuanshu-formal', 'SKILL.md')
  if (!existsSync(formalSkill)) {
    errors.push('缺少 .agents/skills/verify-xuanshu-formal/SKILL.md')
  } else {
    const fSrc = readFileSync(formalSkill, 'utf8')
    if (!/^---\r?\n[\s\S]*?name:\s*verify-xuanshu-formal/m.test(fSrc)) {
      errors.push('.agents/skills/verify-xuanshu-formal/SKILL.md 缺少合法 frontmatter（name: verify-xuanshu-formal）。')
    }
    for (const spec of ['HorosaLeaseAndLock.tla', 'ConfirmTokenAndMutation.tla', 'verify-formal.mjs']) {
      if (!existsSync(join(REPO_ROOT, 'scripts', 'formal', spec))) {
        errors.push(`缺少形式化验证工件：scripts/formal/${spec}`)
      }
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? 'verify-xuanshu-v2（12 份地图 + registerHooks + 安全端口）与 verify-xuanshu-formal 同步完备'
      : `${errors.length} 项技能同步违规`,
    errors,
  }
}

function checkUnsafePortGuards() {
  const errors = []
  const scanDirs = [
    join(REPO_ROOT, 'packages', 'xuanshu-server', 'src'),
    join(REPO_ROOT, 'packages', 'xuanshu-desktop', 'src'),
    join(REPO_ROOT, '.agents', 'skills', 'verify-xuanshu-v2', 'scripts'),
    join(REPO_ROOT, 'scripts', 'lib'),
  ]
  const files = scanDirs.flatMap((d) => walkFiles(d, (f) => SOURCE_EXT_RE.test(f)))
  const rawZeroListenRe = /\.listen\s*\(\s*0\b/g

  for (const file of files) {
    const rel = relPath(file)
    if (rel === CANONICAL_NET_FILE) continue
    const stripped = sanitizeJs(readFileSync(file, 'utf8'))
    for (const m of stripped.matchAll(rawZeroListenRe)) {
      errors.push(`${rel}:${lineNumberAt(stripped, m.index)} 禁止直接 .listen(0, ...)（请改用 @xuanshu/core 的 listenAvoidingUnsafePorts 或 getSafeFreePort）。`)
    }
  }

  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? `已检查 ${files.length} 个服务与验证脚本文件，零裸 .listen(0) 绕过禁用端口守卫`
      : `${errors.length} 处裸 .listen(0) 违规`,
    errors,
  }
}

function checkAntiFalseGreenGuards() {
  const errors = []
  const routesSrc = readFileSync(join(REPO_ROOT, 'packages', 'xuanshu-server', 'src', 'routes.mjs'), 'utf8')
  if (!routesSrc.includes('sanitizePublicError')) {
    errors.push('packages/xuanshu-server/src/routes.mjs 必须通过 sanitizePublicError 脱敏用户可见错误面')
  }
  const probesSrc = readFileSync(join(REPO_ROOT, 'scripts', 'lib', 'ux-probes.mjs'), 'utf8')
  for (const probe of ['semantic.placeholder_text', 'semantic.domain_integrity', 'semantic.error_hygiene']) {
    if (!probesSrc.includes(probe)) {
      errors.push(`scripts/lib/ux-probes.mjs 缺失防假绿语义探针：${probe}`)
    }
  }
  if (!existsSync(join(REPO_ROOT, 'scripts', 'verify-live-seam.mjs'))) {
    errors.push('缺失零 Mock 真星阙端到端脚本 scripts/verify-live-seam.mjs')
  }
  return {
    ok: errors.length === 0,
    summary: errors.length === 0
      ? '错误面脱敏、3 项语义/错误探针与零 Mock 真环境车道脚本全部就位'
      : `${errors.length} 项防假绿契约缺失`,
    errors,
  }
}

async function main() {
  const checks = [
    ['(a) cli-skill-contract', await checkCliSkillContract()],
    ['(b) single-source-constants', checkSingleSourceConstants()],
    ['(c) version-alignment', await checkVersionAlignment()],
    ['(d) markdown-links', checkMarkdownLinks()],
    ['(e) cli-unused-parse', checkCliUnusedParse()],
    ['(f) single-source-path-helpers', checkSingleSourcePathHelpers()],
    ['(g) verify-skills-sync', checkVerifySkillsSync()],
    ['(h) unsafe-port-guards', checkUnsafePortGuards()],
    ['(i) anti-false-green-guards', checkAntiFalseGreenGuards()],
  ]

  let failed = 0
  for (const [name, result] of checks) {
    if (result.ok) {
      console.log(`[PASS] ${name} — ${result.summary}`)
    } else {
      failed += 1
      console.error(`[FAIL] ${name} — ${result.summary}`)
      for (const err of result.errors) {
        console.error(`       - ${err}`)
      }
    }
  }

  if (failed > 0) {
    console.error(`[FAIL] check-contracts: ${failed}/${checks.length} checks failed.`)
    process.exit(1)
  }
  console.log(`[PASS] check-contracts: ${checks.length}/${checks.length} checks passed.`)
}

main().catch((err) => {
  console.error(`[FAIL] check-contracts unexpected error: ${err instanceof Error ? err.stack || err.message : String(err)}`)
  process.exit(1)
})
