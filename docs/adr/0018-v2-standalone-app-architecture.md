# 0018 · 玄枢 v2：脱离 DSH 外壳，转向独立本地应用架构

> 状态：accepted（2026-12-23，用户拍板方案 A）
> 相关：GitHub Issues（玄枢 v2 父 Spec 与 T01–T14 纵向切片票据）
> 取代：ADR-0001、ADR-0002、ADR-0009、ADR-0010、ADR-0011、ADR-0012、ADR-0015
> 修订 / 延续：ADR-0003、ADR-0004（升级 `horosa-skill` 至 `v0.57.0`、星阙桌面端参考至 `Horosa-Windows v3.17.0`，去除 DSH rc.2）、ADR-0005、ADR-0006（改为端口与 home 隔离）、ADR-0007、ADR-0008（去掉 DSH 补丁行部分）、ADR-0013、ADR-0014、ADR-0016、ADR-0017

## 背景

玄枢 v1 站在 DSH（`dsh-v0.2.0-rc.2`）之上以「profile + 插件装配（不 fork）」方式落地（ADR-0001 / ADR-0002）。实际跑下来暴露了四个结构性病根，无法靠局部修补解决：

1. **DSH 影子压死产品**：`sidebar.panellist` 无分组字段，顶部品牌仍是 `deepseek HARNESS`，官方 `plugins(0)` 与 `schedules(10)` 排在 `overview(20)` 之前，12 行功能平铺无层级；全仓被迫铺出 10 个面板 + 12 个寄生位 + 3 个命令 = 25 个界面面。
2. **「门厅 ↔ 会话」割裂导致 P0 不可用**：DSH `main` 槽只要 `key !== 'conversation'` 就没有会话绑定、输入框、审批卡与右栏。问事和工作流被硬撕成「玄枢门厅 + 踢进 DSH 原生会话面板」，直接造成 round-01 实测里开新问事/继续/最近会话三个入口全部卡在「DSH 会话面板不可用」，临时挂载抽屉点 3 次无响应。
3. **rc.2 限制逼出大量补丁与双源状态**：`meta` 闭集静默丢字段（ADR-0009）、无 `json_schema` / 无 `message.candidates`（ADR-0010）、`schedule` 不在 shipped bundle（ADR-0011）、`inject()` 被 `dispose()` 撤销（ADR-0012）、`connection.rpc.handle` 抛缺 `webServer`（只能借道 `/api/xuanshu` 单端点）。结果 `consult/` 单模块背了 48 处 DSH 触点，历史阅读器把注入上下文当「你」的消息整屏刷出。
4. **客户端与治理严重倒挂**：不能 `require` DSH UI 原语，72 个文件 / 16,237 行客户端代码手拼内联 CSS 与模块级可变全局变量；同时 `scripts/`（18,764 行）和 201 个测试文件远重于产品体验本身，测试全绿但真机核心闭环走不通。

与此同时，代码审计证实 **`packages/xuanshu-host/lib/` 的核心业务逻辑绝大多数与 DSH 零耦合**：`data` / `notify` / `llm` / `horosa` 的内核、`bazi` / `pu` / `cang` / `digao` / `shiji` / `rikke` / `wansheng` 等几乎都是纯 Node 模块，而运行环境已为 Node `v24.19.0`（内置 `node:sqlite`，无原生 C++ 编译负担）。

## 决定

**玄枢 v2 脱离 DSH 外壳与插件体系，重构为独立的本地优先应用：**

1. **四层架构**：
   - **L0 玄学底座**：升级至上游最新 **`horosa-skill` v0.57.0**（2026-12-19 发布，修订 ADR-0004；保持单源钉版 + SHA256 校验与同版本 runtime 配套，不启动时盲拉未校验制品；交互规格参考同步更新为 `Horosa-Windows` `v3.17.0`），回环 `127.0.0.1:8765/mcp`，宿主托管生命周期（延续 ADR-0008 的四态探针 / spawn / MCP 握手 / 只停自己起的进程）。
   - **L1 核心与本地服务**（`packages/xuanshu-core/` + `packages/xuanshu-server/`）：复用 v1 零耦合领域模块；用 Node 24 内置 `node:sqlite` 管理结构化运行态与索引（会话、消息、谱勾选、挂载、合参轮次与候选、定时任务状态、触达账、事记账本），用人类可读的文件目录 `~/.xuanshu/xuanshu/` 留存谱（MD）、底稿（`digao.md`）、藏（`registry.jsonl`）与八字快照；对外提供清晰的 REST + SSE 接口。
   - **L2 独立 Web 前端**（`packages/xuanshu-web/`）：Vite + React + TypeScript + Tailwind CSS + 成熟无头组件库（shadcn/ui / Radix），完全自持品牌、路由、状态管理、Markdown/表格渲染与聊问合一工作台。
   - **L3 桌面壳**（`packages/xuanshu-desktop/`，从 `xuanshu-shell` 演进）：Electron 看护 `xuanshu-server` 子进程（不再起 `dsh --profile xuanshu`），负责窗口、托盘、关窗退后台、自启与回环通知。
2. **执行引擎自主可控**：问事与轻量工作流使用玄枢自有轻量 Agent Loop（直连多 provider API 适配器 + MCP 客户端调 `horosa-skill` + 内置受控工具 + 会话内流式审批卡）；不再为了 `meta` / `candidates` / `json_schema` / `pre-step` 写绕过补丁。
3. **产品边界收敛**：**玄枢不做第二个编程 IDE**。编程工作区继续交给用户自己的外部工具（DSH / Codex / VS Code 等）；玄枢通过目录扫描（事记/底稿）与临时挂载只读引入项目上下文，并与外部编辑器协作打开目录。
4. **文档与迁移动态纪律（与 ADR-0016 衔接）**：v2 的父 Spec 与 T01–T14 票据统一发布在 GitHub Issues（`buyou-claw/xuanshu`），仓库内不保留平行的临时 `SPEC.md` / `DT.md` 副本，长期只留 ADR、意图文档、代码与测试。

## 对既有 ADR 的影响清单

| ADR | 处置 | 说明 |
|---|---|---|
| ADR-0001（装配不 fork） | **取代** | v2 不再是 DSH profile + 插件，而是独立本地应用 |
| ADR-0002（只替换 DSH 首页） | **取代** | 全部界面均为玄枢自研，不再保留 DSH 外壳 |
| ADR-0003（藏永不上 AI） | **保留** | 安全不变式，在 core 层与工具白名单双重硬守 |
| ADR-0004（钉死上游版本） | **修订升级** | `horosa-skill` 从 `v0.40.1` 升级至当前最新 **`v0.57.0`**，星阙参考更新为 **`Horosa-Windows v3.17.0`**（原仓已更名）；去掉 DSH rc.2。仍保留「升级先核对上游变更与 LESSONS、wheel/runtime 同版 + SHA256 硬门」纪律 |
| ADR-0005（谱是信息不是能力） | **保留** | 谱保持纯数据，不带执行逻辑 |
| ADR-0006（双实例隔离） | **延续调整** | 仍保持开发 home（`.dsh-home` / `.xuanshu-dev`）与产品 home（`~/.xuanshu`）及 `8765` 守卫；不再关联 `~/.dsh` |
| ADR-0007（setup 一条命令） | **保留** | 适配为安装 horosa + 初始化 `~/.xuanshu` |
| ADR-0008（horosa 托管生命周期） | **保留内核** | 去掉 `profile/cordis.patch.yml` 补丁行部分；保留四态探针、回环硬门、spawn 托管、MCP 握手 |
| ADR-0009（自铸 id + 旁挂清单） | **取代** | v2 SQLite 原生支持会话类型、谱勾选、挂载、标题与全文检索 |
| ADR-0010（judge 不用结构化输出） | **取代** | 直连 provider API 支持原生 structured output / JSON mode，并保留校验 + 回落首份 |
| ADR-0011（schedule 补丁行） | **取代** | `xuanshu-server` 自带轻量持久化定时调度器（`daily` / 错过补课） |
| ADR-0012（pre-step 边界交付） | **取代** | v2 上下文装配器在每次 LLM 请求前由 DB 状态显式构造 system/context 段，不伪装成用户消息 |
| ADR-0013（事记为底稿第四来源） | **保留** | 原样继承「一个项目一条 / 冻结 / 删除即墓碑 / 可恢复」 |
| ADR-0014（自有桌面壳与 home） | **保留并简化** | 壳只看护 `xuanshu-server`，彻底去掉 DSH 依赖 |
| ADR-0015（ui-v1 25 面冻结判据） | **取代** | 旧 25 个寄生面随 `xuanshu-client` 退役；新 UI 以任务级端到端验收 + 视觉规范走查替代 |
| ADR-0016（代码即真源） | **保留** | v2 迁移蓝图收工后退出仓库，长期只留 ADR + 意图 + 测试 |
| ADR-0017（任务级实操评估） | **保留** | 继续以「完整用户任务 + 真实浏览器 + 截图/trace」作为 v2 每个阶段的验收硬门 |

## 代价与风险

- **失去现成 DSH 编程 IDE 工作区**：按产品定位本就不该混在一起；需要时外部打开项目目录，玄枢通过扫描和临时挂载联动。
- **需要自建轻量 Agent Loop 与凭据存储**：范围可控（问事所需：流式多 provider + MCP 工具调用 + 受控文件读 + 会话内审批卡 + 本机加密/本地配置密钥），不含复杂多代理 IDE 编排。
- **迁移期双轨**：通过独立分支与新包目录分阶段切换，核心业务测试随模块迁移保留，旧代码在 v2 完整跑通并真机验收前保留在 git 历史 / 旧目录中，不盲目一次性删光。
