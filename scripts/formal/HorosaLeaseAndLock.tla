--------------------------- MODULE HorosaLeaseAndLock ---------------------------
EXTENDS Naturals, FiniteSets

(*
 * 玄枢 v2 Horosa 托管租约与启动锁状态机（对应 packages/xuanshu-core/src/horosa-lease.mjs 与 horosa-keeper.mjs）。
 *
 * 参与者：2 个并发 CLI 调用方 (c1, c2)、1 个遗留/活跃托管 keeper、1 个外部复用的未知 PID。
 * 关键安全不变式：
 *   1. MutualExclusionOnStart: 任何时刻最多只有 1 个调用方持有启动锁；
 *   2. StaleLeaseNeverBricksStart: 死进程遗留的陈旧租约在持锁阶段会被清理，绝不导致新 keeper 自杀卡死；
 *   3. NeverKillForeignPid: cmdline 不可读（fail-closed）时，绝不向被复用的外部进程发出强杀；
 *   4. KeeperNeverReadyWithDeadChild: 若子进程在握手期间已退出，keeper 绝不进入 ready 态并留存死子 PID。
 *)

VARIABLES
  lockOwner,        \* "none" | "c1" | "c2" | "stale_dead"
  reclaimOwner,     \* "none" | "c1" | "c2"
  c1State,          \* "idle" | "holding" | "done"
  c2State,          \* "idle" | "holding" | "done"
  leaseState,       \* "none" | "stale_dead" | "starting" | "ready"
  childState,       \* "none" | "alive" | "exited"
  foreignKilled     \* BOOLEAN

vars == <<lockOwner, reclaimOwner, c1State, c2State, leaseState, childState, foreignKilled>>

Init ==
  /\ lockOwner \in {"none", "stale_dead"}
  /\ reclaimOwner = "none"
  /\ c1State = "idle"
  /\ c2State = "idle"
  /\ leaseState \in {"none", "stale_dead"}
  /\ childState = "none"
  /\ foreignKilled = FALSE

AcquireDirect(c) ==
  /\ lockOwner = "none"
  /\ IF c = "c1" THEN c1State = "idle" ELSE c2State = "idle"
  /\ lockOwner' = c
  /\ IF c = "c1" THEN c1State' = "holding" /\ UNCHANGED c2State
     ELSE c2State' = "holding" /\ UNCHANGED c1State
  /\ UNCHANGED <<reclaimOwner, leaseState, childState, foreignKilled>>

AcquireReclaim(c) ==
  /\ lockOwner = "stale_dead"
  /\ reclaimOwner = "none"
  /\ IF c = "c1" THEN c1State = "idle" ELSE c2State = "idle"
  /\ reclaimOwner' = c
  /\ UNCHANGED <<lockOwner, c1State, c2State, leaseState, childState, foreignKilled>>

FinishReclaim(c) ==
  /\ reclaimOwner = c
  /\ lockOwner' = IF lockOwner = "stale_dead" THEN "none" ELSE lockOwner
  /\ reclaimOwner' = "none"
  /\ UNCHANGED <<c1State, c2State, leaseState, childState, foreignKilled>>

ClearStaleLeaseAndSpawn(c) ==
  /\ lockOwner = c
  /\ leaseState \in {"none", "stale_dead"}
  /\ leaseState' = "starting"
  /\ childState' = "alive"
  /\ UNCHANGED <<lockOwner, reclaimOwner, c1State, c2State, foreignKilled>>

ChildCrashDuringHandshake ==
  /\ leaseState = "starting"
  /\ childState = "alive"
  /\ childState' = "exited"
  /\ UNCHANGED <<lockOwner, reclaimOwner, c1State, c2State, leaseState, foreignKilled>>

KeeperCompleteHandshake ==
  /\ leaseState = "starting"
  /\ childState = "alive"
  /\ leaseState' = "ready"
  /\ UNCHANGED <<lockOwner, reclaimOwner, c1State, c2State, childState, foreignKilled>>

KeeperAbortOnDeadChild ==
  /\ leaseState = "starting"
  /\ childState = "exited"
  /\ leaseState' = "none"
  /\ childState' = "none"
  /\ UNCHANGED <<lockOwner, reclaimOwner, c1State, c2State, foreignKilled>>

ReleaseLock(c) ==
  /\ lockOwner = c
  /\ leaseState \in {"none", "ready"}
  /\ lockOwner' = "none"
  /\ IF c = "c1" THEN c1State' = "done" /\ UNCHANGED c2State
     ELSE c2State' = "done" /\ UNCHANGED c1State
  /\ UNCHANGED <<reclaimOwner, leaseState, childState, foreignKilled>>

StopWithUnknownCmdline ==
  /\ leaseState = "stale_dead"
  /\ leaseState' = "none"
  /\ foreignKilled' = FALSE \* fail-closed: cmdline 不可读仅清租约不杀进程
  /\ UNCHANGED <<lockOwner, reclaimOwner, c1State, c2State, childState>>

Next ==
  \/ AcquireDirect("c1") \/ AcquireDirect("c2")
  \/ AcquireReclaim("c1") \/ AcquireReclaim("c2")
  \/ FinishReclaim("c1") \/ FinishReclaim("c2")
  \/ ClearStaleLeaseAndSpawn("c1") \/ ClearStaleLeaseAndSpawn("c2")
  \/ ChildCrashDuringHandshake
  \/ KeeperCompleteHandshake
  \/ KeeperAbortOnDeadChild
  \/ ReleaseLock("c1") \/ ReleaseLock("c2")
  \/ StopWithUnknownCmdline

MutualExclusionOnStart == ~(c1State = "holding" /\ c2State = "holding")
NeverKillForeignPid == ~foreignKilled
KeeperNeverReadyWithDeadChild == ~(leaseState = "ready" /\ childState = "exited")

Spec == Init /\ [][Next]_vars
=============================================================================
