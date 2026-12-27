# 玄枢 v1.0.0 独立桌面壳验收清单（#98 / #109 / #110）

> [!WARNING]
> **未签名提醒**：当前 Windows 安装包（`release/XuanShu-v1.0.0-win32-x64.zip`）**未做 Windows 代码签名**。首次运行 `XuanShu.exe` 或安装/卸载脚本可能触发 SmartScreen「未知发布者」提示或杀软误报，请先核对 `release/SHA256SUMS.txt` 再决定继续运行。

> [!NOTE]
> 当前 `@xuanshu/desktop` 已交付脱离 DSH 的无头看护内核与 Electron GUI 接线入口（`electron-entry.mjs`、`desktop-main.mjs`、`preload.cjs`、`tray.mjs`、`autostart.mjs`、`status-page.mjs`），并通过 `scripts/package-win.mjs` 完成零联网打包（复用预缓存 Electron `38.2.2` + 随包 `Node v24.19.0` + 干净 `resources/app/` 结构 + 真实拷贝 `@xuanshu/core`）。以下严格区分「本机自动化已验证项」与「待人工 Windows 真机桌面目检项」；**未在真实 OS GUI 点击的条目一律保持未勾选**。

## 前置准备

1. 已运行 `pnpm package:win`（或解压 `release/XuanShu-v1.0.0-win32-x64.zip`）并核对 `release/SHA256SUMS.txt`。
2. 如需启用玄学底座，可运行 `node scripts/setup-v2.mjs --verify-only` 确认 `horosa-skill v0.57.0` 与隔离 `~/.xuanshu` 就绪（未装底座时应用仍可干净启动并优雅降级）。
3. 确认本机未占用目标端口（默认 `4318`），且不触碰真实 `~/.dsh`。
4. 随包版本已内置 `resources/runtime/node/node.exe`（Node 24，`electron-entry.mjs` 优先探测随包二进制再回退 `XUANSHU_NODE_BIN` / `process.execPath`）；仅源码直跑 Electron 开发调试时需手动设置 `XUANSHU_NODE_BIN`。

## A. 本机自动化已验证项（2026-12-26 · v1.0.0）

- [x] **静态类型检查、全量单测与构建**：`pnpm typecheck:v2`（0 错）；`pnpm test:v2`（**`Test Files 42 passed (42)` · `Tests 206 passed (206)`**，2026-12-27 复跑 68.26s；上轮 v1.0.0 为 `27 passed (27)` · `128 passed (128)`，含 `desktop-main.test.mjs`、`gui-modules.test.mjs`、`supervisor.test.mjs`、`package-win.test.mjs`、`dual-style-and-vfx.test.mjs`）；`pnpm build:v2`（23 个 JS 分片 + 1 个 CSS）。
- [x] **零联网可复现打包**：`pnpm package:win --skip-web-build` 产出 `release/win-unpacked/`、`release/XuanShu-v1.0.0-win32-x64.zip`（`160799194` B，SHA256 `653573897b5db8537fb97dc2bfeed61165a89aaa0f711761e5f596c11e23add1`）、`release/PACKAGE-MANIFEST.json`、`release/SHA256SUMS.txt` 及安装/卸载脚本；自动跳过 1 个损坏的 Electron 缓存压缩包并选用有效 `electron-v38.2.2-win32-x64.zip`；因随包 `node.exe` 启动 `cli.mjs` 无法直接读取 `.asar` 内部文件，使用干净的 `resources/app/` 结构（`asar: false`）与真实目录拷贝 `@xuanshu/core`。
- [x] **产物安全扫描与无重解析点核验**：打包阶段扫描 165 个文件 / 93 个文本文件（`reparsePoints: 0`），解压复扫 166 个文件 / 94 个文本文件（`reparsePoints: 0`），零 `sk-` / Bearer / 私钥块 / 凭据文件 / `.env` / `.dsh` 数据目录 / 开发临时目录；单测已证明扫描器可拦截模拟泄漏与 junction/symlink。
- [x] **干净隔离环境启动与无底座降级（`pnpm verify:package:win`）**：`SHA256SUMS.txt` 4 项校验通过；在全新临时安装目录、全新 `XUANSHU_HOME` 与空 `HOROSA_RUNTIME_ROOT` 下由随包 `resources/runtime/node/node.exe`（`v24.19.0`）启动 `xuanshu-server`，`/api/health` 返回 `schemaVersion: 3`（历史 v1.0.0 打包轮读数；现行 DB schema 为 v5）、`ftsEnabled: true`、`isolatedFromDsh: true`、`version: "1.0.0"`；`/` 与 24 项 JS/CSS 静态资源（23 个 JS 分片）全部 200 且零 DSH 痕迹；`/api/horosa/status`（`installedReady: false`）与 `/api/horosa/tools`（`connected: false`, `toolsCount: 0`）优雅返回引导不崩溃。
- [x] **进程退出与卸载脚本行为（`pnpm verify:package:win`）**：终止服务后主 PID（`41500`）无存活且无残留子进程；`uninstall.ps1` 硬拒 `~/.dsh`、默认保留用户数据 `xuanshu.db`、显式传 `-RemoveData` 时干净清理测试数据目录。
- [x] **隔离 Edge + 真实 `horosa-skill v0.57.0` 全旅程验证（`--with-real-horosa` + 离线 mock LLM）**：`run-v2-journeys.mjs` **17/17 PASS**（动态发现 `total=133, blocked=9`、双人合盘 `basis=horosa-relative`、`loadedJs=21/23`、零未预期浏览器报错）—— 报告：`ux-reports/verify-xuanshu-v2-2026-12-26T02-32-21-054Z/report.json`。

## B. 待人工 Windows 真机桌面目检项（未在 OS GUI 实点）

- [ ] **SmartScreen 未签名提示**：首次双击 `XuanShu.exe` 或运行 `Install-XuanShu.cmd` 时，核对 Windows SmartScreen「未知发布者」提示及脚本内警告文案清晰可读，安装后桌面/开始菜单快捷方式可用。
- [ ] **单实例唤起**：连续双击启动两次桌面壳，只拉起一个 `xuanshu-server` 子进程，第二次启动将已有窗口带回前台。
- [ ] **窗口直连本地服务**：窗口打开后先显示自持启动状态页，就绪后直接加载 `http://127.0.0.1:4318` 独立界面（零 DSH 壳特征，外部链接在系统默认浏览器打开）。
- [ ] **关窗退后台与首次说明**：首次点击主窗口右上角关闭按钮，窗口隐藏到系统托盘，仅第一次给出轻量后台运行提示气泡；再次关闭不再重复弹窗，本地 `xuanshu-server` 与定时调度继续存活。
- [ ] **托盘菜单与完整退出**：双击托盘图标或点击「打开玄枢」恢复窗口；右键托盘菜单「今日」直达 `/`、「问事」直达 `/consult`；选择「退出玄枢」，主窗口与 `xuanshu-server` 子进程树（含托管的底座衍生进程）均已完全退出（任务管理器无残留 `node` / `horosa-skill` 孤儿进程）。
- [ ] **系统通知点击直达今日**：由本地回环通知端点（Bearer 鉴权）发出测试通知后，点击 Windows Toast 通知能唤起主窗口并导航至 `/`（「今日」）。
- [ ] **开机自启开关**：在桌面壳内打开「设置 → 定时与通知」切换「开机自启动」后重启实测 Windows 登录项生效并双向同步；关闭后启动项干净移除；普通浏览器模式下只显示只读说明（“桌面壳安装后可启用”），无报错。
- [ ] **崩溃有界退避与状态页恢复**：手动结束 `xuanshu-server` 子进程，壳会按退避自动重拉并显示重试进度状态页；连续失败超过上限后如实停在失败态状态页（含原因、日志路径、「重新启动服务」与「退出玄枢」按钮），点击「重新启动服务」可重新拉起。
