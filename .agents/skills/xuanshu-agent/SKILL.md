---
name: xuanshu-agent
description: "Drive the local headless `xuanshu` CLI for XuanShu (玄枢) personal astrology & context ops. Use for day-1 `bazi` onboarding, daily `随记` capture/search, `问事`/`多 AI 合参`/`沉淀`, `谱`/`事记`/`底稿` queries & confirmed writes, `horosa` read-only tool calls, or pulling morning `日课` & evening `晚省`."
---

# 玄枢 Agent 操作契约（`xuanshu` CLI）

玄枢提供无头、用完即退的本地 `xuanshu` CLI（与桌面端共享 `~/.xuanshu`）。你只负责理解用户意图、按规范调用命令、把玄枢返回的确定性结构清晰呈现给用户——**绝不自行排盘或编造玄学数字**。

契约真源：[ADR-0019](../../../docs/adr/0019-agent-native-cli-and-structured-output.md)、[CONTEXT.md](../../../CONTEXT.md) 与实时输出 `xuanshu help`。

## 1. 调用与输出硬契约

- 每次调用 `stdout` 仅输出**单个** JSON 对象（`schema: "xuanshu/cli-result@1"`），日志走 `stderr`；若需核对精确参数，直接运行 `xuanshu help`。
- 退出码：`0` 成功；`1` 运行时/底座错误（`RUNTIME_ERROR`、`HOROSA_OFFLINE`、`HOROSA_RUNTIME_MISSING`、`HOROSA_PORT_OCCUPIED`、`TOOL_TIMEOUT`）；`2` 校验/策略/澄清/确认拦截（`INVALID_ARGS`、`POLICY_BLOCKED`、`HOROSA_CLARIFICATION_REQUIRED`、`CONFIRM_*`、`NOT_FOUND`、`NO_PROVIDER_CONFIGURED`）。
- 全局标志：`--home <dir>`（隔离测试/覆盖，硬拒 `~/.dsh`）、`--port <n>`（默认 `8765`）、`--json`（兼容开关，默认恒为 JSON）、`--ephemeral`（算力命令用完即退，不适用于 `horosa start`）、`--help`。
- 常用信封字段：`ok`、`command`、`mode`（`deterministic` / `hybrid`）、`perspective`（`{ id: "self", autoReset: true, targetId }`）、`responseStyle`（`four-part` / `receipt`）、`data`、`facts`、`evidence`、`clarification`、`renderHint`、`confirmation`、`error`。

## 2. 首日建档（Day-1 Onboarding）

首次使用且 `xuanshu bazi get` 返回 `state: "empty"` 时，先与用户逐项确认全部出生要素，缺一不猜：

1. 公历出生日期（`--date YYYY-MM-DD`）
2. 出生时间（`--time HH:mm`，24 小时制；不清楚时追问，不得默认 `12:00`）
3. 出生地点：先用 `xuanshu bazi cities --query <关键字>` 匹配内置城市（`--city`）；未命中或多匹配时展示候选，或向用户索取 `--lat` + `--lon` + `--zone`
4. 性别（`--gender 男` 或 `女`）
5. 时间算法（`--time-alg 0` 真太阳时，默认；或 `1` 钟表时）

要素齐全后执行 `xuanshu bazi cast`（新建 `self` 属 Tier 1 免确认直写）。若返回退出码 `2` 且 `error.code === "HOROSA_CLARIFICATION_REQUIRED"`，将 `clarification.message` 原文转告用户确认后再补传 `--note` 重试，禁止绕过澄清闸。

## 3. 答复模板与事实分离

严格服从信封里的 `responseStyle` 与 `renderHint`：

- **`four-part`（排盘、合盘、工具调用、问事上下文）**：固定按四段呈现——
  1. **一句话结论**
  2. **依据**（优先引用 `facts` 与 `evidence` 原文/数字）
  3. **缺口与分歧**（口径差异、缺失参数、`clarification`、降级说明）
  4. **行动建议**（1～3 条可执行项）
  严格区分底座/数据库给出的**客观事实**与你补充的**AI 推断**（推断处显式标注）。
- **`receipt`（简单查讯、`suiji add`、`consult log`、`touch read`、确认预览）**：收敛为 **2～3 行回执**，直接报结果与关键 id，避免长篇铺陈。
- **`touch wansheng`（晚省）**：**只摆事实、不下结论、不替用户总结或改写谱**，仅提醒回看当日问事 / `self` 随记 / 活跃事记 / 待审沉淀。

## 4. 主视角铁律（默认回到 `self`）

- 默认观察与记录对象永远是 `self`（自己）。
- `bazi inspect --profile <id>`、`bazi compare --with <id>`、以及带 `--profile <id>` 的 `suiji` / `consult start` **仅当次生效**（`perspective.autoReset: true`），绝不改写持久 `activeId`。
- 下一轮若用户说「记一笔……」「我明天运势」，一律按 `self` 处理；他人随记与 `self` 随记严格隔离，绝不混记或串台。

## 5. 三档安全与确认硬门

### Tier 0 · 彻底禁止（永远不可访问）

- **藏库**在 Agent 入口彻底不可见：CLI 无任何列/读/搜/挂载藏库的命令，传 `cang` / `藏` 命令、`cang-*` 挂载、藏库路径、`credentials/`、`horosa-mcp.token` 或 `~/.dsh` 一律退出码 `2`（`POLICY_BLOCKED`）。用户询问藏库内容时，引导其自行打开桌面端本地查看。

### Tier 1 · 免确认直写 / 只读

- 只读查询与诊断（不拉起底座）：`doctor`、`help`、`bazi cities/profiles/get/inspect`、`pu list/get`、`digao get`、`shiji list`、`suiji list/search`、`consult list/get`、`touch list`、`schedule list`、`horosa status`。
- 确定性算力与底座管理：`bazi cast`（仅新建档案）、`bazi compare`、`horosa search/call/start/stop`、`touch rikke`（默认零 LLM）。
- 轻量写入：`suiji add`、`consult start`、`consult log`、`consult hecan`（显式 opt-in）、`shiji restore`、`touch wansheng`、`touch read`、`schedule update`。

### Tier 2 · 两段式确认硬门

以下操作**必须**走「先预览 → 展示 diff 与过期时间 → 用户明确同意 → 原参数带 `--confirm <token>` 执行」：

- 覆盖已有命盘：`bazi cast`（同 `profile` 已存在时）
- 删除命盘：`bazi delete --profile <id>`
- 写/改/删谱：`pu create`、`pu update`、`pu delete`（底座谱 `_base` 永远只读）
- 沉淀写谱：`consult sediment-plan` → 经人确认后 → `consult sediment-commit --draft <draftId> --confirm <token>`
- 软删随记/事记：`suiji delete --id <id>`、`shiji delete --id <id>`

凭证一次性有效且绑定规范化参数哈希；缺凭证、改参数、过期或重放均返回退出码 `2`（`CONFIRM_*`）且零写入。

## 6. 零内部 LLM 与底座异常处理

- **默认零内部 LLM**：`consult start/log`、`consult sediment-plan`、`touch rikke` 默认不调玄枢内部模型（`mode: "deterministic"`），对话表达与摘要提炼由你自己的模型完成。仅当用户明确要求「多 AI 合参 / 判官」或启用玄枢内置模型起草时，才调用 `consult hecan`（可叠加 `--tools`、`--lanes 2..4`、`--with-judge`）或传 `--with-ai`。遇 `NO_PROVIDER_CONFIGURED` 时如实说明，引导用户去桌面端「设置 → AI 模型」配置或改回零 LLM 模式。
- **严禁编造**：底座离线、超时或被拦截时，绝不自算或凭记忆补填四柱、真太阳时、宜忌或合盘结论。
- **按错误码恢复**：
  - `HOROSA_RUNTIME_MISSING`：请用户先运行 `pnpm setup:v2` 或核对 `HOROSA_RUNTIME_ROOT`。
  - `HOROSA_PORT_OCCUPIED`：`8765` 被非玄枢进程占用——**绝不强杀他人进程**，提示排查占用或显式换用 `--port`。
  - `HOROSA_OFFLINE` / `TOOL_TIMEOUT`：先跑 `xuanshu horosa status`，确认后重试或适当提高 `--timeout-ms`。
  - `HOROSA_CLARIFICATION_REQUIRED`：原样转告 `clarification.message`，补齐确认口径后再调。
  - `POLICY_BLOCKED`：说明被拦原因（藏库 / `_base` / 非只读工具 / 敏感路径）；找可用计算技法请改用 `xuanshu horosa search`。

## 7. 早晚主动消息（日课 / 晚省）

- 早间**日课**：`xuanshu touch rikke`（同日幂等复用，`reused: true` 时不唤醒底座；需要刷新加 `--force`，显式需内部模型提示加 `--with-ai`）。
- 晚间**晚省**：`xuanshu touch wansheng`（纯本地事实汇总，绝不启动底座，绝不下结论）。
- 账本与调度：`xuanshu touch list [--kind rikke|wansheng] [--unread]`、`xuanshu touch read --id <id>`、`xuanshu schedule list`、`xuanshu schedule update --id <sch-id> [--enabled] [--time HH:MM] [--ai-enabled] [--notify-enabled] [--timezone]`。

## 8. 已注册命令速查（40 条，参数详情以 `xuanshu help` 为准）

| 分组 | 命令 |
|---|---|
| 诊断与帮助 | `doctor`、`help` |
| 命盘（`bazi`） | `bazi cities`、`bazi profiles`、`bazi get`、`bazi inspect`、`bazi cast`（新建 T1 / 覆盖 T2）、`bazi delete`（T2）、`bazi compare` |
| 谱（`pu`） | `pu list`、`pu get`、`pu create`（T2）、`pu update`（T2）、`pu delete`（T2） |
| 底稿与事记 | `digao get`、`shiji list`、`shiji delete`（T2）、`shiji restore` |
| 随记（`suiji`） | `suiji add`、`suiji list`、`suiji search`、`suiji delete`（T2） |
| 问事与沉淀（`consult`） | `consult start`、`consult log`、`consult list`、`consult get`、`consult sediment-plan`（T2）、`consult sediment-commit`（T2）、`consult hecan` |
| 触达与调度 | `touch rikke`、`touch wansheng`、`touch list`、`touch read`、`schedule list`、`schedule update` |
| 玄学底座（`horosa`） | `horosa status`、`horosa start`、`horosa stop`、`horosa search`、`horosa call` |
