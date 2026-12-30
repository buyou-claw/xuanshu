/**
 * 玄枢 v2 单真源路径规范化与包含边界辅助（零外部依赖，跨 Windows/POSIX 一致）。
 *
 * 纪律（ADR-0003 / ADR-0006）：
 *   - 全仓路径大小写折叠、祖先 realpath 解析、包含/重叠判定与 file:// URI 解析均以此文件为唯一真源；
 *   - 针对尚未落盘的叶节点，沿最近存在的祖先目录执行 realpathSync，防止符号链接/junction 逃逸；
 *   - 文本内嵌路径比对强制路径段边界检查，避免 D:\data 误伤 D:\database。
 */
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const CASE_INSENSITIVE = process.platform === 'win32'

export function foldPath(value) {
  const s = String(value ?? '')
  return CASE_INSENSITIVE ? s.toLowerCase() : s
}

export function isValidAbsolutePath(input) {
  if (typeof input !== 'string') return false
  return (
    isAbsolute(input) &&
    (process.platform !== 'win32' || /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(input))
  )
}

/**
 * 沿最近存在的祖先目录解析 realpath 并拼回剩余尾段，防止指向隔离目录的软链/junction 绕过校验。
 */
export function canonicalizePathWithAncestor(targetPath) {
  const abs = resolve(targetPath)
  const missingSegments = []
  let cursor = abs
  while (!existsSync(cursor)) {
    const parent = dirname(cursor)
    if (parent === cursor) break
    missingSegments.unshift(cursor.slice(parent.length).replace(/^[\\/]+/, ''))
    cursor = parent
  }
  let base = cursor
  try {
    if (existsSync(cursor)) base = realpathSync(cursor)
  } catch {
    base = cursor
  }
  return missingSegments.length > 0 ? join(base, ...missingSegments) : base
}

/**
 * 判断 target 是否等于或位于 root 之下（统一处理 Windows 盘符大小写与尾部斜杠）。
 */
export function containsPath(root, target) {
  const r = foldPath(resolve(root))
  const t = foldPath(resolve(target))
  const rel = relative(r, t)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * 双向重叠判定（父包或子包任一方向命中即返回 true）。
 */
export function overlapsEitherWay(a, b) {
  return containsPath(a, b) || containsPath(b, a)
}

/**
 * 解析外部传入的路径字符串（支持 file:// URI含 UNC 与 ~/ 展开），拒绝空串与 NUL 字节。
 */
export function normalizeCandidatePath(rawInput, homedirPath = homedir()) {
  if (typeof rawInput !== 'string') {
    throw new Error('路径参数无效')
  }
  const trimmed = rawInput.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('路径参数为空或包含非法字符')
  }
  let candidate = trimmed
  if (/^file:\/\//i.test(candidate)) {
    candidate = fileURLToPath(candidate)
  } else if (/^~(?:[\\/]|$)/.test(candidate)) {
    candidate = join(homedirPath, candidate.slice(1).replace(/^[\\/]/, ''))
  }
  return resolve(candidate)
}

/**
 * 判断文本中是否包含某个隔离路径的精确段级引用（防止 D:\data 误伤 D:\database）。
 */
export function pathSegmentMatches(text, entryPath) {
  const norm = (p) => {
    const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
    return CASE_INSENSITIVE ? s.toLowerCase() : s
  }
  const hay = norm(text)
  const needle = norm(entryPath)
  if (!hay || !needle || needle.length < 4) return false

  const isBoundaryBefore = (ch) => !ch || /[\s"'`<>|，。；！？、（）(,:;=]/.test(ch)
  const isBoundaryAfter = (ch) => !ch || ch === '/' || /[\s"'`<>|，。；！？、（）),;:]/.test(ch)

  let start = 0
  while (start <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, start)
    if (idx === -1) return false
    const before = idx > 0 ? hay[idx - 1] : ''
    const after = idx + needle.length < hay.length ? hay[idx + needle.length] : ''
    if (isBoundaryBefore(before) && isBoundaryAfter(after)) return true
    start = idx + 1
  }
  return false
}
