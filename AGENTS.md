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
| 端到端模拟真实用户验证玄枢 v2 | [verify-xuanshu-v2](.agents/skills/verify-xuanshu-v2/SKILL.md)：隔离 home 的真实 Edge 全旅程验证（支持 `--with-real-horosa`） |
| 安装、启动或迁移运行环境 | [Home 手册](docs/runbook/home.md)、[Horosa 手册](docs/runbook/horosa.md)、[桌面壳清单](docs/runbook/desktop-v2-checklist.md) |
| 创建 worktree、分派并行实现或合并工作树成果 | [并行实现](docs/agents/parallel-work.md)：起树入口、依赖链接与合并顺序 |
| 清理 worktree、依赖目录或测试临时目录 | 先读 [并行实现 §2](docs/agents/parallel-work.md#2-junction-跟穿禁令)，再使用 `pnpm cleanup:worktrees` |
| 运行 code-review、两轴复核或复核本轮 diff | [复核清单](docs/agents/review-checklist.md)：真实入口、夹具、跨包契约与运行时 API 检查 |

## 验证与交付

- **代码变更**：交付前运行 `pnpm verify:all`；改动界面或核心链路时补跑 `pnpm verify:journeys`，改动无头 CLI 或底座链路时补跑 `pnpm verify:agent-cli`（本机有 `horosa-skill v0.57.0` 时均加 `-- --with-real-horosa`）。
- **文档变更**：检查 diff、链接及与现行代码的一致性；验证数字只抄工具真实输出。
- **隔离纪律**：开发与测试一律使用隔离 home（默认 `.xuanshu-dev` 或临时目录），严禁读写 `~/.dsh`；密钥永不回显、永不进入备份。
- **清理目录**：worktree 的 `node_modules` 是指向主仓的 junction，`Remove-Item -Recurse` 会跟穿它删掉主仓真件 —— 一律用 `pnpm cleanup:worktrees`。
- **文档边界（ADR-0016）**：长期只留 ADR（为什么这样定）与意图（要什么），不写过程性交付规格、票面或复核报告。
