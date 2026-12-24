# 冷启动出盘与修改出生信息

用户在空目录首次打开「今日」时看到真实当地日期与冷启动引导，录入出生时刻与后端城市或自定义坐标后立盘，并可随时从「今日」或「档案 → 命盘」直接点击「修改出生信息」预填重改或取消而不覆盖原盘。

## Sub-features

- `bazi-coldstart-card` 空 home 在「今日」显示真实本地日期与 `先天底座 · 尚未立盘` 引导卡。
- `bazi-wizard-save` 录入性别、非默认日期时间、后端 13 城或手动经纬度及时间口径（`0`=真太阳时，`1`=钟表时）后保存快照。
- `bazi-edit-from-today` 「今日」命盘卡片与待出盘卡直接可见 `修改出生信息`，无多余二次确认。
- `bazi-edit-prefill-cancel` 重开预填上次保存值，编辑态左脚为 `取消`、确认按钮为 `确认更新`，取消不覆盖原盘。
- `bazi-custom-coords-prefill` 自定义经纬度保存后重开自动回到 `手动经纬度` 模式并保留原数值。
- `bazi-edit-from-archive` 「档案 → 命盘」同样直达预填向导。

## How to get to it (user POV)

- 侧栏 `今日` → `先天底座 · 尚未立盘` → `开始录入出生信息`。
- 侧栏 `今日` → 命盘卡片（或待出盘卡）→ `修改出生信息`（或 `查看详情` 打开 `MingpanDrawer` → confirm-gated `重新录制出生信息`）。
- 侧栏 `档案` → `role="tab"` `命盘` → `修改出生信息`。

## Driving it with verify-xuanshu-v2

Preconditions:

- 空临时 `XUANSHU_HOME`，`autoStartHorosa: false`，Doctor 通过，视口 `1280×900`。

- **Cold start.** 打开 `/`，断言页头含本地 `YYYY 年 M 月 D 日` 且页面出现 `先天底座 · 尚未立盘`、`开始录入出生信息`。保存 `01-coldstart-today.png`。
- **No-model leak probe.** 切到 `/archive/mingpan` 记录 `knownBugsObserved.mockBaziLeakInNoModel`（未立盘且无模型时当前会误显示 `MOCK_BAZI` 的 `1994-05-18` / `浙江 · 杭州`）。
- **Create non-default record.** 回 `/` 点 `开始录入出生信息`，选 `女`，填非默认日期 `1998-11-23`、时间 `14:25`，点 `下一步` 并等待 `/api/bazi/cities` 返回，选 `湖北 · 武汉`，点 `下一步`，时间口径选 `钟表时`，点 `确认立盘`。断言首页显示 `出生信息已存 · 待出盘`、`1998-11-23`、`14:25`、`湖北 · 武汉`。
- **Edit prefill & cancel.** 点 `今日` 的 `修改出生信息`，断言 `role="dialog"` 直开、日期 `1998-11-23`、时间 `14:25`、左脚为 `取消`（不含 `先跳过，空手问事`），改日期为 `2001-01-01`，第 2 步确认 `湖北 · 武汉` 选中，保存 `02-edit-birth-prefill.png`，第 3 步断言按钮为 `确认更新`，点 `取消` 后核对首页仍为 `1998-11-23`。
- **Custom lat/lon.** 再开 `修改出生信息` → `下一步` → `改用经纬度输入` → 填 `104.0668`、`30.5728` → `下一步` → `确认更新`；重开至第 2 步断言仍在 `手动经纬度` 模式且输入框保留 `104.0668` 与 `30.5728`。
- **Archive entry.** 打开 `/archive/mingpan`，记录 `knownBugsObserved.archiveDuplicateEditButtons`（目前头部与 `MingpanBoard` 各有一个 `修改出生信息`），用 `.first()` 点击确认直达向导并取消。

## Gotchas

- 向导默认输入本身就是 `1994-05-18` / `09:40`，测试必须改用非默认值，否则预填失效也会假通过。
- 已知待修缺陷：`EMPTY_BAZI` 展开了 `MOCK_BAZI` 导致未立盘且 `mode==='noModel'` 时 `/archive/mingpan` 泄漏假数据；`BaziWizardModal` 的 `useEffect` 依赖 `bazi` 且取消后不重置编辑态；自定义坐标将负经度也拼作 `°E` 且清空输入会变 `0`；`MingpanDrawer` 对负时差显示 `+-N 分钟`；`±4 分` 两按钮无障碍名相同。
- 未启动 `horosa-skill v0.57.0` 时诚实保持 `待出盘`，不伪造四柱。
