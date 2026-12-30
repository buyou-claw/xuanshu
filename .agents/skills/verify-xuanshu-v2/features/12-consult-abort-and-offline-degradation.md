# 流式问事中止隔离、底座离线降级与挂载预算

覆盖问事慢流期间的按会话流式隔离与 `停止` 按钮中止落盘、底座离线时的多模块优雅降级，以及 `MountDrawer` 预算显示与会话删除闭环。

## Sub-features

- `consult-per-session-streaming` 在会话 A 流式生成期间切换到空闲会话 B：会话 B 底部按钮仍显示 `发送` 而非 `停止`，在会话 B 不会误杀会话 A 的流；切回会话 A 显示 `停止` 并可独立中止。
- `consult-stream-abort` 在流式生成期间点击红色 `停止` 按钮触发 `AbortController.abort()`，弹出 `已停止生成` 提示，服务端监听 `res.on('close')` 中止上游并在 SQLite 落盘 `（已停止生成）`（`status = 'error'`）。
- `horosa-offline-degradation` 底座未启动时：今日待出盘卡如实显示 `出生信息已存 · 待出盘`；问事 `底座技法` 显示 `待启动`；发起 `底座 · 多技法合参` 返回 HTTP 503 并展示带 `恢复提示` 的离线卡片；合盘自动回退确定性快照对照并披露引擎说明。
- `mount-budget-and-session-delete` `MountDrawer` 动态计算已挂载字数与总预算裁剪提示；会话列表支持删除临时会话并弹出 `确认删除这场问事？` 二次确认，刷新后确认删除持久化。

## How to get to it (user POV)

- 侧栏 `问事` → 输入慢流触发问题点 `发送` → 切换另一会话核对隔离 → 切回点 `停止`。
- 侧栏 `问事` → 底部工具条 `临时挂载` / 左侧列表 `aria-label="删除 <标题>"`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 回环 mock LLM 支持 `[STOP]` 慢流响应（持续推送分片直至客户端断开）。

- **Cross-session isolation & abort.** 在 `/consult` 会话 A 发送含 `[STOP]` 的问题，待出现 `停止` 按钮后切到另一空闲会话 B，断言会话 B 显示 `发送` 按钮；切回会话 A 点 `停止`，断言弹出 `已停止生成` 且气泡落盘 `（已停止生成）`。
- **Session delete.** 新建临时会话并发送一条短问，点击侧栏删除按钮确认删除，断言列表移除且重启后 SQLite 无残留。

## Gotchas

- `res.on('close')` 在本地回环断开后可能有几十毫秒落盘延迟，断言 SQLite 落盘前应等待界面出现 `已停止生成` 或 `（已停止生成）` 文本。
