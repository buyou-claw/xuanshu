import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SENSITIVE_KEY_RE = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|notify[_-]?token|horosa[_-]?mcp[_-]?token|token|secret|password|authorization|x-api-key|bearer|credential|credentials)$/i

const PATTERN_RULES = [
  { name: 'bearer-token', re: /(Bearer\s+)(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/gi, replace: '$1[REDACTED]' },
  { name: 'sk-key', re: /\bsk-(?!REDACTED)[A-Za-z0-9_-]{8,}\b/g, replace: '[REDACTED_KEY]' },
  { name: 'notify-token', re: /\bnt-verify-[A-Za-z0-9_-]{8,}\b/g, replace: '[REDACTED_TOKEN]' },
  {
    name: 'kv-secret',
    re: /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|notify[_-]?token|horosa-mcp\.token|horosa[_-]?mcp[_-]?token|x-api-key|authorization)\s*[:=]\s*["']?)(?!\[REDACTED)(?!Bearer\s+\[REDACTED\])([^\s"',;}\]]+)/gi,
    replace: '$1[REDACTED]',
  },
]

const LEAK_DETECT_RULES = [
  { name: 'bearer-token', re: /Bearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/i },
  { name: 'sk-key', re: /\bsk-(?!REDACTED)[A-Za-z0-9_-]{8,}\b/ },
  { name: 'notify-token', re: /\bnt-verify-[A-Za-z0-9_-]{8,}\b/ },
]

function normalizeSecrets(secrets = []) {
  const out = new Set()
  for (const item of Array.isArray(secrets) ? secrets : [secrets]) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed.length < 4) continue
    out.add(trimmed)
    const encoded = encodeURIComponent(trimmed)
    if (encoded !== trimmed && encoded.length >= 4) out.add(encoded)
    const jsonEscaped = JSON.stringify(trimmed).slice(1, -1)
    if (jsonEscaped !== trimmed && jsonEscaped.length >= 4) out.add(jsonEscaped)
  }
  return [...out].sort((a, b) => b.length - a.length)
}

export function redactText(text, secrets = []) {
  let out = typeof text === 'string' ? text : String(text ?? '')
  for (const secret of normalizeSecrets(secrets)) {
    if (out.includes(secret)) {
      out = out.split(secret).join('[REDACTED]')
    }
  }
  for (const rule of PATTERN_RULES) {
    out = out.replace(rule.re, rule.replace)
  }
  return out
}

export function redactValue(value, secrets = [], seen = new WeakSet()) {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return redactText(value, secrets)
  if (typeof value !== 'object') return value
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message, secrets),
      ...(value.stack ? { stack: redactText(value.stack, secrets) } : {}),
    }
  }
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, secrets, seen))
  }
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = v ? '[REDACTED]' : v
    } else {
      out[k] = redactValue(v, secrets, seen)
    }
  }
  return out
}

export function assertNoSecrets(input, secrets = [], label = 'output') {
  const serialized = typeof input === 'string' ? input : JSON.stringify(input ?? '')
  const normalized = normalizeSecrets(secrets)
  for (let i = 0; i < normalized.length; i += 1) {
    if (serialized.includes(normalized[i])) {
      throw new Error(`Secret leakage detected in ${label} (matched known secret #${i + 1})`)
    }
  }
  for (const rule of LEAK_DETECT_RULES) {
    if (rule.re.test(serialized)) {
      throw new Error(`Secret leakage detected in ${label} (matched pattern ${rule.name})`)
    }
  }
}

export function readHorosaMcpToken(dataDir) {
  if (!dataDir) return null
  const tokenPath = join(dataDir, 'credentials', 'horosa-mcp.token')
  if (!existsSync(tokenPath)) return null
  try {
    const val = readFileSync(tokenPath, 'utf8').trim()
    return val || null
  } catch {
    return null
  }
}
