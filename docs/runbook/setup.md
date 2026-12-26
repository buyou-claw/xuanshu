# Runbook · setup-v2 安装与校验

> 上位决策：`docs/adr/0004-pin-upstream-versions.md`、`docs/adr/0007-setup-one-command.md`、`docs/adr/0018-v2-standalone-app-architecture.md`。
> 唯一版本源：`scripts/setup/horosa-v2-pin.json`（`horosa-skill v0.57.0`）。

## 常用命令

```bash
node scripts/setup-v2.mjs --dry-run                             # 打印校验计划，零副作用
node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev     # 校验已缓存 wheel/runtime SHA256、本地运行时与 8765 状态
node scripts/setup-v2.mjs --home ~/.xuanshu                     # 初始化隔离数据目录并执行完整自检
```

## 校验项

1. **隔离 home 硬门**：拒绝 `~/.dsh`。
2. **`wheel_sha256`**：校验 `horosa_skill-0.57.0-py3-none-any.whl` 大小与 SHA256（拒绝符号链接）。
3. **`runtime_sha256`**：校验平台对应 runtime 包大小与 SHA256。
4. **`local_horosa_install`**：确认 `C:\horosa\current\runtime-manifest.json` 版本与 `pin` 一致且 `uvx` 可用。
5. **`horosa_endpoint`**：确认回环 `8765/mcp` 处于 `free` 或 `horosa-ready`。

## 升级流程

升级 `horosa-skill` 时必须同步更新 `scripts/setup/horosa-v2-pin.json`、`packages/xuanshu-core/src/horosa.mjs` 的 `HOROSA_TARGET_VERSION`，对齐本机同版 runtime/wheel，并跑通 `pnpm verify:journeys -- --with-real-horosa`。

## Windows v1.0.0 零联网打包与干净自检（#110）

```bash
pnpm package:win            # 复用本机预缓存 Electron 38 + 随包 Node 24 打包至 release/（含安装/卸载脚本与 SHA256SUMS.txt）
pnpm verify:package:win     # 校验 SHA256、解压复扫、临时安装、无底座干净启动与卸载行为自检
```

- **可选参数**（传给 `node scripts/package-win.mjs`）：`--electron-zip <zip>`、`--node-bin <node.exe>`、`--out-dir <dir>`、`--version 1.0.0`、`--skip-web-build`。
- **随包结构说明**：Electron 38 内置 Node 22 缺少 `node:sqlite`，打包脚本会将 Node 24（默认探测 `XUANSHU_NODE_BIN` / `E:\nodejs\node.exe` / 当前 Node >= 24）附带在 `resources/runtime/node/node.exe`，并由 `electron-entry.mjs` 优先探测；因该子进程无法直接读取 `.asar` 内部文件，应用采用干净的 `resources/app/` 目录结构（`asar: false`），`@xuanshu/core` 以真实目录拷贝放入 `resources/app/node_modules/@xuanshu/core`（零符号链接/junction）。
- **未签名提示**：当前产物未做 Windows 代码签名，运行 `Install-XuanShu.cmd`、`Uninstall-XuanShu.cmd` 或双击 `XuanShu.exe` 可能触发 SmartScreen「未知发布者」或杀软误报；安装后默认用户数据位于 `~/.xuanshu`（卸载默认保留，仅显式传 `-RemoveData` 清理；硬拒 `~/.dsh`）。
- **真机验收**：Windows OS GUI 交互项仍需按 [desktop-v2-checklist.md](desktop-v2-checklist.md) B 节逐项人工目检。
