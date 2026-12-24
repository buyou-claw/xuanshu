# AI 模型配置与推理流式问事

用户可在「设置 → AI 模型」管理内置模板（DeepSeek / OpenAI / OpenCode Go）或自定义提供商（密钥永不回显），通过「今日」开问或 `问 YYYY 运势` 发起流式问答，推理期间可见思考状态反馈，完成后支持追问与 FTS5 检索，上限耗尽或中断时如实反馈。

## Sub-features

- `model-key-isolation` 保存 API 密钥后界面与 `/api/providers` 永不回显完整明文密钥。
- `consult-thinking-indicator` 推理流返回期间显示 `正在思考并组织回答…` 与 `（已思考约 N 字）`。
- `consult-streaming-budget` 流式请求携带 `max_tokens >= 8192`，完整输出多段正文。
- `consult-reasoning-exhausted-error` `finish_reason: 'length'` 且无正文时返回明确错误文案并写入 `messages.status = 'error'`。
- `consult-mid-reply-truncation` `finish_reason: 'length'` 且有部分正文时追加 `（输出已达单次上限，内容可能未完，可发送「继续」接上。）`。
- `consult-followup-fts5` 多轮追问与左侧 `搜索标题或正文…` 全文检索。

## How to get to it (user POV)

- 侧栏 `设置` → `AI 模型` → 内置模板卡或 `添加自定义`。
- 侧栏 `今日` → `#quick-ask` → `开问`（或命盘有大运时 `问 YYYY 运势`）。
- 侧栏 `问事` → 左侧列表、`新问事`、`搜索标题或正文…` 与底部输入坞。

## Driving it with verify-xuanshu-v2

Preconditions:

- 回环 mock OpenAI 推理 SSE 服务已启动（支持普通推理流、`[EXHAUST]` 思考耗尽、`[TRUNC]` 半截截断、`[STOP]` 慢流）。

- **Add provider & secret check.** 进入 `/settings/models` → 点 `添加自定义` → 在 `role="dialog"` 填名称 `离线验证模型`、协议 `OpenAI 兼容`、回环 URL、模型 `verify-reasoner`、合成密钥并点 `保存`。断言列表含 `离线验证模型` 且界面与 `/api/providers` 不含完整明文密钥。保存 `03-settings-model.png`。
- **Normal reasoning stream.** 回 `/` 在 `#quick-ask` 提问并点 `开问`，等待断言出现 `正在思考并组织回答`（保存 `06-consult-thinking.png`），等待收尾句完整呈现且 mock 收到 `max_tokens >= 8192`（保存 `07-consult-answer-done.png`）。
- **Follow-up & FTS5 search.** 发追问含唯一词 `zxqtoken77`，另建会话后在 `搜索标题或正文…` 搜 `zxqtoken77`，断言命中原会话且不串到空会话。
- **Reasoning exhausted.** 发含 `[EXHAUST]` 的消息，断言界面出现 `模型在思考阶段用尽了单次输出上限，未能输出正文`，只读 SQLite `messages` 最新行 `status = 'error'`。
- **Mid-reply truncation.** 发含 `[TRUNC]` 的消息，断言界面出现 `（输出已达单次上限，内容可能未完，可发送「继续」接上。）`。

## Gotchas

- `keyMask` 会保留前 3 后 4 位（长于 6 位时），断言应检查**完整明文密钥**不存在。
- 已知待修缺陷：Anthropic `stop_reason: 'max_tokens'` 未映射为 `'length'`；`ChatMessage` 丢弃 `status` 导致刷新后错误气泡看起来像普通回复且仍可点 `沉淀到谱`；`Enter` 键可绕过 `停止` 并发发起新流；`sendMessageInActive` 在新建空会话首句时可能覆盖默认 `checkedPus`；`noModel` 横幅不禁用发送按钮；`ON DELETE CASCADE` 未开 `recursive_triggers`；搜索 `useEffect` 依赖 `sessions` 导致流式期间频繁重查；`probeProvider` 用 `maxTokens: 16` 且未验正文非空。
- 真实 OpenCode Go 长分析耗时约 30–60s，真机补充复测时轮询上限至少 110s。
