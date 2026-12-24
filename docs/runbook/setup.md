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
