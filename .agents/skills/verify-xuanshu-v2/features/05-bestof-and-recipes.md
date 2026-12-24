# 多 AI 合参与工坊配方

进阶用户路径：在「问事」开启多 AI 合参并发 2–4 路作答（经确认弹窗后执行、单路失败隔离、判官无挂载且校验失败降级回落）并由人拍板；在次级入口「工坊 → 配方」创建修订配方草稿，仅在人显式点击 `我认为跑通了 → 导出配方` 后出现在问事 `临时挂载` 中。

## Sub-features

- `bestof-confirm-dialog` 发起合参前弹出 `确认发起 N 路多 AI 合参？`，点击 `确认发起合参` 后才调用。
- `bestof-isolation-fallback` 某一路失败时其他路照常完成，判官非 JSON 时显示 `判官说明 · 降级回落`。
- `bestof-decision-persist` 采用/合并/否决状态刷新后仍保留，历史追问不带被否决或未拍板轮次。
- `recipe-draft-hidden` 草稿态配方保存在 `skills/_drafts/`，不出现在问事 `临时挂载`。
- `recipe-export-mount` 点击 `我认为跑通了 → 导出配方` 写入 `skills/<slug>/SKILL.md` 后立即可在问事 `临时挂载` 选用。

## How to get to it (user POV)

- 侧栏 `问事` → 底部工具条 `合参模式` → `2路`/`3路`/`4路` → `发起 N 路合参` → 确认弹窗 `确认发起合参`。
- 侧栏 `工坊` → `配方` → `新建` → 对话修订 → `我认为跑通了 → 导出配方`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 回环 mock LLM 支持 `[BESTOF]`（第 1 路正常，第 2 路 HTTP 500，判官返回非 JSON）与配方修订 JSON。

- **Best-of run.** 在 `/consult` 切 `合参模式`（`2路`），先发含 `[BESTOF-FAIL]` 的问题（第 1 路成功、第 2 路 HTTP 500），断言弹出 `确认发起 2 路多 AI 合参？` → 点 `确认发起合参` → 核对 `仅 1 路成功返回` 并记录 `knownBugsObserved.bestOfFailedCandidateAdoptEnabled` 后采用第 1 路；再发含 `[BESTOF-JUDGE]` 的问题（2 路均成功、判官非 JSON），断言出现 `结构化判定不可用` 后采用第 1 路并保存 `09-bestof-round.png`。
- **Recipe draft vs export.** 切 `/workshop` 点 `新建`，填 `验证配方` 点 `建`，发修订指令 `增加复核步骤` 确认 `SKILL.md` 预览更新；去 `/consult` 开 `临时挂载` 断言**不含** `验证配方`；回 `/workshop` 点 `我认为跑通了 → 导出配方`，保存 `10-workshop-exported.png`；再开 `/consult` `临时挂载` 断言**包含** `验证配方` 且磁盘存在 `SKILL.md`。

## Gotchas

- 已知待修缺陷：失败候选卡片仍渲染空白正文和可点的 `采用这一路`；全路失败时仍可点 `合并各路要点`；已取消的合参轮次刷新后按普通未决轮次展示；已导出配方再次对话修订只改 `_drafts/` 不同步 `SKILL.md` 且无脏标；导出名含 `cang`/`credential`/`.dsh` 子串会被 `routes.mjs` 子串规则误拦 HTTP 403；配方无删除/重命名/取消导出功能；`MountDrawer` 预算显示未反映多挂载级联裁剪。
