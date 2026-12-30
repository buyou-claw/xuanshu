---
name: verify-xuanshu-v2
description: "在隔离 home 的真实系统 Edge/Chromium 中模拟用户完整旅程与定量 UX 体检验证玄枢 v2（独立服务 + Web UI）。用于 /verify-xuanshu-v2、发版前全链路验收、或复现「模型思考超时/入口缺失/隔离越界/落盘丢失/工具依据卡/合盘快照/双风格主题/多技法合参」等真实用户问题。"
---

# 验证玄枢 v2（真实用户旅程与定量体验验收）

从仓库根 `E:\ai_project\XuanShu`（或经 `node scripts/worktree-create.mjs` 创建的隔离工作树）操作。本技能验证 **玄枢 v2 独立应用**（`packages/xuanshu-server` + `packages/xuanshu-web` + `packages/xuanshu-core`），绝不触碰 `~/.dsh` 或 `.xuanshu-dev`。涉及并发租约与两段式确认凭证的形式化不变量校验，见同仓 [verify-xuanshu-formal](../verify-xuanshu-formal/SKILL.md)。

## Launch

先确认前端产物已构建：`packages/xuanshu-web/dist/index.html` 存在（缺失时先跑 `pnpm build:v2`）。

推荐使用统一门禁或内置执行脚本。默认离线零额度模式会自动完成工作树源码解析（`registerHooks` 指向当前工作树 `@xuanshu/core`）、避让浏览器禁用端口的回环启动、回环推理模型模拟（普通推理、思考耗尽、半截截断、慢流中止、工具检索与调用、合参单路失败/判官降级、谱/沉淀/配方 JSON）、回环 mock MCP 底座（7 项只读技法 + 2 项写/管理拦截）、真实 Edge 浏览器驱动、补课调度重启、备份 SHA-256 校验、日志与报告脱敏以及临时目录清理：

```powershell
node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs
```

常用变体：

- 列出全部 17 条旅程名称：`node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --list`
- 仅跑指定旅程（逗号分隔，自动带前置状态）：`node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --only hecan-suiji-and-command-palette,dual-style-vfx-and-consult-abort`
- 连接本机真实 `horosa-skill v0.57.0` 底座：`node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-horosa`
- 零 Playwright 依赖的 12 项定量+语义 UX 探针 + 12 项活体金丝雀变异 + 2×2 双风格矩阵体检：`node scripts/verify-ux.mjs`
- 零 Mock 真星阙 `v0.57.0` 端到端四柱核对 + 故障脱敏实拍验收：`node scripts/gate.mjs --lane live`（`scripts/verify-live-seam.mjs`，缺本机底座直接退出 2，绝不静默降级 mock）
- 统一门禁入口：`node scripts/gate.mjs --lane ci`、`--lane live` 或 `--lane full`

如需显式跑一次真实 LLM 最小闭环冒烟，传入 `--with-real-llm` 并提供**本地隔离测试配置**（严禁指向 `~/.dsh` 或真实用户凭据库；缺凭据或配置非法时直接非零退出报错，绝不静默回退 mock）：

```powershell
node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-llm --llm-config <path-to-isolated-llm.json>
```

手工启动隔离实例（仅排查单点时用）：

```powershell
$homeDir = Join-Path $env:TEMP ("xuanshu-v2-verify-" + [guid]::NewGuid().ToString("N").Substring(0,8))
$env:XUANSHU_HOME = $homeDir
$env:XUANSHU_PORT = "4399"
node packages/xuanshu-server/src/cli.mjs
```

日志出现 `[xuanshu-server] 已就绪：http://127.0.0.1:4399` 且 `/api/health` 返回 `schemaVersion >= 5`、`isolatedFromDsh: true` 后才算可用。默认不驱动用户的 `4318`（`.xuanshu-dev`），除非用户明确要求复测真实服务。

## Doctor

每次启动与重启后，先做只读健康检查：

```powershell
Invoke-RestMethod http://127.0.0.1:4399/api/health
```

必须同时满足：

- `ok === true`
- `isolatedFromDsh === true`
- `dataDir` 位于本次临时 `XUANSHU_HOME` 内（绝不在 `~/.dsh` 下）
- `schemaVersion >= 5` 且 `ftsEnabled === true`
- 服务端口与辅助回环端口均避让 WHATWG 浏览器禁用端口（`UNSAFE_BROWSER_PORTS`）

## Drive

全程使用真实指针/键盘交互驱动（Playwright 或零依赖 CDP），**禁止** `force: true`、禁止绕过界面直调写接口造业务数据（只读随记需通过合法 core/CLI 写入种子）、禁止吞掉控制台报错。优先按 ARIA 角色（`dialog`、`tab`、`button`、`combobox`、`listbox`）、精确标签、占位符和路由操作。

完整功能地图见 [features/README.md](./features/README.md)（共 12 份功能地图），内置脚本覆盖 **17 条旅程** 以及 `doctor-initial` 与 `zero-unexpected-browser-errors` 两项检查：

1. `coldstart-bazi-and-edit`（冷启动 → 非默认出生时间与后端 13 城 → `修改出生信息` 预填取消 → 自定义经纬度与负坐标方向校验 → 多人命盘新增与切回本人）
2. `model-config-key-isolation`（添加自定义提供商 → 密钥永不回显 → `设置 → 玄学底座` 动态发现核对）
3. `pu-create-edit-unsaved-delete`（`_base` 保留名硬拒 → 创建新谱预览未落盘 → 确认落盘 → 编辑未保存拦截 → 删除临时谱）
4. `cang-isolation-and-edge`（拒相对路径、`pus/` 与父目录 `dataDir` → 去重签登记 → 刷新不重复出卡 → 路径失效与仅移除登记不删原文件）
5. `scan-shiji-digao-tombstone`（排除规则扫描 → 事记墓碑不重生与恢复 → 底稿刷新与磁盘一致性）
6. `consult-reasoning-stream-and-errors`（思考态提示 + `max_tokens>=8192` → FTS5 搜索 → 思考耗尽报错 → 半截截断提示）
7. `horosa-tools-evidence-card`（动态技法清单核对 → `底座技法` 按需检索与调用 → 展开 `ToolCallStrip` 依据卡核对来源/参数/结果/徽标 → 重启回读）
8. `synastry-compare-consult-and-delete-restart`（`档案 → 命盘` 生成双人合盘对照 → 核对口径差异提醒 → 一键「基于此合盘开问」无伪造 `user` 消息 → 「本次依据」胶囊展开 → 删第二份档案并重启后仍完整可读）
9. `cang-mount-exclusion-and-sediment`（挂载排除藏库 → 沉淀预览取消哈希不变 → 确认原子写入）
10. `bestof-concurrent-fallback`（多 AI 合参确认弹窗 → 2 路单路失败与禁用「不可采用」→ 判官降级回落 → 采用持久化）
11. `recipe-draft-export-mount`（草稿挂载不可见 → 人工导出写入 `SKILL.md` → 挂载立即可见）
12. `toast-stack-occlusion-and-route-cleanup`（堆叠上限 `≤ 2` → 几何不遮挡「保存密钥」「发送」「确认写入目标谱」主按钮 → 切换一级路由自动清空）
13. `responsive-theme-overflow-and-aria`（`1280×900` 浅/深与 `1024×768` 浅三组视口/主题 × 4 核心页面截图与 ARIA 快照 → 零水平溢出与截断）
14. `lazy-chunks-routes-and-overlays`（全新上下文遍历全部 6 个一级页面及子页签与 6 个懒加载弹窗/抽屉 → 按需 chunk 零 4xx/5xx、零 `console.error` / `pageerror`）
15. `hecan-suiji-and-command-palette`（`底座 · 多技法合参` 弹窗发起与 `HecanCard` 展开回读 → 档案底栏只读 `随记` 搜索/日期筛选与主视角隔离 → `Ctrl+K` 命令面板键盘导航、未保存编辑拦截与双 `Escape` 顶层隔离）
16. `dual-style-vfx-and-consult-abort`（`设置 → 外观` 2×2 `astral|paper` × `light|dark` 风格切换与 `WuXingStarMap` 五行联动 → 问事慢流 `[STOP]` 跨会话隔离与点击 `停止` 落盘 `（已停止生成）`）
17. `touch-catchup-backup-restart`（移除扫描目录即时冻结 → 补课重启标 `补` 与已读减角标 → 拒嵌套备份 → 外部备份排除 `credentials/`/`horosa/` + 逐文件 SHA-256 校验与零密钥泄露 → 停服释端口重启读回含依据卡、合参卡与删档后合盘快照 + 只读 SQLite 核对）

浏览器自动优先探测本机系统 Edge（`channel: 'msedge'`），也可通过 `--channel` 或 `--playwright-dir`（及 `XUANSHU_PLAYWRIGHT_DIR`）显式指定。

## Evidence & Redaction

- 旅程证据目录：`ux-reports/verify-xuanshu-v2-<UTC时间戳>/`（含 `report.json`、`screens/*.png`、`screens/*.aria.txt`）
- 定量 UX 证据目录：`ux-reports/verify-ux-<UTC时间戳>/`（含 `ux-report.json`、2×2 风格实拍 `*.png`、9 项探针基线比对与 9 项金丝雀变异结果）

所有控制台日志、`report.json` 与 `.aria.txt` 均通过 `scripts/lib/redact.mjs` 对已知凭据（合成 API Key、通知令牌、`horosa-mcp.token` 与真 LLM `apiKey`）以及常见 Bearer/`sk-` 模式脱敏，并在写入前执行 `assertNoSecrets` 零泄露硬断言。

## Cleanup

脚本在 `finally` 中自动关闭浏览器、关闭本轮持有的 `xuanshu-server`（调用 `closeAllConnections`）、桌面通知回环端点与 mock LLM / mock MCP 句柄，实测端口已释放，删除临时 `XUANSHU_HOME` 与临时工作区/备份目录，**保留** `ux-reports/` 下的全部证据。当 `--with-real-llm` 配置缺失或非法时，在创建任何临时目录与端口之前即报错退出。

## Helpers

| 命令 | 用途 |
|---|---|
| `node scripts/gate.mjs --lane ci` | CI 快速门禁（contracts + typecheck + vitest + build + agent-cli + formal） |
| `node scripts/gate.mjs --lane full` | 全量门禁（在 `ci` 基础上加跑零依赖定量 UX 体检与 17 条真实 Edge 旅程） |
| `node scripts/verify-ux.mjs` | 零 Playwright 依赖的 9 项定量 UX 探针 + 9 项金丝雀变异 + 2×2 双风格 + 减动效体检 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs` | 默认离线零额度跑完 17 条真实用户旅程并落盘脱敏证据 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --list` | 列出全部可选旅程标识 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --only <csv>` | 只跑指定旅程及其前置依赖 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-horosa` | 使用本机真实 `horosa-skill v0.57.0` 底座跑全旅程 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-llm --llm-config <path>` | 显式运行隔离真 LLM 最小闭环冒烟（缺凭据大声报错） |

辅助模块：`scripts/lib/redact.mjs`（脱敏与泄露断言）、`scripts/lib/mock-mcp.mjs`（避让禁用端口的离线回环 mock MCP）、`scripts/lib/real-llm-smoke.mjs`（隔离真 LLM 配置校验与最小闭环冒烟）、`scripts/lib/cdp.mjs` 与 `scripts/lib/ux-probes.mjs`（零依赖 CDP 真输入与 9 项定量 UX 探针引擎）。

## 维护

当页面文案、路由或核心流程变动时，按 `/maintain-verification-skill` 同步更新 `features/*.md`、`scripts/run-v2-journeys.mjs`、`scripts/verify-ux.mjs` 与 `tests/ux-baselines/xuanshu-web.json`，并运行 `pnpm check:contracts` 与 `node scripts/gate.mjs --lane full` 确认全绿。
