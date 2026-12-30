---
name: verify-xuanshu-formal
description: "对玄枢 v2 两大高危并发状态机（Horosa 托管租约与启动锁、Agent 两段式确认凭证与并发版本冲突）执行穷举模型检验、6 项注错自证与源码级反例回放。凡修改 horosa-lease.mjs、horosa-keeper.mjs、atomic.mjs、confirm-tokens.mjs 或 commands/{pu,bazi,suiji}.mjs 时必用。"
---

# 形式化验证：玄枢并发租约与确认凭证状态机

本技能面向在玄枢 v2 仓内改动高危并发代码的 Agent，采用 TLA+ 规约配合零依赖 Node 24 穷举 BFS 模型检验器（本机或 CI 装有 `tla2tools.jar` 时自动追加 TLC 校验），覆盖测试难以触达的并发交错、崩溃恢复与重放竞态。

查看反例最短路径或绘制状态流转图时，配合 pstack `/statechart` 技能解读 `scripts/formal/*.tla` 与反例迹线。

## 覆盖范围与同步基线

- **同步基线提交**：`feat/pstack-verify-framework`（合入主干后随代码实质改动推进记录；仅当确认模型仍忠实描述代码时前移）
- **被检验的源码与不变量**：

| 模型 | 覆盖源文件与函数 | 保护的业务承诺（人话） | 关键安全不变式 |
|---|---|---|---|
| `HorosaLeaseAndLock` (`scripts/formal/HorosaLeaseAndLock.tla`) | `packages/xuanshu-core/src/horosa-lease.mjs`（`acquireStartLock`, `ensureManagedHorosa`, `stopManagedHorosa`, `isVerifiedKeeperCmdline`）<br>`packages/xuanshu-core/src/horosa-keeper.mjs`（握手与 `childExit` 退出逻辑）<br>`packages/xuanshu-core/src/atomic.mjs`（`writeFileAtomic`） | 并发唤醒底座不双启、上次崩溃遗留死租约绝不卡死下次启动、PID 被复用且命令行不可读时绝不误杀无关进程、子进程启动期崩溃时看护进程绝不假报就绪 | `MutualExclusionOnStart`<br>`StaleLeaseNeverBricksStart`<br>`NeverKillForeignPid`<br>`KeeperNeverReadyWithDeadChild` |
| `ConfirmTokenAndMutation` (`scripts/formal/ConfirmTokenAndMutation.tla`) | `packages/xuanshu-core/src/confirm-tokens.mjs`（`issueConfirmToken`, `peekConfirmToken`, `consumeConfirmToken`）<br>`packages/xuanshu-cli/src/commands/{pu,bazi,suiji}.mjs`（`baseUpdatedAt`/`baseGeneratedAt` 绑定与防白烧预检） | 同一确认凭证最多只执行一次写入、预览后若目标被 Web UI 并发修改则陈旧确认必被拒绝而不静默覆盖、已消费凭证重放必报 `CONFIRM_REPLAYED` | `SingleUseConsumption`<br>`NoStaleOverwrite`<br>`ReplayAlwaysRejected` |

## 一键运行

```powershell
pnpm verify:formal
```

并运行源码级真实现反例回放测试：

```powershell
pnpm --config.verify-deps-before-run=false exec vitest run --config vitest.v2.config.mjs packages/xuanshu-core/test/paths-and-formal-invariants.test.mjs packages/xuanshu-core/test/horosa-lease.test.mjs packages/xuanshu-core/test/confirm-tokens.test.mjs
```

结果报告落盘至 `.scratch/formal-report.json`（不污染 tracked git 树），包含两座模型的全量探索状态数、转移数、6 项注错自证反例路径以及 TLC 是否运行状态（缺 `tla2tools.jar` 时如实标注 `tlcRan=false`）。

## 6 项注错自证清单（必须全部 CAUGHT）

1. `fault_lock_toctou_unlink` — 去掉 `.reclaim` 互斥锁，允许第二等待者误删第一调用方刚建好的活锁 → 必破 `MutualExclusionOnStart`
2. `fault_stale_lease_uncleaned` — 持锁拉起前不清死租约，导致新 keeper 因 `writeLeaseIfMine` 拒写自杀 → 必破 `StaleLeaseNeverBricksStart`
3. `fault_failopen_pid_reuse` — `cmdline === null` 时 fail-open 强杀进程 → 必破 `NeverKillForeignPid`
4. `fault_keeper_ignores_child_exit` — `mcpHandshake` 后未复查 `childExit` → 必破 `KeeperNeverReadyWithDeadChild`
5. `fault_non_atomic_token_consume` — 拆分校验与消费为非原子两步 → 必破 `SingleUseConsumption`
6. `fault_missing_prior_version_binding` — 省略 `baseUpdatedAt`/`baseGeneratedAt` 版本绑定 → 必破 `NoStaleOverwrite`

## 适用边界与诚实披露

- 范围边界：模型覆盖 2 个并发调用方 + 1 个并发 Web 编辑者 + 死进程/PID 复用故障注入；不含跨机网络分区或磁盘介质损坏。
- 区分真缺陷与建模漂移：若改动上述源码后模型仍绿但实际新增了状态分支，先核对模型动作是否仍与代码原子步一一对应，必要时用 `/maintain-formal-verification-skill` 同步模型与反例测试后再更新基线记录。
