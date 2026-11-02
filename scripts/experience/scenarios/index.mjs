#!/usr/bin/env node
/**
 * `scripts/experience/scenarios/index.mjs` —— 场景登记的**唯一入口**。
 *
 * 为什么要这一层：`run.mjs` 的 CLI 形状是给人用的契约（`--scenario / --out / --phase`），
 * 后续票会不断往场景表里加东西。把「有哪些场景」收在一个 spread 里，
 * 加场景就只是「新文件 + 这里一行」，**CLI 一个字都不用改**（票 #77 的硬要求）。
 *
 * 仅使用 Node 内置模块。ESM。
 */
import { CONSULT_SCENARIOS } from './consult.mjs'
import { RESTART_SCENARIOS } from './consult-restart.mjs'
import { SAMPLE_SCENARIOS } from './consult-sample.mjs'
import { CONSULT_VISUAL_SCENARIOS } from './consult-visual.mjs'

/** 场景 id → 场景定义（`id` / `caseId` / `title` / `shots` / `run`）。 */
export const SCENARIOS = {
  ...CONSULT_SCENARIOS,
  ...SAMPLE_SCENARIOS,
  ...RESTART_SCENARIOS,
  ...CONSULT_VISUAL_SCENARIOS,
}

/** 场景 id 的稳定顺序（`--help` 与「未知场景」的报错都按它列，输出因此可比较）。 */
export const SCENARIO_IDS = Object.keys(SCENARIOS)
