# Runbook · 玄枢独立 home 与数据备份

> 上位决策：`docs/adr/0014-own-desktop-shell-and-home.md`、`docs/adr/0018-v2-standalone-app-architecture.md`。
> 唯一解析实现：`packages/xuanshu-core/src/home.mjs`。

## 1. 隔离 home 分档

| 档位 | 默认路径 | 说明 |
|---|---|---|
| 产品 | `~/.xuanshu` | 独立部署默认目录 |
| 开发 | `<repo>/.xuanshu-dev` | `pnpm dev` / `scripts/dev-v2.mjs` 默认隔离目录（已 gitignore） |
| 显式覆盖 | `--home <dir>` 或 `XUANSHU_HOME` | 测试与迁移用 |

**硬拒规则**：任何解析结果（含软链/联接 realpath）若指向或落入用户 `~/.dsh`，立即抛错退出，绝不读写。

## 2. 数据目录布局（`<home>/xuanshu/`）

| 路径 | 内容 |
|---|---|
| `xuanshu.db` | SQLite 主库（`node:sqlite` + FTS5：模型配置、会话/消息、事记、合参、沉淀、定时、触达账、扫描目录） |
| `bazi/` | `snapshot.json`（镜像当前激活命盘）与 `profiles/`（多人命盘档案与 `index.json`） |
| `pus/` | `_base/` 与各条个人谱 Markdown |
| `cang/` | `registry.jsonl`（藏库指针登记表，永不进入 AI 上下文） |
| `digao/` | `digao.md`（纯派生底稿） |
| `skills/` | 工坊导出的 `SKILL.md` |
| `credentials/` | API 密钥与 `horosa-mcp.token`（**硬排除出备份与 API 回显**） |
| `horosa/` | 本地底座运行时数据与 `serve.log`（排除出备份） |

## 3. 备份与恢复

- 在「设置 → 数据与备份」选择**数据目录之外**的目标目录一键备份，自动生成 `SHA256SUMS.txt` 并执行 WAL checkpoint。
- 备份硬排除 `credentials/`、任何匹配 `/credential/i` 的文件与 `horosa/`。
- 恢复时先停止服务，将备份内容放回 `<home>/xuanshu/` 并在「设置 → AI 模型」重新填入 API 密钥。
