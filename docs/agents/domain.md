# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`CONTEXT.md`** at the repo root（玄枢术语表：底座/谱/藏/底稿/事记/随记/主视角/Agent 入口/四段式答复/问事/工作流/多 AI 合参/沉淀/日课/规格级复用…）
- **`docs/adr/`**: read ADRs that touch the area you're about to work in（重点：`0019` Agent 入口 / 无头 CLI 与结构化输出、`0018` 独立本地应用架构、`0003` 藏不上 AI、`0004` 钉版、`0005` 谱是信息不是能力、`0008` horosa 托管生命周期、`0013` 事记、`0016` 代码即真源、`0017` 任务级实操评估）。
- 产品意图文档：`product-definition.md`、`xuanshu-portrait.md`。

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront.

## File structure

Single-context repo（一个根 `CONTEXT.md` + 全局 `docs/adr/`）。

## Use the glossary's vocabulary

When your output names a domain concept, use the term as defined in `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids（如：别说「模块」，说「谱」；别说「资产」，说「藏」；别说「每日运势」，说「日课」）。

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0018 (standalone app architecture), but worth reopening because…_
