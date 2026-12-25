export { createDesktopSupervisor, buildServerInvocation, restartDelay, DEFAULT_SERVER_PORT, DEFAULT_RESTART, DEFAULT_STOP_TIMEOUT_MS } from './supervisor.mjs'
export { createDesktopNotifyServer } from './notify-server.mjs'
export { parseServerReadyUrl, createLineScanner } from './ready-url.mjs'
export { bootstrapSingleInstance } from './single-instance.mjs'
export { createDesktopTray, buildTrayMenuTemplate, createTrayIcon } from './tray.mjs'
export { createAutoStartController, readDesktopStateFile, patchDesktopStateFile } from './autostart.mjs'
export { renderStatusPageHtml, buildStatusPageUrl, escapeHtml } from './status-page.mjs'
export {
  createDesktopMain,
  ALLOWED_DESKTOP_ROUTES,
  isAllowedDesktopRoute,
  isAllowedNavigationUrl,
  isTrustedSender,
} from './desktop-main.mjs'
