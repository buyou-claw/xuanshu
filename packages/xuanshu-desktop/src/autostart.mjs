/**
 * 玄枢 v2 开机自启控制器（封装 Electron loginItemSettings，并持久化本地意图以防状态误判）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

function readJsonSafe(filePath) {
  if (!filePath || !existsSync(filePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeJsonAtomic(filePath, data) {
  if (!filePath) return
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  renameSync(tmpPath, filePath)
}

export function readDesktopStateFile(stateFile) {
  return readJsonSafe(stateFile)
}

export function patchDesktopStateFile(stateFile, patch) {
  if (!stateFile) return {}
  const next = { ...readJsonSafe(stateFile), ...patch, updatedAt: new Date().toISOString() }
  writeJsonAtomic(stateFile, next)
  return next
}

export function createAutoStartController({ app, stateFile, execPath, args, logger = console } = {}) {
  const supported =
    typeof app?.getLoginItemSettings === 'function' &&
    typeof app?.setLoginItemSettings === 'function'

  function getAutoStart() {
    if (!supported) {
      return {
        supported: false,
        enabled: false,
        reason: '当前桌面环境不支持开机自启动设置',
      }
    }
    const persisted = readJsonSafe(stateFile)
    const expected = typeof persisted.autoStart === 'boolean' ? persisted.autoStart : null
    try {
      const settings = app.getLoginItemSettings(execPath ? { path: execPath, ...(args ? { args } : {}) } : undefined)
      const enabled = Boolean(settings?.openAtLogin)
      return {
        supported: true,
        enabled,
        ...(expected !== null && expected !== enabled ? { outOfSync: true } : {}),
      }
    } catch (err) {
      logger?.warn?.(`[desktop] 读取开机自启状态失败：${err instanceof Error ? err.message : String(err)}`)
      return {
        supported: false,
        enabled: false,
        reason: err instanceof Error ? err.message : String(err),
      }
    }
  }

  function setAutoStart(enabled) {
    if (typeof enabled !== 'boolean') {
      throw new TypeError('setAutoStart 参数必须为布尔值')
    }
    if (!supported) {
      return {
        supported: false,
        enabled: false,
        reason: '当前桌面环境不支持开机自启动设置',
      }
    }
    try {
      const opts = { openAtLogin: enabled }
      if (execPath) opts.path = execPath
      if (Array.isArray(args)) opts.args = args
      app.setLoginItemSettings(opts)
      const current = app.getLoginItemSettings(execPath ? { path: execPath, ...(args ? { args } : {}) } : undefined)
      const actual = Boolean(current?.openAtLogin)
      try {
        patchDesktopStateFile(stateFile, { autoStart: actual })
      } catch (err) {
        logger?.warn?.(`[desktop] 持久化开机自启状态失败：${err instanceof Error ? err.message : String(err)}`)
      }
      return {
        supported: true,
        enabled: actual,
        ...(actual !== enabled ? { outOfSync: true } : {}),
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger?.warn?.(`[desktop] 设置开机自启失败：${message}`)
      return {
        supported: true,
        enabled: getAutoStart().enabled,
        error: message,
      }
    }
  }

  return { getAutoStart, setAutoStart, isSupported: () => supported }
}
