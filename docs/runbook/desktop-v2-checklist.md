# 玄枢 v2 独立桌面壳人工验收清单（#98）

> [!NOTE]
> 当前 `@xuanshu/desktop` 已交付脱离 DSH 的无头看护内核（`supervisor`、`notify-server`、`ready-url`、`single-instance`）与自动化替身单测；Electron 主窗口/托盘/自启 GUI 入口尚待桌面打包阶段接线。以下清单用于桌面接线完成后在 Windows 真机逐项人工勾选。

## 前置准备

1. 已运行 `node scripts/setup-v2.mjs --verify-only` 并确认 `horosa-skill v0.57.0` 与隔离 `~/.xuanshu` 就绪。
2. 已构建 `packages/xuanshu-web/dist`（如 `pnpm --filter @xuanshu/web build`）。
3. 确认本机未占用目标端口（默认 `4318`），且不触碰真实 `~/.dsh`。

## 验收项

- [ ] **单实例唤起**：连续双击启动两次桌面壳，只拉起一个 `xuanshu-server` 子进程，第二次启动将已有窗口带回前台。
- [ ] **窗口直连本地服务**：窗口打开后直接加载 `http://127.0.0.1:4318` 独立界面（零 DSH 壳特征）。
- [ ] **关窗退后台**：点击主窗口右上角关闭按钮，窗口隐藏到系统托盘，本地 `xuanshu-server` 与定时调度继续存活。
- [ ] **托盘恢复与退出**：双击托盘图标恢复窗口并落到「今日」；右键托盘选择「退出玄枢」，主窗口与 `xuanshu-server` 子进程树均已完全退出（任务管理器无残留 `node` / `horosa-skill` 孤儿进程）。
- [ ] **系统通知点击直达今日**：由本地回环通知端点发出测试通知后，点击 Windows Toast 通知能唤起主窗口并导航至 `/`（「今日」）。
- [ ] **开机自启开关**：切换开机自启后检查启动项生效；关闭后启动项干净移除。
- [ ] **崩溃有界退避**：手动结束 `xuanshu-server` 子进程，壳会按退避自动重拉并恢复连接；连续失败超过上限后如实停在失败态而不静默死掉。
