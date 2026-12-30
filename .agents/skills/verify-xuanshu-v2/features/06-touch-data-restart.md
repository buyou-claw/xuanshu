# 主动触达、数据备份与重启持久化

涵盖每日日课/晚省与启动补课标 `补`、未读角标同步、可键盘访问的时间轴卡片、桌面壳回环 Bearer 通知投递、数据 8 品类统计与一键备份（强制排除 `credentials/` 与 `horosa/`、拒收 `dataDir` 内目标、生成并校验 `SHA256SUMS.txt`、超限截断显式告警），以及完全停服重启后全部用户数据完整找回。

## Sub-features

- `touch-catchup-badge` 以 `enableScheduler: true` 启动且当日计划时刻已过时，自动补发并标 `补`，支持自定义 `horosaPort`，`设置 → 定时与通知` 空闲态准确标 `尚未运行` 并显示活动通知通道。
- `touch-read-decrement` 时间轴卡片具备 `role="button"` 与 `Enter`/`Space` 键盘打开能力，点击标记已读并打开 `TouchDetailDrawer`，侧栏 `今日` 未读角标同步减 1。
- `backup-reject-nested` 拒收位于 `<dataDir>` 内部的目标备份目录（含符号链接祖先规范化检查）。
- `backup-excludes-secrets` 备份目录含 `SHA256SUMS.txt`，逐文件哈希校验一致，硬排除 `credentials/` 与 `horosa/` 且不含明文 API 密钥；超过单次文件上限时界面显式提示截断。
- `restart-persistence` 停服确认端口释放后重启到同一 `XUANSHU_HOME`，界面与只读 SQLite（真实表 `sessions`、`messages`、`touch_ledger`、`shiji_entries`、`suiji_entries`）全部找回。

## How to get to it (user POV)

- 侧栏 `今日`（含未读数字角标）→ `日课与晚省` 时间轴卡片。
- 侧栏 `设置` → `定时与通知`（含 `发送测试通知` 与 `开机自启动` 桌面壳状态卡）。
- 侧栏 `设置` → `数据与备份` → `一键备份`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已完成基础写入且 `<dataDir>/credentials/providers.json` 存在真实合成密钥，桌面回环通知服务端已启动。

- **Test notify & catchup restart.** 在 `设置 → 定时与通知` 点 `发送测试通知` 验证回环 Bearer 投递；将 `早间日课` 改为 `00:00` 失焦保存；停服验证端口释放后以 `enableScheduler: true` 重启。轮询 `/api/touch` 等待 `isCatchup` 落盘，打开 `/` 断言 `补` 与 `00:00` 可见（保存 `11-today-catchup.png`），打开 `TouchDetailDrawer` 标已读。
- **Backup & SHA256 verify.** 进 `/settings/data` 点 `一键备份`，先填 `<dataDir>/nested-backup-bad` 断言被拒；再填外部临时备份目录点 `开始备份`。校验 `SHA256SUMS.txt` 全量文件哈希一致、无 `credentials/` 与 `horosa/`、零明文密钥泄露。保存 `12-settings-backup.png`。
- **Final restart & SQLite readback.** 停服释端口后重启并重跑 Doctor，验证出生信息、问事、依据卡、合参卡、删档后合盘快照、谱、藏库、事记、底稿与已读日课全部存活，只读核对 `xuanshu.db` 真实表。保存 `13-after-restart-verify.png`。

## Gotchas

- `runStartupCatchup` 为后台异步启动，`/api/health` 返回 200 时补课可能仍在写入，自动化须轮询 `/api/touch`。
- 已知待观察项：`POST /api/touch/generate` 重生成会保留 `补` 标记但重置 `unread = 1`；`wansheng` 当前按 `sessions.updated_at` 聚合当日问事会话。
