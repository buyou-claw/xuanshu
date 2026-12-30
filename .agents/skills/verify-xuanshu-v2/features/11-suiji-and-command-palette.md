# 只读随记与全局命令面板（Ctrl+K）

覆盖「档案」底部常驻的只读 `随记` 检索区（严格按主视角 `self` 隔离，与事记/谱/底稿解耦）以及全局 `Ctrl+K` `CommandPalette`（键盘导航、深链跳转、切换谱时的未保存编辑拦截与顶层 `Escape` 仲裁）。

## Sub-features

- `suiji-readonly-and-filter` `/archive/*` 底部渲染 `aria-label="随记（只读 · 与事记/谱/底稿独立）"`，调用 `GET /api/suiji?profileId=self`，仅显示未软删的主视角随记；支持关键词搜索、起止日期过滤、`清空筛选` 与 `刷新随记`，且随记内容不串入底稿/谱/事记。
- `command-palette-keyboard` 任意页面按 `Ctrl+K`（或点侧栏 `跳转或搜索…`）打开 `role="dialog"` `aria-label="命令面板"`，焦点自动落入 `role="combobox"`，支持 `ArrowDown`/`ArrowUp`/`Home`/`End`/`Enter` 导航跳转页面或具体会话/谱。
- `command-palette-dirty-guard` 当 `PuEditDrawer` 处于 `未保存` 脏态时，通过 `Ctrl+K` 切换到另一份谱或路由不会静默丢弃草稿，而是先弹出 `还有未保存的修改` 确认框。
- `command-palette-top-escape` 当 `CommandPalette` 叠开在 `PuEditDrawer`（或其他抽屉/弹窗）上方时，按一次 `Escape` 仅关闭最顶层的命令面板，不误关底层抽屉。

## How to get to it (user POV)

- 侧栏 `档案`（任一子页签底部）→ `随记（只读 · 与事记/谱/底稿独立）`。
- 全局快捷键 `Ctrl+K` 或侧栏按钮 `跳转或搜索…`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已通过 core/CLI 为 `self` 与非 `self` 视角各写入随记种子，且已存在至少两份用户谱。

- **Suiji isolation & filtering.** 打开 `/archive/digao`，核对随记区仅展示 `self` 条目不泄漏其他视角或软删条目；在 `搜索随记关键词` 输入唯一词验证命中、输入无匹配词验证空筛选文案，点 `清空筛选` 恢复。
- **CommandPalette nav, Escape stack & dirty guard.** 打开某份谱抽屉修改正文使其出现 `未保存` → 按 `Ctrl+K` 打开命令面板 → 按 `Escape` 验证仅命令面板关闭且编辑抽屉仍在且草稿未丢 → 再按 `Ctrl+K` 选另一份谱回车，验证弹出 `还有未保存的修改` 确认框且选 `继续编辑` 保留原草稿。

## Gotchas

- Web 端 `随记` 为只读视图，新增/删除随记通过无头 CLI（`xuanshu suiji add/delete`）完成；测试脚本可通过合法 core helper 准备种子再经浏览器验证读回与筛选。
