# 藏库登记与永不上 AI 边界

藏库仅在 `<dataDir>/cang/registry.jsonl` 记录本地文件与文件夹跳转指针，明确标注「永不上 AI」，不复制、不读取、不索引，并在问事 `临时挂载` 与模型上下文中物理隔离。

## Sub-features

- `cang-path-validation` 拒绝相对路径、不存在路径与 `pus/` 目录内路径。
- `cang-dual-picker` 抽屉提供 `选择文件…`、`选择文件夹…` 与手动粘贴绝对路径。
- `cang-tag-dedupe` 重复添加同一签仅保留一个，同一条目挂多签不重复出卡。
- `cang-no-ai-boundary` 界面展示 `藏库永不进入 AI 上下文`，且已登记条目绝不出现在 `临时挂载`。
- `cang-invalid-pointer-and-remove` 目标文件移动/删除后进入 `路径失效` 页签；`仅移除登记` 不删除磁盘原文件。

## How to get to it (user POV)

- 侧栏 `藏库`（无障碍名含 `仅本地`，用正则 `/藏库/` 或 `button` 匹配）→ `登记指针`。
- 侧栏 `问事` → 底部工具条 `临时挂载`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已在临时目录创建 `private-notes.txt`、`pus/` 内测试文件及独立测试文件 `ephemeral-cang.txt`。

- **Validation guards.** 进入 `/cang` 点 `登记指针`，分别输入 `relative.txt`、不存在路径与 `pus/` 内文件路径，断言报错且抽屉内 `登记指针` 按钮禁用。
- **Register & dedupe.** 粘贴 `private-notes.txt`，两次输入签 `私密` 回车确认只留 1 个签，再加签 `参考`，名称填 `合成私人笔记`，提交登记。整页刷新确认仅出 1 张卡且横幅含 `藏库永不进入 AI 上下文`。保存 `05-cang-registered.png`。
- **Invalid & remove.** 另登记 `ephemeral-cang.txt` 后从磁盘删掉它，刷新切 `role="tab"` `路径失效` 确认显示失效态；移除 `合成私人笔记` 以外的该条目，并确认 `private-notes.txt` 仍存在于磁盘。
- **Mount isolation.** 在 `/consult` 打开 `临时挂载` 抽屉，断言不含 `合成私人笔记`。

## Gotchas

- 侧栏 `藏库` 按钮的无障碍名是 `藏库 仅本地`，不要用 `exact: true` 只查 `'藏库'`。
- 原生 Windows 文件选择框无法由无头浏览器直接点击，自动化经粘贴真实合成路径走同一校验与落盘逻辑。
- 已知待修/安全观察项：`cang.validatePath` 目前只挡 `pus/` 子路径，未挡包含 `pus/` 的父目录（如 `dataDir`）；`扫描目录` 目前未调用 `cangStore` 排查重叠路径，存在经 `事记 → 底稿` 旁路入模风险；失效卡片目前未显示 `item.reason`；签名为 `全部` 时与筛选芯片重名；前端正则挡住 Windows UNC 路径。
