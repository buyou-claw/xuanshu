/**
 * 系统级桌面通知投递适配器：
 *   1. 优先走桌面壳回环端点（127.0.0.1 / localhost / ::1 + Bearer 令牌），点击可聚焦主窗口并直达「今日」；
 *   2. 独立 Web 服务模式下（显式开启 enableOsNotify）回落到本机原生通知（Windows Toast / macOS osascript / Linux notify-send）；
 *   3. 严格避免命令行拼接注入：所有用户文本经环境变量或独立 argv 传递。
 */
import { spawn } from 'node:child_process'
import { isLoopbackHost } from './horosa.mjs'

function parseLoopbackNotifyUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:') return null
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!isLoopbackHost(host)) return null
  const base = parsed.origin
  const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '/v1/notify'
  return `${base}${path}`
}

export function resolveNotifyChannel(config = {}) {
  if (parseLoopbackNotifyUrl(config.notifyUrl) && String(config.notifyToken || '').trim()) {
    return 'desktop-loopback'
  }
  if (config.enableOsNotify === true) {
    return 'os-native'
  }
  return 'off'
}

function sendOsNativeNotification({ title, body, timeoutMs = 5000 }) {
  return new Promise((resolve) => {
    const safeTitle = String(title || '').slice(0, 120)
    const safeBody = String(body || '').slice(0, 400)

    let cmd
    let args
    const env = { ...process.env }

    if (process.platform === 'win32') {
      env.XS_NOTIFY_TITLE = safeTitle
      env.XS_NOTIFY_BODY = safeBody
      cmd = 'powershell.exe'
      args = [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        [
          "$ErrorActionPreference = 'Stop'",
          '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
          '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
          "$t = [System.Security.SecurityElement]::Escape($env:XS_NOTIFY_TITLE)",
          "$b = [System.Security.SecurityElement]::Escape($env:XS_NOTIFY_BODY)",
          "$xml = New-Object Windows.Data.Xml.Dom.XmlDocument",
          '$xml.LoadXml("<toast><visual><binding template=\'ToastGeneric\'><text>$t</text><text>$b</text></binding></visual></toast>")',
          '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
          "$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
          '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)',
        ].join('; '),
      ]
    } else if (process.platform === 'darwin') {
      cmd = 'osascript'
      args = [
        '-e',
        'on run argv',
        '-e',
        'display notification (item 2 of argv) with title (item 1 of argv)',
        '-e',
        'end run',
        safeTitle,
        safeBody,
      ]
    } else {
      cmd = 'notify-send'
      args = ['--app-name=玄枢', '--', safeTitle, safeBody]
    }

    let settled = false
    let child
    try {
      child = spawn(cmd, args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    } catch (err) {
      resolve({ ok: false, delivered: false, channel: 'os-native', reason: err instanceof Error ? err.message : String(err) })
      return
    }

    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 400) stderr += String(chunk)
    })

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      resolve({ ok: false, delivered: false, channel: 'os-native', reason: '系统通知投递超时' })
    }, timeoutMs)

    child.once('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok: false, delivered: false, channel: 'os-native', reason: err instanceof Error ? err.message : String(err) })
    })

    child.once('exit', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) {
        resolve({ ok: true, delivered: true, channel: 'os-native' })
      } else {
        resolve({
          ok: false,
          delivered: false,
          channel: 'os-native',
          reason: stderr.trim() || `系统通知退出码 ${code}`,
        })
      }
    })
  })
}

export async function sendDesktopNotification({
  title,
  body = '',
  notifyUrl,
  notifyToken,
  enableOsNotify = false,
  timeoutMs = 4000,
} = {}) {
  const safeTitle = String(title || '').trim().slice(0, 120)
  const safeBody = String(body || '').trim().slice(0, 400)
  if (!safeTitle) {
    return { ok: false, delivered: false, channel: 'off', reason: '通知标题不能为空' }
  }

  const endpoint = parseLoopbackNotifyUrl(notifyUrl)
  if (notifyUrl && !endpoint) {
    return { ok: false, delivered: false, channel: 'desktop-loopback', reason: '拒绝向非回环地址发送通知' }
  }

  if (endpoint && String(notifyToken || '').trim()) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${String(notifyToken).trim()}`,
        },
        body: JSON.stringify({ title: safeTitle, body: safeBody }),
        signal: ctrl.signal,
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.delivered === true) {
        return { ok: true, delivered: true, channel: 'desktop-loopback' }
      }
      return {
        ok: false,
        delivered: false,
        channel: 'desktop-loopback',
        reason: data?.reason || data?.error || `HTTP ${res.status}`,
      }
    } catch (err) {
      return {
        ok: false,
        delivered: false,
        channel: 'desktop-loopback',
        reason: err instanceof Error ? err.message : String(err),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  if (enableOsNotify) {
    return sendOsNativeNotification({ title: safeTitle, body: safeBody, timeoutMs })
  }

  return {
    ok: false,
    delivered: false,
    channel: 'off',
    reason: '当前未连接桌面壳通知端点，也未启用系统原生通知。',
  }
}
