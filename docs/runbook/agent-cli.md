# Runbook · 无头 Agent CLI 与 `SKILL.md` 接入

> 上位决策：`docs/adr/0019-agent-native-cli-and-structured-output.md`（扩展 ADR-0018，延续 ADR-0003 / 0005 / 0006 / 0008 / 0013 / 0016）。
> 契约入口：`.agents/skills/xuanshu-agent/SKILL.md`；实时命令真源：`xuanshu help`。

## 1. 调用与接入

无需启动桌面端或常驻 `4318` 服务，任意个人 BOT / 脚本可直接调用无头 CLI：

```bash
# 仓库内直接运行
pnpm cli -- help
node packages/xuanshu-cli/src/cli.mjs doctor

# 可选：在本机注册全局 `xuanshu` 命令
pnpm --dir packages/xuanshu-cli link --global
xuanshu doctor
```

将 `.agents/skills/xuanshu-agent/SKILL.md` 注册到你的 Agent / BOT 技能目录即可启用首日建档、四段式答复、主视角归位与三档安全约束。所有命令 `stdout` 仅输出单个 `xuanshu/cli-result@1` JSON 对象，日志走 `stderr`；退出码固定为 `0`（成功）、`1`（运行时/底座错误）、`2`（校验/策略/澄清/确认拦截）。

## 2. 隔离与单真源数据

- 默认与桌面端共享 `~/.xuanshu`（SQLite 已开启 `busy_timeout = 5000ms` 保障多进程并发安全）。
- 可通过 `--home <dir>` 或 `XUANSHU_HOME` 指向独立目录（开发或测试时建议隔离）。
- 任何解析结果（含软链/联接）命中真实 `~/.dsh` 一律硬拒，退出码 `2`（`HOME_POINTS_TO_REAL_DSH`）。
- CLI 与桌面端共用 `schema v5`（包含独立 `suiji_entries` 与 `agent_confirm_tokens` 表）；桌面端按需打开即可看到 CLI 写入的随记、问事、谱、日课/晚省与定时设置。

## 3. `horosa-skill v0.57.0` 复用与回收

- 纯本地命令（`doctor`、`bazi cities/profiles/get/inspect`、`pu`、`digao`、`shiji`、`suiji`、`consult start/log/list/get`、`touch wansheng/list/read`、`schedule`）**绝不启动**底座，也不会创建租约或 token 文件。
- 算力命令（`bazi cast/compare`、`horosa search/call`、`touch rikke` 首次生成）优先复用已在回环 `8765` 上就绪的实例；否则按需拉起 CLI 托管实例（默认空闲 `600000ms` = 10 分钟后自动退出，可通过 `--idle-ttl-ms` 调整或传 `--ephemeral` 用完即退）。
- `xuanshu horosa status` 只读探测；`xuanshu horosa stop` **仅停止由 CLI 托管的实例**，绝不触碰外部或桌面端进程。

## 4. 安全三档与零内部 LLM

- **Tier 0（严禁）**：藏库在 CLI 中彻底不可见，不提供任何列/读/搜/挂载命令；`cang` / `藏` 命令、`cang-*` 挂载、藏库路径、凭据目录、`horosa-mcp.token` 与 `~/.dsh` 一律拦截（退出码 `2`）。
- **Tier 1（直写/只读）**：查询、计算、首次新建 `self`/他人命盘、`suiji add`、`consult start/log`、`touch rikke/wansheng/read`、`schedule update`、`shiji restore` 免确认执行。
- **Tier 2（两段式确认）**：覆盖已有命盘、`bazi delete`、`pu create/update/delete`（`_base` 只读）、`consult sediment-plan` → `consult sediment-commit`、`suiji delete`、`shiji delete` 必须先预览拿一次性凭证，经人点头后携带 `--confirm <token>` 落盘。
- 默认零内部 LLM；仅显式调用 `consult hecan` 或传入 `--with-ai` 时才调用玄枢内部已配模型。

## 5. 验证与排障

```bash
pnpm verify:agent-cli                       # 离线回环 stub MCP 全旅程端到端验收
pnpm verify:agent-cli -- --with-real-horosa # 对接本机 horosa-skill v0.57.0 实测全旅程
```

报告落盘于 `ux-reports/verify-agent-cli-<UTC时间戳>/report.json`（已 gitignore），结束后自动释放端口并清理临时目录。

| 错误码 | 处置 |
|---|---|
| `HOROSA_RUNTIME_MISSING` | 运行 `pnpm setup:v2` 安装同版底座，或检查 `HOROSA_RUNTIME_ROOT` |
| `HOROSA_PORT_OCCUPIED` | 排查占用 `8765` 的外部进程（勿强杀），或显式指定 `--port <n>` |
| `HOROSA_CLARIFICATION_REQUIRED` | 将 `clarification.message` 原文转告用户确认口径后补参重试 |
| `CONFIRM_REQUIRED` / `CONFIRM_INVALID` / `CONFIRM_EXPIRED` / `CONFIRM_REPLAYED` | 重新不带 `--confirm` 执行获取最新预览与凭证 |
| `NO_PROVIDER_CONFIGURED` | 显式启用内部模型时未配提供商；可在桌面端「设置 → AI 模型」配置或改回零 LLM 模式 |
| `POLICY_BLOCKED` | 命中只读白名单、`_base` 保护、藏库或敏感路径拦截；安全技法请用 `xuanshu horosa search` |
