/**
 * 玄枢 v2 用户可见错误面脱敏守卫：
 * 绝不向浏览器 UI / SSE / HTTP API 客户端泄露第三方供应商名、API Key、环境变量、底层 Socket/堆栈或本机绝对路径。
 */

export const USER_ERROR_LEAK_PATTERNS = Object.freeze([
  { name: 'vendor_opencode', re: /OpenCode(?:\s+Go)?/i },
  { name: 'vendor_deepseek', re: /DeepSeek/i },
  { name: 'vendor_cloud', re: /\b(?:OpenAI|Anthropic|Cloudflare|Wrangler)\b/i },
  { name: 'env_var', re: /\b(?:HOROSA_PYTHON_EXE|HOROSA_RUNTIME_ROOT|OPENCODE_GO_API_KEY|OPENCODE_API_KEY|DEEPSEEK_API_KEY|LLM_API_KEY|XUANSHU_REAL_LLM_API_KEY)\b/ },
  { name: 'secret_sk', re: /\bsk-[A-Za-z0-9_-]{8,}\b/ },
  { name: 'raw_socket_or_stack', re: /\b(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ENOENT|EACCES|TypeError|ReferenceError|SyntaxError|RangeError|Traceback)\b/ },
  { name: 'host_path', re: /(?:[A-Za-z]:\\(?:Users|horosa|ai_project|Windows|Program Files)\\|\/Users\/|\/etc\/passwd)/i },
  { name: 'json_parse_internal', re: /Unexpected token|is not valid JSON|fetch failed|socket hang up/i },
])

export function findUserErrorLeaks(text) {
  const s = String(text ?? '')
  if (!s) return []
  const hits = []
  for (const item of USER_ERROR_LEAK_PATTERNS) {
    const m = s.match(item.re)
    if (m) hits.push({ name: item.name, match: m[0] })
  }
  return hits
}

export function sanitizePublicError(rawError, fallback = '请求处理失败，请检查输入或稍后重试。') {
  const raw = rawError instanceof Error ? rawError.message : String(rawError ?? '')
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  if (findUserErrorLeaks(trimmed).length > 0) {
    return fallback
  }
  return trimmed
}
