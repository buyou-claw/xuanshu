# 主动触达、数据备份与重启持久化

涵盖每日日课/晚省与启动补课标 `补`、未读角标同步、数据 8 品类统计与一键备份（强制排除 `credentials/` 与 `horosa/`、拒收 `dataDir` 内目标、生成并校验 `SHA256SUMS.txt`），以及完全停服重启后全部用户数据完整找回。

## Sub-features

- `touch-catchup-badge` 以 `enableScheduler: true` 启动且当日计划时刻已过时，自动补发并标 `补`，`设置 → 定时与通知` 显示 `（补课）`。
- `touch-read-decrement` 点击时间轴卡片标记已读并打开 `TouchDetailDrawer`，侧栏 `今日` 未读角标减 1。
- `backup-reject-nested` 拒收位于 `<dataDir>` 内部的目标备份目录。
- `backup-excludes-secrets` 备份目录含 `SHA256SUMS.txt`，逐文件哈希校验一致，硬排除 `credentials/` 与 `horosa/` 且不含明文 API 密钥。
- `restart-persistence` 停服确认端口释放后重启到同一 `XUANSHU_HOME`，界面与只读 SQLite（真实表 `sessions`、`messages`、`touch_ledger`、`shiji_entries`）全部找回。

## How to get to it (user POV)

- 侧栏 `今日`（含未读数字角标）→ `日课与晚省` 时间轴卡片。
- 侧栏 `设置` → `定时与通知`。
- 侧栏 `设置` → `数据与备份` → `一键备份`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已完成 `01`–`05`、`07` 写入，且 `<dataDir>/credentials/providers.json` 已存在真实合成密钥。

- **Catchup restart.** 在 `设置 → 定时与通知` 通过真实时间输入框将 `早间日课` 改为 `00:00`，停服验证端口释放后以 `enableScheduler: true` 重启同一 `XUANSHU_HOME`。轮询 `/api/touch` 等待补课落盘后打开 `/`，断言出现 `补` 徽章与未读角标，保存 `11-today-catchup.png`；点击卡片确认抽屉打开且未读角标减少。
- **Backup & SHA256 verify.** 进 `/settings/data` 点 `一键备份`，先填 `<dataDir>/nested-bad` 点 `开始备份` 断言被拒；再填外部临时备份目录点 `开始备份`。递归扫描备份目录，断言含 `SHA256SUMS.txt`、无 `credential`/`horosa` 目录、所有备份文件内容均不含明文合成密钥，且逐文件重新计算的 SHA-256 与清单完全一致。保存 `12-settings-backup.png`。
- **Final restart & SQLite readback.** 关闭浏览器与服务，实测端口释放，再重启同一 `XUANSHU_HOME` 并重跑 Doctor。用新浏览器上下文核对出生信息、问事会话、`验证原则谱`、`合成私人笔记`、`事记`、`底稿` 及 `今日` 补课条目已读态全部存活。只读打开 `xuanshu.db` 查询真实表 `sessions`、`messages`、`touch_ledger`、`shiji_entries`（**不是** `consult_sessions`/`consult_messages`）。保存 `13-after-restart-verify.png`。

## Gotchas

- `runStartupCatchup` 为后台异步启动，`/api/health` 返回 200 时补课可能仍在写入，自动化须轮询 `/api/touch`。
- 已知待修缺陷：`generateTouchEntry` 未透传自定义 `horosaPort`；`POST /api/touch/generate` 重生成会清掉 `补` 并重置未读；`定时与通知` 输入逐字直发 `PATCH` 且无错误提示；`last_status = null` 误显示绿标 `'ok'`；时间轴卡片缺少 `role="button"` 与键盘访问；`backup` 的 `walkSafe` 静默截断 5000 文件；`wansheng` 按会话 `updated_at` 统计而非消息时间。
