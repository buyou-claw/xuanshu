/**
 * 原子写小文本文件（同目录临时文件 + rename，避免留下半截损坏文件）。
 * 语义沿用 v1 `packages/xuanshu-host/lib/atomic.mjs`。
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * @param {string} filePath 目标文件
 * @param {string} content 完整 UTF-8 文本
 * @returns {string} 目标路径
 */
export function writeFileAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now().toString(36)}.tmp`
  writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' })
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
