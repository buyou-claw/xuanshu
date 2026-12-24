# Runbook · horosa-skill v0.57.0 玄学底座

> 上位决策：`docs/adr/0008-horosa-static-mount-and-host-managed-lifecycle.md`、`docs/adr/0018-v2-standalone-app-architecture.md`。
> 实现：`packages/xuanshu-core/src/horosa.mjs`、`packages/xuanshu-core/src/bazi.mjs`。

## 1. 关键约束

- 钉版：`horosa-skill v0.57.0`（交互参考 `Horosa-Windows v3.17.0`），单源清单在 `scripts/setup/horosa-v2-pin.json`。
- 仅限本机回环（`127.0.0.1` / `localhost` / `::1`），默认端口 `8765`（路径 `/mcp`），拒绝非回环配置。
- 四态探针：`free` / `horosa-ready` / `occupied-foreign` / `probe-failed`。
- `HOROSA_MCP_TOKEN` 随机生成并存于 `<dataDir>/credentials/horosa-mcp.token`（0600，不入备份）。
- 只停止由当前服务进程 spawn 起的子进程（绝不触碰外部桌面版星阙 `9999` / `8899`）。
- 底座未启动或缺失绝不拖垮主服务与界面。

## 2. 常用核查

```bash
node scripts/setup-v2.mjs --verify-only --home .xuanshu-dev
pnpm verify:journeys -- --with-real-horosa
```

## 3. 排障

- `occupied-foreign`：确认谁在监听 `8765`（`Get-NetTCPConnection -State Listen -LocalPort 8765`），勿杀他人进程。
- `runtime` 与 `wheel` 版本不一致：`discoverLocalHorosaInstall()` 会拒绝混装，请重新对齐 `scripts/setup/horosa-v2-pin.json` 对应同版制品。
- 出盘命中上游澄清闸时绝不落盘，界面会原文展示恢复提示。
