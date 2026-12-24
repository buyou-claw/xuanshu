# 玄枢 v2 用户旅程验证地图

本目录是玄枢 v2 面向用户行为的长期验证真源。阅读索引后再驱动应用，按对应功能文件执行真实操作并保存证据。

## Baseline preconditions

- 前端产物已构建（`packages/xuanshu-web/dist/index.html` 存在；缺件先跑 `pnpm build:v2`）。
- 每次验证使用全新的临时 `XUANSHU_HOME` 与临时端口（绝不复用用户的 `~/.dsh` 或 `.xuanshu-dev`）。
- 运行前与重启后均须执行 `/api/health` Doctor 检查，确认 `isolatedFromDsh: true`、`schemaVersion >= 2`、`ftsEnabled: true`。
- 默认使用本机系统 Edge（`channel: 'msedge'`）与回环 mock OpenAI SSE 服务（确定性模拟 `reasoning_content`、上限耗尽、半截截断、合参单路失败与判官降级、谱/沉淀/配方 JSON）。真机核验真实 OpenCode Go 与 `horosa-skill v0.57.0` 另作补充记录。
- 严禁在报告、截图或日志里输出明文 API 密钥或 `horosa-mcp.token`。

## Driving conventions

- 全程通过 Playwright 真实点击、输入、按键驱动，禁止 `force: true`、禁止绕过界面直调写接口造业务数据。
- 优先使用 ARIA 角色（`dialog`、`tab`、`button`）、精确标签、占位符和路由，避免依赖 `div.fixed` 或 DOM 位置。
- 每个变更操作必须经过「第二视角读回」（跳转重开 / 整页刷新 / 完全停服重启 + 只读 SQLite `sessions`、`messages`、`touch_ledger`、`shiji_entries` 或磁盘文件校验）。
- 清理阶段只关闭本轮持有的实例并删除临时 `XUANSHU_HOME`，保留 `ux-reports/` 下的全部证据。

## Proof and skip reporting

- 每步关键操作同时保存截图（`screens/*.png`）与可访问性树（`screens/*.aria.txt`）。
- `report.json` 记录 Doctor 结果、10 条旅程 PASS/FAIL、已知产品缺陷观察项（`knownBugsObserved`）、控制台/页面错误、SQLite 与备份哈希校验及端口释放状态。
- 已知产品缺陷不得通过弱化断言掩盖；未修复前单独在 `knownBugsObserved` 与各文件 `Gotchas` 如实记录。

## Feature entry contract

每个功能文件以 H1 标题与一段用户视角说明开头，依次固定包含四个 H2：

1. `Sub-features`
2. `How to get to it (user POV)`
3. `Driving it with verify-xuanshu-v2`
4. `Gotchas`

## Features

- [01 · 冷启动出盘与修改出生信息](./01-coldstart-bazi.md)
- [02 · AI 模型配置与推理流式问事](./02-model-and-consult.md)
- [03 · 谱管理与沉淀确认闭环](./03-pu-and-sediment.md)
- [04 · 藏库登记与永不上 AI 边界](./04-cang-and-isolation.md)
- [05 · 多 AI 合参与工坊配方](./05-bestof-and-recipes.md)
- [06 · 主动触达、数据备份与重启持久化](./06-touch-data-restart.md)
- [07 · 扫描目录、事记与底稿](./07-scan-shiji-digao.md)
