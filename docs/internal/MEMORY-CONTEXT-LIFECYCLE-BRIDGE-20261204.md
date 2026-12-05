# 记忆 × 上下文管理：共享生命周期的桥接契约 v1

> 2026-12-04。目标不是把两套架构叠起来，而是让它们**共享同一个生命周期**：
> **压缩是记忆的触发器，记忆是压缩的归宿，句柄是两者之间的契约。**
> 本文件定义「我们要留下的接口」，以及「我们从外部插件消费什么」。

---

## 0. 一句话边界（先定这个，否则接口必烂）

| 谁 | 拥有什么 | 明确不做什么 |
|---|---|---|
| **压缩/上下文插件**（dsh-fold-context / dsh-magic-context / dsh-project-context…） | **哪段被释放**、释放后的窗口里长什么样、ctx_reduce/ctx_expand 的机制 | 不决定释放物归档到哪、不维护事实库 |
| **我们（dsh-auto-memory）** | **释放物去哪**、**句柄指向谁**、事件/事实双轨、事实的适用条件与置信度 | **不接管压缩决策**、不解析对方的摘要格式、不把事件全文塞进索引 |
| **权威口径** | 上下文压力的**唯一权威 = 宿主实测**（dsh-context-truth 的回填行）；我们的 `waterLevelRing` 是**估算** | 估算与实测冲突时，一律以实测为准 |

> 为什么这条「不接管压缩决策」是硬边界：我们已有一套水位阈值（`_resolveWaterLevelPre`，0.9× 官方触发点，index.js:5865-5875）＋ autoContinue。若再接一个压缩阈值，就是**两套阈值互相打架**，且必然出现「谁先动、另一个还不知道」的竞态。**压力信号只消费，不生产。**

---

## 1. 生命周期总图（每格都标注：谁动、在哪断言）

```
①写入        ②热池常驻      ③接近预算      ④压缩触发        ⑤事实提炼      ⑥句柄注册      ⑦冷池索引
hook 自动存档  注入(区II)     我们只观测      消费对方事件      我们触发+模型判断   hook 确定性     索引一行+触发器
   ↓                                                                                        ↑
   └────────────────────── ⑧按需回查（query_memory / ctx_expand / memory_recall）──────────────┘
```

| 阶段 | 触发者 | 谁动 | 我们的落点（现有/待建） |
|---|---|---|---|
| ① 写入（事件摘要） | 每轮 | **hook**（确定性） | 现有：`memory_log` / 每日日志 append-only。待建：事件层 `memory_event`（P0-0″） |
| ② 热池常驻 | 每轮 | hook | 现有：`tier-layer-inject.js`（Tier-0/1/2）+ `injection-zones` 区 II（**待移植**） |
| ③ 接近预算 | —— | **只观测** | 现有：`checkWaterLevel`（index.js:5836-5961），暴露 `waterLevelRing/Threshold/HardTrigger` |
| ④ 压缩触发 | 压缩插件 | 我们**消费** | 现有：`rt.lastCompactionSeen` / `cseq`（index.js:5852-5855）、`waterLevelHardTrigger='compaction'`（:5933）；压缩次数回算（:18779-18781） |
| ⑤ 事实提炼 | 压缩后异步 | **我们触发 + 模型判断内容** | 现有：`fact-store`（无工具面）；待建：从 shadowed events 提炼 |
| ⑥ 句柄注册 | 压缩结束时 | **hook**（确定性） | 待建：见 §2 的 `onCompactionEnd` |
| ⑦ 冷池索引 | 提炼后 | hook | 现有：`memory/tier-layer` Tier-2 只给一行 + `archive/` 冷存 |
| ⑧ 按需回查 | 模型决定 | **模型工具** | 现有：`memory_recall` / `memory_read` / `memory_expand` / `memory_trace` |

**分工原则（与用户口径一致）**：确定性、无损、每轮都该发生的 → hook 强制；需要判断力、有成本、不该每轮发生的 → 模型按需调用。**每轮强制模型做记忆管理，是把确定性工作交给不可靠的时机判断。**

---

## 2. 我们要留下的接口：`ContextMemoryAdapter v1`

### 2.1 契约形状（供压缩插件调用我们）

```ts
interface ContextMemoryAdapterV1 {
  readonly version: 'context-memory-adapter-v1'
  // 能力自述：调用方据此决定要不要走这条桥（缺能力不等于失败，只是降级）
  describe(): {
    acceptsCompactionEvents: true
    handlesCompactionStart: true
    registersHandles: true
    resolvesHandles: true
    observesUse: boolean      // 是否能回收「这条句柄后来被用上了」的热度回执
    pressureAuthority: 'host-measured'  // 我们永远是估算，声明让调用方知道向谁对齐
  }
  // 压缩前：冻结注入快照（避免压缩与注入同时改写同一份记忆索引）
  onCompactionStart(input: { sessionId: string; reason: 'ratio'|'compaction'|'overflow'|'manual'; at: number }): Promise<{ snapshotId: string }>
  // 压缩后：注册句柄 → 事实来源指针（幂等：同一 handle 重复注册不产生第二条来源）
  onCompactionEnd(input: { sessionId: string; snapshotId: string; handles: CompactionHandle[]; summaries?: string[] }): Promise<{ registered: number; rejected: CompactionHandle[] }>
  // 回查：句柄 → 可注入的记忆片段（我们负责"去哪取"，不负责"怎么渲染对方的格式"）
  resolveHandle(handle: string): Promise<{ ok: boolean; kind: 'event'|'fact'|'file'|'none'; text?: string; sourceEventId?: string }>
  // 热度回执（可选）：某句柄在压缩后被恢复/被引用 ⇒ 相关事实提权或新建关联边
  noteUse?(input: { handle: string; stage: 'retrieved'|'delivered'|'used'|'mentioned'|'accepted' }): Promise<void>
}

interface CompactionHandle {
  handle: string            // 稳定键：§N§ / R-xxx / 账本 ID；**一旦发出不得改写**
  kind: 'event'|'transcript'|'tool-result'|'ledger'|'unknown'
  bytes?: number            // 原始体量，用于"值不值得回查"的模型判断
  summaryRef?: string       // 对方摘要里的锚点（我们只保存引用，不解析其内容）
  at: number
}
```

### 2.2 句柄的三条硬性质（这是契约能不能立住的关键）

1. **不随窗口消失**：句柄的**解析目标**必须落在窗口之外（事件库 / `archive/` / 账本文件），否则压缩把正文和句柄一起带走，回查必然失败。
2. **可反解**：`resolveHandle` 必须能取回"可注入的文本片段"，而不是一个再要一次网络/LLM 的异步任务。
3. **幂等**：同一 `handle` 重复注册（重试、重启、跨进程）不得产生第二条来源指针 —— 用 handle 本身作去重键，不另设自增 id。

### 2.3 我们对外的 HTTP 面（与现有 76 条路由同风格，`/api/dsh-auto-memory/bridge/*`）

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/bridge/adapter` | 返回 `describe()`（能力自述 + 版本），供插件探测 |
| POST | `/bridge/compaction-start` | 冻结注入快照，返回 `snapshotId` |
| POST | `/bridge/compaction-end` | 注册 `handles[]` → 事实来源指针 |
| POST | `/bridge/resolve` | 句柄 → 片段 |
| POST | `/bridge/use` | 热度回执（`stage` 五态） |
| GET | `/bridge/state` | 只读：当前桥状态（已注册句柄数/最近一次压缩/降级原因） |

**全部 loopback-only**（与既有面板路由同一准入），且**必须 fail-open**：桥不可用时压缩插件照常压缩，只是句柄不注册 —— 绝不因为记忆插件故障而阻断上下文管理。

---

## 3. 我们从外部插件消费什么

| 依赖 | 我们需要的形状 | 缺了怎么办 |
|---|---|---|
| 压缩事件 | `{sessionId, reason, at, handles[]}` | **降级到自检测**：我们已能从 `lastCompactionSeen/cseq` 变化判定"发生了一次压缩"（index.js:5852-5855），只是拿不到句柄 |
| 句柄 → 原文 | `resolve(handle) → text` | 我们自己按 `archive/`、`handoff/`、事件库路径兜底解析 |
| 实测压力 | 宿主实测行（真实占用） | 用我们的估算 `waterLevelRing`，并**在注入里标注是估算** |
| 压缩后摘要 | 只读引用，不解析 | 摘要不进我们的索引；我们只在 `summaryRef` 记一个指针 |

> ⚠ 反例提醒（本仓已有同型事故）：`userPercept` 的 used/mentioned 看着像"情境校验"，其实只是**事后回执**。同理，压缩插件给的摘要**不等于事实**——摘要进索引就会把"当次摘要"当教条，这正是经验主义的入口。

---

## 4. 六条不变量（任何实现都必须满足，可写成判据）

| # | 不变量 | 可机器判据 |
|---|---|---|
| I1 | **压缩只处理事件，事实走独立通道** | 事实库的写入日志里**不得出现**压缩摘要/句柄作为唯一内容来源 |
| I2 | **窗口里的摘要只放"事实级信息 + 句柄"** | 摘要渲染函数里不得有"上次这么修好了"这类硬映射句式（硬映射必须来自事实层） |
| I3 | **每个句柄可回溯到原始事件** | 任取一条 fact，`sourceEventIds` 非空且能 resolve |
| I4 | **幂等** | 同 handle 注册两次 ⇒ 来源指针数不变 |
| I5 | **桥故障不阻断压缩** | 关掉我们（未安装/已 dispose）后，压缩照常完成 |
| I6 | **压力权威唯一** | 注入里的压力数字标注来源（host-measured / estimated），两者不得混用 |

---

## 5. 与「四域/双轨/冷热」的落点对照

| 既有原则 | 在上下文生命周期里的落点 |
|---|---|
| 四域分储 | **事件进压缩流**（情景域被折叠、留句柄）；**事实进记忆库**（程序/错误/约束域走独立通道，不进压缩流） |
| 事件/事实双轨 | 事件 = 压缩处理对象 + 证据；事实 = 索引主体 + 指导；事实带 `sourceEventIds` 回指 |
| 冷热分层 | 热 = 当前工作上下文；温 = 会话启动注入；冷 = **句柄 + 索引**，正文按需回查 |
| 先路由后命中 | 窗口内**事实摘要**优先 → 只有**句柄**则回查 → 都没有才走域内检索 |
| 情境校验 | 事实存疑时**沿句柄展开原始事件**做先例区分（不是再读一遍摘要） |
| 主动联想 | **压缩→恢复的行为本身是热度信号**；同一结构模式反复压缩又恢复 ⇒ 提炼为带结构标签的事实 |
| 防经验主义 | 摘要不替代事实；事实必须可溯源；**每次压缩都是一次证伪机会**（来源事件是否被推翻/条件是否已变/版本是否过期） |
| hook 兜底 + 模型决策 | 存档/压缩/释放/回执 → hook；提炼/校验/联想 → 模型工具 |

---

## 6. 现状差距（诚实版）

| 需要 | 现状 | 差距 |
|---|---|---|
| 压缩事件消费 | ✅ 已有自检测（`lastCompactionSeen/cseq`、`waterLevelHardTrigger`） | 拿不到外部插件给的 `handles[]` |
| 事件库（句柄的解析目标） | ⚠ `episodic-store.js` 存在但**无工具面**；`event-store` 未移植 | P0-0″ |
| 句柄概念 | ❌ 无。现有 `memory_expand/trace` 是 **tag/邻接**，不是"压缩句柄" | 需新增 handle 语义与注册表 |
| 压缩后提示段 | ❌ `post-compact-notice` 0 命中（上游有，归 compliance 区） | 移植（这是"压缩发生了"的注入侧落点） |
| 注入三区 | ❌ `injection-zones.js` 0 命中 | 移植（否则新段落哪、能否被裁是隐式约定） |
| 事实来源外键 | ⚠ fact-store 有 `provenance`，但无模型写入口 | P0-0″ 同批 |
| 桥路由 | ❌ 无（现有 76 条路由全是面板/配置/接续） | 新增 6 条 |

---

## 7. 落地顺序（不改变已定 P0-0″，只把它接上接口）

1. **P0-0″ 本体**：事件库 + `memory_event` + `scope="events"` + 事件卡注入（已定，六段判据）
2. **`post-compact-notice`**：我们的自检测已经能判定"刚压缩过"，先把这个段接上 —— **这是最便宜的一步**，立刻让模型知道"上下文被压缩了"，且归 compliance 区不可裁
3. **桥 v1 最小面**：`/bridge/adapter` + `/bridge/compaction-end`（只注册句柄、只落来源指针，先不接外部插件）+ `/bridge/resolve`
4. **句柄注册表**：handle → `{kind, sourceEventId, path, bytes, at}`，幂等键 = handle
5. **热度回执**：`/bridge/use` 接 `PERCEPT_STAGES` 五态（等 `userPercept` 移植后再开）
6. **外部插件对接**：按对方实际契约适配（adapter 的存在意义就是让这一步只改适配层）

**判据（桥 v1，六段全可红）**：
① `GET /bridge/adapter` 返回版本与能力自述；② `compaction-start` 产出 `snapshotId` 且注入快照可复现；③ `compaction-end` 注册 3 个 handle ⇒ 3 条来源指针；④ **同 handle 再注册一次 ⇒ 仍 3 条**（幂等）；⑤ `resolve` 能取回片段且带 `sourceEventId`；⑥ 关掉记忆插件后压缩流程**照常完成**（I5 不阻断）。


---

## 8. 存量迁移：我们要不要做「3.3 → 3.4 那套记忆迁移」

**结论：格式迁移不需要；内容 bootstrap 需要，但必须可选、幂等、排在 P0-0″ 之后。**

### 8.1 先把两种「迁移」拆开

| 类型 | 上游 3.3→3.4 做了什么 | 我们要不要 | 依据 |
|---|---|---|---|
| ① **文件/schema 迁移** | 新增 `event-store.json`（schema v2，**读兼容 v1**）、facts 新字段；md（MEMORY.md / 日志 / 账本）**原样读** | **不需要** | 我们**没有这些文件的存量**：`~/.dsh/memory/hub/facts.json` 为空且停在 10-17，**无 `event-store.json`**。3.4 的迁移是「额外建事件层」而非改写 md ⇒ md 零迁移 |
| ② **内容迁移（流水 → 事件）** | 一次性、**人工点确认**、后台子代理执行：读 PLAN+日志 → 按三判据归组 → `memory_event(create)` + 每篇日志 `append` 检查点 → `memory_note(kind='plan')` 写新白板 | **建议做，但非前置** | 不做：事件库空 ⇒ 事件卡零字节 ⇒ 新能力形同装饰（PLAN/账本仍承担"当前在做什么"，**功能不倒退**）。做：把过去数月流水一次性变成可回查事件 |
| ③ **迁移期写入保护** | 窗口内 `memory_log/note/event` 被**拒绝** → 落 `pending-writes/<runId>/` 队列 → 结束后**幂等 replay**，失败**绝不删源** | **若做②就必须做** | 否则迁移期的记忆直接丢。上游注释自曝过事故：该队列「生产侧零调用 ⇒ 补写从未发生」 |

### 8.2 为什么②不能排在 P0-0″ 之前

事件库 + 工具面 + 事件卡注入还没上线时：迁移**无处落**；且它会一次性写入大量事件，若注入还没通，就是往没人看的抽屉里塞东西 —— 与 fact-store 躺两个月（`{"facts":[]}` 自 10-17）是同一形态。

**正确顺序**：P0-0″ 上线（空库→零字节）→ 手工建 **1 个真事件**跑通六段判据 → 再上「存量 → 候选事件 → 人工确认 → 建事件」的向导。

### 8.3 三个我们特有、上游提示词里没有的坑

1. **锚点保护门**：我们的 PLAN 用 `<!-- memory:mem_* -->` 锚点做整卡 CAS。迁移子代理写新 PLAN 时**必须逐卡抄回全部锚点**，缺锚点会被**我们自己的保护门拒写**。上游迁移手册只说「`memory_note(kind='plan')` 写新白板」，**照抄会撞墙**（本会话实操踩过：cardId 冲突文件 + 锚点必须原样带回）。
2. **旧版自动归档 = 天然回滚点**：我们每次整篇重写 PLAN 都会把旧版归档到 `handoff/archive/`。迁移写一次新 PLAN ⇒ 旧白板仍在 archive，迁移失败可直接取回。
3. **派生副本不可盲改**：PLAN 有 `handoff/projects/<name>.md` 派生副本机制；迁移只能改**真源** `handoff/PLAN.md`，改副本下次写入即被覆盖。

### 8.4 上游手册里值得直接抄的纪律（血泪版）

| 纪律 | 上游给出的理由 |
|---|---|
| 只读输入「每个工作区只用 1 次」 | 实测事故：上一轮子代理 6 次调用**全是扫描**（ls/find/wc/python）、**0 次写事件**，然后超时失败 |
| **每读完一个工作区，第一个 `memory_event` 必须在 5 分钟内发生** | 同上：子代理在"找该怎么做"，而答案就在三个工具里 |
| 禁止用 python/node/shell **直接写记忆库** | #520 实证：自建脚本绕过工具写库 ⇒ `origin`/`createdBy` 全丢、审计追不回。**唯一例外**：草案 JSON 写 `upgrade-runs/<runId>/draft/` 由引擎校验后落盘 |
| 禁止读插件源码 / 禁派子代理 / 禁问用户 | 无提问通道，问了永久卡住；派子代理会让"一次只做一个工作区"的边界失效 |
| 归组三判据：同目标演进 / **间隔 < 30 天** / 同产出归属 | 超过 30 天就是另一件事；这是防止"把所有历史塞进一个超级事件"的唯一可执行判据 |

### 8.5 迁移的判据（若做）

① 迁移只产出**事件**，**不产出事实**（事实必须由后续提炼产生，否则就是"把流水批量升格为教条"）；② 重跑幂等（同名事件不重复建；用既有事件名做去重键）；③ **原文件只读、不删不改**；④ 新 PLAN 锚点全数保留（保护门可验）；⑤ 迁移期写入走 pending 队列且能 replay 成功；⑥ 失败可回滚到 archive 里的旧白板。

---

> §9 预留给「上游 3.4.6 → 3.4.7 差异审计」。正文落在 `MEMORY-STORAGE-RETRIEVAL-DESIGN-20261204.md` §9 / §9.5，本文件不重复，故编号跳过（不是内容丢失）。

## 10. 摘要产物的 provenance 纪律（2026-12-05 实例，用户当场指出）

现象（真事，不是设想）：用户说「重新总结」，产出的那份总结用的是上下文压缩检查点体裁
（Primary Request / Key Technical Concepts / Files and Code / Current Work / Next Step / Critical Context），
并且把三类完全不同的来源合写成同一层事实：

| 来源 | 当次实际出现的例子 | 性质 |
|---|---|---|
| ① 本会话真实发生的事 | 移植 event-store、修子代理 TypeError、探针验证 | 证据（transcript） |
| ② 系统每轮注入的记忆快照 | 白板「当前状态 · HEAD ae15825b」、四段式交接账本、昨日反思、用户级规则段 | 注入（injected） |
| ③ 更早的 compaction checkpoint | 会话开头那份自动检查点及其结论 | 压缩产物（compacted） |

⇒ 结果：一份看起来像权威事实的文档，但读者（包括下一个上下文窗口）无法分辨哪句来自哪里。
这正是要改的核心失效模式 —— 不是「压缩丢信息」，而是「压缩产物与证据混成同一种东西」。

### 10.1 四条纪律（写进实现，不靠自觉）

| # | 纪律 | 可执行形态 |
|---|---|---|
| P1 | 体裁分离：给人读的交付 ≠ 内部压缩检查点 | 用户要「总结」时产出人读摘要；内部 checkpoint 只在系统要求时产出，且不得原样回流当会话历史 |
| P2 | 三源标注：任何总结必须按来源分区，或逐条带 source | 允许的 source 值：transcript / injected / compacted；混排即视为缺陷 |
| P3 | 注入段可引用不复制 | 注入内容带机器可读 provenance id；下游产物用 id 引用（句柄），不抄正文 —— 抄正文就失去可追溯性 |
| P4 | 事件卡只给当前态 + 句柄，不给结论 | 「上次这么修好了」这类硬映射必须落事实层（带反例边界与置信度），不得进摘要 |

### 10.2 与既有不变量的关系

- 强化 I2（摘要只放事实级信息 + 句柄）：摘要本身也要标明它是什么体裁，否则 I2 形同虚设；
- 强化 I3（每个句柄可回溯）：若摘要抄了正文，回溯链断在摘要处；
- 与 §0 硬边界一致：我们不生产压缩决策，但必须拒绝让压缩产物冒充证据。

### 10.3 判据（能红的）

1. 给定一份总结产物，能机械判定它是否包含注入段原文片段而没有 source 标注 ⇒ 红；
2. 内部 checkpoint 体裁出现在用户可见交付里 ⇒ 红（体裁白名单检查）；
3. 事件卡文本出现「上次/之前这样/曾经」类结论句式 ⇒ 红（P4 的机器可查形态）。

### 10.4 实例二：同一天同一形态再犯一次（2026-12-05，用户「怪来，又混了」）

第二次发生在用户说「好，继续推进」之后：回答同样是压缩检查点体裁
（Primary Request / Key Technical Concepts / Files and Code / Current Work / Next Step / Critical Context），
并把 ① 本轮真实动作 ② 系统每轮注入的记忆快照（白板 / 交接账本 / 用户级规则）③ 上一次 compaction 的检查点 再次合写成一层。

⇒ 结论：**这不是偶发，是可复现的体裁惯性**。纪律写在文档里拦不住它，因为产出动作发生在读纪律之后。
⇒ 修法：把 §10.3 落成**产出前的强制自检**（人侧执行版），而不是事后评审项。

| 环节 | 动作 | 失败处置 |
|---|---|---|
| 产出前 | 对草稿跑 `classifyArtifactPre(text)` | 判为 `internal-checkpoint` 而用户要的是总结 ⇒ 重写为 `human-summary`，不得直接发出 |
| 产出前 | 对草稿跑 `findUnlabeledInjectionPre(text, injectedSnippets)` | `unlabeled.length > 0` ⇒ 加 `[source: injected]` 标注，或删掉该段 |
| 产出前 | 对交付里的事件卡跑 `findConclusionPhrasesPre(cardsText)` | 非空 ⇒ 该句移入事实层，卡里只留当前态 + 句柄 |

### 10.5 §10.3 判据 ↔ 实现 ↔ 断言 对照（写完文档必须回指，否则文档与测试会漂移）

| §10.3 # | 判据 | 实现 | 断言 |
|---|---|---|---|
| 1 | 抄注入原文而无 source 标注 ⇒ 红 | `findUnlabeledInjectionPre`（`lib/artifact-provenance.js:84`） | `smoke-test-p00ii-event-layer.mjs` G 段：无标注命中 1、带标注命中 0 |
| 2 | 内部 checkpoint 体裁出现在用户可见交付 ⇒ 红 | `classifyArtifactPre`（`:65`） | 同套件 G 段：内部样本判 `internal-checkpoint`，人读样本判 `human-summary` |
| 3 | 事件卡含「上次/之前这样/曾经」类结论 ⇒ 红 | `findConclusionPhrasesPre`（`:102`）；装配处在 `event-inject.js:79` 计入 `counts.conclusionPhrases` | 同套件 G 段 + P4 反例断言 |
