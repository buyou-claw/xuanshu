# 藏库登记与永不上 AI 边界

藏库仅在 `<dataDir>/cang/registry.jsonl` 记录本地文件与文件夹跳转指针，明确标注「永不上 AI」，不复制、不读取、不索引，并在问事 `临时挂载`、扫描目录、底座工具参数与无头 CLI 中全链路物理隔离。

## Sub-features

- `cang-path-validation` 拒绝相对路径、不存在路径、`pus/`/`credentials/`/`digao/`/`skills/`/`bazi/`/`horosa/` 子路径及包含它们的父目录（如 `dataDir`）；支持 Windows 盘符与 UNC 路径。
- `cang-dual-picker` 抽屉提供 `选择文件…`、`选择文件夹…` 与手动粘贴绝对路径（280ms 防抖校验）。
- `cang-tag-dedupe` 重复添加同一签仅保留一个，同一条目挂多签不重复出卡；签名为 `全部` 不会与「全部」筛选哨兵冲突。
- `cang-no-ai-boundary` 界面展示 `藏库永不进入 AI 上下文`（星穹风格显示玄铁结界横幅），已登记条目绝不出现在 `临时挂载`，扫描目录添加/扫描自动跳过与藏库重叠的路径，符号链接/junction 祖先解析同步拦死。
- `cang-invalid-pointer-and-remove` 目标文件移动/删除后进入 `路径失效` 页签并展示具体失效 `reason`；`仅移除登记` 不删除磁盘原文件。

## How to get to it (user POV)

- 侧栏 `藏库`（无障碍名含 `仅本地`，用正则 `/藏库/` 匹配）→ `登记指针`。
- 侧栏 `问事` → 底部工具条 `临时挂载`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已在临时目录创建 `private-notes.txt`、`pus/` 内测试文件及 `ephemeral-cang.txt`。

- **Validation guards.** 进入 `/cang` 点 `登记指针`，分别输入 `relative.txt`、`pus/` 内文件与父目录 `dataDir`，断言提交按钮禁用。
- **Register & dedupe.** 粘贴 `private-notes.txt`，两次输入签 `私密` 回车确认只留 1 个签，再加签 `参考`，名称填 `合成私人笔记`，提交登记。整页刷新确认仅出 1 张卡且横幅含 `藏库永不进入 AI 上下文`。保存 `05-cang-registered.png`。
- **Invalid & remove.** 另登记 `ephemeral-cang.txt` 后从磁盘删掉它，刷新切 `role="tab"` `路径失效` 确认显示失效态；移除该条目并确认 `private-notes.txt` 仍存在于磁盘。
- **Mount isolation.** 在 `/consult` 打开 `临时挂载` 抽屉，断言不含 `合成私人笔记`。

## Gotchas

- 侧栏 `藏库` 按钮无障碍名是 `藏库 仅本地`，不要用 `exact: true` 只查 `'藏库'`。
- 原生 Windows 文件选择框无法由无头浏览器直接点击，自动化经粘贴真实合成路径走同一校验与落盘逻辑。
