'use strict'

/**
 * 玄枢 v2 最小权限预加载桥接（sandbox: true，禁止本地 require 与裸对象暴露）。
 * 路由白名单必须与 desktop-main.mjs 的 ALLOWED_DESKTOP_ROUTES 保持一致（由单测对拍）。
 */
const { contextBridge, ipcRenderer } = require('electron')

const ALLOWED_ROUTES = new Set(['/', '/consult', '/archive', '/cang', '/workshop', '/settings'])

function isAllowedRoute(route) {
  return typeof route === 'string' && ALLOWED_ROUTES.has(route)
}

contextBridge.exposeInMainWorld(
  'xuanshuDesktop',
  Object.freeze({
    getStatus: () => ipcRenderer.invoke('xuanshu:get-status'),
    getAutoStart: () => ipcRenderer.invoke('xuanshu:get-autostart'),
    setAutoStart: (enabled) => {
      if (typeof enabled !== 'boolean') {
        return Promise.reject(new TypeError('enabled must be boolean'))
      }
      return ipcRenderer.invoke('xuanshu:set-autostart', enabled)
    },
    retryServer: () => ipcRenderer.invoke('xuanshu:retry-server'),
    quitApp: () => ipcRenderer.invoke('xuanshu:quit-app'),
    navigate: (route) => {
      if (!isAllowedRoute(route)) {
        return Promise.reject(new TypeError('invalid route'))
      }
      return ipcRenderer.invoke('xuanshu:navigate', route)
    },
    onNavigate: (callback) => {
      if (typeof callback !== 'function') return () => {}
      const handler = (_event, route) => {
        if (isAllowedRoute(route)) callback(route)
      }
      ipcRenderer.on('xuanshu:navigate', handler)
      return () => ipcRenderer.removeListener('xuanshu:navigate', handler)
    },
    onStatus: (callback) => {
      if (typeof callback !== 'function') return () => {}
      const handler = (_event, status) => callback(status)
      ipcRenderer.on('xuanshu:status', handler)
      return () => ipcRenderer.removeListener('xuanshu:status', handler)
    },
  }),
)
