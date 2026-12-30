# AGENTS

> 跨仓库起点：E:\ai_project\home\AGENTS.md —— 其它仓库的路径、数据目录、门禁清单、skill 落位规则都在那；本文件只写本仓库自己的规矩。

本文件是玄枢 v2 仓库的 agent 工作入口（已脱离 DSH 外壳与旧插件体系，见 `docs/adr/0018-v2-standalone-app-architecture.md`）。

## 开始任务

1. 检查 `git status`，确认当前分支和已有改动，保留与本任务无关的文件。
2. 探索业务前读 [领域文档配置](docs/agents/domain.md)，使用根目录 `CONTEXT.md` 的术语，并读取触及的 ADR（`docs/adr/`）。
3. 按用户指定阶段交付：授权范围内的修复、验证与清理直接落地，不改动无关文件。

## 按任务读取

| 触发条件 | 必读文档与用途 |
|---|---|
| 取票、编写 spec、创建或更新 issue | [Issue tracker](docs/agents/issue-tracker.md)：GitHub Issues 的操作与票据约定 |
| 确定领域术语、业务关系或产品边界 | [Domain docs](docs/agents/domain.md)：术语表、产品文档与 ADR 的职责 |
| 无头 CLI / BOT 接入、四段式答复或三档安全门 | [xuanshu-agent](.agents/skills/xuanshu-agent/SKILL.md)、[Agent CLI 手册](docs/runbook/agent-cli.md)、[ADR-0019](docs/adr/0019-agent-native-cli-and-structured-output.md) |
| 端到端模拟真实用户验证玄枢 v2 | [verify-xuanshu-v2](.agents/skills/verify-xuanshu-v2/SKILL.md)：隔离 home 的真实 Edge 17 条全旅程验证与零依赖 9 项定量 UX 体检（支持 `--with-real-horosa` / `--only`） |
| 改动 Horosa 租约锁或 Agent 两段式确认凭证 | [verify-xuanshu-formal](.agents/skills/verify-xuanshu-formal/SKILL.md)：穷举 BFS 并发状态机检验 + 6 项注错自证 + 反例回放（配合 `/statechart` 解读） |
| 安装、启动或迁移运行环境 | [Home 手册](docs/runbook/home.md)、[Horosa 手册](docs/runbook/horosa.md)、[桌面壳清单](docs/runbook/desktop-v2-checklist.md) |
| 创建 worktree、分派并行实现或合并工作树成果 | [并行实现](docs/agents/parallel-work.md)：起树入口、依赖链接与合并顺序 |
| 清理 worktree、依赖目录或测试临时目录 | 先读 [并行实现 §2](docs/agents/parallel-work.md#2-junction-跟穿禁令)，再使用 `pnpm cleanup:worktrees` |
| 运行 code-review、两轴复核或复核本轮 diff | [复核清单](docs/agents/review-checklist.md)：真实入口、夹具、跨包契约与运行时 API 检查 |

## 验证与交付

- **统一门禁**：CI 级变更前跑 `pnpm gate:ci`（`contracts → typecheck → test:v2 → build:v2 → verify:agent-cli → verify:formal`）；改动界面、主题、交互或发版前跑 `pnpm gate:full`（追加零依赖 9 项定量 UX/金丝雀体检 `pnpm verify:ux` 与 17 条真实 Edge 全旅程 `pnpm verify:journeys`；本机有 `horosa-skill v0.57.0` 时可附 `-- --with-real-horosa`）。
- **文档变更**：检查 diff、链接及与现行代码的一致性；验证数字只抄工具真实输出。
- **隔离纪律**：开发与测试一律使用隔离 home（默认 `.xuanshu-dev` 或临时目录），严禁读写 `~/.dsh`；密钥永不回显、永不进入备份。
- **清理目录**：worktree 的 `node_modules` 是指向主仓的 junction，`Remove-Item -Recurse` 会跟穿它删掉主仓真件 —— 一律用 `pnpm cleanup:worktrees`。
- **文档边界（ADR-0016）**：长期只留 ADR（为什么这样定）与意图（要什么），不写过程性交付规格、票面或复核报告。

## 规则 → 机械门禁对照表（`/correct`）

| 历史易犯错误类别 | 强制执行的机械门禁 | 失败时的修复指向 |
|---|---|---|
| CLI 命令与 `xuanshu-agent/SKILL.md` 漂移或泄漏 `cang` 命令 | `scripts/check-contracts.mjs` (a) | 同步 `packages/xuanshu-cli/src/commands/` 与 `.agents/skills/xuanshu-agent/SKILL.md` |
| 重复定义 `HOROSA_LEASE_*` / `APP_VERSION` 或子包版本错位 | `scripts/check-contracts.mjs` (b)(c) | 统一从 `horosa-lease.mjs` / `constants.mjs` 导入 |
| 跨模块复制路径规范化/祖先 realpath 辅助导致软链/Windows 大小写绕过 | `scripts/check-contracts.mjs` (f) + `paths-and-formal-invariants.test.mjs` | 统一从 `packages/xuanshu-core/src/paths.mjs` 导入 |
| 验证地图/工作树 `registerHooks`/形式化技能与代码脱节 | `scripts/check-contracts.mjs` (d)(g) | 按 `/maintain-verification-skill` 同步 `features/README.md` 与 `verify-xuanshu-formal` |
| 裸 `.listen(0)` 落到 WHATWG 禁用端口致浏览器 `ERR_UNSAFE_PORT` | `scripts/check-contracts.mjs` (h) + `net.test.mjs` | 改用 `@xuanshu/core` 的 `listenAvoidingUnsafePorts` / `getSafeFreePort` |
| 并发启动锁/死租约卡死/PID 复用误杀/陈旧确认凭证静默覆盖 | `scripts/formal/verify-formal.mjs` + `paths-and-formal-invariants.test.mjs` | 保持 `.reclaim` 互斥、起前清死租约、fail-closed cmdline 与 `baseUpdatedAt`/`baseGeneratedAt` 绑定 |
| 前端覆盖层双 `Escape`、`Ctrl+K` 绕过脏保护、跨会话流互相误杀、热区过小 | `packages/xuanshu-web/test/ux-regressions.test.ts` + `scripts/verify-ux.mjs` | 复用 `useDialogEscape`、`requestOpenPuEdit`、`SessionStreamRegistry` 与 `>=24px` 按钮尺寸 |

## Git 分支与 PR 流程硬底线

- 本地已挂 `git-guard` 钩子，拦截直接提交/推送到 `main`；只放行合并收口或运维快进。
- 开发一律走英文短名临时分支 + 隔离 worktree（`node scripts/worktree-create.mjs <name> --base main --branch <branch>`），不在主检出施工。
- 大改、重构、上线前：自测通过后走 `python E:\ai_project\home\tools\gh-push\gh_push.py --dir <wt> --branch <branch>` 推临时分支，再用 `gh pr create --body-file` 开人话 PR；经独立测试锁 `HEAD_SHA` 后服务端合并并自动删枝。
- 稳定节点用 `python E:\ai_project\home\tools\gh-push\gh_push.py --dir <wt> --tag <tag>` 打标签。
- 清理 worktree 一律走 `pnpm cleanup:worktrees`，严禁 `Remove-Item -Recurse` 或 `git worktree remove` 跟穿 junction。
