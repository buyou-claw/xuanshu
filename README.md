# 玄枢 XuanShu

**玄枢 · 个人的 AI 化入口** —— 玄学为地基，谱为血肉，你为中枢。

独立、本地优先的个人 AI 工具：以开源玄学底座 **horosa-skill v0.57.0**（本地回环 MCP）为底层地基，脱离 DSH 外壳与插件体系，自持 **嵌入式 SQLite（`node:sqlite` + FTS5）+ 人类可读数据目录 + 独立 REST/SSE 服务 + 独立 Web 工作台 + 纯模块桌面看护壳**（见 `docs/adr/0018-v2-standalone-app-architecture.md`）。**拍板权永远在人。**

- 单用户、本地部署、开源（AGPL-3.0-only）、无账号体系
- 运行要求：Node `>= 24.0.0`、pnpm `11.21.0`
- 玄学底座：`horosa-skill v0.57.0`（交互参考 `Horosa-Windows v3.17.0`）—— 单源钉版 `scripts/setup/horosa-v2-pin.json`

## 仓库结构

| 路径 | 职责 |
|---|---|
| `packages/xuanshu-core/` | 零外部宿主耦合的核心域模块（隔离 home 硬门、SQLite 迁移与 FTS5、多提供商流式与隔离凭据、horosa v0.57.0 托管、多人八字命盘档案、谱、藏库物理隔离、事记与底稿、临时挂载、多 AI 合参、沉淀、配方、触达调度、桌面通知适配器、数据统计与 SHA256 备份） |
| `packages/xuanshu-server/` | 本地回环 HTTP + SSE 服务（默认 `http://127.0.0.1:4318`），托管 API、持久化定时器、启动补课与前端静态产物 |
| `packages/xuanshu-web/` | 独立 Web 工作台（Vite + React + TypeScript + Tailwind CSS）：今日（含 6 柱互动命盘与多人档案切换）/ 问事（聊问合一、合参、沉淀、临时挂载）/ 档案（底稿、谱、事记、命盘）/ 藏库（永不上 AI）/ 工坊·配方 / 设置 |
| `packages/xuanshu-desktop/` | 独立桌面壳看护与回环通知纯模块（子进程看护状态机、单实例锁、Bearer 鉴权 `/v1/notify` 端点；零 DSH 依赖） |
| `scripts/dev-v2.mjs` | 启动隔离开发实例（默认 `.xuanshu-dev`，硬拒 `~/.dsh`） |
| `scripts/setup-v2.mjs` | 校验钉版 `horosa-skill v0.57.0` 制品 SHA256、本地运行时与回环端口 |
| `scripts/cleanup-worktrees.mjs` / `worktree-create.mjs` | 安全创建与清理 junctioned worktree |
| `.agents/skills/verify-xuanshu-v2/` | 隔离 home 真实系统 Edge 全旅程验证脚本（支持 `--with-real-horosa`） |

## 常用命令

```bash
pnpm install --frozen-lockfile              # 安装工作区依赖（5 个项目）
pnpm dev                                    # 启动隔离开发实例（默认 http://127.0.0.1:4318，数据在 .xuanshu-dev）
pnpm verify:all                             # 执行 typecheck:v2 && test:v2 && build:v2
pnpm test:v2                                # 运行 v2 单测与端到端集成测试
pnpm verify:journeys                        # 隔离 Edge 全旅程验证（离线 mock 推理 LLM）
pnpm verify:journeys -- --with-real-horosa  # 同上，并托管拉起真实 horosa-skill v0.57.0 MCP 校验八字与黄历
node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev
```

## 文档索引

| 文档 | 内容 |
|---|---|
| `CONTEXT.md` | 领域术语表（底座/谱/藏/底稿/问事/工作流/多 AI 合参/日课/沉淀…） |
| `product-definition.md` / `xuanshu-portrait.md` | 产品意图与画像 |
| `docs/adr/` | 架构决策记录（现行主干：`0018` 独立应用架构、`0003` 藏不上 AI、`0004` 钉版、`0005` 谱是信息、`0008` horosa 托管、`0013` 事记、`0016` 代码即真源、`0017` 任务级实操评估） |
| `docs/runbook/` | 操作手册（`home.md` / `horosa.md` / `pu.md` / `setup.md` / `desktop-v2-checklist.md`） |
| `docs/agents/` | agent 工作流约定（issue tracker / domain docs / 并行实现 / 复核清单） |

> 文档边界（ADR-0016）：**代码与测试是唯一事实真源**；过程性交付规格、票面与旧 v1/DSH 迁移产物已随 `#100` 退役（历史记录保留在 git 历史中）。

## 当前状态与验证（2026-12-24）

- **v2 独立架构与 `#100` 旧代码退役已完成**：已移除 `xuanshu-client`、`xuanshu-host`、`xuanshu-shell`、`profile/`、`tests/`、`vitest.config.mjs` 及旧 DSH 耦合脚本/依赖（`@deepseek-ai/dsh-native-command`、`yaml`），CI（`.github/workflows/verify.yml`）已切换至 Node 24 + `typecheck:v2` + `test:v2` + `build:v2`。
- **`pnpm verify:all`（真实工具输出）**：
  - `pnpm install --frozen-lockfile`：`Already up to date`（5 个工作区项目，1.8s）
  - `pnpm typecheck:v2`：`tsc --noEmit -p tsconfig.json` 通过（0 错）
  - `pnpm test:v2`：**Test Files 12 passed (12) · Tests 47 passed (47)**（10.50s）
  - `pnpm build:v2`：`dist/assets/index-DVy9en-R.js 558.41 kB │ gzip: 164.53 kB`，`dist/assets/index-BshARfzU.css 51.18 kB │ gzip: 9.65 kB`（9.93s）
- **`node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev`**：4/4 项 `ok: true`（`horosa-skill v0.57.0` wheel 5,302,362 B 与 runtime 563,579,231 B SHA256 校验通过，本机 `C:\horosa` 就绪）。
- **真实系统 Edge 全旅程验证（`--with-real-horosa`）**：**12/12 PASS**（真实 `horosa-skill v0.57.0` MCP 出盘与黄历、多人命盘档案新增/切换/持久化/删除、桌面壳回环 Bearer 通知投递 `notify=3`、16 项备份 SHA256 校验、零未预期控制台报错、端口与临时目录全部释放）。报告：`ux-reports/verify-xuanshu-v2-2026-12-24T13-12-33-554Z/report.json`。

## 许可

AGPL-3.0-only（与上游 `horosa-skill` 同许可）。玄学计算能力不自造——全部来自上游 `horosa-skill`。
