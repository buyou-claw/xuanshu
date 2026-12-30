# 谱管理与沉淀确认闭环

用户可在「档案 → 谱」通过两步向导创建并确认写入个人谱、在侧滑抽屉编辑或删除（含未保存离开拦截与顶层 `Escape` 栈），并在「问事」通过 `沉淀到谱` 先生成仅追加差异预览、经人工确认后原子写入目标谱。

## Sub-features

- `pu-base-reserved` 创建 `_base` 时硬拒（不会剥离下划线静默落盘为 `pus/base/`）且绝不覆盖只读底座谱。
- `pu-create-wizard` 填名称与素材 → `生成结构化预览`（`尚未落盘`，磁盘无新增目录）→ `确认创建并落盘`（写 `{manifest.md,content.md,summary.md}`）。
- `pu-edit-unsaved-guard` 编辑正文出现 `未保存` 徽章，关闭抽屉或通过 `Ctrl+K` 切换其他谱时弹出 `还有未保存的修改`（`继续编辑` / `放弃改动`）。
- `pu-delete` 点击 `删除谱` → `确认删除` 等待接口完成后关闭抽屉并移除 `<dataDir>/pus/<slug>/`。
- `sediment-diff-confirm` `沉淀到谱` 先展示差异预览，取消不改文件（SHA-256 不变），点击 `确认写入目标谱` 后原子写回干净 Markdown。

## How to get to it (user POV)

- 侧栏 `档案` → `role="tab"` `谱` → `创建新谱` 或点击谱卡片开 `PuEditDrawer`。
- 侧栏 `问事` → 顶栏或正常消息下方 `沉淀到谱`（错误气泡不显示该按钮）。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已完成模型配置并有一场含正常回复的问事会话。

- **Reserved `_base` guard.** 打开 `/archive/pu`，点 `创建新谱`，填 `_base` 生成预览并点 `确认创建并落盘`，断言返回 400 错误且 `pus/_base/` 与 `pus/base/` 均未被写入。
- **Create & preview-not-written.** 点 `返回修改素材`，填 `验证原则谱` 与素材，点 `生成结构化预览`，断言横幅含 `尚未落盘` 且磁盘无新增用户谱目录；点 `确认创建并落盘`，断言磁盘生成 `{manifest.md,content.md,summary.md}`。保存 `04-archive-pu-created.png`。
- **Unsaved guard & delete.** 打开 `验证原则谱` 抽屉改正文，断言 `未保存` 徽章与 `还有未保存的修改` 拦截（验证 `继续编辑` 保留草稿、`放弃改动` 不改磁盘）；再创建并删除 `临时删除谱`。
- **Sediment cancel vs commit.** 回 `/consult` 选正常会话点顶栏 `沉淀到谱` → `生成变更预览` → 记录 `content.md` SHA-256 → 点 `取消，不写入` 断言哈希不变；重开保存 `08-sediment-diff.png` 并点 `确认写入目标谱`，断言写入干净 Markdown。

## Gotchas

- `沉淀到谱` 为只追加模式（`replacedLines: 0`），消息下方入口与顶栏共用同一会话级沉淀弹窗。
- CLI 侧 `pu update` 采用两段式确认凭证并绑定修改前 `updatedAt`（见 `verify-xuanshu-formal`），防止并发改写静默覆盖。
- 已知待观察项：Web 新建向导传入与已有谱同 slug 名称时后端按保存语义覆盖，详见 `packages/xuanshu-core/src/pu.mjs`。
