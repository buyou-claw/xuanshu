# 并行实现（worktree / 多 agent）

> 什么时候读：需要开独立 worktree 或并行推进多个任务时读本页。

## 1. 起工作树（唯一入口）

在主仓根执行：

```bash
node scripts/worktree-create.mjs <name> --base main
```

- 自动完成：建树（`.scratch/worktrees/<name>`）+ 建分支（默认 `fix/<name>`）+ 只链依赖（根 `node_modules` 与已存在的 `packages/*/node_modules`）。
- `--dry-run` 仅打印计划；`--branch <name>` 覆盖分支名。

## 2. junction 跟穿（禁令）

- worktree 的 `node_modules` 是指向主仓的 junction/symlink；**严禁**对 worktree 或依赖目录使用 `Remove-Item -Recurse` 或 `git worktree remove`（会跟穿删除主仓真件）。
- 清理 worktree 一律使用：`pnpm cleanup:worktrees`（先证 branch tip 为 `HEAD` 祖先 → 摘除链接本身 → 移除目录）。预览名单：`pnpm cleanup:worktrees -- --dry-run`。

## 3. 验证与合并顺序

1. 合并前在分支上执行 `pnpm verify:all`（`typecheck:v2 && test:v2 && build:v2`）。
2. 涉及界面或核心链路时补跑 `pnpm verify:journeys`（本机有 `horosa-skill v0.57.0` 时加 `-- --with-real-horosa`）。
3. 报告前确认主分支最新进度已合入，避免遗漏未并回提交。
