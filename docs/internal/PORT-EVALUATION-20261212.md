# 上游模块移植评估（2026-12-12）

> 结论先行：**当前排队的 4 个候选里，0 个应立即移植；1 个有条件（只读视图）；2 个判定不移植**。
> 主线下一个增量建议改为「收口与验收」，而不是继续搬模块。

## 1. 判据（沿用白板铁律，四条全过才移植）

| 判据 | 为什么是硬条件 |
|---|---|
| **数据源可读** | 模块要吃真实数据；没有匹配数据源 = 「能算但没东西可算」的死移植 |
| **写入面可达** | 结果必须能真的进注入/面板/接口，否则判据再绿也只是装饰 |
| **负控可写** | 必须能构造一个真变红的反例（变异体或非法输入），否则无法证明判据有鉴别力 |
| **不破坏既有边界** | 不碰共享白板写入、不碰本仓既有语义（如 envelope 三桶、r26 锁） |

## 2. 候选评估

### 2.1 `legacy-handoff-compat.js`（161 行，零宿主依赖）

- **职责**：只服务旧时间戳账本 `handoff-<YYYYMMDD>-<HHMMSS>[-a-z].md` 的枚举/读取/格式适配。
- **数据源实测**：`~/.dsh/memory/workspaces/--G--AMup--/handoff/` 共 **238 个 .md**，其中
  - 现行格式 `handoff-\d{8}-\d{6}[-a-z].md`：**225**；
  - 其他：**13** = `PLAN.md` + 12 个 `prev-req-*`（请求快照，不是旧账本）。
  ⇒ **真实旧格式账本 = 0**。
- **本仓已有等效能力**：`lib/index.js` 里已有旧账本名正则与 `readLatestHandoff` 的 mtime+order 排序口径（该模块自己也声明「与现行逐字一致」）。
- **判定：不移植。** 理由：数据源规模 0 + 能力已存在 ⇒ 移植只会新增一份无调用方的 IO 模块（还引入 `fs/promises` 依赖面）。

### 2.2 `recall-observability.js`（83 行，零依赖）

- **数据模型**：吃 **decision rows**（`observationId` / `decision` / `reasonCodes` / `lane` / `intentProb` / `margin` / `candidateProvenance` / `queryChars` / `t`）与 **deliveries 回执**（按 `observationId` 关联），产出召回健康指标。
- **本仓实际数据源**（`lib/recall-stats.js`，301 行）：**按 id 聚合**的 `channels.{model,inject,shadow}`，每条 id 只有 `{count, first, last, layer, score, reason}`。**没有** observationId / decision / margin / candidateProvenance / deliveries。
- **判定：不移植。** 理由：数据源不匹配。硬接就要**凭空造 decision rows**——违反「缺失字段只能由权威来源回填，不得补造值」的既有规则；真要做，得先立项做 decision-row 采集层（另立，不在移植范围内）。

### 2.3 `injection-zones.js`（236 行，零依赖）

- **职责**：给注入片段打**区域标签**（`compliance/memory/...`）、按 zone 统计字符、按 `CHANNEL_ZONE_MAX_CHARS=300` 切分。
- **数据源**：本仓 envelope `segments` 有 `kind/channel/chars`，**可映射**（存在）。
- **写入面**：需要改 `memory-envelope` 段结构 + 注入回执 + client 面板——**全在热路径**。
- **收益**：让「预算是谁吃掉的」从「按段」细化到「按 zone」（我们现在已有 17 段回执，粒度基本够用）。
- **判定：暂缓（可选）**。理由：收益是观测细化，不是修缺陷；成本是动热路径 + 要重新校准 a13/t0-3 等预算判据。**触发条件**：出现「同类段互相挤占、按段看不出来」的真实预算问题，再做。

### 2.4 `plan-render.js`（293 行，依赖 `event-store.js` + `event-render.js`，两依赖本仓都**存在**）

- **职责**：`planSectionsFromEventsPre(events)` / `renderPlanFromEventsPre(events)` —— 从事件库**渲染**白板四段。
- **数据源实测**：`handoff/event-store.json` 现有 **2 条事件**，**两条都带 `sections`**（键 `goal/doing/deadend/next`，与上游四段同构）⇒ 数据源**真的可读**。
- **写入面冲突（关键）**：它的默认用途是**生成 PLAN.md**。本仓白板是**模型手写 + 全工作区共享**，且有过一次「整篇重写把别项目卡片抹掉」的事故 ⇒ **不能让渲染结果写 PLAN.md**。
- **判定：有条件可做（只读视图）**：若要做，只允许渲染成面板/接口里的「事件视图」，不落盘覆盖白板；且要先解决「2 条事件 → 视图几乎为空」的冷启动问题。当前**不作下一增量**。

## 3. 汇总表

| 模块 | 数据源可读 | 写入面可达 | 负控可写 | 边界安全 | 判定 |
|---|---|---|---|---|---|
| `legacy-handoff-compat.js` | ❌（旧账本 0 个） | ❌（能力已存在） | ✅ | ✅ | **不移植** |
| `recall-observability.js` | ❌（无 decision rows） | ❌ | ⚠️ | ✅ | **不移植**（另立项才做） |
| `injection-zones.js` | ✅ | ✅但动热路径 | ✅ | ⚠️ | **暂缓**（有触发条件） |
| `plan-render.js` | ✅（2/2 事件带四段） | ⚠️ 只读视图可行 | ✅ | ⚠️ 写白板禁止 | **有条件** |

## 4. 主线优先级建议（替代「继续搬模块」）

| 优先级 | 事项 | 理由 |
|---|---|---|
| **P0** | **整体验收报告更新**：`docs/internal/VERIFICATION-20261211-INJECTION-BUDGET.md` 停在 P4-1 之前，而 P4-2/P4-2b/P4-3/P4-4 + 子代理派发修复 + `/debug.providers` 收口都已落地并 live 验证 | 现在这份文档**对外已失真**；越晚补，越难回溯每批的判据与负控 |
| **P1** | **P4-2b 事件收尾**：`#evt_1f8846d6` 仍「进行」 | 用户画像链路已 live 通（注入可见 `[用户画像]`），事件状态与实际不符 |
| **P2** | **口径同步**：`docs/internal/*` 里「九项 / 十一项」统计与当前落地清单核对 | 文档口径漂移会制造错误规划（本仓踩过） |
| **P3** | 上游跟踪：PR #603 CI、issue #604（provider 清单） | 只跟不推；issue 已有复现与建议 |
| **P4** | `injection-zones` / `plan-render`（只读视图） | 见 §2，均需先满足触发条件 |

## 5. 复审触发条件

- `legacy-handoff-compat`：**当**工作区出现非 `handoff-YYYYMMDD-HHMMSS` 形态的真实旧账本（例如迁移来的 v3.3 账本）时重评。
- `recall-observability`：**当**立项做 decision-row 采集（observationId/decision/margin）并产生真实数据后再评。
- `injection-zones`：**当**出现按段无法解释的预算挤占（同类段互抢）时再做。
- `plan-render`：**当**事件库常态 ≥ 20 条且都带 sections，且决定了只读视图的展示位（面板页签 / 接口）后再做。

## 6. 评估方法（可复现）

```bash
# 上游模块尺寸/依赖/导出
git show upstream/main:lib/<module>.js | head
# 旧账本形态分布
ls ~/.dsh/memory/workspaces/--G--AMup--/handoff/*.md | wc -l   # 238
# 事件库数据源
#   handoff/event-store.json → events[] 里 sections 占比（当前 2/2）
```

评估依据均为**实测数字**（文件计数、事件条数、字段键名），不取记忆或推断。