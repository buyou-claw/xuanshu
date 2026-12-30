# 多人合盘对照与互动命盘浏览器

覆盖「档案 → 命盘」的 `SynastryPanel` 多人命盘合盘对照、一键「基于此合盘开问」独立快照持久化，以及 `MingpanBoard` 四维交互面板（大运流年 / 格局用神 / 神煞合冲 / 盲派卦释）与待出盘态 `MingpanDrawer`。

## Sub-features

- `synastry-compare-table` 在 `多人命盘合盘对照` 选择 ≥2 份已立盘档案点击 `生成合盘对照`，展示 `出生口径`、`四柱原局`、`日主与格局`、`五行分布`、`当前岁运`、分析引擎依据，并在时间口径不一致时展示 `出生口径差异提醒`。
- `synastry-consult-snapshot` 点击 `基于此合盘开问` 跳转 `/consult/<sessionId>` 且**不伪造** `user` 消息（`messages.length === 0`），顶栏 `本次依据` 胶囊展开显示完整合盘成员与独立保存声明；后续删除第二份命盘档案并重启服务后，历史会话胶囊仍完整可读。
- `mingpan-board-4tabs` 已出盘后支持悬停四柱查看详情、切换 `大运流年`（动态联动大运/流年柱与 `问 YYYY 运势` 按钮年份）、`格局用神`、`神煞合冲`、`盲派卦释`。
- `mingpan-drawer-pending` 待出盘态（`pillarsReady === false`）在「今日」点 `查看详情` 打开 `MingpanDrawer`，支持 `立即出盘` 与二次确认守卫的 `重新录制出生信息`。

## How to get to it (user POV)

- 侧栏 `档案` → `role="tab"` `命盘` → 上方 `MingpanBoard`、下方 `多人命盘合盘对照`。
- 侧栏 `今日` → 待出盘卡 `查看详情` → `MingpanDrawer`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 已录入至少两份命盘档案（`本人` 使用钟表时、`伴侣` 使用真太阳时）。

- **Generate synastry comparison.** 打开 `/archive/mingpan`，点 `生成合盘对照`，断言渲染完整对照表、依据来源与 `出生口径差异提醒`（保存 `04b-synastry-compare.png`）。
- **Consult without fake user message.** 点 `基于此合盘开问`，断言 `/api/bazi/compare/consult` 返回空消息会话，界面显示 `已带入合盘对照依据，直接提问即可`，展开 `本次依据` 核对双人信息（保存 `04c-synastry-consult.png`），发追问核对 LLM 系统提示包含 `本次合盘对照依据`。
- **Post-delete restart readback.** 删除 `伴侣` 档案并完全停服重启服务，直达 `/consult/<synastrySessionId>` 展开 `本次依据` 断言仍完整显示 `伴侣` 与 `1995-03-09`。

## Gotchas

- 双人合盘在 `horosa_astro_relative` 可用时标注真实/mock 关系盘依据，不可用或 3 人以上自动诚实回退快照确定性对照。
- `MingpanDrawer` 仅在 `pillarsReady === false` 的待出盘卡呈现，已出盘时直接展示 `MingpanBoard`。
