/**
 * 玄枢 v2 系统托盘与内置安全图标回退。
 */
import { deflateSync } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const FALLBACK_SVG_DATA_URL = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'
  + '<rect width="32" height="32" rx="7" fill="#2f3a5c"/>'
  + '<polygon points="16,6 26,16 16,26 6,16" fill="none" stroke="#f7f5f0" stroke-width="2.2"/>'
  + '<circle cx="16" cy="16" r="2.6" fill="#eab45b"/>'
  + '</svg>',
)

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function buildFallbackPngBuffer(size = 16) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const center = (size - 1) / 2
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0 // filter: none
    for (let x = 0; x < size; x += 1) {
      const idx = rowStart + 1 + x * 4
      const dx = Math.abs(x - center)
      const dy = Math.abs(y - center)
      const manhattan = dx + dy
      const inCornerCut = (x === 0 || x === size - 1) && (y === 0 || y === size - 1)
      if (inCornerCut) {
        raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0
      } else if (manhattan <= 1.6) {
        // 琥珀枢点 #eab45b
        raw[idx] = 0xea; raw[idx + 1] = 0xb4; raw[idx + 2] = 0x5b; raw[idx + 3] = 0xff
      } else if (Math.abs(manhattan - 4.5) <= 0.7) {
        // 宣纸菱框 #f7f5f0
        raw[idx] = 0xf7; raw[idx + 1] = 0xf5; raw[idx + 2] = 0xf0; raw[idx + 3] = 0xff
      } else {
        // 玄青底 #2f3a5c
        raw[idx] = 0x2f; raw[idx + 1] = 0x3a; raw[idx + 2] = 0x5c; raw[idx + 3] = 0xff
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

let cachedPngBuffer = null
function getFallbackPngBuffer() {
  if (!cachedPngBuffer) cachedPngBuffer = buildFallbackPngBuffer(16)
  return cachedPngBuffer
}

function isUsableIcon(icon) {
  return Boolean(icon) && (typeof icon.isEmpty !== 'function' || icon.isEmpty() !== true)
}

export function createTrayIcon(nativeImage) {
  if (typeof nativeImage?.createFromBuffer === 'function') {
    try {
      const icon = nativeImage.createFromBuffer(getFallbackPngBuffer())
      if (isUsableIcon(icon)) return icon
    } catch { /* fallback below */ }
  }
  if (typeof nativeImage?.createFromDataURL === 'function') {
    try {
      const icon = nativeImage.createFromDataURL(FALLBACK_SVG_DATA_URL)
      if (isUsableIcon(icon)) return icon
    } catch { /* fallback below */ }
  }
  if (typeof nativeImage?.createEmpty === 'function') {
    return nativeImage.createEmpty()
  }
  return undefined
}

export function buildTrayMenuTemplate({ onOpenApp, onNavigate, onQuit }) {
  return [
    { label: '打开玄枢', click: () => onOpenApp?.() },
    { type: 'separator' },
    { label: '今日', click: () => onNavigate?.('/') },
    { label: '问事', click: () => onNavigate?.('/consult') },
    { type: 'separator' },
    { label: '退出玄枢', click: () => onQuit?.() },
  ]
}

export function createDesktopTray({
  Tray,
  Menu,
  nativeImage,
  icon,
  tooltip = '玄枢',
  onOpenApp,
  onNavigate,
  onQuit,
} = {}) {
  if (typeof Tray !== 'function') throw new Error('createDesktopTray 需要 Electron Tray 构造函数')
  if (typeof Menu?.buildFromTemplate !== 'function') throw new Error('createDesktopTray 需要 Electron Menu.buildFromTemplate')

  const trayIcon = icon ?? createTrayIcon(nativeImage)
  const tray = new Tray(trayIcon)
  tray.setToolTip?.(tooltip)
  tray.setContextMenu?.(Menu.buildFromTemplate(buildTrayMenuTemplate({ onOpenApp, onNavigate, onQuit })))
  tray.on?.('double-click', () => onOpenApp?.())

  return {
    tray,
    destroy() {
      try { tray.destroy?.() } catch { /* ignore */ }
    },
  }
}
