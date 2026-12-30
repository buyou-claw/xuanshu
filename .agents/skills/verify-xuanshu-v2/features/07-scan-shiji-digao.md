# 扫描目录、事记与底稿

用户可在「设置 → 扫描目录」登记外部工作区（自动校验路径合法性、Windows 大小写归一化与藏库隔离重叠）并配置排除规则、触发扫描生成「档案 → 事记」（仅读项目说明元信息，不读代码正文）；删除事记写墓碑防止重扫重生且支持恢复；移除目录即时刷新为 `已冻结`；「档案 → 底稿」为纯派生双段汇总并显式呈现 AI 降级说明。

## Sub-features

- `scan-exclude-rules` 添加目录前校验绝对路径与目录存在性并硬拒与藏库重叠路径；扫描跳过排除规则目录（如 `node_modules`）与藏库路径。
- `shiji-tombstone-restore` 手动删除事记写入 `deleted_at` 墓碑，重扫不再生；切 `已删除（可恢复）` 点 `恢复` 后重新活跃。
- `shiji-freeze-on-remove` 移除扫描目录后前端即时刷新事记列表，不刷新整页即可看到 `已冻结` 徽标且数据库写入 `frozen_at`。
- `digao-derived-refresh` `刷新底稿` 汇总基础谱、项目、已导出配方与非删除事记，与 `<dataDir>/digao/digao.md` 一致，阅读视图如实展示回退说明 `note`。

## How to get to it (user POV)

- 侧栏 `设置` → `扫描目录`（`/settings/scan`）。
- 侧栏 `档案` → `role="tab"` `事记`（`活跃事记` / `已删除（可恢复）`）。
- 侧栏 `档案` → `role="tab"` `底稿`（`阅读视图` / `原始文档` / `刷新底稿`）。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已在临时目录构造 `<ws>/proj-alpha/README.md`、`<ws>/proj-beta/README.md` 与 `<ws>/node_modules/ignored/README.md`。

- **Add, scan & exclude.** 进 `/settings/scan` 粘贴 `<ws>` 点 `添加` 再点 `立即扫描`；在 `/archive/shiji` 断言 `proj-alpha`、`proj-beta` 在 `活跃事记` 且 `ignored` 未出现。
- **Tombstone & restore.** 对 `proj-alpha` 点 `删除` → `确认删除`，回 `/settings/scan` 重扫，断言不在 `活跃事记` 而留在 `已删除（可恢复）`；点 `恢复` 后回到 `活跃事记`。
- **Digao refresh & immediate freeze.** 进 `/archive/digao` 点 `刷新底稿`，断言 `曾经做过什么` 含 `proj-alpha` 与 `proj-beta` 且与磁盘 `digao.md` 一致（保存 `07b-archive-digao.png`）；回 `/settings/scan` 移除 `<ws>` 后直接切 `/archive/shiji` 断言无需刷新即出现 `已冻结` 徽标。

## Gotchas

- 已知待观察项：孤儿事记墓碑当前按 `project_name` 回退匹配，不同扫描根下存在同名子目录时需留意区分。
