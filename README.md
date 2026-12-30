<div align="center">

# 玄枢 · XuanShu `v1.1.0`

**个人的 AI 化入口** —— 玄学为地基，谱为血肉，你为中枢。

独立、本地优先的个人 AI 工具：以开源玄学底座 **horosa-skill v0.57.0**（本地回环 MCP）为底层地基，脱离 DSH 外壳与插件体系，自持 **嵌入式 SQLite（`node:sqlite` + FTS5）+ 人类可读数据目录 + 独立 REST/SSE 服务 + 独立 Web 工作台 + 纯模块桌面看护壳 + 无头 Agent CLI**（见 [ADR-0018](docs/adr/0018-v2-standalone-app-architecture.md) · [ADR-0019](docs/adr/0019-agent-native-cli-and-structured-output.md)）。**拍板权永远在人。**

![Version](https://img.shields.io/badge/version-1.1.0-1e356b)
![Node](https://img.shields.io/badge/node-%3E%3D24.0.0-156343)
![Horosa](https://img.shields.io/badge/horosa--skill-v0.57.0-8e6214)
![License](https://img.shields.io/badge/license-AGPL--3.0--only-4e5b75)

[怎么用](#1-怎么用) · [有什么功能](#2-有什么功能) · [UI 总览与切换](#3-ui-总览与切换) · [架构与仓库](#4-架构与仓库结构) · [验证状态与文档](#5-验证状态与文档索引)

</div>

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/01-today-astral-light.png" alt="玄枢 今日首页 - 星穹五行 晨玉晴岚（浅色默认）" />
      <p align="center"><sub><b>默认 · 星穹五行 · 晨玉晴岚（浅色）</b>：昼夜舞台 + 6 柱互动命盘</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/03-today-astral-dark.png" alt="玄枢 今日首页 - 星穹五行 星穹夜仪（深色）" />
      <p align="center"><sub><b>深色 · 星穹五行 · 星穹夜仪（深色）</b>：暮蓝星夜 + 鎏金主色</sub></p>
    </td>
  </tr>
</table>

> 单用户 · 本地部署 · 无账号体系 · 隔离运行（默认绝不触碰 `~/.dsh`）· 开源（AGPL-3.0-only）  
> <sub>注：本页演示截图均采自隔离临时数据目录（连接真实本机 <code>horosa-skill v0.57.0</code> 底座与离线演示模型），藏库示例路径已脱敏，不含任何个人隐私与真实密钥。</sub>

---

## 1. 怎么用

```mermaid
flowchart LR
  A["1. 启动服务 / 桌面包 / 无头 CLI"] --> B["2. 填写出生信息立盘"]
  B --> C["3. 设置中接入 AI 模型（可选）"]
  C --> D["4. 今日开问 · 问事 · 沉淀入谱"]
```

### 方式一：源码本地运行（推荐开发与体验）

环境要求：**Node `>= 24.0.0`**（内置 `node:sqlite`）、**pnpm `11.21.0`**。玄学底座 `horosa-skill v0.57.0` 为可选增强——**未安装或未启动时，主服务与界面照常启动并优雅降级**。

```bash
pnpm install --frozen-lockfile              # 安装工作区依赖（5 个项目）
pnpm dev                                    # 启动隔离实例：服务 127.0.0.1:4318 / 界面 127.0.0.1:5173
```

默认数据写入仓库内隔离目录 `.xuanshu-dev/`（产品默认目录为 `~/.xuanshu/`），可通过 `--home <dir>` 或环境变量 `XUANSHU_HOME` 指定独立目录；**系统硬门拒绝任何指向 `~/.dsh` 的路径**。

### 方式二：无头 Agent CLI（免桌面端 / BOT 接入）

无需打开桌面端或常驻 `4318`，直接调用 `xuanshu` CLI 与桌面端共享 `~/.xuanshu`（SQLite `schema v5`、`busy_timeout=5000ms`），输出单行 JSON 信封（`xuanshu/cli-result@1`，共 40 条命令）：

```bash
pnpm cli -- help                            # 查看全部 40 条命令与结构化信封说明
pnpm verify:agent-cli                       # 无桌面端纯 CLI 端到端 BOT 验收（离线 stub MCP）
pnpm verify:agent-cli -- --with-real-horosa # 同上，对接本机 horosa-skill v0.57.0 MCP 实测
```

接入契约与安全边界详见 [docs/runbook/agent-cli.md](docs/runbook/agent-cli.md) 与 [.agents/skills/xuanshu-agent/SKILL.md](.agents/skills/xuanshu-agent/SKILL.md)。

### 方式三：Windows 桌面包（零联网打包）

```bash
pnpm package:win                            # 打包至 release/（随包 Node 24，按 APP_VERSION 命名）
pnpm verify:package:win                     # 在全新临时目录与空底座环境下完成安装/启动/降级/卸载自检
```

解压后运行 `Install-XuanShu.cmd` 或直接启动 `win-unpacked/XuanShu.exe`：
- 桌面壳自动看护本地 `xuanshu-server` 子进程，支持**单实例唤起、关窗退托盘、开机自启与原生 Toast 通知直达「今日」**。
- 卸载脚本默认**保留 `~/.xuanshu` 用户数据**，仅在显式传 `-RemoveData` 时清理，且硬拒 `~/.dsh`。

> [!WARNING]
> **Windows 未签名提示**：`pnpm package:win` 生成的 `release/XuanShu-v<版本>-win32-x64.zip`（上一已验基线产物为 `release/XuanShu-v1.0.0-win32-x64.zip`）与 `release/win-unpacked/XuanShu.exe` **未做 Windows 代码签名**，首次运行可能触发 SmartScreen「未知发布者」或杀软误报，请先核对 `release/SHA256SUMS.txt` 再决定运行。产物随包附带 `Node v24.19.0`（`resources/runtime/node/node.exe`）并使用干净的 `resources/app/` 结构（`asar: false`，便于随包 `node.exe` 启动服务）；`release/` 已加入 `.gitignore`，不入库。

### 首次使用 4 步闭环

| 步骤 | 操作路径 | 说明 |
|---|---|---|
| **① 立盘（先天底座）** | `今日` → 录入出生时刻与出生地点 | 调用 `horosa-skill v0.57.0` 折算真太阳时并保存只读命盘；支持多人命盘档案与一键切换，也可先跳过空手问事 |
| **② 配模型** | `设置 → AI 模型` | 内置 **DeepSeek / OpenAI / OpenCode Go** 模板，也支持添加 **Anthropic 原生** 或免密钥 **本地服务（如 Ollama）**；密钥保存在独立凭据区，永不回显、不进备份 |
| **③ 管个人背景** | `档案 → 谱 / 事记 / 底稿 / 随记`、`藏库` | 长期背景写成「谱」；项目目录加入 `设置 → 扫描目录` 自动生成「事记」与派生「底稿」；日常「随记」按日追加且隔离；私密文件只登记「藏库」指针，**永不上 AI** |
| **④ 日常问事与复盘** | `今日` / `问事` / `工坊 · 配方` | 在「今日」看早间日课与晚间晚省、一句开问直达「问事」；支持按需调用底座技法、多 AI 合参、人工确认后沉淀入谱 |

### 常用维护与验收命令

```bash
pnpm gate:ci                                # 统一 CI 门禁（contracts → typecheck → test:v2 → build:v2 → agent-cli → formal）
pnpm gate:full                              # 全量门禁（追加零依赖 9 项定量 UX/金丝雀体检与 17 条 Edge 旅程）
pnpm verify:all                             # 执行 check:contracts && typecheck:v2 && test:v2 && build:v2
pnpm verify:formal                          # 并发租约与确认凭证形式化穷举检验 + 6 项注错自证
pnpm verify:ux                              # 零 Playwright 依赖 2×2 双风格 12 项定量/语义/脱敏 UX 探针 + 12 项金丝雀变异体检
node scripts/gate.mjs --lane live           # 零 Mock 真实 horosa-skill v0.57.0 → 真 Edge 命盘四柱逐柱对齐 + 问事故障脱敏实拍
pnpm verify:journeys                        # 隔离 Edge 17 条全旅程验收（支持 --list / --only / --with-real-horosa）
node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev   # 校验 horosa-skill 钉版 SHA256 与回环端口
```

---

## 2. 有什么功能

玄枢把「**信息型**」「**执行型**」「**本地隔离型**」清晰分开，避免上下文污染与黑盒写入：

```mermaid
flowchart TB
  subgraph L0["L0 · 玄学底座（horosa-skill v0.57.0 · 仅本机回环）"]
    H["127.0.0.1:8765/mcp · 动态发现技法 · 只读白名单放行"]
  end
  subgraph Info["信息层（会进入 AI 上下文）"]
    BAZI["命盘快照（只读 · 多人档案）"]
    PU["谱（人维护 · 人工确认写入）"]
    SHIJI["事记（自动扫描项目 · 墓碑防重生）"]
    DIGAO["底稿（纯派生双段汇总 · 不可手改）"]
  end
  subgraph Exec["执行层"]
    TODAY["今日（命盘 / 一句开问 / 日课 & 晚省）"]
    CONSULT["问事（流式对话 / 工具依据卡 / 多 AI 合参 / 沉淀）"]
    RECIPE["工坊 · 配方（草稿 → 人工导出 SKILL.md）"]
    CLI["无头 xuanshu CLI（40 条命令 · 零藏库 · 两段式确认）"]
  end
  subgraph Iso["物理隔离区（永不上 AI）"]
    CANG["藏库（仅本地路径指针与签）"]
    CRED["credentials/（密钥与令牌 · 排除出备份）"]
  end
  H --> BAZI
  H --> CONSULT
  H --> CLI
  BAZI --> DIGAO
  PU --> DIGAO
  SHIJI --> DIGAO
  DIGAO --> CONSULT
  PU --> CONSULT
  RECIPE -.->|导出后按需挂载| CONSULT
  CONSULT -.->|人工确认后| PU
  CLI -.->|两段式确认凭证| PU
  BAZI --> TODAY
  CANG -.->|严禁进入上下文与挂载| CONSULT
  CANG -.->|零命令暴露| CLI
```

| 模块 | 核心能力 | 关键约束 / 安全边界 |
|---|---|---|
| **今日** | 6 柱互动命盘（四柱 + 动态大运 / 流年 + 悬停详卡）、多人命盘切换、一句开问、早间日课与晚间晚省时间轴 | 错过定时时刻后下次启动自动补发并显式标注「补」；底座未装时照常打开 |
| **问事** | 聊问合一工作台、SSE 流式回复与推理态、SQLite **FTS5 全文检索**、临时挂载与预算裁剪、底座技法按需检索调用与 `ToolCallStrip` 依据卡、**多 AI 合参**、**沉淀到谱** | 单轮最多检索与调用受限；写/管理类底座工具硬拦截；挂载硬隔藏库与凭据；沉淀必须人工确认预览才落盘 |
| **Agent 入口（无头 CLI）** | 40 条命令 + `SKILL.md` 契约，支持排盘、随记、问事、沉淀预览、日课骨架、晚省纯事实与多技法合参 | 默认零内部 LLM；硬拒 `~/.dsh` 与藏库；查他人与合盘后自动回到主视角 `self`；Tier 2 写操作强制两段式一次性确认凭证 |
| **档案 · 底稿** | 纯派生双段汇总（`最近在做什么` / `曾经做过什么`），支持阅读视图 / 原始文档切换与一键刷新 | 不可手改，改动必须回到源头（谱 / 扫描目录 / 配方 / 事记） |
| **档案 · 谱** | `八字底座` 与 `底稿` 默认在场；用户可创建基础输入级 / 可选输入级个人谱，支持检索、筛选与编辑未保存拦截 | `_base` 系统保留不可覆盖；谱保持纯数据，不含执行逻辑 |
| **档案 · 事记 / 随记** | 事记自动提炼「一个项目一条」短记录（支持删除与恢复）；**随记**按日追加 | 事记不读代码正文、目录移除标「已冻结」、墓碑删除不重生；随记与事记/谱/底稿隔离，Web 只读可见 |
| **档案 · 命盘** | 完整四柱/大运/流年/神煞/盲派卦释四维面板、**互动五行灵脉星图**、双时口径说明、**多人命盘合盘对照** | 双人合盘优先调用 `horosa_astro_relative`，不可用或 3 人以上自动回退快照确定性对照；一键「基于此合盘开问」不伪造 `user` 消息，删除原档案重启后仍完整可读 |
| **藏库** | 管理本地既有文件与文件夹的绝对路径指针、签与跳转入口（打开 / 定位 / 复制 / 编辑 / 移除登记） | **仅本地 · 永不上 AI**：不读正文、不建索引、不进入上下文与挂载；移除登记不删磁盘原文件 |
| **工坊 · 配方** | 对话式共创可复用配方草稿，右侧实时预览 `SKILL.md` | **是否跑通永远由人判定**；草稿在问事挂载中不可见，点击导出写入 `skills/` 后方可在问事「临时挂载」选用 |
| **设置** | `AI 模型` / `定时与通知` / `玄学底座` / `扫描目录` / `数据与备份` / `外观` 六大面板 | 数据备份强制选择数据目录之外的位置，生成 `SHA256SUMS.txt` 并硬排除 `credentials/` 与 `horosa/` |

---

## 3. UI 总览与切换

整个界面采用**极克制的 4+1+1 侧栏骨架**：主导航 4 项（`今日` / `问事` / `档案` / `藏库`），次级折叠（`工坊 · 配方`），底部（`设置` + 本地连接状态 + 一键明暗切换），顶部随时按 **`Ctrl + K`** 呼出全局命令面板。

### 3.1 双视觉风格 × 明暗主题（2×2 切换）

在 `设置 → 外观` 可自由组合两套视觉风格与三种主题模式（浅色 / 深色 / 跟随系统）；点击侧栏左下角图标也可一键切换浅色/深色。开启系统「减少动态效果」时，全部轨道动画与粒子自动静止。

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/01-today-astral-light.png" alt="星穹五行 - 晨玉晴岚" />
      <p align="center"><sub><b>星穹五行 · 晨玉晴岚（浅）</b><br />晴岚天空舞台、玄靛与鎏金、玉金切角边框、轻量光尘粒子</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/03-today-astral-dark.png" alt="星穹五行 - 星穹夜仪" />
      <p align="center"><sub><b>星穹五行 · 星穹夜仪（深）</b><br />暮蓝星夜舞台、鎏金主色、灵签命柱微光与流光能量槽</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/06-today-paper-light.png" alt="素雅笺纸 - 宣纸浅色" />
      <p align="center"><sub><b>素雅笺纸 · 宣纸浅色（浅）</b><br />暖白纸感、1px 精密结构、零常驻粒子与零发光特效</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/05-today-paper-dark.png" alt="素雅笺纸 - 墨玉深色" />
      <p align="center"><sub><b>素雅笺纸 · 墨玉深色（深）</b><br />低对比松烟墨底面、浅靛主色、安静耐看适合夜间长读</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/readme/04-settings-appearance.png" width="90%" alt="设置 - 外观 2x2 双风格与主题切换" />
  <br />
  <sub><b>设置 → 外观</b>：一键切换「星穹五行 / 素雅笺纸」与「浅色 / 深色 / 跟随系统」</sub>
</p>

### 3.2 今日首页与时间轴

上方展示 6 柱互动命盘（四柱原局 + 当前大运 + 今年流年），向下滚动即为**一句开问**（自动带上底座与底稿，提交即进入「问事」）以及合并的**早晚时间轴**（晚间晚省与早间日课，含确定性骨架与可选 AI 提示段）。

<p align="center">
  <img src="docs/images/readme/02-today-timeline.png" width="90%" alt="今日 - 一句开问与早晚时间轴" />
  <br />
  <sub><b>今日 · 下半屏</b>：流年切换 + 一句开问 + 晚间晚省事实卡 + 早间日课黄历骨架</sub>
</p>

### 3.3 命盘切换：互动五行灵脉星图与双人合盘对照

在 `今日` 或 `档案 → 命盘` 中，可切换 **「大运流年 / 格局用神 / 神煞合冲 / 盲派卦释」** 四维面板、悬停/点击星图节点联动六柱灵签，也可在下方选择多份命盘生成 **多人合盘对照** 并一键带入问事。

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/08b-starmap-dark.png" alt="互动五行灵脉星图与四维面板" />
      <p align="center"><sub><b>五行灵脉星图（深色 · 星穹夜仪）</b><br />悬停/点击五行节点生克联动，大运与十年流年实时预览</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/08c-synastry-compare.png" alt="多人命盘合盘对照" />
      <p align="center"><sub><b>多人命盘合盘对照</b><br />实时标注真太阳时口径、五行分布与 <code>horosa_astro_relative</code> 依据</sub></p>
    </td>
  </tr>
</table>

### 3.4 问事工作台：单路依据卡 ↔ 多 AI 合参

输入框底部工具栏支持随时切换 **谱勾选**、**临时挂载**、**底座技法**、**底座 · 多技法合参** 与 **多 AI 合参（输出层，2/3/4 路）**。每次工具调用均落盘为可展开的 `ToolCallStrip` 依据卡；多 AI 合参支持单路失败隔离、判官结构化判定与降级回落，最终由人拍板「采用 / 合并 / 否决」。

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/14-consult-tool-evidence.png" alt="问事 - 底座技法依据卡展开" />
      <p align="center"><sub><b>问事 · 聊问合一 + 依据卡展开</b><br />来源工具 <code>horosa_cn_huangli</code>、版本、口径参数、关键结果一目了然</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/15-consult-bestof.png" alt="问事 - 多 AI 合参两路并列与判官降级" />
      <p align="center"><sub><b>问事 · 多 AI 合参（2 路并列）</b><br />判官不可用时如实降级回落，多视角并列等待人工拍板</sub></p>
    </td>
  </tr>
</table>

### 3.5 档案页签切换（底稿 / 谱 / 事记 / 命盘）

右上角分段页签在 `底稿`、`谱`、`事记` 与 `命盘` 之间即时切换（`命盘` 见上节 3.3）。<sub>注：<code>v1.1.0</code> 已在档案中新增只读「随记」视图，以下截图采自 <code>v1.0.0</code> 界面基线。</sub>

<table>
  <tr>
    <td width="33.3%">
      <img src="docs/images/readme/09-archive-digao.png" alt="档案 - 底稿" />
      <p align="center"><sub><b>档案 · 底稿</b><br />纯派生双段汇总，可切原始文档</sub></p>
    </td>
    <td width="33.3%">
      <img src="docs/images/readme/10-archive-pu.png" alt="档案 - 谱" />
      <p align="center"><sub><b>档案 · 谱</b><br />八字底座 / 底稿只读 + 基础与可选谱</sub></p>
    </td>
    <td width="33.3%">
      <img src="docs/images/readme/11-archive-shiji.png" alt="档案 - 事记" />
      <p align="center"><sub><b>档案 · 事记</b><br />一项目一条，墓碑删除可随时恢复</sub></p>
    </td>
  </tr>
</table>

### 3.6 藏库、工坊配方、玄学底座与全局命令面板

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/12-cang-isolation.png" alt="藏库 - 仅本地指针 永不上 AI" />
      <p align="center"><sub><b>藏库（物理隔离）</b><br />按签筛选、状态校验、打开/定位，零模型通道（示例路径已脱敏）</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/13-workshop-recipe.png" alt="工坊 - 配方" />
      <p align="center"><sub><b>工坊 · 配方</b><br />三栏式共创：列表 + 对话调整 + <code>SKILL.md</code> 实时预览与人工导出</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/readme/07-settings-horosa.png" alt="设置 - 玄学底座动态技法发现" />
      <p align="center"><sub><b>设置 · 玄学底座</b><br />实时通过 MCP 发现 133 项技法（只读放行 124 · 拦截写/管理 9）</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/readme/16-command-palette.png" alt="全局命令面板 Ctrl+K" />
      <p align="center"><sub><b>全局命令面板（<code>Ctrl + K</code>）</b><br />一键跳转所有页面、切换明暗主题、检索谱/事记/配方/问事</sub></p>
    </td>
  </tr>
</table>

---

## 4. 架构与仓库结构

玄学计算能力不自造，全部来自上游 **`horosa-skill v0.57.0`**（交互口径参考 `Horosa-Windows v3.17.0`），单源钉版清单见 `scripts/setup/horosa-v2-pin.json`。

```text
packages/
  xuanshu-cli/         无头 Agent CLI（40 条命令、xuanshu/cli-result@1 JSON 信封、零藏库暴露、
                       两段式确认硬门、默认零内部 LLM、horosa 复用与空闲回收）
  xuanshu-core/        核心域模块（隔离 home 硬门、SQLite + FTS5、多模型流式与隔离凭据、
                       horosa v0.57.0 托管、多人八字命盘档案、谱、藏库物理隔离、
                       事记/随记与底稿、临时挂载、多 AI 合参、沉淀、配方、触达调度、
                       桌面通知适配器、确认凭证、数据统计与 SHA256 备份）
  xuanshu-server/      本地回环 HTTP + SSE 服务（默认 http://127.0.0.1:4318）
  xuanshu-web/         独立 Web 工作台（Vite + React + TypeScript + Tailwind CSS）
  xuanshu-desktop/     桌面壳看护与回环通知纯模块（子进程看护、单实例锁、Bearer /v1/notify）
scripts/
  dev-v2.mjs           启动隔离开发实例（默认 .xuanshu-dev，硬拒 ~/.dsh）
  setup-v2.mjs         校验 horosa-skill v0.57.0 制品 SHA256、本地运行时与回环端口
  verify-agent-cli.mjs 无桌面端纯 CLI 端到端 BOT 验收脚本（支持 --with-real-horosa）
  fixtures/stub-agent-horosa-mcp.mjs  verify-agent-cli 离线回环 MCP 夹具
  package-win.mjs      零联网打包 Windows 产物（Electron 38 缓存 + 随包 Node 24 + 安全扫描）
  verify-package-win.mjs  干净隔离环境安装/启动/无底座降级/退出/卸载自检
  worktree-create.mjs  安全创建 worktree（依赖链接）
  gate.mjs             统一分层门禁入口（doctor/contracts/typecheck/unit/build/agent-cli/formal/ux/journeys/live/ci/full）
  verify-ux.mjs        零 Playwright 依赖定量与语义 UX 体检（2×2 双风格 × 双视口 12 项探针 + 减动效 + 12 项金丝雀变异）
  verify-live-seam.mjs 零 Mock 真环境贯通实拍（真 horosa v0.57.0 → 真 Edge 命盘四柱逐柱对齐 + 问事故障脱敏）
  lib/cdp.mjs          Node 24 零依赖 Chrome DevTools Protocol 驱动（避让禁用端口 + 真实指针/视口仿真）
  lib/ux-probes.mjs    12 项定量/语义/脱敏 UX 探针、基线棘轮比对与 12 项活体 DOM 金丝雀变异库
  formal/              TLA+ 并发规约（HorosaLeaseAndLock / ConfirmTokenAndMutation）与 BFS 穷举+注错验证器
  check-contracts.mjs  仓库契约与单真源一致性检查（9 项门禁：命令注册表、单真源常量/路径、版本对齐、文档链接、安全端口、验证技能同步与防假绿护栏）
  cleanup-worktrees.mjs  安全摘除 junction 后清理 worktree
  lib/cleanup-junctions.mjs  清理 worktree 时的 junction/symlink 安全摘除库（禁跟穿删除）
  setup/horosa-v2-pin.json  唯一版本与 SHA256 钉版清单
tests/
  ux-baselines/xuanshu-web.json  定量 UX 体验基线棘轮（零容忍高危回归）
docs/
  adr/                 现行架构决策记录（0003–0008、0013–0014、0016–0019）
  runbook/             运维手册（home / horosa / pu / setup / agent-cli / desktop-v2-checklist）
  agents/              协作指引（domain / issue-tracker / parallel-work / review-checklist）
  images/readme/       本 README 演示截图（17 张，无隐私、无密钥、隔离环境实截）
.agents/skills/xuanshu-agent/         个人 BOT 接入契约（SKILL.md）
.agents/skills/verify-xuanshu-v2/     隔离 home 真实系统 Edge 17 条全旅程验证技能与 12 份功能地图
.agents/skills/verify-xuanshu-formal/ 并发租约锁与确认凭证形式化验证技能（SKILL.md）
```

---

## 5. 验证状态与文档索引

### 当前验证状态（2026-12-30 · `v1.1` pstack 全链路自动化测试与体验验收框架）

- **`pnpm gate:full` 与 `--lane live`（防假绿 v2 升级后实测，真实工具输出）**：
  - `check:contracts`：**9/9 PASS**（40 条 CLI 与 `SKILL.md` 对齐；165 源文件单真源常量；32 核心/服务文件单真源 `paths.mjs`；14 文档 / 19 相对链接 0 断链；12 份功能地图与 `verify-xuanshu-formal` 同步；22 份服务/脚本零裸 `.listen(0)`；防假绿错误脱敏/语义探针/真环境脚本守卫全部就位）
  - `typecheck:v2`：`tsc --noEmit -p tsconfig.json` 通过（0 错）
  - `test:v2`：**Test Files 45 passed (45) · Tests 224 passed (224)**（含新增 `error-hygiene.test.mjs`、`ux-regressions.test.ts` 与 `paths-and-formal-invariants.test.mjs`）
  - `verify:agent-cli`（离线 stub MCP）：**11/11 PASS**（`commands=40`、`invocations=81`、`schemaVersion=5`、`portReleased=true`、`tempHomeRemoved=true`）
  - `verify:formal`：**PASS**（`HorosaLeaseAndLock` 32 状态 + `ConfirmTokenAndMutation` 16 状态 + **6/6 注错自证全部 CAUGHT**；本机无 `tla2tools.jar` 故 `tlcRan=false`）
  - `verify:ux`（零 Playwright 依赖真 Edge CDP）：**16 场景（2×2 双风格 × 双视口）· 3,014 次实测 · 0 缺陷 · `prefers-reduced-motion` 静帧通过 · 12/12 活体金丝雀抓红**
  - `gate --lane live`（零 Mock 真底座贯通）：真实 `horosa-skill v0.57.0` → 真 Edge `/archive/mingpan` 四柱逐柱 1:1 核对 + 问事故障态 SSE/UI 零供应商/密钥/路径泄露（`553` 次页面实测 + 双实拍截图）
  - `verify:journeys`（真系统 Edge 17 条全旅程）：**19/19 PASS**（含新增 `HecanCard` / 只读 `随记` / `Ctrl+K` 顶层 `Escape` 与未保存拦截 / 跨会话流式隔离中止 / 12 截图响应式矩阵，0 非预期控制台/页面异常）

### 历史基线（2026-12-26 · `v1.1` Agent CLI 实测）

- **`pnpm --config.verify-deps-before-run=false verify:all`（真实工具输出）**：
  - `typecheck:v2`：`tsc --noEmit -p tsconfig.json` 通过（0 错）
  - `test:v2`：**Test Files 42 passed (42) · Tests 206 passed (206)**（68.26s，2026-12-27 复跑）
  - `build:v2`：`23` 个 JS 分片 + `1` 个 CSS（`packages/xuanshu-web/dist/assets/index-CiNNTpws.js` 67,574 B、`index-DgWprQDJ.css` 67,400 B、`dist/assets/react-vendor-WWpmTZo5.js 142.92 kB │ gzip: 45.78 kB`、`dist/assets/markdown-vendor-CVu9NXAS.js 167.96 kB │ gzip: 50.98 kB`，5.83s）
- **`node scripts/verify-agent-cli.mjs`（离线 stub MCP，真实工具输出）**：**11/11 PASS**（`commands=40`、`invocations=81`、`total=6, blocked=2`、`basis=horosa-relative`、`replayRejected=CONFIRM_REPLAYED`、`schemaVersion=5`、`portReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-agent-cli-2026-12-26T08-40-28-078Z/report.json`
- **`node scripts/verify-agent-cli.mjs --with-real-horosa`（真实 `horosa-skill v0.57.0` MCP，真实工具输出）**：**11/11 PASS**（`commands=40`、`invocations=81`、`total=133, blocked=9`、`basis=horosa-relative`、`rikkeReused=true`、`schemaVersion=5`、`portReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-agent-cli-2026-12-26T04-48-27-818Z/report.json`
- **真实系统 Edge 全旅程回归（`run-v2-journeys.mjs`，`schema=v5` + 离线 mock LLM，真实工具输出）**：**17/17 PASS**（`loadedJs=21/23`、`0 unexpected console errors`、`0 page errors`、`portReleased=true`、`mockMcpPortReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-xuanshu-v2-2026-12-26T08-45-58-619Z/report.json`

### 上一基线（2026-12-26 · `v1.0.0` 打包与真底座 Edge 实测）

- **`pnpm package:win --skip-web-build`（真实工具输出）**：
  - 产物：`release/XuanShu-v1.0.0-win32-x64.zip`（`160799194` B，SHA256 `653573897b5db8537fb97dc2bfeed61165a89aaa0f711761e5f596c11e23add1`），Electron `38.2.2`（自动跳过 1 个损坏缓存条目），随包 Node `v24.19.0`，扫描 `165` 文件 / `93` 文本文件 / `reparsePoints: 0`，`unsigned: true`
  - 单源版本号：分发包、工作区与 `APP_VERSION` 统一为 `1.0.0`（`scripts/package-win.mjs` 直接导入 `packages/xuanshu-core/src/constants.mjs`）
- **`pnpm verify:package:win`（真实工具输出）**：
  - `checksumsVerified: 4`，解压复扫 `166` 文件 / `94` 文本文件 / `reparsePoints: 0` / `findings: []`
  - 干净隔离启动（空 `HOROSA_RUNTIME_ROOT`）：`/api/health`（`schemaVersion: 3`、`ftsEnabled: true`、`isolatedFromDsh: true`、`version: "1.0.0"`）、`staticAssetsVerified: 24`（`jsChunkCount: 23`）、`/api/horosa/status`（`statusVerdict: "free"`, `installedReady: false`）、`/api/horosa/tools`（`connected: false`, `toolsCount: 0`）、退出后主 PID `41500` 无残留且 `remainingChildren: []`、`uninstall.ps1` 硬拒 `~/.dsh` / 默认保留数据 / `-RemoveData` 清理全部通过
- **真实系统 Edge + 真实 `horosa-skill v0.57.0` MCP 全旅程验证（2026-12-26，`--with-real-horosa` + 离线 mock LLM）**：**17/17 PASS**（动态发现 `total=133, blocked=9`、双人合盘 `basis=horosa-relative`、`loadedJs=21/23`、`zero-unexpected-browser-errors`、`portReleased=true`、`tempHomeRemoved=true`）—— 报告：`ux-reports/verify-xuanshu-v2-2026-12-26T02-32-21-054Z/report.json`
- **双风格 UI（2026-12-26 已合入）**：`设置 → 外观` 支持 **`星穹五行`（默认，晨玉晴岚/星穹夜仪 + 互动五行灵脉星图 + 强化光尘粒子）** 与 **`素雅笺纸`（宣纸浅色/墨玉深色，零常驻粒子）** 2×2 组合切换，减动效模式自动静止。
- **待人工 Windows 真机桌面目检**：单实例唤起、关窗退托盘首次气泡、托盘菜单点击、原生 Toast 点击直达「今日」、开机自启重启实测、SmartScreen 未签名提示详见 [desktop-v2-checklist.md](docs/runbook/desktop-v2-checklist.md) B 节。

### 文档索引

| 文档 | 内容 |
|---|---|
| [CONTEXT.md](CONTEXT.md) | 领域术语表（底座 / 谱 / 藏 / 底稿 / 问事 / 配方 / 合参 / 日课 / 沉淀） |
| [product-definition.md](product-definition.md) · [xuanshu-portrait.md](xuanshu-portrait.md) | 产品意图与画像 |
| [docs/adr/0018-v2-standalone-app-architecture.md](docs/adr/0018-v2-standalone-app-architecture.md) · [0019](docs/adr/0019-agent-native-cli-and-structured-output.md) | 独立本地应用与 AI 原生无头入口架构决策（及保留的 `0003–0008`、`0013–0014`、`0016–0017`） |
| [docs/runbook/](docs/runbook/home.md) | `home.md` / `horosa.md` / `pu.md` / `setup.md` / `agent-cli.md` / `desktop-v2-checklist.md` |
| [.agents/skills/xuanshu-agent/SKILL.md](.agents/skills/xuanshu-agent/SKILL.md) | 个人 BOT 接入契约（首日建档 / 四段式答复 / 主视角归位 / 三档安全门） |
| [AGENTS.md](AGENTS.md) | Agent 工作入口与隔离/验证纪律 |

> 文档边界（ADR-0016）：**代码与测试是唯一事实真源**。旧 v1 / DSH 架构代码、被取代的 ADR（`0001`、`0002`、`0009`–`0012`、`0015`）、旧 `.codex` 验证技能与过程性文档已全部清理（历史记录见 git 历史）。

## 许可

AGPL-3.0-only（与上游 `horosa-skill` 同许可）。玄学计算能力不自造——全部来自上游 `horosa-skill`。

<!-- recent:begin -->
## 最近更新

> 本块由 `home\tools\repo-front\repo_front.py` 生成：每次合并/推送前重跑一次，**别手改**（手改会被下次生成覆盖）。

| 日期 | 提交 | 变化 |
|---|---|---|
| 2026-12-27 | `9accbb4` | docs: refresh README and project status (#173) |
| 2026-12-26 | `cbb3a8f` | test(cli,server): 复用 touch keeper 与进程内写入以消除 30s 超时波动 |
| 2026-12-26 | `1cf3c55` | merge: 合入 retro-cli-common CLI 公共辅助抽取与进程内测试提速 |
| 2026-12-26 | `162df34` | merge: 合入 retro-flaky 禁用端口回避与合盘回读竞态修复 |
| 2026-12-26 | `77a577c` | merge: 合入 retro-ci-contracts 契约门禁、CI 清理与 v1.1.0 对齐 |
| 2026-12-26 | `e48c2ea` | merge: 合入 retro-docs 协作文档与实测坑点 |
| 2026-12-26 | `ad44005` | refactor(cli,test): 抽取命令公共辅助并迁移纯逻辑测试为进程内调用 |
| 2026-12-26 | `b0614ad` | fix(net,verify): 统一回避浏览器禁用端口并消除合盘重启回读等待竞态 |
<!-- recent:end -->
