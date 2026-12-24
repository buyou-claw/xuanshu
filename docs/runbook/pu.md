# Runbook · 谱管理

> 上位决策：`docs/adr/0005-modules-are-information-not-capability.md`、`docs/adr/0018-v2-standalone-app-architecture.md`。
> 实现：`packages/xuanshu-core/src/pu.mjs`、`packages/xuanshu-server/src/routes.mjs`。

- 入口：「档案 → 谱」（`GET/POST/DELETE /api/pu`）。
- 级别分为基础输入级（`base`）与可选输入级（`optional`），均非必填；`_base` 为系统保留目录（由八字快照自动维护），用户创建 `_base` 会被硬拒绝。
- 创建与沉淀均遵守**人工确认硬门**：生成预览（`POST /api/pu/generate-preview`、`POST /api/consult/sessions/:id/sediment/plan`）不会写盘，只有用户在界面确认后才原子写入 `<dataDir>/pus/<slug>/`（`manifest.md`、`content.md`、`summary.md`）。
- 谱保持纯数据，不含执行逻辑。
