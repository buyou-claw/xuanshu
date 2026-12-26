import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCangStore, createPuStore, openXuanshuDb } from '@xuanshu/core'
import { runCli, runCliInProcess } from './helpers/run-cli.mjs'

const tempDirs = []
function makeTempDir(prefix = 'xuanshu-cli-pu-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function envFor(home) {
  return {
    HOROSA_RUNTIME_ROOT: join(home, 'no-horosa-runtime'),
    XUANSHU_CACHE_DIR: join(home, 'no-horosa-cache'),
  }
}

describe('xuanshu-cli · pu 命令两段式确认与敏感路径拦截', () => {
  it('pu list/get 在空 home 上纯只读（不建库、不拉起 horosa），help 含 pu/digao/shiji 且零藏库', async () => {
    const home = makeTempDir('xs-pu-empty-')
    const env = envFor(home)

    const listRes = await runCli(['pu', 'list', '--home', home], { env })
    expect(listRes.exitCode).toBe(0)
    expect(listRes.json.ok).toBe(true)
    expect(listRes.json.command).toBe('pu.list')
    expect(listRes.json.data.items).toEqual([])
    expect(readdirSync(home)).toEqual([])

    const missing = await runCliInProcess(['pu', 'get', '--slug', 'missing', '--home', home], { env })
    expect(missing.exitCode).toBe(2)
    expect(missing.json.ok).toBe(false)
    expect(missing.json.error.code).toBe('NOT_FOUND')

    const helpRes = await runCliInProcess(['help'])
    expect(helpRes.exitCode).toBe(0)
    const names = helpRes.json.data.commands.map((c) => c.name)
    for (const cmd of ['pu.list', 'pu.get', 'pu.create', 'pu.update', 'pu.delete', 'digao.get', 'shiji.list', 'shiji.delete', 'shiji.restore']) {
      expect(names).toContain(cmd)
    }
    for (const name of names) {
      expect(name.toLowerCase()).not.toMatch(/cang|藏/)
    }
  })

  it('pu create/update/delete 两段式确认：无凭证零落盘，匹配凭证仅成功一次，重放/篡改/伪造/过期均退出码 2', async () => {
    const home = makeTempDir('xs-pu-crud-')
    const dataDir = join(home, 'xuanshu')
    const env = envFor(home)

    // 1. pu create 预览（不写盘）
    const createPreview = await runCliInProcess(
      ['pu', 'create', '--name', 'Career Notes', '--content', '# 事业\n第一版', '--tags', '工作, 规划,工作', '--home', home],
      { env },
    )
    expect(createPreview.exitCode).toBe(0)
    expect(createPreview.json.ok).toBe(true)
    expect(createPreview.json.data.applied).toBe(false)
    expect(createPreview.json.confirmation?.required).toBe(true)
    expect(createPreview.json.confirmation.token).toMatch(/^tok_/)
    expect(createPreview.json.confirmation.action).toBe('pu.create')
    expect(createPreview.json.confirmation.targetId).toBe('career-notes')
    expect(createPreview.json.confirmation.preview.diff).toContain('# 事业')
    expect(existsSync(join(dataDir, 'pus', 'career-notes'))).toBe(false)

    const createToken = createPreview.json.confirmation.token

    // 伪造凭证拒绝
    const forged = await runCliInProcess(
      ['pu', 'create', '--name', 'Career Notes', '--content', '# 事业\n第一版', '--tags', '工作, 规划', '--confirm', 'tok_fake', '--home', home],
      { env },
    )
    expect(forged.exitCode).toBe(2)
    expect(forged.json.error.code).toBe('CONFIRM_INVALID')
    expect(existsSync(join(dataDir, 'pus', 'career-notes'))).toBe(false)

    // 参数篡改拒绝且不消耗凭证
    const tampered = await runCliInProcess(
      ['pu', 'create', '--name', 'Career Notes', '--content', '# 事业\n被改过', '--tags', '工作,规划', '--confirm', createToken, '--home', home],
      { env },
    )
    expect(tampered.exitCode).toBe(2)
    expect(tampered.json.error.code).toBe('CONFIRM_MISMATCH')
    expect(existsSync(join(dataDir, 'pus', 'career-notes'))).toBe(false)

    // 匹配凭证首次成功落盘
    const created = await runCliInProcess(
      ['pu', 'create', '--name', 'Career Notes', '--content', '# 事业\n第一版', '--tags', '工作,规划', '--confirm', createToken, '--home', home],
      { env },
    )
    expect(created.exitCode).toBe(0)
    expect(created.json.ok).toBe(true)
    expect(created.json.data.applied).toBe(true)
    expect(created.json.data.pu.slug).toBe('career-notes')
    expect(created.json.data.pu.tags).toEqual(['工作', '规划'])

    // 回读确认
    const got = await runCliInProcess(['pu', 'get', '--slug', 'career-notes', '--home', home], { env })
    expect(got.exitCode).toBe(0)
    expect(got.json.data.pu.body).toContain('第一版')
    expect(got.json.data.pu.tags).toEqual(['工作', '规划'])

    // 重放拒绝
    const replayed = await runCliInProcess(
      ['pu', 'create', '--name', 'Career Notes', '--content', '# 事业\n第一版', '--tags', '工作,规划', '--confirm', createToken, '--home', home],
      { env },
    )
    expect(replayed.exitCode).toBe(2)
    expect(['ALREADY_EXISTS', 'CONFIRM_REPLAYED']).toContain(replayed.json.error.code)

    // 2. pu update 预览 + 过期拒绝 + 正常确认 + 重放拒绝
    const updatePreview = await runCliInProcess(
      ['pu', 'update', '--slug', 'career-notes', '--content', '# 事业\n第二版', '--tags', '核心', '--home', home],
      { env },
    )
    expect(updatePreview.exitCode).toBe(0)
    expect(updatePreview.json.data.applied).toBe(false)
    expect(updatePreview.json.confirmation.required).toBe(true)
    expect(updatePreview.json.confirmation.preview.diff).toContain('第二版')
    const updateToken = updatePreview.json.confirmation.token

    // 尚未落盘
    expect(createPuStore(dataDir).read('career-notes').body).toContain('第一版')

    // 人工把该 token 设为过期，确认被原子拒绝且不修改文件
    const dbHandle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    dbHandle.db
      .prepare('UPDATE agent_confirm_tokens SET expires_at = ? WHERE token = ?')
      .run('2000-01-01T00:00:00.000Z', updateToken)
    dbHandle.close()

    const expiredUpdate = await runCliInProcess(
      ['pu', 'update', '--slug', 'career-notes', '--content', '# 事业\n第二版', '--tags', '核心', '--confirm', updateToken, '--home', home],
      { env },
    )
    expect(expiredUpdate.exitCode).toBe(2)
    expect(expiredUpdate.json.error.code).toBe('CONFIRM_EXPIRED')
    expect(createPuStore(dataDir).read('career-notes').body).toContain('第一版')

    // 重新签发并确认 update
    const updatePreview2 = await runCliInProcess(
      ['pu', 'update', '--slug', 'career-notes', '--content', '# 事业\n第二版', '--tags', '核心', '--home', home],
      { env },
    )
    const updateToken2 = updatePreview2.json.confirmation.token
    const updated = await runCliInProcess(
      ['pu', 'update', '--slug', 'career-notes', '--content', '# 事业\n第二版', '--tags', '核心', '--confirm', updateToken2, '--home', home],
      { env },
    )
    expect(updated.exitCode).toBe(0)
    expect(updated.json.data.applied).toBe(true)
    expect(updated.json.data.pu.body).toContain('第二版')
    expect(updated.json.data.pu.tags).toEqual(['核心'])

    // 重放 update token 必须拒绝
    const replayUpdate = await runCliInProcess(
      ['pu', 'update', '--slug', 'career-notes', '--content', '# 事业\n第二版', '--tags', '核心', '--confirm', updateToken2, '--home', home],
      { env },
    )
    expect(replayUpdate.exitCode).toBe(2)
    expect(replayUpdate.json.error.code).toBe('CONFIRM_REPLAYED')

    // 3. pu delete 预览 + 确认 + 确认后回读 NOT_FOUND
    const delPreview = await runCliInProcess(['pu', 'delete', '--slug', 'career-notes', '--home', home], { env })
    expect(delPreview.exitCode).toBe(0)
    expect(delPreview.json.data.applied).toBe(false)
    expect(delPreview.json.confirmation.required).toBe(true)
    expect(existsSync(join(dataDir, 'pus', 'career-notes'))).toBe(true)

    const deleted = await runCliInProcess(
      ['pu', 'delete', '--slug', 'career-notes', '--confirm', delPreview.json.confirmation.token, '--home', home],
      { env },
    )
    expect(deleted.exitCode).toBe(0)
    expect(deleted.json.data.removed).toBe(true)
    expect(existsSync(join(dataDir, 'pus', 'career-notes'))).toBe(false)
  })

  it('pu 守卫 _base、路径越界、--content-file 藏库/凭据/~/.dsh 以及 --mount 藏库拦截，且检测文件内容改动', async () => {
    const root = makeTempDir('xs-pu-guard-')
    const home = join(root, 'xs-home')
    const dataDir = join(home, 'xuanshu')
    const credDir = join(dataDir, 'credentials')
    const cangFile = join(root, 'secret-cang', 'diary.md')
    const safeFile = join(root, 'safe.md')
    mkdirSync(credDir, { recursive: true })
    mkdirSync(join(root, 'secret-cang'), { recursive: true })
    writeFileSync(join(credDir, 'horosa-mcp.token'), 'secret-tok', 'utf8')
    writeFileSync(cangFile, '藏库私密正文', 'utf8')
    writeFileSync(safeFile, '# 安全文件初稿', 'utf8')
    createCangStore(dataDir).register({ path: cangFile, name: '日记', tags: ['私'] })

    const env = envFor(home)

    // _base 硬拒
    for (const args of [
      ['pu', 'create', '--name', '_base', '--content', 'hack', '--home', home],
      ['pu', 'update', '--slug', '_base', '--content', 'hack', '--home', home],
      ['pu', 'delete', '--slug', '_base', '--home', home],
    ]) {
      const res = await runCliInProcess(args, { env })
      expect(res.exitCode).toBe(2)
      expect(res.json.ok).toBe(false)
      expect(res.json.error.code).toBe('POLICY_BLOCKED')
    }

    // 路径越界 slug 硬拒
    const traversal = await runCliInProcess(['pu', 'get', '--slug', '../credentials/providers', '--home', home], { env })
    expect(traversal.exitCode).toBe(2)
    expect(traversal.json.error.code).toBe('INVALID_ARGS')

    // --content-file 命中藏库 / 凭据 / ~/.dsh 均 POLICY_BLOCKED
    const realDshChild = join(homedir(), '.dsh', 'config.json')
    for (const badPath of [cangFile, join(credDir, 'horosa-mcp.token'), realDshChild]) {
      const res = await runCliInProcess(
        ['pu', 'create', '--name', 'Blocked Pu', '--content-file', badPath, '--home', home],
        { env },
      )
      expect(res.exitCode).toBe(2)
      expect(res.json.error.code).toBe('POLICY_BLOCKED')
    }

    // --mount 命中藏库标识或路径均 POLICY_BLOCKED
    for (const badMount of ['cang-1234', cangFile]) {
      const res = await runCliInProcess(['pu', 'list', '--mount', badMount, '--home', home], { env })
      expect(res.exitCode).toBe(2)
      expect(res.json.error.code).toBe('POLICY_BLOCKED')
    }

    // --content-file 预览后若文件内容被篡改，确认必须报 CONFIRM_MISMATCH
    const preview = await runCliInProcess(
      ['pu', 'create', '--name', 'File Pu', '--content-file', safeFile, '--home', home],
      { env },
    )
    expect(preview.exitCode).toBe(0)
    writeFileSync(safeFile, '# 被替换的内容', 'utf8')
    const mismatch = await runCliInProcess(
      ['pu', 'create', '--name', 'File Pu', '--content-file', safeFile, '--confirm', preview.json.confirmation.token, '--home', home],
      { env },
    )
    expect(mismatch.exitCode).toBe(2)
    expect(mismatch.json.error.code).toBe('CONFIRM_MISMATCH')
    expect(existsSync(join(dataDir, 'pus', 'file-pu'))).toBe(false)
  })
})
