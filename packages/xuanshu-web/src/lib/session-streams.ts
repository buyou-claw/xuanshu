/**
 * 按会话隔离的流式生成与 AbortController 注册表。
 * 防止切换会话后误杀另一会话的流，或并发流结束时误清其他会话的生成态。
 */
export interface SessionStreamRegistry {
  start: (sessionId: string) => AbortController
  stop: (sessionId: string) => boolean
  finish: (sessionId: string, ctrl: AbortController) => boolean
  isStreaming: (sessionId: string) => boolean
  activeIds: () => string[]
}

export function createSessionStreamRegistry(): SessionStreamRegistry {
  const map = new Map<string, AbortController>()

  return {
    start(sessionId: string) {
      const prev = map.get(sessionId)
      if (prev) {
        try { prev.abort() } catch { /* ignore */ }
      }
      const ctrl = new AbortController()
      map.set(sessionId, ctrl)
      return ctrl
    },
    stop(sessionId: string) {
      const ctrl = map.get(sessionId)
      if (!ctrl) return false
      map.delete(sessionId)
      try { ctrl.abort() } catch { /* ignore */ }
      return true
    },
    finish(sessionId: string, ctrl: AbortController) {
      if (map.get(sessionId) !== ctrl) return false
      map.delete(sessionId)
      return true
    },
    isStreaming(sessionId: string) {
      return map.has(sessionId)
    },
    activeIds() {
      return Array.from(map.keys())
    },
  }
}
