---
name: verify-xuanshu-v2
description: "在隔离 home 的真实系统 Edge/Chromium 中模拟用户完整旅程验证玄枢 v2（独立服务 + Web UI）。用于 /verify-xuanshu-v2、发版前全链路验收、或复现「模型思考超时/入口缺失/隔离越界/落盘丢失」等真实用户问题。"
---

# 验证玄枢 v2（真实用户旅程）

从仓库根 `E:\ai_project\XuanShu` 操作。本技能验证 **玄枢 v2 独立应用**（`packages/xuanshu-server` + `packages/xuanshu-web`），绝不触碰 v1 `~/.dsh` 或 `.xuanshu-dev`。旧版 v1 技能保留在 `.codex/skills/verify-xuanshu-experience`。

## Launch

先确认前端产物已构建：`packages/xuanshu-web/dist/index.html` 存在（缺失时先跑 `pnpm build:v2`）。

推荐使用内置执行脚本，它自动完成隔离启动、回环推理模型模拟（默认离线确定性 SSE，覆盖普通推理、思考耗尽、半截截断、合参单路失败/判官降级、谱/沉淀/配方 JSON）、浏览器驱动、补课调度重启、备份哈希校验与清理：

```powershell
node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs
```

手工启动隔离实例（仅排查单点时用）：

```powershell
$homeDir = Join-Path $env:TEMP ("xuanshu-v2-verify-" + [guid]::NewGuid().ToString("N").Substring(0,8))
$env:XUANSHU_HOME = $homeDir
$env:XUANSHU_PORT = "4399"
node packages/xuanshu-server/src/cli.mjs
```

日志出现 `[xuanshu-server] 已就绪：http://127.0.0.1:4399` 且 `/api/health` 返回 `schemaVersion: 2`、`isolatedFromDsh: true` 后才算可用。默认不驱动用户的 `4318`（`.xuanshu-dev`），除非用户明确要求复测真实 OpenCode Go 与 `horosa-skill v0.57.0`。

## Doctor

每次启动与重启后，先做只读健康检查：

```powershell
Invoke-RestMethod http://127.0.0.1:4399/api/health
```

必须同时满足：

- `ok === true`
- `isolatedFromDsh === true`
- `dataDir` 位于本次临时 `XUANSHU_HOME` 内（绝不在 `~/.dsh` 下）
- `schemaVersion >= 2` 且 `ftsEnabled === true`

## Drive

全程使用 Playwright 真实点击与输入，**禁止** `force: true`、禁止绕过界面直调写接口造业务数据、禁止吞掉控制台报错。优先按 ARIA 角色（`dialog`、`tab`、`button`）、精确标签、占位符和路由操作。

完整功能地图见 [features/README.md](./features/README.md)，内置脚本默认覆盖全部 **7 份功能地图 / 10 条旅程**：

1. `coldstart-bazi-and-edit`（冷启动 → 非默认出生时间与后端 13 城 → 首页 `修改出生信息` 预填取消 → 自定义经纬度重开）
2. `model-config-key-isolation`（添加自定义提供商 → 密钥永不回显）
3. `pu-create-edit-unsaved-delete`（`_base` 保护 → 创建新谱预览未落盘 → 确认落盘 → 编辑未保存拦截 → 删除临时谱）
4. `cang-isolation-and-edge`（拒相对路径与 `pus/` → 去重签登记 → 刷新不重复出卡 → 失效指针与移除不删原文件）
5. `scan-shiji-digao-tombstone`（排除规则扫描 → 事记墓碑不重生与恢复 → 底稿刷新 → 移除目录冻结）
6. `consult-reasoning-stream-and-errors`（思考态提示 + `max_tokens>=8192` → FTS5 搜索 → 思考耗尽报错 → 半截截断提示）
7. `cang-mount-exclusion-and-sediment`（挂载排除藏库 → 沉淀预览取消哈希不变 → 确认原子写入）
8. `bestof-concurrent-fallback`（合参确认弹窗 → 2 路单路失败与判官降级回落 → 采用持久化）
9. `recipe-draft-export-mount`（草稿挂载不可见 → 人工导出写入 `SKILL.md` → 挂载立即可见）
10. `touch-catchup-backup-restart`（补课重启标 `补` 与已读减角标 → 拒嵌套备份 → 外部备份排除 `credentials/`/`horosa/` + 逐文件 SHA-256 校验 → 停服释端口重启读回 + 只读 SQLite `sessions`/`messages`/`touch_ledger`/`shiji_entries`）

浏览器自动优先探测本机系统 Edge（`channel: 'msedge'`），也可通过 `--channel` 或 `--playwright-dir`（及 `XUANSHU_PLAYWRIGHT_DIR`）显式指定。

## Evidence

每次运行把证据写入新建目录 `ux-reports/verify-xuanshu-v2-<UTC时间戳>/`：

- `report.json`（Doctor、每步 PASS/FAIL、`knownBugsObserved`、控制台/页面异常、SQLite 与备份 SHA-256 校验、端口释放确认）
- `screens/*.png`（关键动作与结果态截图）
- `screens/*.aria.txt`（对应页面可访问性树快照）

## Cleanup

脚本在 `finally` 中自动关闭浏览器、关闭本轮持有的 `xuanshu-server` 与回环 mock LLM 句柄、实测端口已释放、删除临时 `XUANSHU_HOME` 与临时工作区/备份目录，**保留** `ux-reports/verify-xuanshu-v2-<UTC时间戳>/` 全部证据。

## Helpers

| 命令 | 用途 |
|---|---|
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs` | 在隔离临时目录跑完 10 条真实用户旅程并落盘证据 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --headed` | 有界面观察每一步操作 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --help` | 查看全部参数 |

## 维护

当页面文案、路由或核心流程变动时，调用 `pstack` 的 `/maintain-verification-skill` 同步更新 `features/*.md` 与 `scripts/run-v2-journeys.mjs`，并重跑确认 `report.json` 全绿。
