# 玄学底座动态技法与多技法合参（HecanCard）

覆盖「设置 → 玄学底座」动态 MCP 技法发现与只读白名单治理、问事按需检索/调用底座技法及 `ToolCallStrip` 依据卡回读，以及「底座 · 多技法合参」并行术数收敛卡片（`HecanLaunchModal` → `HecanCard`）。

## Sub-features

- `horosa-dynamic-catalog` `/settings/horosa` 展示回环连接状态、动态发现总数、只读放行计数、写/管理类拦截计数、分类网格与常驻只读技法列表。
- `consult-auto-tools-evidence` 问事底栏 `底座技法`（`aria-pressed`）开启时按需执行 `xuanshu_search_horosa_tools` 与只读技法调用，气泡上方落盘 `ToolCallStrip`（`aria-expanded` 展开可见 `来源工具：`、`口径参数：`、`关键结果：` 与 `依据已取` 徽标），重启后可完整回读。
- `hecan-launch-and-card` 问事底栏点击 `底座 · 多技法合参` 打开 `HecanLaunchModal`（`发起底座「多技法合参」`），选择路数/技法并提交后调用 `POST /api/consult/sessions/:id/hecan`，渲染 `aria-label="底座多技法合参依据卡"`（含 `收敛判断` 与可折叠各路 `HecanLaneRow`），刷新与重启后完整可读。
- `horosa-write-policy-block` 写/管理类工具（如 `horosa_memory_record_answer`、`horosa_profile`）与敏感路径参数（`~/.dsh`、`credentials/`、`cang/` 含符号链接祖先）在工具策略层硬拦截。

## How to get to it (user POV)

- 侧栏 `设置` → `玄学底座`（`/settings/horosa`）→ `刷新技法清单` / `启动底座`。
- 侧栏 `问事` → 底部工具条 `底座技法` / `底座 · 多技法合参`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 回环 mock MCP（或 `--with-real-horosa` 真底座）已就绪，且已配置模型与命盘档案。

- **Catalog check.** 在 `/settings/horosa` 核对 `回环就绪`、`可用技法动态发现` 及精确计数（mock 为 9 项、拦截 2 项；真底座 `>=100` 项）。
- **On-demand tool evidence.** 在 `/consult` 确认 `底座技法` `aria-pressed="true"`，发送 `[HOROSA-TOOL]`，断言 `horosa_cn_huangli` 的 `ToolCallStrip` 渲染 `依据已取` 并展开核对来源/参数/结果。
- **Multi-technique Hecan.** 在 `/consult` 点 `底座 · 多技法合参`，填问题、选 `2 路` 或勾选只读技法点 `发起多技法合参`，断言 `aria-label="底座多技法合参依据卡"` 渲染收敛判断并可展开单路 `HecanLaneRow`，刷新页面确认从 SQLite 完整回读。

## Gotchas

- `底座 · 多技法合参` 是术数证据层并行（不依赖内部 LLM 即可执行），与输出层的 `多 AI 合参（输出层）` 分属不同入口。
- 底座离线时 `POST /api/consult/sessions/:id/hecan` 返回 HTTP 503 并持久化诚实离线卡片，绝不伪造术数结论。
