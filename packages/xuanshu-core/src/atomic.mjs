/**
 * 原子写小文本文件（同目录临时文件 + rename，避免留下半截损坏文件）。
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function writeFileAtomic(filePath, content, { mode } = {}) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now().toString(36)}.tmp`
  writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', ...(mode !== undefined ? { mode } : {}) })
  try {
    renameSync(tmp, filePath)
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
