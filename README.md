# 玄枢 XuanShu v1.1.0

**玄枢 · 个人的 AI 化入口** —— 玄学为地基，谱为血肉，你为中枢。

独立、本地优先的个人 AI 工具：以开源玄学底座 **horosa-skill v0.57.0**（本地回环 MCP）为底层地基，脱离 DSH 外壳与插件体系，自持 **嵌入式 SQLite（`node:sqlite` + FTS5）+ 人类可读数据目录 + 独立 REST/SSE 服务 + 独立 Web 工作台 + 纯模块桌面看护壳**（见 [ADR-0018](docs/adr/0018-v2-standalone-app-architecture.md)）。**拍板权永远在人。**

- 单用户、本地部署、开源（AGPL-3.0-only）、无账号体系
- 运行要求：Node `>= 24.0.0`、pnpm `11.21.0`
- 玄学底座：`horosa-skill v0.57.0`（交互参考 `Horosa-Windows v3.17.0`）—— 单源钉版 `scripts/setup/horosa-v2-pin.json`

## 仓库结构

```text
packages/
  xuanshu-cli/         无头 Agent CLI（40 条命令、xuanshu/cli-result@1 JSON 信封、零藏库暴露、
                       两段式确认硬门、默认零内部 LLM、horosa 复用与空闲回收）
  xuanshu-core/        核心域模块（隔离 home 硬门、SQLite + FTS5、多模型流式与隔离凭据、
                       horosa v0.57.0 托管、多人八字命盘档案、谱、藏库物理隔离、
                       事记/随记与底稿、临时挂载、多 AI 合参、沉淀、配方、触达调度、
                       桌面通知适配器、确认凭证、数据统计与 SHA256 备份）
  xuanshu-server/      本地回环 HTTP + SSE 服务（默认 http://127.0.0.1:4318）
  xuanshu-web/         独立 Web 工作台（Vite + React + TypeScript + Tailwind CSS）
  xuanshu-desktop/     桌面壳看护与回环通知纯模块（子进程看护、单实例锁、Bearer /v1/notify）
scripts/
  dev-v2.mjs           启动隔离开发实例（默认 .xuanshu-dev，硬拒 ~/.dsh）
  setup-v2.mjs         校验 horosa-skill v0.57.0 制品 SHA256、本地运行时与回环端口
  verify-agent-cli.mjs 无桌面端纯 CLI 端到端 BOT 验收脚本（支持 --with-real-horosa）
  fixtures/stub-agent-horosa-mcp.mjs  verify-agent-cli 离线回环 MCP 夹具
  package-win.mjs      零联网打包 Windows 产物（Electron 38 缓存 + 随包 Node 24 + 安全扫描）
  verify-package-win.mjs  干净隔离环境安装/启动/无底座降级/退出/卸载自检
  worktree-create.mjs  安全创建 worktree（依赖链接）
  check-contracts.mjs  仓库契约与单真源一致性检查（verify:all 第 1 步：命令注册表、版本对齐、常量真源、文档链接）
  cleanup-worktrees.mjs  安全摘除 junction 后清理 worktree
  lib/cleanup-junctions.mjs  清理 worktree 时的 junction/symlink 安全摘除库（禁跟穿删除）
  setup/horosa-v2-pin.json  唯一版本与 SHA256 钉版清单
docs/
  adr/                 现行架构决策记录（0003–0008、0013–0014、0016–0019）
  runbook/             运维手册（home / horosa / pu / setup / agent-cli / desktop-v2-checklist）
  agents/              协作指引（domain / issue-tracker / parallel-work / review-checklist）
.agents/skills/xuanshu-agent/      个人 BOT 接入契约（SKILL.md）
.agents/skills/verify-xuanshu-v2/  隔离 home 真实系统 Edge 全旅程验证技能
```

## 快速开始

```bash
pnpm install --frozen-lockfile              # 安装工作区依赖（5 个项目）
pnpm dev                                    # 启动隔离实例（http://127.0.0.1:4318，数据在 .xuanshu-dev）
pnpm verify:all                             # 执行 check:contracts && typecheck:v2 && test:v2 && build:v2
pnpm test:v2                                # 运行全部 v2 单测与端到端集成测试
pnpm cli -- help                            # 无头 Agent CLI（输出单行 JSON 信封，共 40 条命令）
pnpm verify:agent-cli                       # 无桌面端纯 CLI 端到端 BOT 验收（离线 stub MCP）
pnpm verify:agent-cli -- --with-real-horosa # 同上，对接本机 horosa-skill v0.57.0 MCP 实测
pnpm verify:journeys                        # 隔离 Edge 全旅程验证（离线 mock 推理 LLM）
pnpm verify:journeys -- --with-real-horosa  # 同上，并拉起本机 horosa-skill v0.57.0 MCP 实测八字与黄历
pnpm package:win                            # 打包 Windows 未签名产物至 release/（含安装/卸载脚本与 SHA256SUMS.txt）
pnpm verify:package:win                     # 在全新临时目录与空底座环境下自检打包产物
node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev
```

> [!WARNING]
> **Windows 未签名提示**：`pnpm package:win` 生成的 `release/XuanShu-v1.0.0-win32-x64.zip` 与 `release/win-unpacked/XuanShu.exe` **未做 Windows 代码签名**，首次运行可能触发 SmartScreen「未知发布者」或杀软误报。产物随包附带 `Node v24.19.0`（`resources/runtime/node/node.exe`）并使用干净的 `resources/app/` 结构（`asar: false`，便于随包 `node.exe` 启动服务）；`release/` 已加入 `.gitignore`，不入库。

## 核心能力

- **今日**：直显完整 6 柱互动命盘（四柱 + 动态大运 / 流年 + 悬停详卡 + 四维面板 + 多人命盘档案切换）、一句开问与早晚时间轴（早间日课 / 晚间晚省）。
- **问事**：聊问合一工作台，支持流式回复与推理态展示、FTS5 全文检索、临时挂载预算裁剪（硬隔藏库与凭据）、多 AI 合参（单路失败隔离 + 判官降级 + 人工拍板）、以及沉淀到谱确认预览。
- **Agent 入口（无头 `xuanshu` CLI + `SKILL.md`）**：无需打开桌面端或常驻 `4318`，默认与桌面端共享 `~/.xuanshu`（SQLite `schema v5`、`busy_timeout=5000ms`），硬拒 `~/.dsh` 与藏库；默认零内部 LLM（确定性排盘 / 随记 / 问事 / 沉淀预览 / 日课骨架 / 晚省纯事实），查他人与合盘后自动回到主视角 `self`，Tier 2 写操作强制两段式一次性确认凭证。详见 [docs/runbook/agent-cli.md](docs/runbook/agent-cli.md) 与 [SKILL.md](.agents/skills/xuanshu-agent/SKILL.md)。
- **档案**：纯派生双段底稿、个人谱（人工确认硬门 + `_base` 保留保护）、事记（墓碑删除不重生 + 离线冻结 + 恢复）、**随记**（按日追加、与事记/谱/底稿隔离、Web 只读可见）、只读命盘详情与多人切换。
- **藏库**：本地文件与文件夹指针登记（仅本地，物理隔离，永不进入 AI 上下文）。
- **工坊 · 配方**：草稿编写与人工导出 `SKILL.md` 后方可在问事中挂载。
- **设置**：内置 DeepSeek / OpenAI / OpenCode Go 等模型模板与隔离凭据存储、定时与通知（桌面壳回环 Bearer `/v1/notify` + 本机原生通知回落与测试按钮）、玄学底座健康面板、扫描目录与排除规则、数据体积统计与 SHA256 一键备份（排除凭据与底座运行时）、深浅双模主题。

## 文档索引

| 文档 | 内容 |
|---|---|
| [CONTEXT.md](CONTEXT.md) | 领域术语表（底座 / 谱 / 藏 / 底稿 / 问事 / 配方 / 合参 / 日课 / 沉淀） |
| [product-definition.md](product-definition.md) · [xuanshu-portrait.md](xuanshu-portrait.md) | 产品意图与画像 |
| [docs/adr/0018-v2-standalone-app-architecture.md](docs/adr/0018-v2-standalone-app-architecture.md) · [0019](docs/adr/0019-agent-native-cli-and-structured-output.md) | 独立本地应用与 AI 原生无头入口架构决策（及保留的 `0003–0008`、`0013–0014`、`0016–0017`） |
| [docs/runbook/](docs/runbook/home.md) | `home.md` / `horosa.md` / `pu.md` / `setup.md` / `agent-cli.md` / `desktop-v2-checklist.md` |
| [.agents/skills/xuanshu-agent/SKILL.md](.agents/skills/xuanshu-agent/SKILL.md) | 个人 BOT 接入契约（首日建档 / 四段式答复 / 主视角归位 / 三档安全门） |
| [AGENTS.md](AGENTS.md) | Agent 工作入口与隔离/验证纪律 |

> 文档边界（ADR-0016）：**代码与测试是唯一事实真源**。旧 v1 / DSH 架构代码、被取代的 ADR（`0001`、`0002`、`0009`–`0012`、`0015`）、旧 `.codex` 验证技能与过程性文档已全部清理（历史记录见 git 历史）。

## 当前验证状态（2026-12-26 · v1.1 Agent CLI）

- **`pnpm --config.verify-deps-before-run=false verify:all`（真实工具输出）**：
  - `typecheck:v2`：`tsc --noEmit -p tsconfig.json` 通过（0 错）
  - `test:v2`：**Test Files 42 passed (42) · Tests 206 passed (206)**（68.26s，2026-12-27 复跑）
  - `build:v2`：`23` 个 JS 分片 + `1` 个 CSS（`packages/xuanshu-web/dist/assets/index-CiNNTpws.js` 67,574 B、`index-DgWprQDJ.css` 67,400 B、`dist/assets/react-vendor-WWpmTZo5.js 142.92 kB │ gzip: 45.78 kB`、`dist/assets/markdown-vendor-CVu9NXAS.js 167.96 kB │ gzip: 50.98 kB`，5.83s）
- **`node scripts/verify-agent-cli.mjs`（离线 stub MCP，真实工具输出）**：**11/11 PASS**（`commands=40`、`invocations=81`、`total=6, blocked=2`、`basis=horosa-relative`、`replayRejected=CONFIRM_REPLAYED`、`schemaVersion=5`、`portReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-agent-cli-2026-12-26T08-40-28-078Z/report.json`
- **`node scripts/verify-agent-cli.mjs --with-real-horosa`（真实 `horosa-skill v0.57.0` MCP，真实工具输出）**：**11/11 PASS**（`commands=40`、`invocations=81`、`total=133, blocked=9`、`basis=horosa-relative`、`rikkeReused=true`、`schemaVersion=5`、`portReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-agent-cli-2026-12-26T04-48-27-818Z/report.json`
- **真实系统 Edge 全旅程回归（`run-v2-journeys.mjs`，`schema=v5` + 离线 mock LLM，真实工具输出）**：**17/17 PASS**（`loadedJs=21/23`、`0 unexpected console errors`、`0 page errors`、`portReleased=true`、`mockMcpPortReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-xuanshu-v2-2026-12-26T08-45-58-619Z/report.json`

### 上一基线（2026-12-26 · v1.0.0 打包与真底座 Edge 实测）
- **`pnpm package:win --skip-web-build`（真实工具输出）**：
  - 产物：`release/XuanShu-v1.0.0-win32-x64.zip`（`160799194` B，SHA256 `653573897b5db8537fb97dc2bfeed61165a89aaa0f711761e5f596c11e23add1`），Electron `38.2.2`（自动跳过 1 个损坏缓存条目），随包 Node `v24.19.0`，扫描 `165` 文件 / `93` 文本文件 / `reparsePoints: 0`，`unsigned: true`
  - 单源版本号：分发包、工作区与 `APP_VERSION` 统一为 `1.0.0`（`scripts/package-win.mjs` 直接导入 `packages/xuanshu-core/src/constants.mjs`）
- **`pnpm verify:package:win`（真实工具输出）**：
  - `checksumsVerified: 4`，解压复扫 `166` 文件 / `94` 文本文件 / `reparsePoints: 0` / `findings: []`
  - 干净隔离启动（空 `HOROSA_RUNTIME_ROOT`）：`/api/health`（`schemaVersion: 3`、`ftsEnabled: true`、`isolatedFromDsh: true`、`version: "1.0.0"`）、`staticAssetsVerified: 24`（`jsChunkCount: 23`）、`/api/horosa/status`（`statusVerdict: "free"`, `installedReady: false`）、`/api/horosa/tools`（`connected: false`, `toolsCount: 0`）、退出后主 PID `41500` 无残留且 `remainingChildren: []`、`uninstall.ps1` 硬拒 `~/.dsh` / 默认保留数据 / `-RemoveData` 清理全部通过
- **真实系统 Edge + 真实 `horosa-skill v0.57.0` MCP 全旅程验证（2026-12-26，`--with-real-horosa` + 离线 mock LLM）**：**17/17 PASS**（动态发现 `total=133, blocked=9`、双人合盘 `basis=horosa-relative`、`loadedJs=21/23`、`zero-unexpected-browser-errors`、`portReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-xuanshu-v2-2026-12-26T02-32-21-054Z/report.json`
- **双风格 UI（2026-12-26 已合入）**：`设置 → 外观` 支持 **`星穹五行`（默认，晨玉晴岚/星穹夜仪 + 互动五行灵脉星图 + 强化光尘粒子）** 与 **`素雅笺纸`（宣纸浅色/墨玉深色，零常驻粒子）** 2×2 组合切换，减动效模式自动静止。
- **待人工 Windows 真机桌面目检**：单实例唤起、关窗退托盘首次气泡、托盘菜单点击、原生 Toast 点击直达「今日」、开机自启重启实测、SmartScreen 未签名提示详见 [desktop-v2-checklist.md](docs/runbook/desktop-v2-checklist.md) B 节。

## 许可

AGPL-3.0-only（与上游 `horosa-skill` 同许可）。玄学计算能力不自造——全部来自上游 `horosa-skill`。

<!-- recent:begin -->
## 最近更新

> 本块由 `home\tools\repo-front\repo_front.py` 生成：每次合并/推送前重跑一次，**别手改**（手改会被下次生成覆盖）。

| 日期 | 提交 | 变化 |
|---|---|---|
| 2026-12-26 | `cbb3a8f` | test(cli,server): 复用 touch keeper 与进程内写入以消除 30s 超时波动 |
| 2026-12-26 | `1cf3c55` | merge: 合入 retro-cli-common CLI 公共辅助抽取与进程内测试提速 |
| 2026-12-26 | `162df34` | merge: 合入 retro-flaky 禁用端口回避与合盘回读竞态修复 |
| 2026-12-26 | `77a577c` | merge: 合入 retro-ci-contracts 契约门禁、CI 清理与 v1.1.0 对齐 |
| 2026-12-26 | `e48c2ea` | merge: 合入 retro-docs 协作文档与实测坑点 |
| 2026-12-26 | `ad44005` | refactor(cli,test): 抽取命令公共辅助并迁移纯逻辑测试为进程内调用 |
| 2026-12-26 | `b0614ad` | fix(net,verify): 统一回避浏览器禁用端口并消除合盘重启回读等待竞态 |
| 2026-12-26 | `e5bb1b3` | chore(ci,contracts): 新增 check-contracts 门禁、清理 CI 旧分支、接入 verify:agent-cli 并对齐 v1.1.0 |
<!-- recent:end -->
