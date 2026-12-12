# 注入预算专项 · 整体验收报告（2026-12-12，收口版）

> 取代 `VERIFICATION-20261211-INJECTION-BUDGET.md`（那份只覆盖到 P4-1）。
> 唯一权威计划文档：`docs/internal/INJECTION-BUDGET-SURVEY-20261206.md`（§3 欠缺清单 / §5 执行顺序）；编号沿用 P1-1…P4-1。
> 本批新增项（P4-2 / P4-2b / P4-3 / P4-4）来自用户报障与上游移植，**不属计划文档 §3 九项**，单独列。

## 0. 结论（先给结果）

| 项 | 结果 |
|---|---|
| 计划文档 §3 九项 | **全部落地**（P1-1、P1-2、P1-3、P1-4、P2-1、P2-2、P3-1、P3-2、P3-3） |
| 追加项（12-11） | **P3-1b**（召回命中率作真实 weight）、**P4-1**（接续折叠循环复读） |
| 追加项（12-12） | **P4-2**（用户画像）、**P4-2b**（userPercept 全链路）、**P4-3**（子代理 prompt 护栏）、**P4-4**（账本检查点摘要） |
| 缺陷修复（12-12） | **子代理派发**（能力探针读错 API + `startActivation` spec 形状）、**`/debug.subagents.providers` 失真字段** |
| 代码锚 | fork HEAD **`f63c0b5a`**（已推）；`lib/index.js` sha16 **`DA67B7A4CE5AE095`**（1,265,775 字符），r26 锁同值 |
| live 验收 | **通过**：宿主 `needsRestart=false`；`subagents.providers=["spawn","fork"]`；注入里同时可见 `[用户画像]` 与 `[账本摘要]`；`memory_consolidate` 真派出子代理并产出 13 条笔记要点 |
| 判据规模 | **40 套件 / 1,645 条断言 / 0 失败**（口径见 §4） |
| 上游 | **PR #603**（复读折叠）仍开；**issue #604**（`subagents.list()` 在 rc.5 已移除）已提且未提 PR |

## 1. 本批改动清单（12-12）

| 编号 | 来源 | 实现位置 | 关键设计 |
|---|---|---|---|
| P4-2 | 上游移植（`user-portrait.js` 逐字节） | `lib/user-portrait.js` + `index.js` refresh/注入 | 画像只收 `stage ∈ {accepted, used}`（逐条过滤，非整批）；**push 必须在 handoff 分支之外**（否则新工作区永不注入 = 假绿）；上限 600 字符 |
| P4-2b | 用户报障（画像永远空） | `memory_event` schema + `engine.eventOp` + `eventStorePre.list(…, withPercept:true)` | 三处缺一不可：工具参数 ⇒ 读写透传 ⇒ 投影不丢字段；`authorResponse` 走 stage 旁路（上游 D2） |
| P4-3 | 上游移植（`subagent-prompt-guard.js` 逐字节） | `lib/subagent-prompt-guard.js` + `_runSubagentOnce` 单一收口 | 护栏前置在「派发 prompt」处，配置 `subagentPromptGuardEnabled: true`；判据含**真执行**（切出 `text:` 表达式在沙箱跑） |
| P4-4 | 上游移植（`handoff-checkpoint.js` 逐字节） | `lib/handoff-checkpoint.js` + 账本注入段 | 仅当 `ledgerRaw.length > handoffLedgerChars` 才生成 ≤300 字四段摘要并前置；四段来自账本自身标题（**不从摘要反推**）；零字节纪律 |
| 子代理派发修复 | 本机实测缺陷（我们自己的接口假设） | `probeSubagentCapPre` + `subagent-capability.js` + `callSubagentStartPre` | rc.5 无 `subagents.list()`（实现清单在 `providers` Map）；`startActivation` 读**顶层** spec 字段 ⇒ 扁平化；保留旧 `list()` 与嵌套 `request` 兜底 |
| providers 字段收口 | 上项连带的观测失真 | `subagentProbeContract()` | 旧写法在 rc.5 恒 `[]`，伪装成「团队协作被禁用」；现与派发门同一探针 |

## 2. live 验收读数（宿主实测，2026-12-12）

| 读数 | 值 | 判读 |
|---|---|---|
| `host.needsRestart` | `false` | 重启后加载的是新构建 |
| `host.version` | `3.3.18-fork.1` | fork 构建 |
| `subagents.providers` | `["spawn","fork"]` | ★修复前恒 `[]`；现与派发门同源 |
| `config.handoffCheckpointSummaryEnabled` | `true` | P4-4 配置生效 |
| 注入快照（账本段） | 含 `[账本摘要] 目标：… / 现状：… / 失败：… / 下一步：…（全文：memory_recall(scope="handoff")）` | ★P4-4 端到端可见 |
| 注入快照（画像段） | 含 `[用户画像]` 两类条目 | ★P4-2/P4-2b 端到端可见 |
| `memory_consolidate(days=7)` | 产出 13 条项目笔记要点 + 3 条用户级候选 | ★子代理**真派出并收回**（行为判据，不是看字段） |

## 3. 关键判据（每条都有能真变红的负控）

| 编号 | 判据（承重项） | 变异/负控自证 |
|---|---|---|
| P4-2 | 只收 accepted/used；`retrieved/delivered/mentioned` 逐条过滤；空输入严格空串；已在规约层的偏好不重复进画像 | 去掉 stage 过滤 ⇒ U1b/U1c 红；把 `authorResponse` 也过滤 ⇒ U5 红 |
| P4-2 | ★**push 位置**：必须在 handoff 分支外 | 把 push 挪回分支内 ⇒ U8a/U8b 红（本轮踩到的真实假绿形态） |
| P4-2b | `memory_event(append)` 可写 `userPercept`；`list(withPercept:true)` 读回可见；数组入参被拒 | 去掉 schema 参数 ⇒ W 组红；去掉投影 ⇒ 读回红 |
| P4-3 | 派发 prompt 前置护栏；同一 prompt 幂等；配置关闭时逐字节回退 | 去护栏 ⇒ S2 红；破坏幂等 ⇒ S2d 红；真执行 `text:` 表达式 ⇒ S3 红 |
| P4-4 | 长账本 ⇒ 注入含 `[账本摘要]` 且摘要含末段「下一步」内容；短账本 ⇒ **零字节**不变 | 阈值恒假 ⇒ W2a 红；阈值恒真 ⇒ W2d 红 |
| 子代理派发 | rc.5 真形状 ⇒ 可派发（`getProvider` 命中/清单兜底）；反向负控：探到空且无清单 ⇒ **不派发** | 空清单也报可派发 ⇒ H1 红；guard 短路 ⇒ H2 红 |
| providers 字段 | rc.5 形状假宿主 ⇒ `['spawn','fork']`；旧宿主 ⇒ `list()` 兜底 | 旧写法回退 ⇒ J2 红；探针失效 ⇒ J4 红 |

## 4. 回归基线（末次，40 套件 / 1,645 断言 / 0 失败）

> 口径：38 个套件打印数字合计 **1,635**；`default-model-fallback` 以 `PASS` 行计 **10**；`issue177-tier0-card-boundaries` 只输出一行汇总（0 失败）不参与合计。

| 套件 | 断言 | 套件 | 断言 |
|---|---|---|---|
| p4-4-ledger-digest | 25 | p4-3-subagent-guard | 21 |
| subagent-no-provider | 28 | p4-2-user-portrait | 51 |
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
| p6a-rules-layer | 123 | issue281-surrogate-truncate | 24 |
| i335-settings-entry | 32 | tiered-cadence-runtime | 20 |
| r26-cross-layer | 23 | l0-index | 15 |
| tier0-usage | 28 | a25-procedure-correction-zero | 115 |

## 5. 部署与锚（可复跑的判定口径）

- **部署成功**只认三件同时成立：① 仓库与部署副本 sha256 逐字节一致；② 宿主 `indexMtime < startTime`（重启后加载新构建）；③ 诊断/注入里读到新行为。
- 本批部署文件：`lib/index.js`、`lib/user-portrait.js`、`lib/handoff-checkpoint.js`、`lib/subagent-prompt-guard.js`、`lib/subagent-capability.js`。
- `lib/index.js` 变更一律重钉 r26（归一化 LF 后 sha256 前 16 位大写）：本批 `D04109126C71D5E8` → `CDA8FAECE7291FF3` → `DA67B7A4CE5AE095`。
- profile 依赖 pin 同步：`99c90ac5…` → `42634a35…` → `f63c0b5a…`（`package.json` + `pnpm-workspace.yaml`）。

## 6. 上游回贡与跟踪

| 项 | 状态 | 说明 |
|---|---|---|
| PR #603（复读折叠） | 开 | 分支 `pr/degenerate-fold`，base `upstream/main 9de89105`，单 commit，4 文件 +221/−6；上游既有 4 条红与本 PR 无关 |
| issue #604（provider 清单） | 开 | `subagents.list()` 在 0.2.2-rc.5 已移除 ⇒ provider 选择恒回落 `spawn`（多实现时 `NO_PROVIDER`）+ `/debug.providers` 恒空。附两代 API 对照表、拼接原文的复现脚本要点、两代兼容的 `getProvider` 探针建议。**按要求只报 issue，不提 PR** |
| 与 #597 的区别 | — | #597 讲 `startActivation` 的 `parent` 位置（rc.1 读 `spec.request.parent`）；#604 讲 provider **清单来源**，两者独立 |

## 7. 遗留与后续

| 项 | 状态 | 说明 |
|---|---|---|
| 上游模块移植 | **暂停**（评估定案） | 4 个候选 0 个立即移植：`legacy-handoff-compat`（旧账本 0 个）、`recall-observability`（无 decision rows）、`injection-zones`（暂缓，带触发条件）、`plan-render`（只允许只读视图，禁止写共享白板）。详见 `docs/internal/PORT-EVALUATION-20261212.md` |
| P4-2b 事件 | **收尾** | `#evt_1f8846d6` 链路已 live 通，事件状态改为完成 |
| P3-2 语义级去重 | 未做（有意） | 现为字面级；大幅改写不合并：宁可漏，不可误合并 |
| P4-1 生成侧复读 | 不在本插件职责 | 需推理服务层 penalty；本改动只在搬运时折叠 |
| `/debug` 观测字段 | 已收口 | providers 与派发门同源；后续新字段一律「与判据同源」 |

## 8. 过程铁律（本批新增，长期有效）

1. 沙箱抽取类判据不加载 lib 模块 ⇒ 新模块/新调用必须留 `typeof` 降级绑定。
2. 行注释不得出现 `/*` 或 `*/` 字面（会把「剥注释后做接线守卫」的判据毁成大段误判）。
3. 变异负控的几何必须让被判的闸承重（删掉闸仍绿 = 假绿）；变异必须自证「真应用 + 语法可编译」。
4. 改带右括号的代码块后必须跑真执行判据并肉眼核函数尾部（`node --check` 只验语法）。
5. 折叠/清洗必须在截断之前（顺序错则真信息被挤出窗口）。
6. 本机红 ≠ 改动打破：上游判据可能按 CRLF 写锚点，归因必须比对基线 CI。
7. **观测字段失真会制造连环错误归因**：`providers` 恒空让我们先怀疑宿主配置、白改一轮。判据应优先取**行为证据**（真派一个子代理看能否收回结果），而不是看字段。
8. **模块可移植的必要条件 = 数据源可读 且 写入面可达**；只有一方命中时，正确动作是先补数据源/写入面，**不是先搬代码**。
9. **夹具必须写真实形态**：本仓 `sanitizeForInjection`/scrub 把重复单字行当垃圾清掉，用 `'甲'.repeat(120)` 造长账本会被洗成 63 字符，判据假红。
10. **剥模块导出给沙箱用时，多行 `export default {` 必须用带 `m` 标志的正则**（`^` 无 `m` 只匹配串首）。
11. **移植适配层要对照上游的「主路 + 兜底」两层**：上游 `callSubagentStartPre` 是「扁平为主 + 嵌套兜底」，我们只抄了兜底 ⇒ 在 rc.5 上必错。