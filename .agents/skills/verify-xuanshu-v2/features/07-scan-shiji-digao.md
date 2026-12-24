# 扫描目录、事记与底稿

用户可在「设置 → 扫描目录」登记外部工作区并配置排除规则、触发扫描生成「档案 → 事记」（仅读项目说明元信息，不读代码正文）；删除事记写墓碑防止重扫重生且支持恢复；移除或丢失目录时事记自动冻结；「档案 → 底稿」为纯派生双段汇总，随源头刷新。

## Sub-features

- `scan-exclude-rules` 扫描自动跳过排除规则命中的目录（如 `node_modules`）。
- `shiji-tombstone-restore` 手动删除事记写入 `deleted_at` 墓碑，重扫不再生；切 `已删除（可恢复）` 点 `恢复` 后重新活跃。
- `shiji-freeze-on-remove` 移除扫描目录或目录离线后，对应事记冻结（`已冻结`），不被抹除。
- `digao-derived-refresh` `刷新底稿` 汇总基础谱、项目、已导出配方与非删除事记，并与 `<dataDir>/digao/digao.md` 一致。

## How to get to it (user POV)

- 侧栏 `设置` → `扫描目录`（`/settings/scan`）。
- 侧栏 `档案` → `role="tab"` `事记`（`活跃事记` / `已删除（可恢复）`）。
- 侧栏 `档案` → `role="tab"` `底稿`（`阅读视图` / `原始文档` / `刷新底稿`）。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已在临时目录构造 `<ws>/proj-alpha/README.md`、`<ws>/proj-beta/README.md` 与 `<ws>/node_modules/ignored/README.md`。

- **Add & scan.** 进 `/settings/scan` 粘贴 `<ws>` 点 `添加` 再点 `立即扫描`。
- **Verify active & excluded.** 进 `/archive/shiji`，断言 `proj-alpha` 与 `proj-beta` 在 `活跃事记` 中、`ignored` 未出现。
- **Tombstone & restore.** 对 `proj-alpha` 点 `删除` → `确认删除`，回 `/settings/scan` 再点 `立即扫描`；回 `/archive/shiji` 断言 `proj-alpha` 不在活跃列表而留在 `已删除（可恢复）`；点 `恢复` 后断言重回活跃列表。
- **Digao refresh.** 进 `/archive/digao` 点 `刷新底稿`，断言 `曾经做过什么` 含 `proj-alpha` 与 `proj-beta`，切 `原始文档` 确认与磁盘 `digao/digao.md` 内容一致。保存 `07b-archive-digao.png`。
- **Freeze probe.** 回 `/settings/scan` 删除 `<ws>`，不刷新直接切 `/archive/shiji` 按精确徽章 `getByText('已冻结', { exact: true }).count()` 记录 `knownBugsObserved.staleShijiAfterScanDirRemove`，随后整页刷新确认出现 `已冻结` 徽章且 SQLite `shiji_entries.frozen_at IS NOT NULL`。

## Gotchas

- 已知待修缺陷：前端 `removeScanDir` 删除目录后未刷新 `shiji` 列表，导致不刷新看不到 `已冻结`；墓碑按全局 `project_name` 而非 `(project_id, path)` 匹配，同名目录会互相冲突；`addProject` 不校验路径有效性且在 Windows 上区分大小写；`digao` 空态条件误判 `mode === 'empty'` 且吞掉 AI 回退原因 `note`；`扫描目录` 未排查与 `藏库` 的重叠路径（安全旁路风险）。
