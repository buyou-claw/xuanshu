import type {
  BaziSnapshot,
  CangItem,
  ConsultSession,
  DigaoSegment,
  ModelProvider,
  MountItem,
  PuItem,
  RecipeItem,
  ScanDirectory,
  ScheduleItem,
  ShijiEntry,
  TouchEntry,
} from '../types/prototype'

export const MOCK_BAZI: BaziSnapshot = {
  established: true,
  nameLabel: '本人命盘',
  gender: '男',
  birthDate: '1994-05-18',
  birthTime: '09:40',
  city: '浙江 · 杭州',
  longitude: 120.1551,
  latitude: 30.2741,
  timezone: 'Asia/Shanghai (UTC+8)',
  dstApplied: false,
  timeAlg: '平太阳 → 真太阳时（含均时差校正）',
  trueSolarTime: '09:44:22',
  clockDeltaMinutes: 4,
  dayMaster: '癸水',
  dayMasterDesc: '生于巳月，财星当令而透丙，身弱喜金水生扶，行事宜稳扎稳打、先立凭据再借势。',
  pattern: '正财格 · 印星暗护',
  currentDayun: '乙未大运（2021–2030）',
  currentLiunian: '丙午年 · 庚子月',
  updatedAt: '2026-12-10 14:22',
  pillars: [
    { label: '年柱', stem: '甲', branch: '戌', tenGod: '伤官', hiddenStems: '戊 / 辛 / 丁', nayin: '山头火' },
    { label: '月柱', stem: '己', branch: '巳', tenGod: '七杀', hiddenStems: '丙 / 庚 / 戊', nayin: '大林木' },
    { label: '日柱', stem: '癸', branch: '丑', tenGod: '日主', hiddenStems: '己 / 癸 / 辛', nayin: '桑柘木' },
    { label: '时柱', stem: '丁', branch: '巳', tenGod: '偏财', hiddenStems: '丙 / 庚 / 戊', nayin: '沙中土' },
  ],
}

export const MOCK_TOUCH_ENTRIES: TouchEntry[] = [
  {
    id: 'touch-rikke-2026-12-23',
    kind: 'rikke',
    date: '2026-12-23',
    timeLabel: '07:30',
    title: '早间日课 · 丙午年 庚子月 壬午日',
    isCatchup: true,
    unread: true,
    deliveryStatus: 'delivered',
    deliveryDetail: '应用启动时自动补发（错过 07:30 窗口）· 系统通知已送达',
    skeleton: {
      lunar: '农历丙午年十一月十五 · 冬至后二日',
      liuri: '壬午流日：水火相激，子午相冲，宜收束定调、忌临时起意。',
      yi: ['梳理账目', '复核旧案', '书面沟通', '定下本周边界'],
      ji: ['仓促签约', '情绪化反驳', '并行开新坑'],
    },
    aiNote:
      '今日子午对冲落在财官一线，上午容易被突发琐事打断原计划。结合你「先收拢再扩张」的处事原则，建议把需要拍板的事项集中到午后两点之后，上午优先清掉一项悬而未决的旧账。',
    aiStatus: 'ok',
  },
  {
    id: 'touch-wansheng-2026-12-22',
    kind: 'wansheng',
    date: '2026-12-22',
    timeLabel: '21:30',
    title: '晚省 · 昨夜事实回看',
    isCatchup: false,
    unread: true,
    deliveryStatus: 'recorded',
    deliveryDetail: '已记录在触达账（桌面通知当时处于勿扰状态，未弹窗）',
    skeleton: {
      facts: [
        { label: '昨日问事', value: '2 场', hint: '「明年开春换岗位评估」「年终合作条款取舍」' },
        { label: '活跃项目', value: '3 个', hint: '玄枢独立重构、家务记账脚本、旧书索引工具' },
        { label: '沉淀待审', value: '1 条', hint: '「合作底线」补充段尚未确认写谱' },
        { label: '谱有改动', value: '1 份', hint: '个人处事原则（+142 字）' },
      ],
    },
    aiStatus: 'off',
  },
  {
    id: 'touch-rikke-2026-12-22',
    kind: 'rikke',
    date: '2026-12-22',
    timeLabel: '07:30',
    title: '早间日课 · 丙午年 庚子月 辛巳日',
    isCatchup: false,
    unread: false,
    deliveryStatus: 'delivered',
    deliveryDetail: '按时推送 · 桌面通知已送达',
    skeleton: {
      lunar: '农历丙午年十一月十四 · 冬至',
      liuri: '辛巳流日：偏印透干，宜静读、整理底稿与写长文。',
      yi: ['立定章法', '归档资料', '深谈复盘'],
      ji: ['盲目赶进度', '口头承诺'],
    },
    aiNote:
      '冬至一阳生，今天节奏偏内敛。适合把分散在各处的想法落成文字，尤其是那些反复悬而未决的取舍条件。',
    aiStatus: 'ok',
  },
]

export const MOCK_PUS: PuItem[] = [
  {
    slug: 'principles',
    title: '个人处事原则',
    level: 'base',
    source: '用户维护',
    description: '长期不变的决策红线、风险偏好与节奏底线，所有重要问事优先参照。',
    summary: '重确定性与可逆性；先清边界再定合作；拒绝因情绪或紧迫感仓促承诺；偏好长期复利而非短期博弈。',
    body: `## 决策四原则

1. **先问最坏后果**：凡不可逆选择（辞职、大额投入、长期绑约），先写清退路与兜底期限。
2. **书面高于口头**：合作权责、分润与退出条件必须在动手前落纸。
3. **一次只推一条主线**：并行不超过两件重事，避免两头失守。
4. **不在疲惫或受激时拍板**：凡引发强烈情绪的消息，隔夜再复。

## 当前关注

- 未来两年优先积累可携带的独立作品与现金流缓冲，不盲目换赛道。`,
    updatedAt: '2026-12-22 18:10',
    charCount: 386,
  },
  {
    slug: 'career-2026',
    title: '事业与财务现状',
    level: 'base',
    source: '问事沉淀',
    description: '当前职责边界、收入结构、储蓄安全垫与明年几个现实选项。',
    summary: '产品/工程复合岗位，可支撑 18 个月现金流安全垫；2027 上半年面临留任晋升与外部独立顾问两个窗口。',
    body: `## 现状摘要

- **本职方向**：独立产品与技术方案落地，擅长把复杂系统拆清、做可验证的最小原型。
- **财务缓冲**：活期与稳健储备约覆盖 18 个月基础开销，负债为零。
- **明年窗口**：
  - 选项 A：留在现团队推动架构收敛，稳健但自主空间有限；
  - 选项 B：转向半自由顾问模式，上限更高但获客节奏需要半年打磨。`,
    updatedAt: '2026-12-19 21:05',
    charCount: 294,
  },
  {
    slug: 'health-rhythm',
    title: '精力与作息观察',
    level: 'optional',
    source: '用户维护',
    description: '不同季节和作息下的专注时段、疲劳信号与恢复方式。',
    summary: '上午 09:00–11:30 深度思考效率最高；连续熬夜两天后判断力明显下滑，易急躁。',
    body: `## 专注时段

- **黄金档**：上午 09:00–11:30（适合写方案、做结构拆解、回答关键取舍）。
- **杂务档**：下午 14:00–16:30（沟通、整理、审核、执行琐事）。

## 疲劳预警

- 晚睡超过 01:00 且连续两晚时，次日更容易对他人拖延产生不耐烦。`,
    updatedAt: '2026-12-14 09:30',
    charCount: 218,
  },
  {
    slug: 'reading-taste',
    title: '阅读与表达偏好',
    level: 'optional',
    source: '用户维护',
    description: '偏爱的论述风格、反感的废话类型与AI回应口径约束。',
    summary: '偏好直给结论 + 清晰对比表 + 可执行下一步；反感套话、空泛鸡汤和反复免责声明。',
    body: `## 回复风格

- 先给明确判断与依据，再展开推演细节。
- 有取舍时用简短表格对比利弊与触发条件。
- 避免「综合来看各有优劣」这类无信息量的结尾。`,
    updatedAt: '2026-12-08 16:40',
    charCount: 164,
  },
]

export const MOCK_DIGAO_SEGMENTS: DigaoSegment[] = [
  {
    id: 'dg-1',
    section: 'recent',
    source: '谱',
    sourceLabel: '个人处事原则 · 事业与财务现状',
    sourceHref: '/archive/pu',
    text: '近两周重心放在「把复杂旧系统收敛成自己掌控的独立工具」上，决策口径强调退路清晰与书面边界；财务安全垫约 18 个月，明年开春将面对留任与独立顾问之间的取舍。',
    updatedAt: '2026-12-23 03:30',
  },
  {
    id: 'dg-2',
    section: 'recent',
    source: '工作区',
    sourceLabel: 'XuanShu（独立重构）',
    sourceHref: '/settings/scan',
    text: '正在推进玄枢 v2 独立桌面与 Web 应用架构，优先确认全量界面体验与操作顺畅度，随后再逐模块接入真实业务逻辑。',
    updatedAt: '2026-12-23 03:30',
  },
  {
    id: 'dg-3',
    section: 'recent',
    source: '工作流',
    sourceLabel: '合作条款初审 · 配方',
    sourceHref: '/workshop',
    text: '沉淀了一套「合作条款初审」配方，用于快速提取付款节点、权责模糊点与退出机制缺口，最近一次试跑于 3 天前。',
    updatedAt: '2026-12-20 19:15',
  },
  {
    id: 'dg-4',
    section: 'past',
    source: '事记',
    sourceLabel: '3 条活跃事记（含 1 条已冻结）',
    sourceHref: '/archive/shiji',
    text: '2026 年下半年起陆续搭建了本地知识索引工具与家庭月度记账自动化脚本，均已稳定使用；2025 年底完成的旧版「个人季报生成器」项目目录已归档移除，事记继续保留作为过往经历。',
    updatedAt: '2026-12-23 03:30',
  },
]

export const MOCK_DIGAO_RAW_MD = `# 底稿（纯派生 · 自动生成于 2026-12-23 03:30）

> 本文由系统自动从谱、工作区、工作流与事记提炼，不提供手动编辑。如需调整，请回到对应源头修改后刷新。

## 最近在做什么

- [来源：谱] 近两周重心放在「把复杂旧系统收敛成自己掌控的独立工具」上，决策口径强调退路清晰与书面边界；财务安全垫约 18 个月。
- [来源：工作区] 正在推进 XuanShu 独立重构，优先确认全量界面体验与操作顺畅度。
- [来源：工作流] 已导出「合作条款初审」配方，用于提取付款节点与退出机制缺口。

## 曾经做过什么

- [来源：事记] XuanShu（2026-10 ～ 2026-12）：个人玄学中枢应用研发，从插件装配转向独立应用。
- [来源：事记] home-ledger-cli（2026-08 ～ 2026-12）：家庭账目汇总与月度对比小工具。
- [来源：事记 · 已冻结] quarter-report-gen（2025-11 ～ 2026-04）：旧版季报自动汇总工具。
`

export const MOCK_SHIJI: ShijiEntry[] = [
  {
    id: 'sj-1',
    projectName: 'XuanShu',
    summary: '以玄学底座为根基的个人 AI 中枢应用，近期正由插件形态重构为独立本地应用。',
    firstSeen: '2026-10-08',
    lastActive: '2026-12-23',
    evidenceCount: 142,
    frozen: false,
    deleted: false,
  },
  {
    id: 'sj-2',
    projectName: 'home-ledger-cli',
    summary: '解析银行账单导出并生成月度分类汇总的轻量本地脚本，平时每月运行一次。',
    firstSeen: '2026-08-19',
    lastActive: '2026-12-18',
    evidenceCount: 28,
    frozen: false,
    deleted: false,
  },
  {
    id: 'sj-3',
    projectName: 'quarter-report-gen',
    summary: '面向旧团队的季度工作总结自动拼装工具；原项目文件夹已移除，此处记录保持冻结。',
    firstSeen: '2025-11-04',
    lastActive: '2026-04-29',
    evidenceCount: 64,
    frozen: true,
    deleted: false,
  },
  {
    id: 'sj-4',
    projectName: 'temp-scratch-demo',
    summary: '早期一次性接口验证试验目录，已手动删除并阻止重新自动生成。',
    firstSeen: '2026-09-12',
    lastActive: '2026-09-14',
    evidenceCount: 5,
    frozen: true,
    deleted: true,
    deletedAt: '2026-11-02',
  },
]

export const MOCK_MOUNTS: MountItem[] = [
  {
    id: 'mnt-xuanshu',
    name: 'XuanShu（主工作区）',
    kind: '工作区',
    path: 'E:\\ai_project\\XuanShu',
    totalChars: 8420,
    keptChars: 4200,
    budgetShare: 4200,
    summary: '含术语表、产品意图与近期架构决定摘要',
    layers: [
      { name: '项目概述与术语', status: 'kept', originalChars: 1380, keptChars: 1380 },
      { name: '近期关键决定', status: 'trimmed', originalChars: 3940, keptChars: 2820, reason: '按预算保留最近 6 条核心决定' },
      { name: '历史迭代归档', status: 'dropped', originalChars: 3100, keptChars: 0, reason: '超出本轮挂载预算上限' },
    ],
  },
  {
    id: 'mnt-ledger',
    name: 'home-ledger-cli',
    kind: '工作区',
    path: 'E:\\projects\\home-ledger-cli',
    totalChars: 1960,
    keptChars: 1960,
    budgetShare: 1960,
    summary: '本地账目汇总结构与分类口径说明',
    layers: [
      { name: '目录说明', status: 'kept', originalChars: 1120, keptChars: 1120 },
      { name: '最近运行记录', status: 'kept', originalChars: 840, keptChars: 840 },
      { name: '外部参考文档', status: 'empty', originalChars: 0, keptChars: 0, reason: '该项目尚未登记参考笔记' },
    ],
  },
  {
    id: 'mnt-recipe-clause',
    name: '合作条款初审',
    kind: '配方',
    path: '~/.xuanshu/skills/clause-review/SKILL.md',
    totalChars: 1480,
    keptChars: 1480,
    budgetShare: 1480,
    summary: '已导出的条款风险排查配方（含 5 条检查清单）',
    layers: [
      { name: '配方步骤与判据', status: 'kept', originalChars: 1480, keptChars: 1480 },
    ],
  },
]

export const MOCK_SESSIONS: ConsultSession[] = [
  {
    id: 'sess-career-2027',
    title: '明年开春：留任晋升还是转向独立顾问？',
    group: '今天',
    updatedAt: '今天 10:18',
    unread: false,
    defaultPus: ['principles', 'career-2026'],
    defaultMounts: ['mnt-xuanshu'],
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: '明年开春有两个选项：留下来接手架构收敛项目，或者提前转做半自由顾问。结合我现在的命盘、底稿和财务安全垫，怎么排先后顺序最稳？',
        createdAt: '10:12',
      },
      {
        id: 'm2',
        role: 'assistant',
        createdAt: '10:13',
        contextSnapshot: {
          baseplateIncluded: true,
          digaoIncluded: true,
          puTitles: ['个人处事原则', '事业与财务现状'],
          mounts: [{ name: 'XuanShu（主工作区）', kind: '工作区', keptChars: 4200, originalChars: 8420 }],
          budgetChars: 8000,
        },
        toolCalls: [
          {
            id: 'tc-1',
            title: '读取八字与当前流运',
            source: '玄学底座 · horosa_bazi_birth',
            status: 'done',
            durationMs: 320,
            paramsSummary: '真太阳时 1994-05-18 09:44 · 乙未大运 / 丙午流年',
            resultSummary: '日主癸水，身弱喜金水；明年岁运火土较旺，利于兑现成果与稳固资产，不宜毫无抓手时裸转。',
          },
          {
            id: 'tc-2',
            title: '核对谱与挂载摘录',
            source: '个人处事原则 · 事业与财务现状',
            status: 'done',
            durationMs: 48,
            paramsSummary: '已读取 2 份谱 + 1 份临时挂载（保留 4200 / 8420 字）',
            resultSummary: '确认财务安全垫约 18 个月，红线为「不可逆选择先立退路与书面边界」。',
          },
        ],
        content: `### 先给结论

建议走 **「上半年借位收口，下半年半步试水」** 的两段路线，而不是在明年开春一次性二选一。

| 维度 | 留任接手收敛项目 | 立即转独立顾问 | 推荐：两段并行 |
| --- | --- | --- | --- |
| 现金流稳定性 | 高（持续薪资） | 波动大（获客周期约 4–6 月） | **高（底盘不动）** |
| 命局岁运配合 | 丙午财旺，利于落袋与借势 | 无抓手易耗神 | **先固印星与作品，再扩财路** |
| 可逆性 | 较高 | 低（退回难度高） | **随时可进可退** |
| 核心风险 | 自主空间继续被挤压 | 早期报价与回款失控 | 需严控精力上限 |

### 接下来 90 天建议动作

1. **留下来前先谈边界**：把收敛项目的交付范围与年底评估条件写成书面纪要，明确每周至少留出两天可自由支配的深度时段。
2. **用业余时间跑通 1 个付费样板**：只接一个你最擅长的「架构诊断 / 小型原型」短单，验证真实报价与回款节奏。
3. **复盘节点设在明年 6 月**：若短单顺利闭环且形成可复购口碑，再谈缩减本职投入。`,
      },
      {
        id: 'm3',
        role: 'user',
        content: '把「明年 6 月复盘节点」和「先签边界再接项目」两条，帮我记成一条草稿准备沉淀到「个人处事原则」里。',
        createdAt: '10:16',
      },
      {
        id: 'm4',
        role: 'assistant',
        createdAt: '10:17',
        content: '已为你拟好补充条款，请先确认下面这一处写入操作。若你拒绝，不会修改任何本地文件。',
        approval: {
          id: 'appr-1',
          actionTitle: '请求生成「个人处事原则」沉淀草稿',
          targetDesc: '仅写入待确认草稿区，仍需你在「沉淀到谱」弹窗中核对差异后才会正式落盘。',
          diffPreview: '+ ## 2027 节奏锚点\n+ - 承接重项目前先书面明确范围与每周深度留白。\n+ - 明年 6 月以「是否跑通首个付费样板」作为模式切换复盘点。',
          decision: 'pending',
        },
      },
    ],
  },
  {
    id: 'sess-contract-check',
    title: '年终技术顾问合作条款的三个疑点',
    group: '昨天',
    updatedAt: '昨天 19:40',
    unread: true,
    defaultPus: ['principles'],
    defaultMounts: ['mnt-recipe-clause'],
    messages: [
      {
        id: 'cm-1',
        role: 'user',
        content: '对方只发了三页框架协议，里面写「按最终上线验收付款」但没定义验收标准，怎么谈比较得体？',
        createdAt: '19:32',
      },
      {
        id: 'cm-2',
        role: 'assistant',
        createdAt: '19:33',
        contextSnapshot: {
          baseplateIncluded: true,
          digaoIncluded: true,
          puTitles: ['个人处事原则'],
          mounts: [{ name: '合作条款初审', kind: '配方', keptChars: 1480, originalChars: 1480 }],
          budgetChars: 8000,
        },
        content: `这类表述是顾问合作中最常见的隐性风险点。建议拆成两处温和但明确的修改意见：

- **节点拆分**：把「最终上线」改为 \`40% 方案定稿 / 40% 核心功能交付 / 20% 上线后 14 天\`。
- **默示验收**：补一句「交付物提交后 7 个工作日内未提出书面修改清单，即视为阶段验收通过」。`,
      },
    ],
  },
  {
    id: 'sess-bestof-demo',
    title: '如何把旧书与文章体系化而不陷入囤积？',
    group: '更早',
    updatedAt: '12-19 20:15',
    unread: false,
    defaultPus: ['reading-taste'],
    defaultMounts: [],
    messages: [
      {
        id: 'bm-1',
        role: 'user',
        content: '我本地囤了几百本电子书和收藏夹，总想全部整理完再读，结果越理越累。给我一个不折腾的做法。',
        createdAt: '20:12',
      },
      {
        id: 'bm-2',
        role: 'assistant',
        createdAt: '20:13',
        content: '本次已开启 **多 AI 合参（3 路并列）**，各路结论互不干扰。请审阅并由你拍板「采用 / 合并 / 否决」：',
        bestOf: {
          id: 'bo-demo-1',
          judgeMode: '结构化判定',
          judgeSummary: '判官未携带临时挂载数据。综合「可立刻执行」与「符合不折腾偏好」，方案一路径最短、维护成本最低。',
          recommendedId: 'cand-1',
          candidates: [
            {
              id: 'cand-1',
              laneLabel: '一路 · 克制实用视角',
              modelName: 'DeepSeek-V3',
              status: 'done',
              durationSec: 2.8,
              content: `**只管「在读」，不管「库存」。**

1. 现有文件全放「藏库」不动，只贴 3–5 个粗签；
2. 每次最多拎出 **2 本** 当季真要解决问题的书，读完用自己的话写进一条短谱；
3. 半年没点开过的条目，不删文件，也不再花时间重排。`,
            },
            {
              id: 'cand-2',
              laneLabel: '二路 · 结构梳理视角',
              modelName: 'Claude 3.7 Sonnet',
              status: 'done',
              durationSec: 3.4,
              content: `**用「问题」做索引，而不是用「学科」。**

- 建一张只有 3 行的清单：\`最近卡住我的问题 → 值得翻的 2 份材料 → 读完要回答什么\`；
- 藏库是冷仓库，只有当它能服务某个具体问事时才值得被翻出来。`,
            },
            {
              id: 'cand-3',
              laneLabel: '三路 · 节奏观察视角',
              modelName: 'Qwen-Max',
              status: 'done',
              durationSec: 4.1,
              content: `**设置「每周一次 20 分钟抽检」：**

- 周日晚上挑出 1 条失效链接或重复收藏清理；
- 把整理动作严格锁死在低门槛维护窗口，不挤占上午深度思考时段。`,
            },
          ],
        },
      },
    ],
  },
]

export const MOCK_CANG: CangItem[] = [
  {
    id: 'cang-1',
    name: '滴天髓阐微（本地校对版）',
    kind: 'file',
    path: 'D:\\Books\\Bazi\\ditiansui-chanwei.pdf',
    tags: ['玄学书', '命理', '常查'],
    valid: true,
    verifiedAt: '2026-12-23 09:00',
    note: '仅做自己翻阅参照，不导入对话',
  },
  {
    id: 'cang-2',
    name: '个人重要证件与合同扫描件',
    kind: 'folder',
    path: 'E:\\Private\\Vault\\Contracts',
    tags: ['私密', '合同'],
    valid: true,
    verifiedAt: '2026-12-23 09:00',
    note: '含租房合同与历年纳税记录',
  },
  {
    id: 'cang-3',
    name: '精选长文与设计参考书签备份',
    kind: 'file',
    path: 'D:\\Bookmarks\\curated-2026.html',
    tags: ['阅读', '网页'],
    valid: true,
    verifiedAt: '2026-12-22 21:00',
  },
  {
    id: 'cang-4',
    name: '旧硬盘工程规范归档包',
    kind: 'folder',
    path: 'F:\\Archive\\Legacy-Specs-2024',
    tags: ['归档', '常查'],
    valid: false,
    verifiedAt: '2026-12-23 09:00',
    note: '外接磁盘当前未挂载，接入后可恢复有效',
  },
]

export const MOCK_RECIPES: RecipeItem[] = [
  {
    id: 'rec-clause',
    name: '合作条款初审',
    summary: '提取付款节点、交付验收标准、权责模糊点与退出条件的五步排查清单。',
    stepCount: 5,
    usesMcp: false,
    status: 'exported',
    updatedAt: '2026-12-20',
    skillMarkdown: `---
name: clause-review
description: 审查技术顾问与项目合作框架协议中的关键风险点
---

# 合作条款初审配方

1. **提取钱与时间**：列出总金额、付款比例、每笔触发条件与最长付款账期。
2. **核查验收口径**：标注所有含「满意」「最终确认」却无客观标准的表述。
3. **补足默示条款**：建议追加「提交后 7 个工作日无书面异议视为通过」。
4. **确认退出与归属**：明确中途终止时的已发生工时结算与知识产权边界。
5. **输出一页建议**：用简短对比表给出「原文表述 / 潜在风险 / 温和改法」。`,
    messages: [
      { id: 'rm-1', role: 'user', text: '帮我做一个审查外部合作协议的轻量配方，重点盯付款节点和验收标准。' },
      { id: 'rm-2', role: 'assistant', text: '已生成五步检查配方，右侧可实时预览完整内容。你可以继续追问调整语气，确认跑通后点右下角导出，之后即可在问事里临时挂载。' },
    ],
  },
  {
    id: 'rec-bazi-weekly',
    name: '本周节奏对照（带底座）',
    summary: '每周日结合当前流日趋势与个人精力谱，梳理下周宜推进与宜缓行的事项。',
    stepCount: 4,
    usesMcp: true,
    status: 'draft',
    updatedAt: '2026-12-22',
    skillMarkdown: `---
name: weekly-rhythm-check
description: 结合玄学底座流日与个人作息，生成下周安排建议
uses_mcp: horosa
---

# 本周节奏对照

1. 读取未来 7 日黄历与流日变化（调用玄学底座）。
2. 对照「精力与作息观察」谱，标出适合深度思考的窗口。
3. 筛出下周最多 3 件重事，优先避开精力低谷与冲日。
4. 仅给事实与建议，最终排期由人确认。`,
    messages: [
      { id: 'rb-1', role: 'user', text: '想做一个每周日对照流日看下周节奏的配方，需要调用玄学底座。' },
      { id: 'rb-2', role: 'assistant', text: '已起草「本周节奏对照（带底座）」配方草稿。试跑满意后由你决定是否导出为可用配方。' },
    ],
  },
]

export const MOCK_PROVIDERS: ModelProvider[] = [
  {
    id: 'prov-deepseek',
    name: 'DeepSeek 主力',
    protocol: 'OpenAI 兼容',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    isDefault: true,
    enabled: true,
    keyConfigured: true,
    keyMask: 'sk-••••8a4f',
    lastProbe: { ok: true, latencyMs: 412, detail: '连通正常 · 支持流式与结构化输出', at: '2026-12-23 09:12' },
  },
  {
    id: 'prov-claude',
    name: 'Claude 深度合参',
    protocol: 'Anthropic 原生',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-3-7-sonnet',
    isDefault: false,
    enabled: true,
    keyConfigured: true,
    keyMask: 'sk-ant-••••2c1e',
    lastProbe: { ok: true, latencyMs: 685, detail: '连通正常 · 适合多视角合参对比', at: '2026-12-23 09:13' },
  },
  {
    id: 'prov-ollama',
    name: '本地 Ollama 备用',
    protocol: '本地服务',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
    isDefault: false,
    enabled: false,
    keyConfigured: false,
    lastProbe: { ok: false, detail: '未检测到本地 11434 端口响应（服务未启动）', at: '2026-12-22 22:00' },
  },
]

export const MOCK_SCHEDULES: ScheduleItem[] = [
  {
    id: 'sch-rikke',
    name: '早间日课',
    desc: '确定性黄历与流日骨架（永远有）+ 可关闭的 AI「今天注意什么」提示。',
    time: '07:30',
    timezone: 'Asia/Shanghai',
    aiEnabled: true,
    aiToggleLabel: '启用 AI「今天注意什么」段落',
    notifyEnabled: true,
    enabled: true,
    lastRunLabel: '今日 09:02 已补发（「补」）',
    lastStatus: 'catchup',
  },
  {
    id: 'sch-wansheng',
    name: '晚间晚省',
    desc: '汇总当日问事场数与活跃项目事实，只摆事实不替你下结论。',
    time: '21:30',
    timezone: 'Asia/Shanghai',
    aiEnabled: false,
    aiToggleLabel: '晚省固定为确定性事实汇总',
    notifyEnabled: true,
    enabled: true,
    lastRunLabel: '昨晚 21:30 已记录（桌面勿扰未弹窗）',
    lastStatus: 'ok',
  },
  {
    id: 'sch-digao',
    name: '底稿自动刷新',
    desc: '从基础级谱、扫描目录、工作流与事记提炼最新底稿摘要。',
    time: '03:30',
    timezone: 'Asia/Shanghai',
    aiEnabled: true,
    aiToggleLabel: '使用 AI 提炼摘要（失败时保留规则骨架）',
    notifyEnabled: false,
    enabled: true,
    lastRunLabel: '今日 03:30 完成 · 约 1.8 秒',
    lastStatus: 'ok',
  },
]

export const MOCK_SCAN_DIRS: ScanDirectory[] = [
  {
    id: 'scan-1',
    name: '主开发工作区',
    path: 'E:\\ai_project',
    lastScannedAt: '2026-12-23 03:30',
    projectCount: 4,
    status: 'ready',
  },
  {
    id: 'scan-2',
    name: '个人工具脚本',
    path: 'E:\\projects',
    lastScannedAt: '2026-12-23 03:30',
    projectCount: 2,
    status: 'ready',
  },
  {
    id: 'scan-3',
    name: '旧归档项目目录',
    path: 'F:\\OldWorkspaces',
    lastScannedAt: '2026-12-10 03:30',
    projectCount: 1,
    status: 'missing',
  },
]

export const MOCK_STORAGE_CATEGORIES = [
  { name: '谱', sizeLabel: '48 KB', countLabel: '4 份', note: 'Markdown 原文，随时可读' },
  { name: '藏（登记表）', sizeLabel: '6 KB', countLabel: '4 条指针', note: '不含外部原文件体积' },
  { name: '底稿', sizeLabel: '12 KB', countLabel: '1 份派生', note: '纯派生，可随时重建' },
  { name: '事记', sizeLabel: '18 KB', countLabel: '4 条记录', note: '含已删除保护记录' },
  { name: '问事与会话', sizeLabel: '2.4 MB', countLabel: '3 场演示', note: '含消息与依据快照' },
  { name: '本地索引库', sizeLabel: '1.1 MB', countLabel: '1 份', note: '用于按天与全文检索' },
  { name: '配方与扩展', sizeLabel: '34 KB', countLabel: '2 份', note: '已导出可挂载配方' },
  { name: '其它与八字快照', sizeLabel: '16 KB', countLabel: '2 份', note: '排除 API 密钥与缓存' },
]

export const MOCK_CITIES = [
  { label: '浙江 · 杭州', longitude: 120.1551, latitude: 30.2741, timezone: 'Asia/Shanghai (UTC+8)' },
  { label: '上海', longitude: 121.4737, latitude: 31.2304, timezone: 'Asia/Shanghai (UTC+8)' },
  { label: '北京', longitude: 116.4074, latitude: 39.9042, timezone: 'Asia/Shanghai (UTC+8)' },
  { label: '广东 · 深圳', longitude: 114.0579, latitude: 22.5431, timezone: 'Asia/Shanghai (UTC+8)' },
  { label: '四川 · 成都', longitude: 104.0668, latitude: 30.5728, timezone: 'Asia/Shanghai (UTC+8)' },
  { label: '江苏 · 南京', longitude: 118.7969, latitude: 32.0603, timezone: 'Asia/Shanghai (UTC+8)' },
]
