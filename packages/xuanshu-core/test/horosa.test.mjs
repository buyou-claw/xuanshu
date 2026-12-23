import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkHorosaEndpoint, discoverLocalHorosaInstall } from '../src/horosa.mjs'

const temps = []
afterEach(() => {
  while (temps.length) {
    rmSync(temps.pop(), { recursive: true, force: true })
  }
})

function startHttpFixture(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, port: addr.port })
    })
  })
}

describe('horosa-skill 回环四态守卫与同版硬门', () => {
  it('拒绝非回环地址', async () => {
    const res = await checkHorosaEndpoint({ host: '192.168.1.10', port: 8765 })
    expect(res.ok).toBe(false)
    expect(res.verdict).toBe('probe-failed')
    expect(res.detail).toMatch(/非回环/)
  })

  it('准确识别 free / horosa-ready / occupied-foreign 三种端口态', async () => {
    const mcpFixture = await startHttpFixture((req, res) => {
      res.writeHead(405, { allow: 'POST' })
      res.end()
    })
    const foreignFixture = await startHttpFixture((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('hello foreign service')
    })
    const closedFixture = await startHttpFixture((req, res) => res.end())
    const freePort = closedFixture.port
    await new Promise((r) => closedFixture.server.close(r))

    try {
      const ready = await checkHorosaEndpoint({ port: mcpFixture.port })
      expect(ready.verdict).toBe('horosa-ready')

      const foreign = await checkHorosaEndpoint({ port: foreignFixture.port })
      expect(foreign.verdict).toBe('occupied-foreign')
      expect(foreign.ok).toBe(false)

      const free = await checkHorosaEndpoint({ port: freePort })
      expect(free.verdict).toBe('free')
    } finally {
      await new Promise((r) => mcpFixture.server.close(r))
      await new Promise((r) => foreignFixture.server.close(r))
    }
  })

  it('discoverLocalHorosaInstall 严格要求同版 wheel 与运行时', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xs-horosa-'))
    temps.push(dir)
    const runtimeRoot = join(dir, 'runtime')
    const cacheDir = join(dir, 'cache')
    mkdirSync(join(runtimeRoot, 'current'), { recursive: true })
    mkdirSync(cacheDir, { recursive: true })
    writeFileSync(
      join(runtimeRoot, 'current', 'runtime-manifest.json'),
      JSON.stringify({ runtime_payload_version: '0.57.0' }),
    )
    // 只有旧版 wheel（0.40.1）时必须拒绝混装
    writeFileSync(join(cacheDir, 'horosa_skill-0.40.1-py3-none-any.whl'), 'old')
    const mismatch = discoverLocalHorosaInstall({ runtimeRoot, cacheDir })
    expect(mismatch.ok).toBe(false)
    expect(mismatch.installed).toBe(true)
    expect(mismatch.wheel).toBeNull()
    expect(mismatch.detail).toMatch(/同版 wheel/)
  })
})
