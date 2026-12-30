/**
 * 回环服务端口绑定辅助：随机分配（port: 0）时自动避让 WHATWG Fetch 禁用端口，
 * 避免浏览器（Chromium / Electron）以 net::ERR_UNSAFE_PORT / Error: bad port 拒绝访问。
 *
 * 保持零外部依赖与零 node:sqlite 引用，供 @xuanshu/server 与 @xuanshu/desktop 共用。
 */

import net from 'node:net'

// WHATWG Fetch standard bad ports (https://fetch.spec.whatwg.org/#port-blocking)
export const UNSAFE_BROWSER_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53,
  69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115,
  117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512,
  513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587,
  601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
  4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697,
  10080,
])

export const MAX_EPHEMERAL_PORT_RETRIES = 16

export function isUnsafeBrowserPort(port) {
  return UNSAFE_BROWSER_PORTS.has(Number(port))
}

function listenOnce(server, listenPort, host) {
  return new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(listenPort, host, () => {
      server.removeListener('error', rejectListen)
      resolveListen()
    })
  })
}

export async function listenAvoidingUnsafePorts(server, port, host) {
  const isEphemeral = port === undefined || port === null || port === '' || Number(port) === 0
  if (!isEphemeral) {
    await listenOnce(server, port, host)
    return
  }
  for (let attempt = 0; attempt < MAX_EPHEMERAL_PORT_RETRIES; attempt += 1) {
    await listenOnce(server, 0, host)
    const addr = server.address()
    const picked = typeof addr === 'object' && addr ? addr.port : 0
    if (!isUnsafeBrowserPort(picked)) return
    await new Promise((r) => server.close(() => r()))
  }
  throw new Error(`连续 ${MAX_EPHEMERAL_PORT_RETRIES} 次分配到浏览器禁用端口，请重试或显式指定端口。`)
}

export async function getSafeFreePort(host = '127.0.0.1') {
  const srv = net.createServer()
  try {
    await listenAvoidingUnsafePorts(srv, 0, host)
    const addr = srv.address()
    return typeof addr === 'object' && addr ? addr.port : 0
  } finally {
    await new Promise((r) => {
      try { srv.close(() => r()) } catch { r() }
    })
  }
}
