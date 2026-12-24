# 谱管理与沉淀确认闭环

用户可在「档案 → 谱」通过两步向导创建并确认写入个人谱、在侧滑抽屉编辑或删除（含未保存离开拦截），并在「问事」通过 `沉淀到谱` 先生成仅追加差异预览、经人工确认后写入目标谱。

## Sub-features

- `pu-base-reserved` 创建 `_base` 时拒绝覆盖只读底座谱。
- `pu-create-wizard` 填名称与素材 → `生成结构化预览`（尚未落盘）→ `确认创建并落盘`。
- `pu-edit-unsaved-guard` 编辑正文出现 `未保存` 徽章，关闭弹出 `还有未保存的修改`（`继续编辑` / `放弃改动`）。
- `pu-delete` 删除临时谱并确认 `<dataDir>/pus/<slug>/` 被移除。
- `sediment-diff-confirm` `沉淀到谱` 先展示差异预览，取消不改文件，点击 `确认写入目标谱` 后原子写回并提示 `已沉淀至「…」`。

## How to get to it (user POV)

- 侧栏 `档案` → `role="tab"` `谱` → `创建新谱`（工具条与空态各有一个）或点击谱卡片开 `PuEditDrawer`。
- 侧栏 `问事` → 顶栏或消息下方 `沉淀到谱`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已完成模型配置并有一场含正常回复的问事会话。

- **Reserved `_base` guard.** 打开 `/archive/pu`，点 `.first()` `创建新谱`，填 `_base` 生成预览并点 `确认创建并落盘`，断言错误提示且未覆盖 `_base`。
- **Create & preview-not-written.** 点 `返回修改素材`，填 `验证原则谱`、级别 `optional` 与原始素材，点 `生成结构化预览`，断言横幅含 `尚未落盘` 且磁盘无新增用户谱目录；点 `确认创建并落盘`，断言列表显示 `验证原则谱` 且磁盘生成 `{manifest.md,content.md,summary.md}`。保存 `04-archive-pu-created.png`。
- **Unsaved guard.** 点击 `验证原则谱` 卡片开抽屉，改动正文确认出现 `未保存`，点 `关闭` 弹出 `还有未保存的修改`，先点 `继续编辑` 确认改动仍在，再点 `关闭` → `放弃改动` 确认恢复原文。
- **Sediment cancel vs commit.** 回 `/consult` 选含回复的会话，点顶栏 `沉淀到谱`，选 `验证原则谱` 并点 `生成变更预览`；记录 `content.md` SHA-256，点 `取消，不写入` 后断言哈希不变；重开生成预览并保存 `08-sediment-diff.png`，点 `确认写入目标谱` 后断言提示 `已沉淀至「验证原则谱」` 且磁盘正文含新沉淀段落。

## Gotchas

- `沉淀到谱` 为只追加模式（`replacedLines: 0`），且消息下方按钮目前不区分所点哪条消息。
- 已知待修缺陷：`puSlug('_base')` 会先剥离下划线 `_` 将其变为 `base`，导致创建名为 `_base` 的用户谱静默成功并落盘到 `pus/base/`（虽未覆盖 `pus/_base/`，但绕过了保留名拦截，`pu.mjs:13-15`）；双 `Escape` 监听器无顶层保护，在确认弹窗按 `Escape` 会误触发底下的抽屉关闭；`Ctrl+K` 切换谱与 `refreshAll` 可绕过未保存保护；`删除谱` 未 `await` 接口即关抽屉弹成功 toast；`generate-preview` 未监听 `res.on('close')`；创建重名谱会静默覆盖同名 slug 目录。
