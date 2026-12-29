# 复核清单（code-review 前读）

> 跑 `code-review`（Standards / Spec 两轴）或复核 diff 前阅读本页。

1. **真实入口验证**：验证必须落在真实 HTTP/SSE 路由与真实浏览器交互（无 `force: true`）上，并覆盖降级/缺配置路径，不能只测组件传 mock props。
2. **夹具语义准确**：断言依赖哪个字段，夹具就必须编码对应字段（如墓碑 `deleted_at` 与冻结 `frozen_at` 不可混用）。
3. **单源真值与无死导出**：跨包共享常量/协议从单一来源导入或做双侧对拍；新增导出必须有消费者。
4. **文档数字只抄工具输出**：`README.md` 中的测试文件数、用例数、产物体积一律抄自 `pnpm verify:all` 与 `verify-xuanshu-v2` 的实际输出，不手算估算。
5. **隔离与安全红线**：严禁读写 `~/.dsh`；密钥与 `horosa-mcp.token` 永不回显、永不进入备份；藏库及其父路径/重叠路径永不进入 AI 上下文或临时挂载。
6. **Agent CLI 语义判断**：机械校验（命令清单与 `SKILL.md` 对齐、零 `cang` 注册、单源常量、版本一致、相对链接）交由 `scripts/check-contracts.mjs`；人工复核聚焦三项——(a) `stdout` 仅输出单个 `xuanshu/cli-result@1` JSON 对象，日志与异步副作用走 `stderr`；(b) **主视角**无状态，点名查看他人命盘或合盘仅当次生效，完成后回到 `self`，保持持久 `activeId` 不变；(c) 严守三档安全与确认硬门（Tier 0 藏库与敏感路径彻底不可见/硬拒、Tier 1 只读与追加随记/问事直写、Tier 2 改写与删除先预览发一次性凭证再凭 `--confirm` 落盘）。
