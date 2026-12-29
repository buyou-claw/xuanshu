# 并行实现（worktree / 多 agent）

> 什么时候读：需要开独立 worktree 或并行推进多个任务时读本页。

## 1. 起工作树（唯一入口）

在主仓根执行：

```bash
node scripts/worktree-create.mjs <name> --base main
```

- 自动完成：建树（`.scratch/worktrees/<name>`）+ 建分支（默认 `fix/<name>`）+ 只链依赖（根 `node_modules` 与已存在的 `packages/*/node_modules`）。
- `--dry-run` 仅打印计划；`--branch <name>` 覆盖分支名。
- **当前现状（2026-12-27）**：主检出在 `fix/retro-all`，相对 `main`（`9db1539`）领先 9 笔待并回 main（`git rev-list --left-right --count main...HEAD` = `0 / 9`）；新 worktree 仍以 `--base main` 为准，合并前先确认这 9 笔已合入。

## 2. junction 跟穿（禁令）

- worktree 的 `node_modules` 是指向主仓的 junction/symlink；**严禁**对 worktree 或依赖目录使用 `Remove-Item -Recurse` 或 `git worktree remove`（会跟穿删除主仓真件）。
- 清理 worktree 一律使用：`pnpm cleanup:worktrees`（先证 branch tip 为 `HEAD` 祖先 → 摘除链接本身 → 移除目录）。预览名单：`pnpm cleanup:worktrees -- --dry-run`。

## 3. 验证与合并顺序

1. 合并前在分支上执行 `pnpm verify:all`（worktree 内按 §4 加 `--config.verify-deps-before-run=false`）。
2. 涉及界面或核心链路时补跑 `pnpm verify:journeys`；改动无头 CLI 或底座链路时补跑 `pnpm verify:agent-cli`（本机有 `horosa-skill v0.57.0` 时均加 `-- --with-real-horosa`）。
3. 报告前确认主分支最新进度已合入，避免遗漏未并回提交。

## 4. Junction worktree 实测坑点与可选钩子

- **pnpm 11 `ERR_PNPM_UNSAFE_MODULES_DIR`**：因 worktree 的 `node_modules` 链接到主仓，pnpm 11 运行脚本前会报 `ERR_PNPM_UNSAFE_MODULES_DIR`；在 worktree 内运行脚本统一使用 `pnpm --config.verify-deps-before-run=false <script>`。
- **Node 子进程测试的 `@xuanshu/core` 解析**：直接 `spawn node packages/xuanshu-cli/src/cli.mjs` 会经由主仓 `node_modules` 联接解析到主仓旧版 `@xuanshu/core`；worktree 内编写或运行 `@xuanshu/cli` 子进程测试一律使用 `packages/xuanshu-cli/test/helpers/run-cli.mjs`（通过 Node 24 `module.registerHooks` 将 `@xuanshu/core` 及其子路径映射到当前 worktree 源码）。
- **可选预提交钩子**：仓内跟踪了 `.githooks/pre-commit`（调用 `scripts/check-contracts.mjs`），需在本地按需手动启用：`git config core.hooksPath .githooks`。
