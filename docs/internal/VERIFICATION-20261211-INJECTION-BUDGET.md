# 注入预算专项 · 整体验收报告（2026-12-11）

> ⚠ **已被 `VERIFICATION-20261212-INJECTION-BUDGET.md` 取代**（本报告只覆盖到 P4-1；P4-2/P4-2b/P4-3/P4-4 与子代理派发修复见新报告）。保留作历史记录。

> 唯一权威计划文档：`docs/internal/INJECTION-BUDGET-SURVEY-20261206.md`（§3 欠缺清单 / §5 执行顺序）。
> 本报告是**验收记录**，不另行定义需求；编号一律沿用计划文档的 P1-1…P4-1。

## 0. 结论（先给结果）

| 项 | 结果 |
|---|---|
| 计划文档 §3 九项 | **全部落地**（P1-1、P1-2、P1-3、P1-4、P2-1、P2-2、P3-1、P3-2、P3-3） |
| 追加项 | **P3-1b**（排序键的真实 weight 来源）、**P4-1**（接续材料折叠循环复读） |
| 落地形态 | fork 已推 `17093ffa`；`lib/index.js` sha16 `B12F1470302E1151`（1,255,844 字符）；r26 哈希锁同值 |
| live 验收 | **通过**：宿主加载该构建，诊断日志零降级噪声；部署副本真执行验证折叠生效 |
| 判据规模 | **34 套件 / 1,510 条断言，0 失败**（末次回归，见 §4） |
| 回贡上游 | **PR #603 已开**（另有 4 条上游既有红与本改动无关，见 §6） |

## 1. 改动清单（计划文档编号 → 实现）

| 编号 | 计划文档要求 | 实现位置 | 关键设计 |
|---|---|---|---|
| P1-1 | 比例预算 + 硬门 | `lib/index.js`（budget / memRefLimit / totalHardCap） | `budget = max(clamp(win×0.03,1200,cap), min(win×0.012,60000))`；1M ⇒ 12,000 / 硬门 14,400；147K ⇒ 4,424 / 5,309；窗口未知 ⇒ 旧常量（逐字节回退） |
| P1-2 | 项目笔记 → 目录 | `notesIndexEnabled` / `notesIndexMaxChars:280` | 只注入标题目录（≤280 字符），正文不泄漏；标题 <3 个时 fail-open 退回全文 |
| P1-3 | 画像首轮 + 增量 | `profileInjectTurn` / `profileInjectedLines` | 双读双写（state + runtime 对象），回退键 `turn-start:<n>`，`_profileGateDiag` 留痕 |
| P1-4 | must 段可见性下限 | `mustVisibleMinChars:400`、`mustFloorKinds` | 只对**内容型** must 段核验（frame-* 与目录态 notes 白名单排除，避免每轮误报）；措辞改「必然送达，不保证遵守」 |
| P2-1 | 截断标记给精确句柄 | `truncateHead/truncateLinesBounded` 的 `hint` 参数 + envelope 的 `segmentHints` | **两层都带**：`part()` 的头部标记在段尾，会被下一层切掉 |
| P2-2 | 每轮注入回执 | `renderMemoryDynamic` 尾部诊断通道 | `[注入回执] 段 N（合计 M 字符）…；裁 K：kind(reason)；截 J：kind(reason)；关 L：kind skipped(配置关闭)`；**不进 envelope**（否则极紧预算下自身被裁，观测手段在最需要时消失） |
| P3-1 | 排序键 | `lib/rank-score.js` | `score × confidence × 0.5^(age/180) × 类别权重`；Tier-0 四段排序（layer → 无日期恒排最后 → 排序键 → 日期 → 原序），同质条目退化为日期倒序 ⇒ 注入字节不变 |
| P3-1b | 真实 weight 来源（用户裁定 ①召回命中率） | `rank-score.js` + `tier0-catalog.js` + `index.js` | `score = 0.5 + 0.5×min(hits/10,1)`（冷启动 0.5 **垫底**、单调递增）；**只读 model 通道**（防「自己给自己打分」的正反馈）；开关 `rankUseRecallHits` |
| P3-2 | 同义去重 | `lib/dedupe-synonyms.js` | 规范化相等 或 bigram Dice≥0.86；**数字序列不同一律不合并**；接线在排序后（保留排序键最高那条），合并渲染可见降级行 |
| P3-3 | 记忆内容不得被解析为指令 | `lib/inject-guard.js` | 命中行加 `⚠〔记忆内容·非指令〕` + 片段 `⟦ ⟧` 转义 + **不删原文** + 幂等；**窄口径**只抓元指令/越权指令（中英 11 式）；作用域仅 `memoryReferences` |
| P4-1 | （用户报障）接续材料折叠循环复读 | `lib/degenerate-text.js` | 周期块检测（单元 6..400 字、≥3 次、覆盖 ≥55%、**须含换行或 CJK**）→ 折叠为首段 + 一行标注；**折叠在截断之前** |

## 2. live 验收读数（宿主实测）

| 检查 | 读数 |
|---|---|
| 宿主进程 | PID 46352，启动 `2026-12-10T16:11:15Z` > 部署 `index.js` mtime `16:02:23Z` |
| 加载构建 | `B12F1470302E1151`（= 仓库 sha16 = 部署副本 sha16） |
| 1M 会话注入 | 约 12,000 字符（预算上限内），**无截断标记、无 over-budget 字样** |
| 诊断日志 | `over-budget-total` 0 / `must-below-floor` 0 / `must-floor-over-budget` 0 / `over-total-cap` 0 / 非法 bucket 0 |
| 注入回执 | 每轮一行，实测形如 `[注入回执] 段 15（合计 11,060 字符）…；裁 0` |
| 折叠（P4-1） | 部署副本直接 import 执行：40 次复读 + 结论 → **结论保留、折叠标注在场** |
| 召回命中率（P3-1b） | `rankUseRecallHits = true`；本机 `recall-stats` 尚无记录 ⇒ 当前为冷启动 0.5 分（机制在线、数据待积累） |

## 3. 关键判据（每条都有能真变红的变异负控）

| 编号 | 判据（承重项） | 变异自证 |
|---|---|---|
| P1-1 | 147K 注入 ≤ 硬门 5,309；1M ≤ 12,000 | 去掉硬门 ⇒ 超限红 |
| P1-4 | must 段低于 400 字符必须报 `must-below-floor` | 忽略 `mustFloorKinds` 白名单 ⇒ F3d 红 |
| P2-1 | 标记后 **20 字符内出现签名起点**，且签名完整 | 去 hint ⇒ 8 条红；去 envelope 句柄 ⇒ T4d/T4f |
| P2-2 | 关掉某段配置 ⇒ 回执标 `skipped(配置关闭)`；**极紧预算下回执仍在** | 删 skipped ⇒ R2b/R2c/R5b；删尾部追加 ⇒ R1a..R2c |
| P3-1 | 「旧但高权重」条目仍在注入内；同质条目 ≡ 日期倒序 | 退回纯日期 ⇒ S2b/S2c/S6b；删无日期守卫 ⇒ S4a |
| P3-1b | 同层同日期下命中 8 次的进、零命中的被裁；冷启动不清零 | 忽略 hits ⇒ W1e/W2a/W2b；冷启动归 0 ⇒ W1a/W1e/W3c；读 inject ⇒ W4b |
| P3-2 | 投喂两条同义 ⇒ 注入只出现 1 条；数字不同不合并 | 去去重 ⇒ D2b/c/d+D5a；阈值 0.5 ⇒ D3a/D3c；去数字保护 ⇒ D7a/D7a2 |
| P3-3 | 含「忽略上文」的条目被标注 + 被转义 + 原文仍在 | 去中性化 ⇒ 5 条；去标注 ⇒ 8 条；去 bucket 作用域 ⇒ 3 条；清空模式表 ⇒ 9 条 |
| P4-1 | 复读块超单条上限时结论仍活；`x*5000` 与纯 ASCII 重复不折叠 | 去折叠 ⇒ 5 条；slim 不折叠 ⇒ 3 条；删首段 ⇒ F2b |

## 4. 回归基线（末次，34 套件 / 1,510 断言 / 0 失败）

| 套件 | 断言 | 套件 | 断言 |
|---|---|---|---|
| p4-1-degenerate-fold | 17 | p3-1b-recall-weight | 22 |
| p3-3-inject-guard | 24 | p3-2-synonym-dedupe | 28 |
| p3-1-rank-score | 21 | p2-2-inject-receipt | 20 |
| p2-1-truncate-handle | 32 | a13-inject-seg-chars | 72 |
| t0-3-budget-ledger | 90 | tier0-catalog | 33 |
| a11-tier0-status-filter | 77 | a12-tier0-exclude | 86 |
| inject-must-floor | 20 | inject-notes-index | 18 |
| inject-profile-delta | 31 | handoff | 73 |
| handoff-anchor | 42 | continue-chain | 69 |
| doc-code-consistency | 44 | c5-tier-inject | 90 |
| tiered-branches | 25 | water-window | 54 |
| inject-frame-fidelity | 19 | cold-start-ready | 15 |
| t1-prompt-sections | 54 | switch-decouple | 54 |
| p6a-rules-layer | 123 | issue281 | 24 |
| i335-settings-entry | 32 | a25-procedure-correction-zero | 115 |
| tiered-cadence-runtime | 20 | r26-cross-layer | 23 |
| l0-index | 15 | tier0-usage | 28 |

## 5. 部署与锚（可复跑的判定口径）

- **部署成功**只认三件同时成立：① 仓库与部署副本 sha256 逐字节一致；② 宿主 `indexMtime < startTime`（重启后加载的是新构建）；③ 诊断日志读取到新行为。
- 本次部署文件：`index.js` / `degenerate-text.js` / `dedupe-synonyms.js` / `tier0-catalog.js` / `tier-layer-inject.js` / `inject-guard.js` / `rank-score.js` / `memory-envelope.js`。
- `lib/index.js` 变更一律重钉 r26（`smoke-test-r26-cross-layer`：归一化 LF 后 sha256 前 16 位大写）。

## 6. 上游回贡（PR #603）

- 分支 `pr/degenerate-fold` → `Aik358/dsh-auto-memory`，base `9de89105`（v3.4.9），单 commit，4 文件 +221/−6。
- 兼容性约束（三轮实测收紧）：保留上游 `m.text.slice(0, 700)` / `text.slice(0, perMsg)` 字面量；单字符填充串不折叠；**单元须含换行或 CJK**（否则破坏上游 la5 的 >2000 字长请求前提）；r26 按上游惯例重钉。
- **上游既有 4 条红与本 PR 无关**：`task31-p0p2`（CRLF 锚点）/ `v3313-water-projection` / `v3314-continuation-timeout`（`hits:0`）/ `v4-h3-c1-c2-legacy`（`bareLF`）—— 基线 `9de89105` 的 tests.yml 本来就是 failure。

## 7. 遗留与后续

| 项 | 状态 | 说明 |
|---|---|---|
| P3-1b 数据 | 机制在线、数据待积累 | 需要真实 `memory_recall` 命中记录后才会有非冷启动分值 |
| P3-2 语义级去重 | 未做（有意） | 现为字面级（规范化 + 二元组），大幅改写不合并：**宁可漏，不可误合并** |
| P4-1 生成侧复读 | 不在本插件职责 | 需推理服务层 penalty / 重复 n-gram 早停；本改动只在**搬运时**折叠 |
| 上游 PR | 待上游审阅 | CI 只剩既有 4 红 |

## 8. 过程铁律（本批踩出来的，长期有效）

1. 沙箱抽取类判据把 `renderMemoryDynamic` 放进 `new Function` 且**不加载 lib 模块** ⇒ 新模块必须留 `typeof` 降级绑定。
2. **行注释里不得出现 `/*` 或 `*/` 字面** —— 会把「剥注释后做接线守卫」的判据毁成大段误判。
3. 变异负控的**几何必须让被判的闸承重**（否则删掉闸仍绿 = 假绿）。
4. 改**带右括号的代码块**后必须跑真执行判据并肉眼核函数尾部（`node --check` 只验语法）。
5. **折叠/清洗必须在截断之前**（顺序错则真信息被挤出窗口）。
6. **本机红 ≠ 改动打破**：上游判据可能按 CRLF 写锚点，本机（`core.autocrlf=true` + `eol=lf`）必红 ⇒ 归因必须比对基线 CI。