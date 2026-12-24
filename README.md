# 玄枢 XuanShu

**玄枢 · 个人的 AI 化入口** —— 玄学为地基，谱为血肉，你为中枢。

独立、本地优先的个人 AI 工具：以开源玄学底座 **horosa-skill v0.57.0**（本地回环 MCP）为底层地基，脱离 DSH 外壳与插件体系，自持 **嵌入式 SQLite（`node:sqlite` + FTS5）+ 人类可读数据目录 + 独立 REST/SSE 服务 + 独立 Web 工作台 + 纯模块桌面看护壳**（见 [ADR-0018](docs/adr/0018-v2-standalone-app-architecture.md)）。**拍板权永远在人。**

- 单用户、本地部署、开源（AGPL-3.0-only）、无账号体系
- 运行要求：Node `>= 24.0.0`、pnpm `11.21.0`
- 玄学底座：`horosa-skill v0.57.0`（交互参考 `Horosa-Windows v3.17.0`）—— 单源钉版 `scripts/setup/horosa-v2-pin.json`

## 仓库结构

```text
packages/
  xuanshu-core/        核心域模块（隔离 home 硬门、SQLite + FTS5、多模型流式与隔离凭据、
                       horosa v0.57.0 托管、多人八字命盘档案、谱、藏库物理隔离、
                       事记与底稿、临时挂载、多 AI 合参、沉淀、配方、触达调度、
                       桌面通知适配器、数据统计与 SHA256 备份）
  xuanshu-server/      本地回环 HTTP + SSE 服务（默认 http://127.0.0.1:4318）
  xuanshu-web/         独立 Web 工作台（Vite + React + TypeScript + Tailwind CSS）
  xuanshu-desktop/     桌面壳看护与回环通知纯模块（子进程看护、单实例锁、Bearer /v1/notify）
scripts/
  dev-v2.mjs           启动隔离开发实例（默认 .xuanshu-dev，硬拒 ~/.dsh）
  setup-v2.mjs         校验 horosa-skill v0.57.0 制品 SHA256、本地运行时与回环端口
  worktree-create.mjs  安全创建 worktree（依赖链接）
  cleanup-worktrees.mjs  安全摘除 junction 后清理 worktree
  setup/horosa-v2-pin.json  唯一版本与 SHA256 钉版清单
docs/
  adr/                 现行架构决策记录（0003–0008、0013–0014、0016–0018）
  runbook/             运维手册（home / horosa / pu / setup / desktop-v2-checklist）
  agents/              协作指引（domain / issue-tracker / parallel-work / review-checklist）
.agents/skills/verify-xuanshu-v2/  隔离 home 真实系统 Edge 全旅程验证技能
```

## 快速开始

```bash
pnpm install --frozen-lockfile              # 安装工作区依赖（5 个项目）
pnpm dev                                    # 启动隔离实例（http://127.0.0.1:4318，数据在 .xuanshu-dev）
pnpm verify:all                             # 执行 typecheck:v2 && test:v2 && build:v2
pnpm test:v2                                # 运行全部 v2 单测与端到端集成测试
pnpm verify:journeys                        # 隔离 Edge 全旅程验证（离线 mock 推理 LLM）
pnpm verify:journeys -- --with-real-horosa  # 同上，并拉起本机 horosa-skill v0.57.0 MCP 实测八字与黄历
node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev
```

## 核心能力

- **今日**：直显完整 6 柱互动命盘（四柱 + 动态大运 / 流年 + 悬停详卡 + 四维面板 + 多人命盘档案切换）、一句开问与早晚时间轴（早间日课 / 晚间晚省）。
- **问事**：聊问合一工作台，支持流式回复与推理态展示、FTS5 全文检索、临时挂载预算裁剪（硬隔藏库与凭据）、多 AI 合参（单路失败隔离 + 判官降级 + 人工拍板）、以及沉淀到谱确认预览。
- **档案**：纯派生双段底稿、个人谱（人工确认硬门 + `_base` 保留保护）、事记（墓碑删除不重生 + 离线冻结 + 恢复）、只读命盘详情与多人切换。
- **藏库**：本地文件与文件夹指针登记（仅本地，物理隔离，永不进入 AI 上下文）。
- **工坊 · 配方**：草稿编写与人工导出 `SKILL.md` 后方可在问事中挂载。
- **设置**：内置 DeepSeek / OpenAI / OpenCode Go 等模型模板与隔离凭据存储、定时与通知（桌面壳回环 Bearer `/v1/notify` + 本机原生通知回落与测试按钮）、玄学底座健康面板、扫描目录与排除规则、数据体积统计与 SHA256 一键备份（排除凭据与底座运行时）、深浅双模主题。

## 文档索引

| 文档 | 内容 |
|---|---|
| [CONTEXT.md](CONTEXT.md) | 领域术语表（底座 / 谱 / 藏 / 底稿 / 问事 / 配方 / 合参 / 日课 / 沉淀） |
| [product-definition.md](product-definition.md) · [xuanshu-portrait.md](xuanshu-portrait.md) | 产品意图与画像 |
| [docs/adr/0018-v2-standalone-app-architecture.md](docs/adr/0018-v2-standalone-app-architecture.md) | 独立本地应用架构决策（及保留的 `0003–0008`、`0013–0014`、`0016–0017`） |
| [docs/runbook/](docs/runbook/home.md) | `home.md` / `horosa.md` / `pu.md` / `setup.md` / `desktop-v2-checklist.md` |
| [AGENTS.md](AGENTS.md) | Agent 工作入口与隔离/验证纪律 |

> 文档边界（ADR-0016）：**代码与测试是唯一事实真源**。旧 v1 / DSH 架构代码、被取代的 ADR（`0001`、`0002`、`0009`–`0012`、`0015`）、旧 `.codex` 验证技能与过程性文档已全部清理（历史记录见 git 历史）。

## 当前验证状态（2026-12-24）

- **`pnpm install --frozen-lockfile`**：`Already up to date`（5 个工作区项目，1.8s）
- **`pnpm verify:all`（真实工具输出）**：
  - `typecheck:v2`：`tsc --noEmit -p tsconfig.json` 通过（0 错）
  - `test:v2`：**Test Files 12 passed (12) · Tests 47 passed (47)**（15.12s）
  - `build:v2`：`dist/assets/index-B2XZecWs.js 553.42 kB │ gzip: 163.48 kB`，`dist/assets/index-woxq-Jtx.css 50.77 kB │ gzip: 9.59 kB`（21.72s）
- **`node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev`**：4/4 项 `ok: true`（`horosa-skill v0.57.0` wheel 与 runtime SHA256 校验通过）
- **真实系统 Edge 全旅程验证（`--with-real-horosa`）**：**12/12 PASS**（真实 `horosa-skill v0.57.0` MCP 出盘与黄历、多人命盘切换、桌面回环通知 `notify=3`、16 项备份 SHA256 校验、零未预期报错、全部端口与临时目录释放）—— 报告：`ux-reports/verify-xuanshu-v2-2026-12-24T13-12-33-554Z/report.json`

## 许可

AGPL-3.0-only（与上游 `horosa-skill` 同许可）。玄学计算能力不自造——全部来自上游 `horosa-skill`。
