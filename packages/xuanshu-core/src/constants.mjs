/**
 * 玄枢 v2 单一事实源常量（与 DSH 彻底解耦）。
 */
export const APP_ID = 'xuanshu'
export const APP_NAME = '玄枢'
export const APP_VERSION = '2.0.0-alpha.1'

/** 默认仅绑定回环地址，绝不暴露至局域网。 */
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_SERVER_PORT = 4318
export const DEFAULT_WEB_PORT = 5173
/** 留给 horosa-skill v0.57.0 MCP 托管服务的固定回环端口（ADR-0008 / ADR-0018）。 */
export const HOROSA_PORT = 8765

/** 数据目录下人类可读的子目录（与 ADR-0018 一致）。 */
export const DATA_SUBDIRS = ['pu', 'cang', 'digao', 'bazi', 'skills']

/** 4+1 主导航（次级工坊与全局命令面板不在四主一底之中）。 */
export const NAV_ITEMS = [
  { id: 'today', label: '今日', path: '/' },
  { id: 'consult', label: '问事', path: '/consult' },
  { id: 'archive', label: '档案', path: '/archive' },
  { id: 'cang', label: '藏库', path: '/cang' },
  { id: 'workshop', label: '工坊 · 配方', path: '/workshop', secondary: true },
  { id: 'settings', label: '设置', path: '/settings', footer: true },
]
