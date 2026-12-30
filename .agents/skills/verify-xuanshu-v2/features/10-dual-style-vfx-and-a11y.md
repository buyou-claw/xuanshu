# 双视觉风格 2×2 矩阵、灵脉星图与定量 UX 体验

覆盖「设置 → 外观」的 `星穹五行`（`astral`）与 `素雅笺纸`（`paper`）× 浅/深/跟随系统 2×2 组合切换、交互式五行灵脉星图（`WuXingStarMap`）、轻量光尘粒子与 `prefers-reduced-motion` 静止纪律，以及由 `scripts/verify-ux.mjs` 驱动的 9 项定量 UX 探针与 9 项金丝雀变异防线。

## Sub-features

- `dual-style-2x2-persistence` 在 `/settings/appearance` 切换 `astral`/`paper` 与 `light`/`dark`，实时更新 `<html data-style data-theme>` 并持久化至 `localStorage`（`xuanshu-v2-style` / `xuanshu-v2-theme`），刷新后保持不变。
- `wuxing-starmap-linkage` `astral` 风格下在 `/archive/mingpan` 渲染 `WuXingStarMap`（`role="img"`），点击五行节点（如 `聚焦火行`）更新 `aria-pressed` 与六柱 `data-wx-lit`/`data-wx-dim` 联动，点击 `清除联动` 恢复。
- `paper-vfx-and-reduced-motion` 切到 `paper` 风格后移除粒子 `<canvas>` 与星图装饰；系统开启 `prefers-reduced-motion: reduce` 时禁用粒子与轨道/流光动画。
- `ux-9-probes-and-canaries` `node scripts/verify-ux.mjs` 使用零 Playwright 依赖的真实 Edge CDP，在 `1280×900`（2×2 全组合）与 `1024×768` 下对核心页面执行 9 项定量探针（水平溢出、文字截断、文字重叠、主控遮挡、热区最小尺寸、WCAG 计算对比度、破损媒体、无障碍标签、Toast 遮挡），并运行 9 项活体 DOM 变异金丝雀逐一抓红自证。

## How to get to it (user POV)

- 侧栏 `设置` → `外观`（`/settings/appearance`）。
- 侧栏左下角一键明暗切换（`aria-label="切换为深色模式"` / `切换为浅色模式"`）。
- 侧栏 `档案` → `role="tab"` `命盘` → 五行灵脉星图。

## Driving it with verify-xuanshu-v2

Preconditions:

- 前端产物已构建，隔离实例已启动且包含命盘、谱、藏库与问事测试数据。

- **2×2 style switching.** 打开 `/settings/appearance`，依次切换 `素雅笺纸` 与 `星穹五行`、`深色` 与 `浅色`，校验 `<html data-style>` / `<html data-theme>` 与刷新持久化，并确认 `paper` 下无 `canvas[data-particle-preset]`。
- **Quantitative UX & canary gate.** 运行 `node scripts/verify-ux.mjs`，断言 2×2 × 多视口场景 0 项基线外高危缺陷、减动效模式下粒子停绘、9/9 金丝雀变异全部按预期抓红，并目视检查 `ux-reports/verify-ux-*/` 实拍截图。

## Gotchas

- `SpiritParticles` 仅在 `visualStyle === 'astral'` 且非 `prefers-reduced-motion: reduce` 时渲染。
- 计算对比度探针必须沿 DOM 祖先链合成半透明背景并裁剪到可见滚动容器矩形，避免屏幕外滚动项误报。
