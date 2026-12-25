---
name: verify-xuanshu-v2
description: "在隔离 home 的真实系统 Edge/Chromium 中模拟用户完整旅程验证玄枢 v2/v2.1（独立服务 + Web UI）。用于 /verify-xuanshu-v2、发版前全链路验收、或复现「模型思考超时/入口缺失/隔离越界/落盘丢失/工具依据卡/合盘快照」等真实用户问题。"
---

# 验证玄枢 v2（真实用户旅程）

从仓库根 `E:\ai_project\XuanShu` 操作。本技能验证 **玄枢 v2 独立应用**（`packages/xuanshu-server` + `packages/xuanshu-web`），绝不触碰 v1 `~/.dsh` 或 `.xuanshu-dev`。旧版 v1 技能保留在 `.codex/skills/verify-xuanshu-experience`。

## Launch

先确认前端产物已构建：`packages/xuanshu-web/dist/index.html` 存在（缺失时先跑 `pnpm build:v2`）。

推荐使用内置执行脚本。默认离线零额度模式会自动完成隔离启动、回环推理模型模拟（覆盖普通推理、思考耗尽、半截截断、工具调用检索与调用、合参单路失败/判官降级、谱/沉淀/配方 JSON）、轻量回环 mock MCP 底座（`horosa_cn_bazi_birth` / `horosa_cn_huangli` / `horosa_astro_relative` / `horosa_cn_qimen` + 写/管理类拦截用例）、浏览器驱动、补课调度重启、备份哈希校验、日志与报告脱敏以及临时目录清理：

```powershell
node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs
```

如需连接真实本地 `horosa-skill v0.57.0` 底座，传入 `--with-real-horosa`。

如需显式跑一次真实 LLM 最小闭环冒烟（流式回答、推理态或明示未返回推理分流、至少一次技法调用或结构化输出/判官），传入 `--with-real-llm` 并提供**本地隔离测试配置**（严禁指向 `~/.dsh` 或真实用户凭据库；缺少凭据或配置非法时直接非零退出报错，绝不静默回退 mock）：

```powershell
node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-llm --llm-config <path-to-isolated-llm.json>
```

配置文件格式（或使用环境变量 `XUANSHU_REAL_LLM_CONFIG` / `XUANSHU_REAL_LLM_BASE_URL` + `XUANSHU_REAL_LLM_MODEL` + `XUANSHU_REAL_LLM_API_KEY` + 可选 `XUANSHU_REAL_LLM_PROTOCOL`）：

```json
{
  "name": "隔离真 LLM 冒烟",
  "protocol": "OpenAI 兼容",
  "baseUrl": "https://your-isolated-endpoint/v1",
  "model": "your-model-id",
  "apiKey": "sk-..."
}
```

`protocol` 允许值为 `OpenAI 兼容`（默认）、`Anthropic 原生` 或 `本地服务`（仅 `本地服务` 可留空 `apiKey`）。

手工启动隔离实例（仅排查单点时用）：

```powershell
$homeDir = Join-Path $env:TEMP ("xuanshu-v2-verify-" + [guid]::NewGuid().ToString("N").Substring(0,8))
$env:XUANSHU_HOME = $homeDir
$env:XUANSHU_PORT = "4399"
node packages/xuanshu-server/src/cli.mjs
```

日志出现 `[xuanshu-server] 已就绪：http://127.0.0.1:4399` 且 `/api/health` 返回 `schemaVersion >= 2`、`isolatedFromDsh: true` 后才算可用。默认不驱动用户的 `4318`（`.xuanshu-dev`），除非用户明确要求复测真实服务。

## Doctor

每次启动与重启后，先做只读健康检查：

```powershell
Invoke-RestMethod http://127.0.0.1:4399/api/health
```

必须同时满足：

- `ok === true`
- `isolatedFromDsh === true`
- `dataDir` 位于本次临时 `XUANSHU_HOME` 内（绝不在 `~/.dsh` 下）
- `schemaVersion >= 2` 且 `ftsEnabled === true`

## Drive

全程使用 Playwright 真实点击与输入，**禁止** `force: true`、禁止绕过界面直调写接口造业务数据、禁止吞掉控制台报错。优先按 ARIA 角色（`dialog`、`tab`、`button`）、精确标签、占位符和路由操作。

完整功能地图见 [features/README.md](./features/README.md)，内置脚本默认覆盖 **15 条旅程**（既有 10 条 + v2.1 新增 5 条）以及 `doctor-initial` 与 `zero-unexpected-browser-errors` 两项检查：

1. `coldstart-bazi-and-edit`（冷启动 → 非默认出生时间与后端 13 城 → 首页 `修改出生信息` 预填取消 → 自定义经纬度重开 → 添加第二份命盘档案并切换回本人）
2. `model-config-key-isolation`（添加自定义提供商 → 密钥永不回显 → `设置 → 玄学底座` 动态发现核对）
3. `pu-create-edit-unsaved-delete`（`_base` 保护 → 创建新谱预览未落盘 → 确认落盘 → 编辑未保存拦截 → 删除临时谱）
4. `cang-isolation-and-edge`（拒相对路径与 `pus/` → 去重签登记 → 刷新不重复出卡 → 失效指针与移除不删原文件）
5. `scan-shiji-digao-tombstone`（排除规则扫描 → 事记墓碑不重生与恢复 → 底稿刷新）
6. `consult-reasoning-stream-and-errors`（思考态提示 + `max_tokens>=8192` → FTS5 搜索 → 思考耗尽报错 → 半截截断提示）
7. `horosa-tools-evidence-card`（`v2.1`：动态技法清单核对 → `底座技法` 按需检索与调用 → 展开 `ToolCallStrip` 依据卡核对来源/参数/结果/徽标 → 重启回读）
8. `synastry-compare-consult-and-delete-restart`（`v2.1`：`档案 → 命盘` 生成双人合盘对照 → 核对口径差异提醒 → 一键「基于此合盘开问」无伪造 `user` 消息 → 「本次依据」胶囊展开核对 → 删第二份档案并重启后仍完整可读）
9. `cang-mount-exclusion-and-sediment`（挂载排除藏库 → 沉淀预览取消哈希不变 → 确认原子写入）
10. `bestof-concurrent-fallback`（合参确认弹窗 → 2 路单路失败与判官降级回落 → 采用持久化）
11. `recipe-draft-export-mount`（草稿挂载不可见 → 人工导出写入 `SKILL.md` → 挂载立即可见）
12. `toast-stack-occlusion-and-route-cleanup`（`v2.1`：堆叠上限 `≤ 2` → 几何不遮挡「保存密钥」「发送」「确认写入目标谱」主按钮 → 切换一级路由自动清空）
13. `responsive-theme-overflow-and-aria`（`v2.1`：`1280×900` 浅/深与 `1024×768` 浅三组视口/主题 × 4 核心页面截图与 ARIA 快照 → 零水平溢出与明显截断断言）
14. `lazy-chunks-routes-and-overlays`（`v2.1`：全新上下文遍历全部 6 个一级页面及子页签与代表性懒加载弹窗/抽屉 → 按需 chunk 零 4xx/5xx、零 `console.error` / `pageerror`）
15. `touch-catchup-backup-restart`（移除扫描目录冻结 → 补课重启标 `补` 与已读减角标 → 拒嵌套备份 → 外部备份排除 `credentials/`/`horosa/` + 逐文件 SHA-256 校验与零密钥泄露 → 停服释端口重启读回含依据卡与删档后合盘快照 + 只读 SQLite 核对）

浏览器自动优先探测本机系统 Edge（`channel: 'msedge'`），也可通过 `--channel` 或 `--playwright-dir`（及 `XUANSHU_PLAYWRIGHT_DIR`）显式指定。

## Evidence & Redaction

每次运行把证据写入新建目录 `ux-reports/verify-xuanshu-v2-<UTC时间戳>/`：

- `report.json`（Doctor、每步 PASS/FAIL、`uiChecks`、`knownBugsObserved`、控制台/页面异常、SQLite 与备份 SHA-256 校验、端口与临时目录回收确认）
- `screens/*.png`（关键动作态及 `matrix-1280x900-light-*` / `matrix-1280x900-dark-*` / `matrix-1024x768-light-*` 截图）
- `screens/*.aria.txt`（对应页面可访问性树快照）

所有控制台日志、`report.json` 与 `.aria.txt` 均通过 `scripts/lib/redact.mjs` 对已知凭据（合成 API Key、通知令牌、`horosa-mcp.token` 与真 LLM `apiKey`）以及常见 Bearer/`sk-` 模式脱敏，并在写入 `report.json` 与 `.aria.txt` 前执行 `assertNoSecrets` 零泄露硬断言。

## Cleanup

脚本在 `finally` 中自动关闭浏览器、关闭本轮持有的 `xuanshu-server`、桌面通知回环端点与 mock LLM / mock MCP 句柄，实测端口已释放，删除临时 `XUANSHU_HOME` 与临时工作区/备份目录，**保留** `ux-reports/verify-xuanshu-v2-<UTC时间戳>/` 全部证据。当 `--with-real-llm` 配置缺失或非法时，在创建任何临时目录与端口之前即报错退出。

## Helpers

| 命令 | 用途 |
|---|---|
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs` | 默认离线零额度跑完 15 条真实用户旅程并落盘脱敏证据 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-horosa` | 使用本机真实 `horosa-skill v0.57.0` 底座跑全旅程 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --with-real-llm --llm-config <path>` | 显式运行隔离真 LLM 最小闭环冒烟（缺凭据大声报错） |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --headed` | 有界面观察每一步操作 |
| `node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs --help` | 查看全部参数与环境变量说明 |

辅助模块：`scripts/lib/redact.mjs`（脱敏与泄露断言）、`scripts/lib/mock-mcp.mjs`（离线回环 mock MCP）、`scripts/lib/real-llm-smoke.mjs`（隔离真 LLM 配置校验与最小闭环冒烟）。

## 维护

当页面文案、路由或核心流程变动时，同步更新 `features/*.md`、`scripts/run-v2-journeys.mjs` 与 `scripts/lib/*`，并重跑确认 `report.json` 全绿。
