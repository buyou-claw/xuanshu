/**
 * 桌面壳单实例锁：重复启动只唤出已有窗口，绝不重复起第二个 xuanshu-server。
 */
export function bootstrapSingleInstance({ app, start, showExisting, logger = console }) {
  const first = app.requestSingleInstanceLock() === true
  if (!first) {
    app.quit()
    return { first: false, started: false }
  }
  app.on('second-instance', () => {
    try { showExisting() } catch (err) {
      logger?.warn?.(`[desktop] 唤出窗口异常：${err instanceof Error ? err.message : String(err)}`)
    }
  })
  start()
  return { first: true, started: true }
}
