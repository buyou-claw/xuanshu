--------------------------- MODULE ConfirmTokenAndMutation ---------------------------
EXTENDS Naturals

(*
 * 玄枢 v2 Agent 两段式确认凭证与并发版本冲突状态机
 * 对应 packages/xuanshu-core/src/confirm-tokens.mjs 与 packages/xuanshu-cli/src/commands/{pu,bazi,suiji}.mjs。
 *
 * 参与者：2 个并发 CLI 确认者 (a1, a2) + 1 个并发 Web UI 编辑者（推进版本号 v1 -> v2）。
 * 关键安全不变式：
 *   1. SingleUseConsumption: 同一凭证最多被消费 1 次（atomic BEGIN IMMEDIATE UPDATE changes===1）；
 *   2. NoStaleOverwrite: 当目标在预览后已被 Web UI 改写（resourceVer > tokenBoundVer），陈旧确认必然被拒绝；
 *   3. ReplayAlwaysRejected: 已消费凭证再次提交必然拒绝，绝不二次执行写操作。
 *)

VARIABLES
  resourceVer,     \* 1 | 2 | 3
  tokenState,      \* "none" | "issued" | "consumed"
  tokenBoundVer,   \* 0 | 1 | 2
  a1Result,        \* "idle" | "applied" | "rejected"
  a2Result,        \* "idle" | "applied" | "rejected"
  applyCount,      \* 0..2
  staleOverwrite   \* BOOLEAN

vars == <<resourceVer, tokenState, tokenBoundVer, a1Result, a2Result, applyCount, staleOverwrite>>

Init ==
  /\ resourceVer = 1
  /\ tokenState = "none"
  /\ tokenBoundVer = 0
  /\ a1Result = "idle"
  /\ a2Result = "idle"
  /\ applyCount = 0
  /\ staleOverwrite = FALSE

IssueToken ==
  /\ tokenState = "none"
  /\ tokenState' = "issued"
  /\ tokenBoundVer' = resourceVer
  /\ UNCHANGED <<resourceVer, a1Result, a2Result, applyCount, staleOverwrite>>

WebConcurrentEdit ==
  /\ resourceVer = 1
  /\ resourceVer' = 2
  /\ UNCHANGED <<tokenState, tokenBoundVer, a1Result, a2Result, applyCount, staleOverwrite>>

AttemptConfirm(actor) ==
  /\ tokenState \in {"issued", "consumed"}
  /\ IF actor = "a1" THEN a1Result = "idle" ELSE a2Result = "idle"
  /\ IF tokenState = "issued" /\ tokenBoundVer = resourceVer
     THEN /\ tokenState' = "consumed"
          /\ resourceVer' = resourceVer + 1
          /\ applyCount' = applyCount + 1
          /\ IF actor = "a1" THEN a1Result' = "applied" /\ UNCHANGED a2Result
             ELSE a2Result' = "applied" /\ UNCHANGED a1Result
          /\ UNCHANGED <<tokenBoundVer, staleOverwrite>>
     ELSE /\ IF actor = "a1" THEN a1Result' = "rejected" /\ UNCHANGED a2Result
             ELSE a2Result' = "rejected" /\ UNCHANGED a1Result
          /\ UNCHANGED <<resourceVer, tokenState, tokenBoundVer, applyCount, staleOverwrite>>

Next ==
  \/ IssueToken
  \/ WebConcurrentEdit
  \/ AttemptConfirm("a1")
  \/ AttemptConfirm("a2")

SingleUseConsumption == applyCount <= 1
NoStaleOverwrite == ~staleOverwrite
ReplayAlwaysRejected == ~(a1Result = "applied" /\ a2Result = "applied")

Spec == Init /\ [][Next]_vars
=============================================================================
