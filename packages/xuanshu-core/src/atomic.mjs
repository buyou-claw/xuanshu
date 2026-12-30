/**
 * 原子写小文本文件（同目录随机临时文件 + rename，避免同毫秒冲突与半截损坏文件）。
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

function renameWithWindowsRetry(from, to) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      const transient = error?.code === 'EPERM' || error?.code === 'EBUSY' || error?.code === 'EACCES'
      if (!transient || attempt === 2) throw error
      const until = Date.now() + 15 * (attempt + 1)
      while (Date.now() < until) { /* bounded synchronous retry for Windows AV/handle race */ }
    }
  }
}

export function writeFileAtomic(filePath, content, { mode } = {}) {
  mkdirSync(dirname(filePath), { recursive: true })
  const nonce = randomBytes(4).toString('hex')
  const tmp = `${filePath}.${process.pid}.${Date.now().toString(36)}.${nonce}.tmp`
  writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', ...(mode !== undefined ? { mode } : {}) })
  try {
    renameWithWindowsRetry(tmp, filePath)
  } catch (error) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      /* 不覆盖原始错误 */
    }
    throw error
  }
  return filePath
}
