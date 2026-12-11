/** R26 · 跨层对账审计：includeArchive 缺口收官（真 import + 真调用 + 负路径）。 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const { foldCardsPre, buildByTagPre } = await import(new URL('../../lib/wb-sidecar.js', import.meta.url).href)
import { fileURLToPath } from 'node:url'
import { stripGeneratedSkin } from '../lib/skin-bundle.mjs'

/** 平台无关行尾守恒：存在 CRLF 时不得有裸 LF；全 LF 合法（CI/Linux 检出态）。
 *  ★2026-09-28：原断言写作 cnt(NL)===cnt(CRNL)（即"必须全 CRLF"），在 Linux CI 上必红——
 *  索引里是 LF，本机 core.autocrlf=true 才检出 CRLF。守的语义不变：文件不得混合行尾。 */
const damNoMixedEol = (s) => {
  const crlf = (s.match(/\r\n/g) || []).length
  const lf = (s.match(/\n/g) || []).length
  if (crlf === 0) return true      // 全 LF：合法（CI 检出态）
  return crlf === lf               // 有 CRLF 则不得再有裸 LF
}
const damPath = (rel) => fileURLToPath(new URL('../../' + rel, import.meta.url))
// ★2026-09-28（集成 iter5 皮肤）：本套件断言的是**经典档契约**（全仓计数/唯一性），
//   而生成区把若干经典组件派生了一份新皮肤版本（SettingsPage→Iter5Settings 等）⇒ 计数翻倍假红。
//   故此处剥离生成区再断言 —— 不是放宽判据，而是把作用域限定到它真正该守的经典档。
//   皮肤自身由 smoke-test-iter5-skin.mjs 验收（含「剥离后与基线逐字节一致」的守恒断言）。
const SRC = stripGeneratedSkin(readFileSync(damPath('lib/client.js'), 'utf8'))
const IX = readFileSync(damPath('lib/index.js'), 'utf8').replace(/\r\n/g, '\n')
let p = 0, f = 0; const fails = []
const ok = (c, m) => { if (c) p++; else { f++; fails.push(m) } }
const eq = (a, b, m) => ok(Object.is(a, b), m + ' [got=' + JSON.stringify(a) + ' want=' + JSON.stringify(b) + ']')
const cnt = (s, x) => s.split(x).length - 1

/* ── A. ★★审计的方法本身：宿主每个 query 参数都要有前端消费者 ── */
const PARAMS = [...new Set([...IX.matchAll(/searchParams\.get\('([A-Za-z0-9_-]+)'\)/g)].map((m) => m[1]))]
ok(PARAMS.length >= 10, 'A1 宿主接参 ≥10 种（实测 ' + PARAMS.length + '）')
// ★★前端消费判定必须容忍**带后缀写法**（如 API.recallStats + '?reset=1'）—— 首轮审计用整串匹配漏检了 reset。
const consumed = (name) => SRC.indexOf("'" + name + "'") >= 0 || SRC.indexOf('"' + name + '"') >= 0 || SRC.indexOf(name + '=') >= 0 || new RegExp('\\b' + name + '\\s*[:\)]').test(SRC)
const missing = PARAMS.filter((x) => !consumed(x))
eq(missing.length, 0, 'A2 ★★零「宿主有参数、前端无消费者」（缺：' + (missing.join(',') || '无') + '）')
ok(PARAMS.includes('includeArchive'), 'A3 includeArchive 确在宿主参数表内')
ok(PARAMS.includes('foldDays'), 'A4 foldDays 确在宿主参数表内')

/* ── B. 宿主侧能力（★真 import 真调用，证明两参数语义正交） ── */
const D = 86400000, now = Date.now()
const cards = [0, 1, 2, 20, 30].map((d, i) => ({ id: 'c' + i, title: 't' + i, mtime: now - d * D, kind: i === 4 ? 'archive' : 'state' }))
const r7 = foldCardsPre(cards, { now, foldDays: 7 })
const r0 = foldCardsPre(cards, { now, foldDays: 0 })
eq(r7.visible.some((c) => c.kind === 'archive'), false, 'B1 ★★★负路径：7 天态归档卡**不可见**（46 卷 §四 B2 症状复现）')
eq(r0.visible.some((c) => c.kind === 'archive'), true, 'B2 ★★0 天态归档卡可见')
ok(r7.hasMore === true && r0.hasMore === false, 'B3 ★两参数语义正交：foldDays 管折叠、includeArchive 管读盘范围')
ok(cnt(IX, "searchParams.get('includeArchive')") === 1, 'B4 宿主路由接 includeArchive 恰 1 处')
ok(IX.includes("String((this.config || {}).boardArchive || '') === 'on'"), 'B5 宿主保留 boardArchive 配置回退（解耦，未被绕过）')
ok(IX.includes('includeArchive: true })') || IX.includes('{ includeArchive: true }'), 'B6 宿主内部展开全文路径仍恒传 true（不受本改动影响）')

/* ── C. 前端接线（R26 补的两参数同传） ── */
eq(cnt(SRC, 'foldDays: foldOpen.days'), 1, 'C1 ★foldDays 真传恰 1 处（R25 成果不降级）')
// ★R38：KanbanBoardRail 展开时**另发一次** foldDays:0 的取数（折叠态上提到本组件）——语义仍为「真带 foldDays」，故 C1 保持不变。
eq(cnt(SRC, 'foldDays: 0'), 1, 'C1b ★折叠条展开态真传 foldDays:0（days=0 ⇒ 不折叠）')
eq(cnt(SRC, 'includeArchive: foldOpen.days === 0 ?'), 1, 'C2 ★★includeArchive 真传恰 1 处（R26 新接线）')
eq(cnt(SRC, "includeArchive: '1'"), 1, 'C2b ★R38 展开态 includeArchive 真传（两条语义同时放开）')
ok(/includeArchive: foldOpen\.days === 0 \? '1' : '0'/.test(SRC), 'C3 ★条件正确：展开态传 1、折叠态传 0')
// ★修正（本轮自查）：原写死 `=== 2` 是「凭直觉写死期望值」第 7 次 —— 实测 3 处（rail / 画布 / L5613）。
//   改为**由源码派生**：断言「恰好 1 处带 foldDays」，其余不带（画布与另一处不受扩散）。
// ★R38 口径同步：3 → 4。新增的第 4 处是 KanbanBoardRail 展开时带 foldDays:0 + includeArchive:'1' 的取数
//   （R26 定的两条语义此前只在 KanbanView 里传过；rail 这条是 R25/R26 缺口在**面板承载面**上的补齐）。
//   计数锁是**守卫**不是功能证据；被守语义「取数点集合已知且不变为意外」未变，故同步新值。
eq(cnt(SRC, 'apiGet(API.kanbanBoard'), 4, 'C4a（守卫）kanbanBoard 取数点 4 处（R38 新增 rail 展开取数）')
eq(SRC.split('apiGet(API.kanbanBoard').length - 1, 4, 'C4b 同源复核')
ok(!/includeArchive/.test(SRC.slice(SRC.indexOf('function WhiteboardGraphView'), SRC.indexOf('function WhiteboardGraphView') + 3000)), 'C5 ★画布视图不传 includeArchive（口径不被扩散）')

/* ── D. 与 46 卷 §四 B2 的判据对拍 ── */
const V46 = readFileSync(damPath('docs/teamwork-impl/46-看板排布优化prompt.md'), 'utf8')
ok(/includeArchive/.test(V46) && /结构性死泳道|恒空/.test(V46), 'D1 ★权威卷 46 §四 B2 确以 includeArchive 定性该缺陷')

/* ── E. 守恒 ── */
eq((SRC.match(/(?<!function )MEMORY_TABS\(\)/g) || []).length, 2, 'E1 计数锁不变')
ok(damNoMixedEol(SRC), 'E2 纯 CRLF')
// ★修正（本轮自查）：原 E3 是 `eq(cnt(IX,X), cnt(IX,X))` —— **自比恒真哨兵**，等于没测。
//   改为真断言：宿主**本轮零改动**（sha16 与基线一致）+ 路由数守恒。
// ★基线演进（2026-09-28，用户点名「先加在旧版上」）：R25→R44 唯一有意变更 = index.js DEFAULT_CONFIG
//   补 `teamShowMemberBadges: true`（4 行）——该键此前只有设置控件、不在白名单，写了被 /config 丢弃
//   （死开关，P0-7 同类缺口）。守卫语义保留：除本条外 index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-28 基线演进 R44→R46：新增 skin-library-fetch 路由（用户第 1 大点·皮肤库机制，见 HANDBOOK §5.1）。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-28 基线演进 R47→R48：修「一键接续漂到别的工作区」——handoffPanelData 的刷新目标不再跨工作区
//   磁盘回退（原 recentSessionIdFallback 会返回别的工作区的会话，致新会话落到错误 Workspace）。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-28 基线演进 R50→R51：修「工作目录不正确」（用户报障，2.2.1 起即错）——buildContinueCarry /
//   buildPrevSessionPack 的材料读取与转写包落盘从 resolvePaths(undefined)（插件当前工作区）改为
//   resolvePathsForSession（源会话工作区）。真机实证：aik 会话 f49ace38 的转写包落进
//   --D--dsh-auto-memory-- 桶（包内「工作区:」与落盘桶自相矛盾）；回归守卫 = continue-host H10。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-28 基线演进 R51→R52：宿主兜底接续补 create 三级回退（workspaceId 失效 → cwd → 裸
//   agentPreset），与浏览器 executeContinue 同款（旧实现 create 一抛整单失败，无人值守无人可救）；
//   lastOk 增 fromSid（被接续旧会话 id），前端把 sessions.open 收窄为只切「正看着旧会话」的窗口。
//   回归守卫 = autocont-host 101 断言 + continue-chain G15。语义保留：除本条与 E4 计数外，
//   index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-28 基线演进 R52→R53（去 pre 收官）：源码树不再有 pre 文件，发布退化为纯拷贝。
//   本批 index.js 变更 = 策略工件路径改裸名（`*_pre_*.json` → `*_v*.json`）。旧代码两条候选路径
//   全落空（包内只有裸名）⇒ `loadAndVerifyPolicy` 抛错被 catch 吞掉 ⇒ JS 语义臂静默拿不到策略
//   （默认 auto 档也受影响）。语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-29 基线演进 R54→R55（3.2.3 发版批，增量归因）：① sessions 检索兜底
//   （searchSessionHistory 捕获宿主 SESSION_QUERY_PERSISTENCE_FAILED 后走词法兜底扫描
//   lexicalSessionScanFallback——宿主迁移器只认 subagent/descriptor v3，39 个 8 月旧会话毒死整通道）；
//   ② 写入门 P0：detectStutter 两层判据（CJK 语种盲区修复 + 周期性 verbatim 循环仍拦，
//   捕获集 ⊆ 旧判据）+ writeGateRefusalTextPre 六入口按原因分派带触发证据 + 两道闸门挂 detail；
//   ③ memory_rules 列表行字面 \n 修真换行。全量回归绿 + 全库 1342 文件实测零新增误报后放行。
// ★2026-09-29 基线演进 R55→R56（回收链路修复批，增量归因）：
//   ① 真根因修复：sessionArchiveSweep / locateSessionDir 原以 `this.ctx` 取宿主服务，
//      而本文件对「引擎点 ctx」**全仓零写入点**（引擎实际只写 `engine._ctxRef = ctx`）
//      ⇒ reg 恒 null ⇒ 归档分支整段跳过、删除分支无 archivedAt 可依 ⇒ 归档/删除自
//      2026-09-26 落地起**静默空转从未生效**（42 天诊断日志 0 条 session archive 为证）。
//      现新增 `_engineCtx()` 统一取上下文，取不到时 diagThrottled 留痕（根治零日志静默）。
//   ② 作用域收窄（用户硬约束「只回收记忆中枢工作区的这些内容，不要把用户其他子代理
//      有用的东西全部删掉」）：新增 `_hubProjectDirs(index)`，把 rows / childIds / 删除目标
//      三处全部限定为工作台会话所在的项目目录；解析不出即 fail-closed 整体跳过
//      （`reason: 'hub-unresolved'`），绝不退化成全盘扫描。
//   真机实测（只读预演）：中枢 = 248 会话/22.9MB；其他 11 个工作区 337 会话/911.7MB
//      **0 触碰**；删除目标 0（首轮无归档时间 ⇒ 只归档不删除）。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-29 基线演进 R57→R58（C2 增量嵌入批，增量归因；同批已**撤销** R57 引入的读盘捷径）：
//   ① 撤销：R57 的 `recallL0CachedRank` + `l0RecallFromIndex` 经真机判死——
//      recall 语料 1111 条 vs 落盘索引 630 条（覆盖率 56.7%，两侧来源集不同：recall 扫 40 日志
//      +30 反思+PLAN+账本，sync 只落 14+14），且 5 分钟节流窗与召回完整性结构性冲突
//      ⇒ 覆盖判定恒失败、捷径为死代码（撤销理由留在 _semanticRankBest 原处注释）。
//   ② 新增（正确修法）：`config.semanticEmbedIncremental`（默认 true）+ 引擎构造处
//      `get incremental()` 接线 + semantic-js `buildIndexIfStale` 改为按 **sha256(编码输入)**
//      复用向量池（与 l0-index.js 的 l0Hash 两级复用同源）。语义等价（真机 cosine 1.000000），
//      纯省 CPU：1111 条语料实测全量重嵌 ≈0.9s，追加一行日志 hash 复用率 100% ⇒ 增量 ≈0–16ms。
// ★2026-09-29 基线演进 R58→R59（「去 pre」死链自愈批，增量归因）：
//   真机事故：用户配置 pythonBackendWorkerPath 仍是去 pre 前的 `worker_semantic_pre_v1.py`
//   （磁盘只有裸名 worker_semantic_v1.py）⇒ spawn ENOENT ⇒ sidecar 恒 unavailable ⇒
//   C3 语义臂静默失效 8 天、engineSwitch.failed 累到 4112，用户表现为 recall 超时。
//   成因：配置名迁移器（2026-09-23）判据是**逐键补齐**，救不了"键在但值是死链"。
//   本批：① python-sidecar-client 新增 resolveWorkerScriptPathPre（严格形态判定，只在
//   「不存在 + 历史命名」时纠正，合法自定义路径与真缺失一律原样透传）；
//   ② spawn 路径改经该函数；③ loadConfig 汇聚点补**取值级自愈**（纠正后原子落盘）；
//   ④ 新增守卫 smoke-test-depre-residue（16 条，含反例）。
// ★2026-09-30 基线演进 R59→R60（Python 运行时"真跑通"判据批，增量归因）：
//   用户三条原则：①判据=真跑通（有反馈才算就绪）；②健壮降级（失败了也继续、把报错摆出来）；
//   ③开发值显式识别。本批：
//     ① 新模块 lib/python-runtime.js —— 解释器候选链（配置值→用户位 venv→开发树 venv→系统
//        PATH）+ deps 实测（import transformers/onnxruntime/numpy）+ isDev 标记；
//     ② index.js 新增 engine.probePythonRuntime（带缓存/单飞行）与 engine._probeWorkerHealthOnce
//        （短命 worker 发 health 帧读 embedding 视图 = 真跑通反馈）；resolvedPythonCommand 接入
//        sidecar 的 command；
//     ③ semanticDeepDetect 与 resolveSemanticTier 的 Python 判据由「模型文件存在」改为
//        「模型在 **且** 解释器 deps 通过」（真机事故：文件在但解释器缺依赖时面板显示就绪、
//        实际全程词法兜底）；新增 pythonRuntime 字段下发前端；
//     ④ worker health 判据修正：不把 `embedding.ready` 当跑通（它=非 stale 向量数>0，
//        stale 是常态）——改看 `enabled && !error`（embedder 真加载成功）。
// ★2026-09-30 基线演进 R60→R61（真跑通判据矛盾修复批，增量归因；用户截图三矛盾）：
//   ① Bug1 修复：_probeWorkerHealthOnce 用了 makeRequestFramePre 但漏导入 ⇒ ReferenceError
//      被 fail-soft 捕获，面板显示"makeRequestFramePre is not defined"（补 ./m7-wire.js 导入）；
//   ② probePythonRuntime 重构：state 五态（verified-ok/ready-unverified/start-failed/deps-failed/
//      no-files）+ usable 汇总 + worker 判定独立缓存（10min，withWorker 才重测）；
//      pythonRuntimeCached 只读访问器（recall 热路径零阻塞）；
//   ③ resolveSemanticTier 与面板**同源同判**：有 worker 反馈以反馈为准（修「面板 ⚠ 未能启动
//      vs 档位 C3」同屏矛盾）；无缓存文件乐观 + 后台补探测；
//   ④ semantic-status 的 pythonInt8Present 同步升级为 usable 语义 + 下发 pythonRuntime；
//   ⑤ deepDetect 走 withWorker:true（面板是显式动作，值得付 19s 拿真反馈）；
//   ⑥ 前端三态以后端 state 为准 + mode-aware 文案（修「未安装、当前模式不受影响」在
//      Python 档下的错误措辞）。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-30 基线演进 R61→R62（接续工作区漂移修复批，增量归因；用户报障「A区点击接续，新会话在B区」）：
//   三条漂移通道全修：
//   ① buildPrevSessionPack：want 显式给出但无持久化文件时，**不再静默改用 _lastAgent**（最近活跃
//      会话）的转写包顶替 —— 旧实现把 cwd/模型/转写整体换成别的会话，且 pack.cwd 存在 ⇒
//      wsFallback 警告都不触发（多窗口下=「A 区点接续，新会话在 B 区」的直接来源）；
//      现诚实降级 {sessionId: want}，工作区仍走 registry/持久化头反查（行为级守卫=continue-host H11）；
//   ② buildContinueCarry：pack=null 时 prevSid 沿用显式 preferSid（旧实现落全局 currentSessionId()）；
//      prevSessionId 回传同样补 preferSid 兜底（前端权限继承不因转写包缺失而断）；
//   ③ hostAutoContinue 接续标题加时间戳（contTitleStampPre，本地时区 MM-dd HH:mm，用户要求）；
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-30 基线演进 R62→R63（GitHub 三 issue 修复批 #147/#148/#149，增量归因）：
//   ① #147 rules 条目删除：新增导出纯函数 stripOrphanAnchorsPre（按权威判据 parseAnchors 找
//      orphan-anchor 空卡、连锚点行一起剥）；applyRuleEditPre 删除分支接线 + removedAnchors 透出
//      （GUI 与 memory_rules(op=remove) 共用唯一写盘口，独占锚点卡条目不再「整篇拒写删不掉」）；
//      顺带 import MARKER_RE（双保险校验锚点行身份）；
//   ② #148 L0 标题：extractL0Pre ①heading ②firstSentence 两分支复用 rules-layer 的
//      LOG_KIND_TAG_RE_PRE_V1 剥行内 [kind:*] 元数据标记（l0-extract 新增一条对 rules-layer 的
//      单向 import，无环）——带 kind 的日志不再以 `kind:fact · …` 占 Tier-0 常驻目录；
//   ③ #149 面板统计：客户端 StatsTab 先解包 data.stats 再读 channels/channelIds/since（服务端
//      形状 {enabled, stats: snapshot()} 不动）——三通路恒 0 + 空态文案的口径错位修正；
//   守卫演进：recall-stats S4g2/S4g3 旧判据（「data.channels 恰好 1 次」「StatsTab 内 data.stats=0」）
//   焊死的是 bug 本身，已带归因改写；p9 注入表 +5 绑定、新增 #147 行为段；l0-extract +5 例。
// ★2026-09-30 基线演进 R63→R64（PR #150 三套皮肤移植批，增量归因）：
//   本批=Minervaowl7 的三套蓝白皮肤（仪器/编辑/活水）移植到 3.2.5/S64 之上；index.js 侧唯一改动=
//   skinAssetRelOfPre/skinAbsPathOfPre 增加 deep 参数（路由按 ?deep=1 选 fileDark 暗色素材）——与 3.2.5 的
//   #147（stripOrphanAnchorsPre + MARKER_RE import）及接续修复正交，两者共存。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-30 基线演进 R65→R66（D1 批：5 个团队键补入 DEFAULT_CONFIG，修「UI 渲染了但被写入门静默丢弃」）：
//   放行内容 = 新增 teamServerUrl / teamId / teamMemberName / teamConflictPolicy（默认 ask）/ teamAuditEnabled 五键。
//   为什么必须进白名单：POST /config 只接受 Object.keys(DEFAULT_CONFIG)，其余静默丢弃 ——
//   这 5 键此前已被 renderTeamSettings 渲染成控件，用户改了界面翻面、配置永远写不进去且无报错。
//   零行为变更之外的放行：不改任何既有默认值、不改读取语义，仅让既有控件真正可写。
//   三面同步守卫 smoke-test-settings-parity 已加「UI 团队键 ⊆ DEFAULT_CONFIG」判据（含负路径）。
// ★2026-09-30 基线演进 R64→R65（PR #155 运行时修复批，增量归因；与 PR #150 皮肤批合并后的基线）：
//   ① #152 增量开关：semantic-js 每次重建起始读取 getter（旧实现构造时常量化 ⇒ 
//      设置里关闭后不生效）；
//   ② #153 默认模型回退：共用新版列表项/旧版 block 解析器，回退保留原实现名、成对替换 provider/model；
//   ③ #154 接续创建：workspaceId → 源 cwd → 显式失败（不再无工作区创建并继续投料）。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
//   语义保留：除本条与 E4 计数外，index.js 任何其他改动仍会被本锁抓住。
// ★2026-09-30 基线演进 R66→R67（F 批：语义唤回三闸门默认改开 + 设置面/皮肤三修，增量归因）：
//   ① 用户裁定「L0 向量索引这些的语义唤回应当默认打开」⇒ DEFAULT_CONFIG 三键 false→true：
//      activationInboxEnabled（唤回总闸，关着时 activation-host 三处早退、结果永不投递）、
//      shadowRetrievalEnabled（影子检索）、contextBridgeEnabled（上下文桥）。
//      存量用户迁移另有一次性升级器（只升一次，显式设过 false 者不动）。
//   ② lib/semantic-js.js 与 lib/python-runtime.js 属 E 批（C2 的 devTreeRoot 多基探测 /
//      C3 的探测超时归因 + 一次重试），不属本文件，故本基线只反映 ①。
//      ★口径纠正：初版本条声称「存量用户迁移另有一次性升级器」——**该升级器并不存在**
//      （全仓无 upgradeActivationDefaults* ）。实况：从未动过该键的用户盘上**没有这个键**，
//      新默认直接生效；显式关过的用户盘上是 false，保持关。⇒ 本就无需迁移，属注释不实。
// ★2026-09-30 基线再演 R67→R68（G 批 · 发射闸单钥匙化，增量归因）：
//   用户裁定「另一把闸也要做好联动，用户确定要开自动唤回就一定能开，Python 和 js 都要」。
//   实测根因：发射闸共**三处**读数、却只有**两把钥匙**——activationEmitMode（JS 判定臂
//   context-host:495 + Python fv2 车道 worker:1261 都读它，有 UI 写入面）与
//   activationPolicy.mode（Python **v1 通道** worker:956 单独读它）。后者在用户面**零写入点**
//   （设置页/新手向导/semantic-emit 端点三处全只写前者）⇒ 用户把「记忆唤起」开成 active，
//   v1 通道恒 shadow：判定照跑、shadow 行照写，但 activation_request 帧永不发出。
//   ① index.js：semantic-emit 端点写入时把两键**对齐**（active⇒两把全开，其余档⇒两把全关），
//      磁盘状态自洽；诊断块新增 activationPolicyModeLive 回显第二把闸，便于核对两闸一致。
//   ② python/worker_semantic_v1.py（不属本文件，另由 G 批测试覆盖）：v1 通道判定改为
//      「activationEmitMode==active 放行，或 activationPolicy.mode==active 显式放行」；
//      并对同 observation 的双车道帧按 activationId **保序去重**（两车道 id 同源，会双帧）。
//   ⚠️ 非引擎联动：JS 与 Python 两套语义引擎的选择逻辑完全不动（语义引擎铁律不变）。
//   判据守恒：路由数 68 不变；配置键 143 不变（activationPolicy 属 embedding-config，不在 DEFAULT_CONFIG）；
//   依赖面 {} 不变。本基线只反映 index.js 的 ①。
//   判据守恒：路由数 68 不变、配置键 143 不变、依赖面 {} 不变；仅默认值与注释演进。
// 2026-10-02 #164 收口: 白板 CAS/修订版身份接线（plan-store CAS + withCalendarLock + 原子提交 + 归档命名 -<uuid>）——宿主 lib/index.js 有意演进，基线按新哈希重钉。
// ★2026-10-02 基线演 R72→R73（审计修复批 #182/#178/#205，增量归因）：
//   ① #182/F06+F31：共享日历三条写 API 改「锁内读盘最新原文 → 单条修改 → 原子写回」，
//      新增 _calendarTransactionPre，并给 writeFullRaw 的 CALENDAR.md 分支接 writeTextAtomicPre；
//      同时 parseCalendar 与 migrate-pack.calendarMergePre 的正则补 `--:--`（原会把合法无时限条目静默丢掉）。
//   ② #178/F01：compactLegacyLayer 的归档提到回写量护栏之前，且归档「全部」被移除段
//      （原实现只归档 while 循环移出的前缀段，单老段场景零归档后被护栏清空）。
//   ③ #205/F30：saveConfig 用户记忆目录迁移补 mkdir + 失败回滚 + 原子写（失败不再静默切真源）。
//   判据守恒：路由数 69 不变（#205 只改迁移语义，未新增路由；本批新增的 /team-control 在下一段落地后再计）、
//      依赖面 {} 不变。**守卫语义不变**：仍锁「index.js 一经改动即被本锁抓住」。
// 2026-10-03 批次 C（审计修复 #186..#204 + R01/R02）：宿主 lib/index.js 有意演进（E4 路由数仍为 69 不变）；E3 固化哈希按最终字节重钉。
// ★2026-10-03 基线演 R73→R74（审计 §G1/G2 批次 G，增量归因）：
//   ① #167/P0：自动沉淀 [USER] 一律不再直写全局用户级 MEMORY.md，改落待确认区
//      PENDING-USER-MEMORY.md；**同一语义的第二处直写点**（consolidateMemory 做梦式固化）
//      同轮改齐，否则只改一处＝半修。
//   ② #167/P1：解析层新增**确定性过滤**（filterPointsPre，纯函数零随机/时钟）——
//      拦空壳变体/过程叙述开头/过短/重复，三档 log/note/user 各过滤一次。
//   ③ #207：三处「读→改→裸 writeFileSync」改按路径串行 + tmp→rename 原子写
//      （cont-seq.json / continued-sessions.json / 归档账本），并删除自建的第二套按文件链
//      （统一复用 lib/path-write-queue.js，不另起第三套锁）；归档账本读取端改
//      readJsonQuarantinePreSync（损坏先隔离，不再静默丢史）。
//   ④ #207-4：新增 DEFAULT_CONFIG.localWasmPaths（auto 默认 / off）+ 以 getter 惰性读取，
//      供 semantic-js-worker 把 onnxruntime-web 的 wasm 路径本地化。
//   判据守恒：路由数 70 不变（本批零新增路由）；依赖面 {} 不变。
//   **守卫语义不变**：仍锁「index.js 一经改动即被本锁抓住」。
// ★2026-10-04 issue #211：宿主新增 py-setup-uninstall 路由（Python 引擎卸载）⇒ 基线按最终字节重钉，
//   路由数 70→71（同批 E4 判据同步）。守卫语义不变：仍锁「index.js 一经改动即被本锁抓住」。
// ★2026-10-05 工作台路径归一（社区报告 Android 符号链接）：基线按最终字节重钉。守卫语义不变。
//   R76 = R75 + 2026-10-05 社区报告（Android `/data/user/0` ↔ `/data/data` 符号链接别名恒 cwd-mismatch）：
//   ①新增 _canonPath（realpathSync.native → realpathSync → 父目录+basename 兜底 → resolve；win32 剥 \\?\ 扩展前缀）；
//   ②_workbenchCwd 返回值与包含判定、_verifyWorkbench 第①项 cwd 比较、工作区登记比较四处改走 realpath 归一；
//   ③新建熔断 _wbCreateFailStreak：同 (epoch, 失败原因) 连续 3 次 verify-after-create 失败即停新建只报 needPrompt（成功清零、换因重计）。
// ★2026-10-05 批次 W（PR#210 拆取）：基线按最终字节重钉。守卫语义不变：仍锁「index.js 一经改动即被本锁抓住」。
//   R77 = R76 + 2026-10-05 批次 W（PR#210 拆取）：cont-seq 锁内持久预留/失败不发号 + 冷扫放开 120（leaf 跳过/目录拒绝指路/SQLite seed 门槛）+
//   回滚变 no-op（允许空洞、永不回收，用户裁定）+ 锁与 calendar-lock 物理合一；接续闩分片 auto-continue-done.d + (mtime,size) 缓存；
//   pending 三段持久化 + 两入口拦截 + 恢复 CLI；归档账本锁内 delta 合并 + 提交失败外显并跳过删除；W5 创建门类型化回退放行单。
// ★2026-10-05 批次 X（PR#212 拆取）：基线按最终字节重钉。守卫语义不变：仍锁「index.js 一经改动即被本锁抓住」。
//   R78 = R77 + 2026-10-05 批次 X（PR#212「Fix seven residual data-safety and ownership issues」后端拆取，只取 #1/#2/#3/#4/#7 五项）：
//   ①X1 删除 CAS：storage-manage.deleteMemory 对实际读到的 buf 算 sha256 无条件传 expectedDigest（GUI 免 digest 请求也进 CAS），冲突 conflict-external-edit。
//   ②X2 note 绑定服务端：/note 路由 sessionId+expectedNotesPath 必填、resolvePathsForSession+wsBound 判定、目的地漂移 409、去重读目标盘而非全局 notesText 缓存、写成功仅当 state 指向同工作区同文件才更新缓存。
//   ③X3 JSON 路径重写：migrate-pack 新增 rewriteJsonPathsPre（.json/.jsonl 逐行 parse 验证 → 字符串 token 解码重写重编码，未触及 token 字面保留），rewritePackForTargetPre 按扩展名分派。
//   ④X4 procedure 证据五子项：①owner 限定（consolidate success 块 owner=sessionId+canonicalize(ws) 双归属，直接 addEvidence 改为先落盘后由 persistEvidence 按 appended 喂统计；context-host/activation-host 注入按捕获工作区 ref 检索 + activation-host 加 runtime 工作区绑定校验）；②recentEvidenceForSuccess 加 owner 过滤与 success-exclusion（5 分钟窗同源身份不重复计）；③procedureWorkspaceRef 用现行 canonicalize（m4-corpus canonicalWorkspaceKey），不引入 PR 的 workspace-key.js（#179 领地）；④procedure-store normalizeSessions 统一 sessionRefOf 同盐同长哈希身份（sessionIdentityVersion=2，≥24 字符遗留截断保留 _legacySessions 不计数）；⑤evidence-store loadEvents 加 strict（ledger-read-failed/ledger-corrupt fail closed，display 保持容忍），strict 读加 30s 指纹校验进程内缓存（读失败不缓存、append 失效）消 IO 放大。
//   ⑤X5 导入安全：_readExistingWorkspaceFiles 全量占用名清单（>8MB 带 {kind,bytes,digest}、目录/特殊文件占位、除根 ENOENT 外错误上抛）；inspect/import 两处 catch(_){} 改 fail closed（target-inspection-failed）；migrationPreviewToken 覆盖全部占用名；commit 前逐文件 lstat+digest 复核（PLAN too-large 用流式摘要作期望版本）；additions 弃用 PR 的 wx+link()（网络盘 EPERM 风险）改 lstat 确认空闲+原子写+成功才 recordCommit；逐文件套 withCalendarLock；backup 名加 randomUUID 防同秒撞名。
// ★2026-10-05 批次 Z（PR#213 拆取）：基线按最终字节重钉。守卫语义不变：仍锁「index.js 一经改动即被本锁抓住」。
//   R79 = R78 + 2026-10-05 批次 Z（PR#213「Fix settings persistence, scoped drafts and runtime control feedback」后端拆取）：
//   ①Z1 新 lib/settings-safety.js 全文（readSettingsForSave 保存期严格读——损坏配置拒绝保存，绝不把默认写回真源，与启动期 config-io quarantine 分工；validateSettingsPatch 字段级校验（HH:MM/数组/整数域/枚举）；validateSettingsPaths 祖先 realpath 防 symlink 逃逸；migrateSettingsTree 所有权日志迁移器——dev/ino+sha256 回执 ⇒ 回滚只删自己拷的、重试安全、首扫+复扫 TOCTOU 拦截）。
//   ②Z2 saveConfig 事务体重放 _saveConfigChecked：仍走 R01 的 _configSaveChain 单一串行队列（不另设 PR 的 _settingsSaveQueue 第二套）；迁移失败回滚并回滚已拷文件、原子写失败回滚迁移（pendingCommit 日志成功才清理）、refresh 失败转 warning（持久化已成功不谎报）；#205 用户记忆迁移 mkdir 语义保留。
//   ③Z3 /config 路由字段级 400 all-or-nothing（error+fields 带字段名；#117/S1 路径闸语义由 validateSettingsPaths 接管且更强；injectExcludeSources 校验通过后仍 trim+去空）。
//   ④Z4 迁移过滤精确化：copyDir 逐文件 COPYFILE_EXCL + retained 回执；只滤普通文件 .lock/.lock.acquire/.tmp[-.N] 数字链（.tmp. 持久名与 .lock 目录不误伤）；user 级 level-0 白名单 MEMORY/CALENDAR/PENDING-USER-MEMORY.md + summaries/greetings 子目录；migrateSettingsTree 首扫+复扫按 entry types。
//   ⑤Z5 /note 迁移协调（迁移中 409 settings-migration-active + _settingsNoteFlights drain + per-notesPath 串行队列 _noteRouteQueues）+ 白板迁移屏障（ensurePlanBoardPre/ensurePlanBoardForAgentPre/writePlanSnapshot 的 migration-active/root-changed 门 + _settingsPlanFlights drain + memory_note 工具 plan 分支 projectDir 复验）+ /semantic-emit 损坏配置原样保留 + 原子写失败显式 500。
//   ⑥Z6 writePlanSnapshot 挂 _settingsPlanFlights，#164 CAS（expectedRevision + latest!==existing 冲突判据）原样保留不回退。
// ★2026-10-05 上下文节省修复（调查 3 · 注入节奏未生效）：基线按最终字节重钉。守卫语义不变：仍锁「index.js 一经改动即被本锁抓住」。
//   R80 = R79 + 2026-10-05 分级注入收口（renderMemoryDynamic 的 4 个返回路径共用一份「本轮是否获授完整版」判据）：
//   ①旧实现的两个下游兜底返回点恒给 snap（完整版）：日志指纹未变时整段节流被跳过 ⇒ 直接落到函数末尾返回全文，
//     即「每轮都灌 4000+ 字完整版」。诊断日志里「精简版 3545 / 完整版 35」是假账——那条 diag 打在真实返回之前，
//     且 fullEverySlims 门槛命中 0 次（_slimCount 只在极少走的节流分支里自增）。
//   ②新增函数级 tieredFullGranted（获授标志）与 countTieredSlim()（精简计数助手，两个返回路径共用）。
//   ③降级条件（R80 当时）= gap>0 && snap && tieredNewTurn && !tieredFullGranted && slimText —— 只有「新 turn 且未获授」才给精简版；
//     同 turn 内的后续注入保持完整版（文本逐字节相同，宿主 project() 去重，不额外投递；降级会破坏 context-observer 的 prompt 不变契约）。
//   ④首次注入（st._snapFp===undefined）与 gap=0 / snapshotTieredInject=false 三条既有语义原样保留，均给完整版。
//   ⑤收口修正（同日复核）：降级条件曾收窄为「新 turn 且未获授」—— 该收窄已被 R81 推翻（见下），此处保留历史记录。
//     破坏 context-observer 的 prompt 逐字节不变契约；同时恢复两个下游分支的完整版语义：
//     首次注入、内容已变且间距已满足、暂缓放行三个分支均给完整版（它们的语义本就是「该给的时候给足」），
//     仅「新 turn 且未获授」时才降级为精简版。
//   ★R81 = R80 + 2026-10-05 二次修复（第一轮修复无效，真根因在指纹正则）：
//   ①真根因：日志段指纹前瞻 (?=\n\[|...) 里的「换行+左方括号」会命中日志**正文**中以 [YYYY-MM-DD] 开头的行
//     ⇒ 惰性 [\s\S]*? 立刻收尾。实测匹配结果就是 [最近 1 天工作日志(尾部)] 共 **16 字符**，
//     而该段真实长约 **769 字符**（覆盖仅 2%）⇒ 标题行是常量 ⇒ logFp 恒等 ⇒ 不等判据永假
//     ⇒ 节流整段被跳过 ⇒ 每轮都落到函数尾返回完整版。修法：前瞻加 (?!\d{4}-) 排除日期行，
//     并把该逻辑收敛为单一助手 snapshotLogFpPre（原两处各自内联，改了一处会留半修）。
//   ②第二层：尾部守卫原要求 tieredNewTurn（仅新 turn 首次降级），于是同 turn 内每个 step 都返回完整版。
//     实测基线（本会话真实投递 131 次）：完整版 118 / 精简版 13，累计投递 2,431,806 字节。
//     现改为「本轮未获授完整版即降级」；唯一例外是快照与上次注入逐字节相同（返回全文交宿主 project() 去重）。
//     修复后同一回放：完整版 18 / 精简版 114，累计 370,857 字节 ⇒ **降 85%**。
//   ③同一步内重复调用的**逐字节一致性**（context-observer / m53 契约）：尾部例外分支条件是"快照与此前已注入的那份相同"，
//     与是否新 turn 无关。写成「新 turn 且快照相同」会让同一步第二次调用返回精简版 ⇒ prompt 在同一步内变化 ⇒ 两套件红。
//   ⑤计量盲区一并修掉：原 diag 打在**所有 return 之前**，「日志显示精简版」≠ 真返回精简版。现改为在每个真实返回点就近打点（共 7 处）。
//   ④判据纪律：上一轮用**合成夹具**验证，日志正文是普通行 ⇒ 漏掉真根因（假绿）。
//     本轮改为「含日期行的真实结构夹具」，并对旧正则做**变异反向验证**（旧正则下 T1-d/T4/T4-b 三红，还原复绿）。
// ★2026-10-06 批次 V2-1 重钉（R82 → R83）：lib/index.js 有意演进 —— 路径安全统一修（AUDIT §3.0 铁律 2 / §3.4，五项同根）：
//   ①**落 lib/file-boundary.js 为路径边界判据的单一来源**（canonPath / pathKey / withinRoot / fileWithinRoots，
//     判据=物理归一 + path.relative 四联；后三者逐字承接 PR#230 的 fileWithinRoots 语义，含 allowMissing 与悬空链接拒）；
//   ②_canonPath / _pathKey 由「自带函数体」改为**委托**该模块（消除全仓最后一份重复 realpath 判据），调用点与行为逐字不变；
//   ③#228：isUnderMemoryTree 由纯词法 resolve+startsWith 改双侧物理归一，并新增 memoryTreePathOf 返回**被校验过的物理路径**——
//     /file 路由改为「判定与读取同一物理路径」（原先「校验词法路径、按原路径读盘」⇒ 树内 junction 越界读 200）；
//     handoffPanelData.fileQ 与 skinAbsPathOfPre 两个同族面一并接线；
//   ④#236：m4-corpus.canonicalScopeGuard 的 real.startsWith(declaredRoot) 改组件级 withinRoot（相邻同前缀目录不再漏检）；
//   ⑤#233：settings-safety.validateSettingsPaths 删去 realpath 之前的未归一词法 inside 闸，位置判定全部走 canonicalDirectory（与 migrateSettingsTree 同函数）；
//   ⑥#222：_saveConfigChecked 的迁移判据由展开后**字符串**比较改物理同根（rootChanged 单一判据，两处使用），物理同根跳过迁移照常原子写；
//   ⑦#229：皮肤名正则首字符限 [A-Za-z0-9_] 且显式拒纯点，另加**两处**落点物理归属校验（请求级 + 每文件写盘前）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
// ★2026-10-06 批次 C-1 重钉（R81 → R82）：lib/index.js 有意演进 —— C-1b（PR#237 后端拆取，AUDIT §3.6）：
//   ①_canonPath 由「realpath(自身) → realpath(父目录)+basename → resolve」改为**循环向上找最近存在祖先 + 完整缺失后缀**
//     （DeepCode 自定义多层新目录在 mkdir 前也必须保持同一物理路径；旧实现只回拼一层 basename）；
//   ②新增 _pathKey（= _canonPath + win32 小写化），把原先 5 处各写一份的「去尾斜杠 + toLowerCase」判据收敛为单一 helper
//     （_verifyWorkbench 登记比较 / _pruneStaleWorkbenchWorkspaces / 第①项 cwd 比较 / resolveWorkspaceIdForSession / 补登记查重）；
//   ③_workbenchCwd 的 rel 越界判据由**前缀匹配**改为**组件级**（rel === '..' 或 '..' + path.sep 开头），
//     消除「同级的 `..foo` 目录被误判越界」；同批 C-1a 另接 python-setup verifyArtifact（不改本文件）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
// ★2026-10-06 批次 B-1 重钉（R80 → R81）：lib/index.js 有意演进 —— 落地 #218 跨进程配置事务
// ★2026-10-06 批次 B-1 重钉（R80 → R81）：lib/index.js 有意演进 —— 落地 #218 跨进程配置事务
//   （新增 lib/config-lock.js；loadConfigSync/loadConfig/saveConfig 三入口进锁 + _configReadOnly 抑制
//   启动期两处裸写 + ★容量迁移两处写点纳入同一事务并锁内新鲜读合并 + loadConfigSync 拆为薄壳/_loadConfigSyncLocked）
//   与 #225（compactAnchoredLayer 快照 CAS + 冲突重读重算重试 + 归档改走 store 串行队列）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
// ★2026-10-06 批次 A-1 重钉（R79 → R80）：lib/index.js 有意演进 —— A-1a/A-1b（hub-io save 失败可见化 + procedure-store 六处落盘结果传播）、A-1c（rollbackBoth 四修）、A-1d（team-attribution 解包按 ok 门控）、A-1e（#234 导出适用项目改用调用会话项目）、A-1f（defineTool items 透传 + armAutoContinue 子代理守卫）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
// ★2026-10-06 批次 INJ-1 重钉（R83 → R84）：lib/index.js 有意演进 —— 注入分级三修（DESIGN-20261006-INJECTION-ASYMMETRY-FIX §B.4）：
//   ①S1：`renderMemoryDynamic` 的「本面与此前已注入的那份逐字节相同」分支**不再作为返回完整版的判据**（该判据假设
//     「本面不变 ⇒ 宿主 project() 会抑制本次投递」，而宿主去重粒度是**全部 context 面拼接后的整串**，唤回面一变即失效）；
//     该分支改为与其它未获授路径一致：先计一次精简投递再返回精简版，「本面未变」事实仅保留用于 diag 留痕。
//   ②S2：`DEFAULT_CONFIG.fullEverySlims` 3 → 10；计数口径由「`_slimStep` 每满 `slimEveryRounds` 步折算一次」改为
//     **每次实际返回精简版即 +1**（`_slimCount` = 精简版投递次数；`_slimStep` 降级为纯诊断计数，不参与门控）。
//   ③S3：该 `text()` 回调所有 return 路径收口 —— 返完整版的分支一律不计数，返精简版的分支一律计数；
//     末尾兜底新增「未获授且本可给精简版 ⇒ 给精简版」护栏，杜绝退回「每轮灌全文」。
//   判据守恒：路由数 71 不变、依赖面 {} 不变。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
// ★2026-10-06 批次 INJ-2 重钉（R84 → R85）：lib/index.js 有意演进 —— 完整版门槛出厂默认的**一次性迁移**
//   （本批新增，与 2026-09-18 的容量默认迁移同型同根因）：
//   ①常量区三联：`DEFAULT_FULL_EVERY_SLIMS = 10`（唯一真源）/ `DEFAULT_FULL_EVERY_SLIMS_PREV = 3`（迁移判据）
//     / `FULL_EVERY_SLIM_DEFAULTS_VERSION = 1`（只升一次的档位守门）；`DEFAULT_CONFIG.fullEverySlims`
//     改引常量，并新增同风格的版本号键 `fullEverySlimsDefaultsVersion`。
//   ②新增方法 `upgradeFullEverySlimsDefaultPre(rawCfg)`：仅在配置里**恰好**还是上一版默认(3)时才抬到 10
//     （用户自设值如 5/20 一律不动），异常一律吞掉（fail-soft）。
//   ③接线：`_loadConfigSyncLocked` 与 `_loadConfigLocked` **两条加载路径**都把该迁移并入既有 bumped 数组，
//     并**同样传磁盘原文 `parsed`** —— 合并结果里版本号恒等于当前值，拿它当守卫会结构性恒真。
//   回归守卫 = 新增套件 smoke-test-inj2-full-every-slims-migrate（13 条，含正/负/陷阱回归/幂等/fail-soft 与真磁盘副作用）。
//   判据守恒：路由数 71 不变、依赖面 {} 不变、既有 capacityDefaultsVersion 键与两条容量迁移调用点均未动。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
// ★2026-10-08 批次 A1 重钉（R85 → R86）：lib/index.js **有意演进** —— A1 三项修复：
//   ①#248 C01：applyNoteStatusPre 的快照 digest 入 CAS（writeFull 传 expectedDigest），
//     compactLegacyLayer 改读磁盘快照 + 回写带 CAS、冲突转结构化拒绝（conflict-retry-exhausted）；
//   ②#249 C02：新增 lib/memory-mutation-transaction.js，生产写通道统一 admission
//     （迁移窗口内新写 409 SETTINGS_MIGRATION_ACTIVE；已受理的写照常完成由既有 drain 拷入新根）；
//   ③#251 RL-01：apply 的资源所有权前移（disposeSurfaces 幂等 + sources effect 提前登记 + 异常回滚），
//     hub feed/boot 计时器改挂 surfaces disposer 栈，dispose 后不再有迟到心跳写盘。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 4C9E0A6B2C750A84 由**本套件自身的剥离表达式**复算得出。）
// ★2026-10-08 批次 L-A 重钉（R86 → R87）：lib/index.js **有意演进** —— L-A 车道六项 + 一处跨车道接线：
//   ①#253 RL-03：SessionRuntimeStore.dispose/disposeAll 收口 Context Host per-runtime 态
//     （`contextHost.disposeRuntime` 此前**全仓零调用方** ⇒ pathsByKey 陈旧快照 + sink 侧会话态不回收），
//     并在 apply 的 host 装配段把 `runtimes._contextHost` 与既有两处**成对回填**；
//   ②#257 SEC-01：敏感段策略收敛为 lib/injection-policy.js 单一来源（同文件内联版删除），
//     Tier-0 常驻目录的来源正文与命中投影**双双过过滤**（旧实现两处都绕开 ⇒ 密钥进 prompt）；
//   ③#258 SEC-02：新增 lib/team-policy.js 并接线（配置写门 / 白板 / 日历 / 四个写盘原语 / 发送出口），
//     `_assertTeamActionPre` 调用点 0 → 9；HTTP 侧补 statusCode 映射（403 而非 500）；
//   ④#260 OBS-01：轮转检查移入写队列、每次按「已落字节+本行」判定 + 单行 8192B 上限
//     （旧实现首次轮转成功即永久跳过）；
//   ⑤#264 OCR-02：python-setup 加 isLive 准入（exclusive 包装 + uninstall），index.js 注入 `!engine._disposed`；
//   ⑥#269：健康探测挂 child/stdin/stdout/stderr 四处 error 监听、轮询首查即结束并回填 error 码，
//     新增 `_healthProbeSpawn` 接缝（**默认实参即产线 cpSpawn**，无「测试模式」分支）；
//   ⑦跨车道接线（L-B #250）：`rehydrateProcedureScopes` 改调 `io.load({ pendingSnapshot, authoritativeIds })`，
//     删掉本文件内手写的「磁盘∪内存」并集（同一语义两份实现）。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（均为**代数性**改动，未新增/删除路由）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 694C206E798AAE14 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 R2 重钉（R88 → R89）：lib/index.js **有意演进** —— C 类 #254 MAINT-01（用户裁定方案 B'「缩进续行」）：
//   ①parseCalendar 增加**缩进续行**识别（多行备注不再在解析阶段丢行）；②renderCalendar 对含 \n 的 note 按缩进续行输出；
//   ③孪生路径 lib/migrate-pack.js 的 calendarMergePre 同步（同一条缺陷的第二个出口：旧实现把 note 拼回单行）。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 1BBD701335E01BCA 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写；
//     同口径复算 HEAD(5245e4a 侧) = 70C221D02149DF15 ⇒ 旧锁当时自洽，本次属有意演进。）
// ★2026-10-08 R3 重钉（R89 → R90）：lib/index.js **有意演进** —— P1 #281 孤立代理（会话级不可自救）：
//   truncateHead / truncateLinesBounded / truncateTail 此前按 **UTF-16 code unit** 切串，切点落在代理对
//   中间时产出**孤立代理**（实测 truncateHead('abc'+U+1F4D6+'def', 4) ⇒ 末位 code unit = U+D83D）⇒ 随注入
//   快照进 prompt ⇒ API 400 INVALID_REQUEST ⇒ 该会话每轮都失败且无法自救（注入每轮发生，新开会话复发）。
//   现三处切点仅在「恰落在对中间」时挪动 1 位（head 左移 / tail 右移），其余情形输出**逐字节不变**
//   （由专项套件 tests/smoke/smoke-test-issue281-surrogate-truncate.mjs 断言全等，含负路径变异必红）。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 3EAC76EE1B072D25 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写；
//     专项套件以自身表达式独立复算同值，两处口径一致。）
// ★2026-10-08 L-A2 重钉（R91 → R92）：lib/index.js **有意演进** —— #259 SEC-03 迁移导出的物理边界：
//   `migrateExport` 打包时**跟随 symlink**，把记忆根之外的文件内容打进导出包（实测复现：
//   根内 `outside.md` → 根外机密，旧实现下 `pack.files` 出现 `outside.md` 且带根外正文）。
//   修法：打包边界改用 lib/file-boundary.js 的 `fileWithinRoots`（组件级物理边界，**本仓判据单一来源**），
//   并**读被校验过的物理路径**；目录侧 `allowMissing:false`、文件侧 `strict:true`，越界条目拒绝并计入 `skipped`
//   （不静默丢）。用户级 `CALENDAR.md` 同样收在用户根的物理边界内。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 2757E6FC00782277 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 L-E 重钉（R92 → R93）：lib/index.js **有意演进** —— #261（OBS-02）定时固化/维护的失败可观测性：
//   旧实现「**开始就写当日 Done 标记** + `catch(() => {})` 空吞」⇒ 一次失败即占住当日名额：
//   用户既看不到失败（无诊断回执），也没有任何补救机会（当日 tick 恒被 Done 挡住；tickTime 每 15s 一次）。
//   修法：改为「**成功才写 Done**」，新增模块级有界重试台账（上限 3 次、最小间隔 60s），
//   失败写类型化诊断回执（只留 `type=`/`code=`，不放 message/stack/路径），并新增只读投影
//   `debugInfo().associativeMemory.schedule`（计数/时间戳/安全错误码，最小投影纪律）。
//   ★间隔为何必需：触发窗口 `hhmm === 计划时刻` **只有 1 分钟宽**；若只限次数不限间隔，
//     3 次额度会在 ~45s 内烧光（tick 15s）⇒ 一次瞬时故障丢掉整天。故重试跨出该分钟继续，并强制 ≥60s。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅调度段与投影追加）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   ★同日 L-E 追加（R93 内二次重钉，非新 R）：R93 首落后又并入 **autoSummary 第三实例**
//     （同型调度根因：标记先写 + 被调方空 `catch` ⇒ 失败无回执、当日不再跑；且相比固化/维护
//     **零人工工具入口**，故更彻底），投影相应扩出 `schedule.autoSummary` ⇒ 锁值按最终字节更新。
//   （重钉值 6BAF2F63C7517E17 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写；
//     另以独立探针同表达式复算同值，两处口径一致。）
// ★2026-10-08 L-A3 重钉（R93 → R94）：lib/index.js **有意演进** —— 批 A-1 后端接续判据两条：
//   ①#285（前后端资格判据不同源）：硬信号可 arm，但前端确认卡按普通比例门过滤 ⇒ 已 armed 却无入口。
//     本道只做**后端协议透出**：`st.armed` 补 `hard` / `hardReason` / `hardAt`（原因取自既有信号
//     `state.waterLevelHardTrigger`，并**同时落到 runtime 快照** `rt.waterLevelHardTrigger` —— 因为 arm 的
//     两条调用路径都从 runtime 读整份快照，而 state 是全局单值、跨会话可能被覆盖），
//     `autoContinueState` 的 armed 投影一并带出。非硬信号路径 `hard=false` ⇒ 前端仍走原比例门（行为不变）。
//   ②#286（忙闲判据用跨会话 30s 全局活动窗）：`awaitIdle` 原读 `_globalLastActiveAt`（任意会话活动即刷新）
//     ⇒ 静默 35s 的长工具被误判空闲、源回合被 cancel；且**其它会话的活动反而挡住本会话**。
//     现改读宿主**按会话**权威状态 `ctx.agents.get(sid).status`（`AgentStatus = 'idle' | 'running'`，
//     见 @deepseek-ai/dsh-agent runtime-types.d.ts:90/147；与 restoreLastAgent 同一 `_agentSvc` 调用形态），
//     取不到/非已知值 ⇒ unknown ⇒ **继续等待**（保守侧），保留 5 次×20s 有界封顶。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 2070A07D0424D4B4 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 L-A4 重钉（R94 → R95）：lib/index.js **有意演进** —— 批 B #291 转写包文件名冲突：
//   旧命名 `prev-session-` + `sid.slice(0,8)` + 秒级 HHMMSS + `.md` ⇒ 同工作区、同秒、前 8 字符相同的
//   两个来源落到**同一路径**，后写**静默覆盖**前一份；先返回的 transcriptPath 仍指向该路径 ⇒
//   新会话按第 3 层读到时读到的是**别的来源**的任务。
//   收口：① 身份改 `sha256(sid)` 前 16 位 hex（64 bit，生日界远超实机会话量级，且不暴露原始 id）；
//   ② 并入 `contSeq`（同源多次生成可区分 —— 为此把 `allocContSeq` 提前到 outPath 计算**之前**）；
//   ③ stamp 由秒级 HHMMSS 改为 `replace(/[-:.TZ]/g,'')`（含日期 + 毫秒）；
//   ④ 写入改 `{ encoding:'utf8', flag:'wx' }`（已存在即拒绝而非覆盖），EEXIST 明确 diag 不静默。
//   命名三段均为 [\w-] ⇒ 仍匹配既有 lister 正则 `/^prev-session-[\w-]+\.md$/`（:4266），无需改正则。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 2B0EBDD4B0B79166 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 L-A5 重钉（R95 → R96）：lib/index.js **有意演进** —— #302 长用户请求跨接续保全：
//   缺陷：单条用户消息 > PER_MSG(2000) 被 slimTranscriptPre 截断，且第 2 层近期线程用的是**同一份已截断**的
//   msgs（`m.text.slice(0,700)`）⇒ 目标位于 2,000 之后的请求在**所有层**都拿不到，却报告接续成功。
//   收口（按已批准契约 docs/internal/DESIGN-20261008-CONTINUE-USER-REQUEST-PRESERVATION.md）：
//   ① 新增 handoffDir/prev-req-<sha256(sid)16hex>-<stamp17>-s<contSeq>.md（与 #291 转写**同族**：
//      复用同一次已预留 contSeq、同一份 stamp、同一 sha256 身份段）；**不用** prev-session- 前缀
//      ⇒ 不落进 /^prev-session-[\w-]+\.md$/，不挤占 8 篇转写配额、不污染账本/白板血缘；
//   ② **仅当**存在 role==='user' && text.length > PER_MSG 的消息才写（短请求零影响、carry 逐字节不变）；
//   ③ 写入 `{flag:'wx'}` 拒绝覆盖；上限 512 KB（保留最新、从旧到新省略并如实标注条数与字符数）；
//   ④ **写失败必须中止本次接续**：与转写写失败同一套 catch 语义（同一份 rollback + 高水位不回退），
//      并用既有 `stateError()` 工厂（lib/continuation-state.js:13）标记 statePersistence 以穿透两处 fail-soft catch。
//      顺序安全性：hostAutoContinue 先 `await buildContinueCarry`(:5396)、后才 `sc.cancel`(:5415)。
//   ⑤ 读取路径入**永不截断**的 navParts（assembleCarryPre 契约），紧跟转写路径一行。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 DE327ACEBA2D8C58 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 L-A6 重钉（R96 → R97）：lib/index.js **有意演进** —— 批 D #290 模型继承失败静默降级：
//   旧实现 `try { await sc.selectModel(...) } catch (eM) { diag(...) }` 只 diag（异常被吞），
//   且 `st.lastOk.model` / 返回体**无条件复制请求值** d.model ⇒ 实测「delivered=宿主默认，reported=源模型」、
//   error 空、completed=true（用户以为模型沿用了，实际没有，且无任何可观测迹象）。
//   用户裁定（2026-10-08）：**允许降级，但必须如实标注**（依据：停旧回合 sc.cancel :5415 先于模型继承
//   :5492 ⇒「继承失败即拒绝投递」会把用户晾在「旧回合已停、新会话未投递」的半路状态）。
//   收口：① 失败留痕 modelDegraded/modelDegradeReason（取 code 优先）；② 回执改报**已确认的实际模型**
//      （复用既有范式 agentForSessionId → sessionEventsOf → findSessionModelPre 真读回会话日志），
//      读不回来 ⇒ model:'' + modelConfirmed:false（**不用请求值冒充**）；③ 保留 modelRequested 供前端说明原请求。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 3129DD367094B658 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 L-A9 重钉（R98 → R99）：lib/index.js **有意演进** —— 「如实标注」全覆盖（补批 D 可见性缺口）：
//   缺口：批 D 只在 `selectModel` **抛错**时留痕；而条件是「三与」`d.provider && d.model && typeof sc.selectModel`，
//   不成立时整段被跳过 ⇒ `modelDegraded` 不设、`modelRequested` 空串 ⇒ 前端两条标注分支都不触发 ⇒
//   用户看到「✓ 已自动接续」却不知道模型没沿用（L-A8 负路径实测挖出）。
//   收口：把「继承**未能进行**」也按降级如实标注，原因码分开 —— `source-model-unknown`（源会话无模型信息，
//     属合法情形，只标注不拒绝）/ `selectModel-unavailable`（宿主老版本无 selectModel，论证：对用户的客观
//     结果同样是跑在宿主默认模型上，故**也算降级**）；返回体补 `modelRequested`（批 D 只放进了 lastOk）。
//   ★纯补可见性：不触碰任何判定/开关/流程（是否调用 selectModel、是否建会话、是否投递全部原样）。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由，仅函数体语义修正）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 3B746E839FC79413 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-10-08 #304/#305 重钉（R93 → R94）：lib/index.js **有意演进**（并发一致性家族修复）：
//   · #304：maintain 的「读源 → 双摘要校验 → 删除」整段进入**跨进程物理路径文档锁**
//     （新增 _withDocumentLockPre 助手；与 MemoryDocumentStore 的写事务锁同名同路径 `file + '.lock'` ⇒ 追加插不进该窗口）；
//   · #305：新增 mutation flight 的登记/有界 drain（迁移前等待**普通写通道**落盘），
//     并在提交边界复核持久配置根未变（变了 ⇒ 409 SETTINGS_ROOT_CHANGED，不再静默成功落旧根）。
//   判据守恒：路由数不变、依赖面不变（未新增/删除路由）；E3 仍锁「归一化 LF 后 sha256 前 16 位大写」这一基线常量，
//   仅按**本套件自身表达式**复算后的新字节值重钉（2026-10-01 裁定：判据随有意演进上移，不回滚成果）。
//   （重钉值 93178A3940DE9796 由本文件第 23 行 IX 的 sha256 前 16 位大写复算得出；IX 实测 966,870 字符。）
// ★2026-10-12 判据重钉（#335 第二批，判据过期非缺陷）：本轮又**有意改动 lib/index.js 三处** ——
//   ① procedure-store.js 新增 update() 原语（仅内容字段可改，身份/生命周期字段拒绝）；
//   ② 宿主 memory_procedure 工具接 action=update（enum + procedureId 参数 + update 分支 + 两个 id 解析助手）；
//   ③ 尾部铭文（snapshotInscription）补 action=update/activate 提示（服务端/客户端镜像逐字一致）。
//   判据意图不变（宿主哈希不得无痕漂移），以本套件自身剥离表达式复算后重钉
//   FE0DB6F7A53DD185 → **6D2FF5503FD177DA**（982318 字符）。
// ★2026-10-12 判据重钉（#335，判据过期非缺陷）：本批有意改动 lib/index.js 一处 ——
//   DEFAULT_CONFIG 新增两键（settingsEntryInDsSettings / settingsEntryInPluginsPage，均默认 true），
//   供「设置入口是否暴露在 DSH 设置页 / 插件页」开关使用（用户裁定「都放 + 可关」）。
//   写入侧自动放行（POST /config 白名单 = Object.keys(DEFAULT_CONFIG)），故无路由/依赖面变化（E4 路由数 71 不变）。
//   判据意图不变（宿主哈希不得无痕漂移），按 2026-10-01 裁定以本套件自身剥离表达式复算后重钉
//   EB27EB035A20E385 → **FE0DB6F7A53DD185**（977,082 字符）。
// ★2026-10-10 判据重钉（#330，判据过期非缺陷）：本批有意改动 lib/index.js 四处 ——
//   ① resolveAgent 错误码带出（`resolveError`）；② 同意门覆盖 host-conflict（writer-held）；
//   ③ workbench.json 写入宿主身份；④ 心跳改记全部实例。判据意图不变，按 2026-10-01 裁定以
//   **本套件自身表达式**复算后重钉 93178A3940DE9796 → 47701D38BD436B02 → **DF95A88C2D6F749C**。
// ★2026-10-09 判据重钉（round-2，判据过期非缺陷）：本批有意改动 lib/index.js 两处 ——
//   · #319 归档发布段接入 `_withDocumentLockPre`（多一层缩进 + 注释）；
//   · #320 迁移 drain 未收敛改 fail-closed（抛 SETTINGS_MIGRATION_PENDING_WRITES，不再只记 diag）。
//   二者都是「宿主有意演进」，E3 的**判据意图不变**（宿主哈希不得无痕漂移），按本仓 2026-10-01 裁定
//   「判据过期改判据、不回滚成果」重钉常量。重钉值由**本套件自身的剥离表达式**（第 23 行 IX 的
//   `replace(/\\r\\n/g,'\\n')` 后 sha256 前 16 位大写）复算得出，未手工拼装。
// 2026-10-14 R110: 吸收 PR#420 落盘后，宿主 lib/index.js **有意演进** —— 逐块移植社区修复进开发树；
//   并在其中补一个真实缺陷（createOnly 命中已存在文件时什么都不写，却清空 engine._jsConfigurationError ⇒
//   凭空抹掉真实配置错误；现改为未写时返回 __unchangedByCreateOnly、调用点据此才清），
//   同时把 ok 诊断行恢复为含 created=/emit=/policy=（对齐 #421 报障者引用的证据口径）。
//   判据意图不变（宿主哈希不得无痕漂移），按本仓 2026-10-01 裁定以**本套件自身表达式**复算后重钉：
//   DE3AFB3747F0F1BC → 3C375E3D8D9E34BD（1,019,370 字符，IX = lib/index.js 归一化 LF）。
// 2026-10-14 R109: reviewed scoped host fixes for #359-#419; full source-byte lock retained.
// PR420: reviewed calendar identity, recall selector/source projection and bounded interpreter preparation.
// 2026-10-15: four settings fixes change live store wiring and effective embedding configuration; retain the exact source lock.
// 2026-10-17 R111: A01–A24 修复批（23 条 issue / 11 批 / 前后端同批）。lib/index.js **有意演进** ——
//   新增的接线全在「既有函数体内补判据或补回执」，无新路由（E4 路由数守恒仍 = 73）：
//   #425 迁移导入祖先物理归属（copyDir 第3参 + 写入链两验 + userFiles 边界）、#431/#432 Tier-0 目录双闸、
//   #433 注入段字符记账、#434 白板卡 id 唯一性落盘闸、#435 repair 后语料缓存失效钩子、#437 vectors 就绪判定、
//   #440 蒸馏成功分支容量门、#441 reset 落盘失败 500、#442 外部源代次+消费面过滤（含 listAllPre）、
//   #423 团队 GET 读权、#426 activate 批准不变量与 hub 回执、#424 弃用后 SKILL.md 退休、
//   #422 Python 健康缓存过期发布。判据意图不变（宿主哈希不得无痕漂移），按 2026-10-01 裁定以
//   **本套件自身表达式**（第 23 行 IX 的 sha256 前 16 位大写）复算后重钉：
//   5CADFA670222D5F0 → DB20F1C83B625138（1,042,402 字符；改前 1,019,404 ⇒ 净 +22,998）。
//   ★2026-10-18 R114 重钉（DB20F1C83B625138 → 4BFB80682552BBB1，**等长**替换，文件仍 1,064,352 字符）：
//   本批为用户报「所有上下文注入都没用了」的归因修复，lib/index.js 改动共 3 处：
//     ① 节流分支 `return engine.renderReflectionRequest()`（空串）→ `return slimText + ...`：
//        三处，消除「节流帧整面为空 ⇒ 被宿主 .filter(text.length>0) 丢弃 ⇒ 零注入」。
//        顺序为等长改写（原 3 处 return 各有对应新 return，注释净增被等长替换抵消）。
//     ② 语义：节流仍生效（不调 markSlimEmitPre/countTieredSlim）⇒ fullEverySlims 口径不变。
//   判据意图不变（宿主 index.js 不得无痕漂移），本批属**有意演进**，按 2026-10-01 裁定
//   以本套件自身表达式复算重钉。取证：node --check OK / INDEX-IMPORT-OK / exports 38 守恒。
//   ★2026-10-18 R125 重钉（AA7F4B3C5E6ECDEA → ED4E086654ED922F）：修「真人说话但注入被覆盖」——
//     同 step 保真判据由「快照逐字节相等」改为「本 step 已授予过即保真」。
//     根因：宿主同一模型请求内多次调用 text() 且只投影最后一次；两次之间快照常微变
//     ⇒ 旧判据失配 ⇒ 落到节流分支返回精简版 ⇒ 覆盖掉刚授予的完整版。
//     生产实测 09:14:28 先「完整版（human:11636）」、0.1s 后「精简版被节流」；
//     会话转录核对：连续 6 条真人消息之前零注入。
//     判据意图不变，按本仓 2026-10-01 裁定复算重钉。
//   ★2026-10-18 R123 同批再重钉（CC76A49BE9CEDC1D → AA7F4B3C5E6ECDEA，净 +409 字符）：
//   修**日志描述**缺陷（不影响任何门控）：完整版授予分支里 `_lastFullStepSeq = stepSeqNow` 先于
//   diag 执行，而 diag 又从该字段读回算差值 ⇒ 恒减出 0。实测生产日志全是
//   「距上次完整版 0 个模型请求 / 门槛 10」，即使真实间隔是 10 轮 —— 直接误导排障（本轮排查踩过）。
//   修法：覆写前先算 _gapSinceFull，diag 改读它。真执行验证：现输出 1 / 10 / 10（间隔真实）。
//   判据意图不变，按本仓 2026-10-01 裁定复算重钉。
//   ★2026-10-18 R122 重钉（08D649F6FD37BF78 → CC76A49BE9CEDC1D，文件 1,065,520 → 1,058,802 字符，净 −6,718）：
//   用户报「上下文注入功能失效」，取证后**根因在宿主 0.2.1 API 换代**：
//     决策段两处 step 键解析写成 `Array.isArray(a.session.events) ? a.session.events : null`，
//     而宿主 0.2.1 的 Session 已无 `.events` 成员（只有 `snapshotEvents()`）⇒ evs 恒 null
//     ⇒ 取不到 step 号 ⇒ stepKeyTop 恒空串 ⇒ `_stepSeq` 永不推进（实测 undefined）
//     ⇒ 完整版间隔判定退化，节奏失控。
//   修法：两处读者改为「`.events` 优先，其次 `snapshotEvents()`」，与模块级 sessionEventsOf 同口径。
//   验收（真执行生产代码段，非静态断言）：修复前 _stepSeq=undefined、25 个模型请求全给完整版；
//     修复后 _stepSeq=25、完整版精确落在第 1/11/21 个（间隔恰 10）。变异验证：还原旧代码 ⇒ 必红。
//   判据意图不变（宿主 index.js 不得无痕漂移），属**有意演进**，按本仓 2026-10-01 裁定复算重钉。
//   ★归因：HEAD 版本用本套件自身表达式复算 = 08D649F6FD37BF78（与旧锁逐字节相等），
//     证明本次漂移 100% 来自本批修改，无历史漂移混入。
//   配套：lib/client.js 同批改文案 ⇒ iter5-skin / settings-archive-interval 两锁同步重钉。
//   ★2026-10-18 R116 重钉（4BFB80682552BBB1 → 08D649F6FD37BF78，文件 1,064,352 → 1,065,520 字符，净 +1,168）：
//   修「人说话不给完整版」—— 未授予时不得登记授予去重键。改动点：
//     · index.js 16939-16950：`if (firstOfTurn) _humanFullKey = turnKey`（原 16934）
//       改为 `if (firstOfTurn) _tieredSeenTurnKey = turnKey`，并附完整归因注释块。
//     根因：宿主固定序 turn/start → step/start(首帧渲染) → user/message ⇒ 首帧 isHuman=false
//       不授予（正确），但旧代码仍写 _humanFullKey ⇒ 真人消息落地时 _upgradeFromFallback=true
//       ⇒ firstOfTurn=false ⇒ 授予被吞。实测复现：帧1=FULL 帧2=SLIM(被吞) 帧3=SLIM。
//   判据意图不变（宿主 index.js 不得无痕漂移），属**有意演进**，按 2026-10-01 裁定复算重钉。
//   配套：smoke-test-inj3-same-turn-dedup T1 期望 FSS → FFS（同批，含归因）。
// ★2026-10-19 重钉（D9362D96… → 2EE473FB…）：本轮在 lib/index.js 的 memory_procedure 工具内新增
//   技能库**机械查重闸门**（proceduresNormalizePre / proceduresFindDuplicatePre / legitMergePre 放行判定 +
//   拒绝回执文案），属**行为代码新增**（非文案漂移）；判据意图不变（宿主 index.js 不得无痕漂移）。
//   ★归因（实测复算）：改前 HEAD 4a2ffd8 的 lib/index.js 按本套件自身归一（CRLF→LF）复算 = D9362D96…（与旧锁逐字节相等）；
//   本轮改后复算 = 2EE473FB… ⇒ 漂移全部来自本批新代码，无历史内容混入。
// ★2026-10-19 R124 重钉（CACF2298F6B24C75 → 2CB9C82142ACB217）：issue #451 代理压缩适配批，属**行为代码新增**——
//   ① lib/index.js 新增配置键 waterLevelProxyCompat（DEFAULT_CONFIG 155→156，白名单=Object.keys 自动放行）；
//   ② checkWaterLevel 的 tokenMeter 分支新增四闸兜底（探测代理插件 → 用 provider 真实 usage 换分子）；
//   ③ 新增 `_proxyCompatProbeNow` / `_proxyCompatView` 两个方法与 debugInfo 的 proxyCompaction 投影；
//   ④ state 暴露 waterLevelProxyCompat*，water record 加 meterViaProxy/estimatedTokens/realUsageTokens，
//      并**在 handoff-state 的两条投影里都透出**（重启后实测发现的半修：只写记录、两条投影都不读 ⇒ 面板看不到）；
//   ★归因（实测复算）：本批开工基线 HEAD 865a1af 的 lib/index.js 按本套件自身归一（CRLF→LF）= 1,099,940 字符 / CACF2298F6B24C75（与旧锁逐字节相等）；
//   本批改后 = 1,106,459 字符 / 55A407E3CFD09ED5（含上述投影补线 + debugInfo fail-soft）⇒ 漂移全部来自本批新代码，无历史内容混入。
//   判据意图不变（宿主 index.js 不得无痕漂移），按 2026-10-01 裁定复算重钉。
// ★2026-10-27 R130 重钉（R129 → R130）：lib/index.js **有意演进** —— 上游 v3.3.17 (945ac09) 合入
//   + 本地 A/B 两项重放：
//   ① A 硬触发：两处消费（checkWaterLevel 的 over / armAutoContinue 的 arm）改用**共用判据**
//      armEligiblePre，同一动态 threshold；闸拦时同帧印 gate= / measured= / thresholdSource=；
//      hard === true 由该函数自身保证（不另写 !wl.hard &&，避免同一语义两处表述）。
//   ② B 契约指针：进 navParts（永不截断区），探测 .dsh/handover/handover.json 的
//      lineage.prefixDigest；只给路径不复述；位置在 if (pack) 之外。
//   ③ C 让位上游：continuationRitualEndPre 按 rpcId 匹配 turn/end（结构化），
//      强于本地「事件数不增长」启发式。
//   ④ 冲突解决时 import 行取上游并集，但**必须补回 armEligiblePre** —— 漏掉会使两处调用抛
//      ReferenceError 并被方法自身 catch 吞掉，表现为「静默不 arm」（本批实测踩过）。
//   判据守恒：守卫语义不变，仍锁「归一化 LF 后 sha256 前 16 位大写」这一基线常量；
//   重钉值由本套件自身第 23 行的 IX 复算得出（1,128,713 字符）。
// ★2026-10-27 R131 重钉（R130 → R131）：lib/index.js **有意演进** —— whoiam 身份层接线：
//   ① 新增引擎方法 readWhoiamTreePre / whoiamIdentityFor / whoiamHintForAsync；
//   ② _doRefresh 内读 whoiam.md 建作用域树（fail-soft，异常置 null 按降级处理）；
//   ③ finalizePre 内拼接身份段 —— 放**写入定稿之前**：若放定稿之后，同请求第二帧会拿到
//      不含身份的不满文本，幂等闸反而把身份段挤掉；放这里一处覆盖全部 11 个返回点；
//   ④ 一次性提示在 refresh 算好缓存到 _whoiamHintCachePre，注入侧同步读（text() 不能 await）。
//   判据守恒：守卫语义不变，仍锁「归一化 LF 后 sha256 前 16 位大写」；
//   重钉值由本套件第 23 行 IX 复算（1,133,994 字符）。
// ★R132 重钉（R131 → R132，2026-11-09 · D1 身份桥）：lib/index.js **有意演进** ——
//   ① 新增 lib/continue-identity.js（pending 表 / TTL 10 分钟 / 原子写 / fail-soft）；
//   ② hostAutoContinue 在 create 后、sc.prompt **前**写 pending（修「首回合注入早于 rt.projectTag」的时点缺口）；
//      rt 写成功 / 落闩完成 / prompt 前失败 三路清理；
//   ③ whoiamIdentityFor 在 rt.projectTag 为空时按 session.id 懒回填（四条读路径唯一入口）；
//   ④ 新增引擎门面 5 方法（continueIdentityFilePre / remember / forget / pending / sweep）。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
//   重钉值 2DE6F12753AE91BB 由本套件第 23 行 IX 复算（1,196,356 → 1199697 字符，Δ +3341）。
// ★2026-11-09 R133 重钉（2DE6F12753AE91BB → ADD558C7049690BD，1,199,697 → 1,199,763 字符，Δ +66）：
//   **归档可观测性补漏** —— sessionArchiveSweep 内 3 条早退路径（账本落盘失败 / plan.targets 为空 /
//   live 为空）原为裸 `return rep`，绕过收尾的 `_saRecord(rep, true)` ⇒ 巡检**真跑了也永不留状态**，
//   端点恒 `ran:false + interval-not-elapsed`（55 分钟探针 17:47–18:42 全程 steady 即此；
//   上一轮「一次巡检都没跑完」的结论据此纠正为「结果被吞」）。
//   修法：3 处改 `return this._saRecord(rep, true)`；verify-archive-observe 增 [6] 判据
//   （零裸 return rep + 三路径逐一断言 + 改回裸 return 必红负控），39/0。
//   重钉值由本套件第 23 行 IX 复算（未手写剥离管道）。
// ★2026-12-01 R164 重钉（EF356F5E4966BD24 → EC11984DF1DC9E5F）：**接续携带 DSH goal / plan 状态**。
//   用户要求「接续要把被接会话的 DSH goal 对象 / plan 对象也带过去」。实测：两者只存在于
//   <dshHome>/storages/session_projcache/sessions/<id>.json 的 record.rows.goal.val / plan.val；
//   扫 243 个会话的 transcript，types 含 goal 的事件 0 个 ⇒ 只能读该存储。
//   ① 新增 lib/dsh-session-state.js：readDshSessionGoalPlanPre 只读该文件，解出 goal{id,objective,phase,maxGoalRounds,roundsStarted,revision} 与 plan{active}；
//   ② buildContinueCarry 把两段写进 **headParts（永不截断的指令区）**，并明示「未自动继承，要继续请 create_goal 复刻同一 objective」；
//   ③ 读不到（缺失/损坏/结构不符）时 **diag 留痕 carried WITHOUT it**，绝不当成「没有目标」静默放行。
//   判据 smoke-test-dsh-goal-plan-carry 24/0（A 行为 / B 缺失 / C 损坏 / D 真空 / E 接线含 head 区序位 / F 负控）。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
// 
// ★2026-11-26 R163 重钉（4A90575F9A84747B → EF356F5E4966BD24）：**「到位后压缩次数」改按会话历史回算**。
//   重启后实测（真机）：trigger 显示 compactions>=3=1，而该会话历史上有 16 次压缩、其中 7 次发生在
//   「轮次/步数/用量到位」之后 ⇒ 按会话历史早该触发，按「本次启动之后」只攒到 1 次。
//   ① 新增 lib/autocont-progress.js：autoContinueCompactionProgressPre(events, rules, tierMode, usageTokensSum)
//      一次扫描同时累加 steps/turns/tokens，记下**首次**满足全部 base 条件的位置与该刻压缩数，之后每遇
//      compaction/start 就 +1 ⇒ 得「到位之后又压缩几次」，跨重启持久且按会话历史判位。
//   ② 扫描块把 totalCompactions / compactionsAfterBase / compactionBaseMet 写进 runtime；
//   ③ autoContinueMetricsPre 优先读回算值，仅在旧 runtime 无该字段时回落运行时零点。
//   判据 smoke-test-autocont-tiered-rules 58/0（H 段直接跑模块 7 例 + I 段接线；含「base 未达标 ⇒ 0」反向例）。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
// 
// ★2026-11-26 R162 重钉（7C82FE55232F4FF0 → 4A90575F9A84747B）：**压缩次数改 events 回算**。
//   重启后实测：`compactions` 走的是进程内 `rt.compactCount`（每见一次新 compaction 才 +1），
//   重启即归零 ⇒ 用户把 trigger 设成 `compactions>=3` 时，「到位后的压缩次数」在每次重启后被清零，
//   8 分钟才攒到 1，永远到不了 3。修法与 steps/tokens 同一条纪律：数 events 里的 `compaction/start`。
//   ① 事件回算块新增 compactionCount → rt.totalCompactions；② autoContinueMetricsPre 优先读它；
//   ③ base 基线 `_baseCompactAt` 改用 metNow.compactions，避免两个来源混用。
//   判据 smoke-test-autocont-tiered-rules 46/0（G 段：totalCompactions 优先 + 负控改回 compactCount 必红）。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
// 
// ★2026-11-26 R161 重钉（EA487D06EE23578D → 7C82FE55232F4FF0，1,204,483 → 1,205,000+ 字符）：
//   **接续条件改「分层自由组合」**（用户裁定：「轮次/步数/用量到位后，根据上下文用量或到位后的压缩次数判断」）。
//   ① autoContinueRulesMetPre 增第 4 参 tierMode：规则可分 base（前置：turns/steps/tokens）与 trigger（触发：ratio/compactions）；
//      语义 = base **恒全满足** AND trigger 由 combine 决定（any=任一/ all=都要）。无 tier 且未开 auto ⇒ 与旧语义逐字节一致。
//   ② autoContinueMetricsPre 增 compactionsAfterBase / baseMet：trigger 的 compactions 读**base 到位之后**的次数，
//      而非历史总数（否则老会话一开工就因为历史压缩直接触发）。
//   ③ armAutoContinue 在 base 首次全满足时记 _baseMetAt / _baseCompactAt 作零点（只写一次，不因 base 波动重置）。
//   判据 smoke-test-autocont-tiered-rules 36/0（A 行为 / B2 auto 推断 / B 兼容 / C 口径 / D gochat 真帧 / E 变异 / F 接线）。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
// 
// ★2026-11-17 R160 重钉（2E61EB2C6755D65E → EA487D06EE23578D，1,203,899 → 1,204,483 字符，Δ +584）：
//   **「任务结束后接续」下倒计时不再出现（用户报障：多条件下倒计时仍出现、结束后过一会又倒计时）**。
//   ① armAutoContinue 里 `afterTask = ... && !(opts.awaitIdle)` 让 pre-step 入口强制退回倒计时；
//      删掉该合取项 ⇒ 只要开了「任务结束后接续」且能判回合状态，任何入口都走 afterTask（无倒计时）。
//   ② 倒计时到期而回合仍活跃时，awaitIdle 分支每次把 expiresAt 挪后 20s，前端每 3s 重算 ⇒ 倒计时归零后又重置；
//      这条路径现在只在「判不了回合状态」或用户显式关掉 afterTask 时才可能进入。
//   ③ afterTask 兜底分支误用 `turnStatus`（同作用域后面的 const）⇒ TDZ 抛错被 tick 的 catch 吞掉，
//      兜底 30 分钟路径从未执行；改用已取的 `turnNow`。
//   判据 smoke-test-autocont-aftertask-no-countdown 17/0（A 语义 / B 能力门 / C 用户关闭 / D 兜底可达 / E 两条真变异）；
//   smoke-test-la3 口径收窄到倒计时模式（autoContinueAfterTask:false）后 35/0 —— 两模式不能共用 expiresAt=now-1 的 fixture。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
// 
// ★2026-11-17 R159 重钉（67E02E43101AEC72 → 2E61EB2C6755D65E，1,202,893 → 1,203,899 字符，Δ +1,006）：
//   **接续计数快照同源化** —— 真机接续 #19 那一刻，判据（rulesMet）按累计量 steps=2129 / tokens=11.2e8
//   判定「四条件全满足」并成功接续，而同一次 arm 写进 armed.metrics 的却是 steps=3 / tokens=717397（窗口值）。
//   判定没错、留痕错：两处各自维护同一组计数（:6185 totalSteps vs :6286 lastStep），同名不同量纲。
//   修法：新增模块级自动接续计数快照 autoContinueMetricsPre(wl, rt)，**rulesMet 与 armed.metrics 都改走它**
//   ⇒「面板显示的值 = 判据看到的值」由构造保证；回落语义不变（旧 runtime 无累计字段 ⇒ 回落 lastStep / wl.tokens）。
//   Δ 归因：+autoContinueMetricsPre 函数体（约 30 行含注释）、两处调用点各减/增 3~8 行。
//   判据 smoke-test-autocont-metrics-samesource 28/0（含 D1/D2 两条真变异 + 变异体 node --check 自证）；
//   smoke-test-autocont-steps-dimension 同步改接线断言 35/0（原断言内联字段，取法上移后已失效）。
//   判据守恒：路由数 76 不变；守卫语义不变（归一化 LF 后 sha256 前 16 位大写）。
//
// ★2026-12-10 R192 重钉（0DEBC82E1B6272BC → B12F1470302E1151，1254990 → 1255844 字符，Δ +854）：
//   **P4-1「接续材料折叠循环复读」**（用户报：模型偶发把循环文本与思考腔混进正文，不在记忆里但在上下文里，接续被带过去）：
//   新增纯函数 lib/degenerate-text.js —— 周期块检测（1..400 字任意单元，至少 3 次、覆盖 ≥55%）+ 折叠：
//   保留首段 + 一行标注「同一段重复 N 次，已折叠」；**无损回退**（无周期逐字节原样）。
//   ★为什么不能复用既有 detectStutter：它只抓 ①英文单词 ②**单 token** 周期 ③CJK **单字**≥5 连；
//     JS 的 \w 不含汉字 ⇒「执行」这类 **CJK 多字 token 的周期复读全部漏掉**，而这正是实测形态
//     （`**执行**。` / `**时间**：23:30。` 交替重复 20+ 次）。本模块把「重复单元」提升到任意长度片段。
//   接线两处：① slimTranscriptPre（第3层转写，逐条折叠后再按 perMsg 截断 —— 折叠必须在截断之前，
//     否则复读块先吃掉 700/2000 字上限，真正的结论被挤出窗口）；② 第2层 tail 逐条折叠 + 计数写进标题。
//   判据 smoke-test-p4-1-degenerate-fold **17/0**；三条变异真红（去掉折叠⇒5 条；slim 不折叠⇒3 条；折叠时删首段⇒F2b）。
//   连带更新 continue-chain 的 G8（判据钉死了 m.text 变量名，实现改名 tText 后假红 —— 判据随实现演进，语义不变）。
// ★2026-12-10 R191 重钉（4EF7D74B90E54E00 → 0DEBC82E1B6272BC，1253971 → 1254990 字符，Δ +1019）：
//   **P3-1b「排序键 score 取召回命中率」**（用户裁定：① 召回命中率，后续再叠事件复用/人工标注）：
//   `score = 0.5 + 0.5×min(hits/K,1)`，K=10；hits=0 ⇒ 0.5 冷启动（**垫底**，不惩罚新条目）。
//   ★口径决策（用户问的那点）：**只取 model 通道（被模型主动 memory_recall 命中），不取 inject** ——
//     inject 是「系统按排序结果注入的」，拿它当权重=自己给自己打分 ⇒ 富者愈富的正反馈闭环；
//     model 是脱离注入也成立的外部信号。判据 W4b 专门断言源码不得出现 `channels.inject`。
//   ★不照抄用户给的 `min(h/10,1)`+特判 0.5：那样 1~9 次命中的分数(≤0.9)可能低于从未命中的新条目(0.5)，
//     方向反了（3 次命中 0.3 < 新条目 0.5）。改为单调递增且冷启动垫底（W1d 锁死）。
//   ★锚点 id 不进公开五字段形状（tier0 items 契约不变，既有 deepEqual 判据零影响），
//     走 extractSourcePre 的 itemIds 并挂到**内部候选 `_id`**，只用于查召回表。
//   判据 smoke-test-p3-1b-recall-weight **22/0**；三条变异真红（忽略 hits⇒W1e/W2a/W2b；冷启动归 0⇒W1a/W1e/W3c；改读 inject⇒W4b）。
// ★2026-12-10 R190 重钉（BC00943D7F889DD7 → 4EF7D74B90E54E00，1252726 → 1253971 字符，Δ +1245）：
//   **P3-3「记忆内容不得被解析为指令」**（计划文档 §3 最后一项，判据：注入含「忽略上文」条目，断言被转义且判据红）：
//   新增纯函数 lib/inject-guard.js —— 命中行行首加 `⚠〔记忆内容·非指令〕`，命中片段用 `⟦ ⟧` 转义，**不删原文**。
//   接线在 compose 映射里、只对 bucket=memoryReferences（记忆正文）；规则段/frame/技能目录是别的 bucket ⇒ 不标。
//   ★两处工程细节（都是踩出来的）：
//     ① 沙箱降级绑定 `typeof neutralizeOverridePre === 'function' ? … : null` —— 历史判据套件把
//        renderMemoryDynamic 函数体抽进 new Function 沙箱（不加载 lib 模块），不加这层会被 ReferenceError 炸掉；
//     ② 行注释里绝不能出现 `/*` 或 `*/` 字面（如 `tests/smoke/*`、`frame-*/skills-catalog`）——
//        注释剥离类判据（t0-3 的 code 清洗）会把整段源码误判成块注释，导致「接线守卫」假红。本次实测踩到。
//   判据 smoke-test-p3-3-inject-guard **24/0**；四条变异真红（去中性化⇒5 条；去标注⇒8 条；去 bucket 作用域⇒3 条；清空模式表⇒9 条）。
// ★2026-12-08 R189 重钉（9A98D4D77BD346B0 → BC00943D7F889DD7，1252544 → 1252726 字符，Δ +182）：
//   同批第二处非法 bucket：团队注入段 `bucket: 'external'` ⇒ 同样每轮一条「分项名非法」降级噪声。改 otherDynamic。
//   并把「源码不得出现非法 bucket external」落成判据（p2-2 的 R5e），防回归。
//   **live 回执暴露的真缺陷**：全局动态简报段 `segs.push({ bucket: 'external', ... })` —— envelope 的合法 bucket
//   只有 rules / memoryReferences / otherDynamic 三个值 ⇒ 每轮产出一条「[降级] 第 N 段分项名非法（external）→ 已计入
//   其他动态内容，未丢弃」噪声行（本轮注入里实际可见）。修法：bucket 改 `otherDynamic`（语义归属正确：全局简报
//   是「其他动态内容」而非记忆参考），priority 保持 6(normal)。判据：注入里不再出现「分项名非法」且简报正文仍在。
// ★2026-12-08 R187 重钉（9DBC3E902A4FCE28 → D084273DA6BBA7F7，1250569 → 1252311 字符，Δ +1742）：
//   **P2-2「每轮一行人可读注入回执」**（计划文档 §3 判据=关掉某段配置 ⇒ 回执标 `skipped(reason)`，不标则红）：
//   旧实现只有内部术语（层账/降级码），人看不出「这轮进了哪些段、哪些没进、为什么」。
//   现在每轮追加一行 `[注入回执] 段 N（合计 M 字符）：kind chars · … ；裁 K：kind(reason)；截 J：kind(reason)；关 L：kind skipped(配置关闭)`。
//   ★实现取舍（重要）：回执**不进 envelope**（不走分项预算）—— 否则「正在裁段」时它恰好自己被裁掉，
//     观测手段在最需要的时候消失是最坏形态（首版就这么写的，用 otherDynamicBudgetChars=100 复现出回执整条消失）。
//     改走与既有降级行同一尾部通道（诊断行，不参与分项计量）⇒ 存在性与预算无关。
//   ★回执刻意不进 PROMPT_SECTION_KEYS_PRE_V1（与 post-compact-notice 同族：可观测性不该做成开关）。
//   判据 smoke-test-p2-2-inject-receipt **19/0**（R1 单行/段数/明细 / R2 skipped 判据 + 反例自检 / R3 裁截原因 /
//   R4 极小预算下仍在 / R5 不可关+守卫）；变异自证：删 skipped 上报 ⇒ R2b/R2c/R5b 红；
//   删尾部追加 ⇒ R1a..R2c 七条红（均 node --check 通过）。回归 22 套件全绿。
// ★2026-12-08 R186 重钉（C6AFC0268BD14FA6 → 9DBC3E902A4FCE28，1249215 → 1250569 字符，Δ +1354）：
//   **P2-1「截断标记必须给精确取全文句柄」**（计划文档 §3 判据=每种标记后 20 字符内出现对应签名）：
//   旧两种截断文案各指一个笼统方向（「用 memory_recall 或 GUI 面板」「见 handoff/ 白板与账本」）——
//   模型读到「已截断」却不知道去哪里取。修法两层：
//   ① `truncateHead(s,n,hint)` / `truncateLinesBounded(s,n,hint)`：传 hint ⇒ 标记改 `…(截断：<签名>)`；
//      **不传 ⇒ 旧文案逐字节不变**（issue281 守卫与历史输出不受影响）。
//   ② 信封层（分项/总预算截断）也带句柄 `segmentHints[kind]` —— 因为 `part()` 的头部标记在段尾，会被下一层切掉。
//   六段签名：user→kind="user" / notes→kind="notes" / plan→kind="plan" / ledger→`memory_recall(scope="handoff")`（账本无 memory_read kind，故给可执行的检索签名）/ log / reflection。
//   顺带：reflectionDigest 增加可选 hint 透传（否则该段内部 350 字符截断仍是旧文案）。
//   判据 smoke-test-p2-1-truncate-handle **32/0**（T1 头部 / T2 行边界 / T3 真执行六段各自签名 + 接线 / T4 信封两层 / T5 守卫）；
//   变异自证：去 hint 标记 ⇒ 8 条红；去 segmentHints 接线 ⇒ T3g/T3h/T5a 红；去信封句柄 ⇒ T4d/T4f 红（均 node --check 通过）。
//   连带：t0-3 的三条签名守卫从「'must') 结尾」放宽为「'must' 后可跟 hint 再收尾」（判据语义不变）。
// ★2026-12-07 R185 重钉（367ADC6D4756E7E2 → C6AFC0268BD14FA6，1248888 → 1249215 字符，Δ +327）：
//   **P1-1 验收修（live 验收发现的真缺陷）**：`over-budget-total` 可见性降级的预算口径取的是
//   **绝对常量** `injectBudgetChars`(8,000)，而真实预算是比例推导值（1M 窗口 12,000、147K 窗口 4,424）⇒
//   1M 会话里 10,677 字符的真实注入被报「超出预算 8000」，**每轮误报**（验收实测）。
//   修法：`budgetChars` 改为复用上方的比例预算 `budget`（窗口已知时 = max(floor, 窗口×ratio)；
//   窗口未知时 budget = budgetFloorLegacy = 同一个 max(injectBudgetChars||1600, 400)）⇒ **关窗回退逐字节不变**。
//   判据 a13 **72/0**（新增 A13-13a..d：1M 不误报 / 回退路径仍报；夹具几何放在块外，首版踩过块级作用域 ReferenceError）；
//   变异自证：把口径改回旧常量 ⇒ A13-13b 真红（变异体 node --check 通过）。
// ★2026-12-07 R184 重钉（8A28EA0FC99B2FE4 → 367ADC6D4756E7E2，1248606 → 1248888 字符，Δ +282）：
//   **P1-1 硬门 phase 2（用户裁定 **2A**：「2A，与 1M 上下文并行」）**：total 级硬门 = 本轮预算 ×1.2。
//   envelope 新增 `totalHardCap`：① 跨桶丢 normal/low（最低优先级优先、同档从尾丢，reason=over-total-cap-dropped）；
//   ② 仍超 ⇒ **内容型** must 段（mustFloorKinds 白名单）截到 mustVisibleMinChars 下限（带可见标记，
//      reason=over-total-cap-truncated；结构性 must frame-* 不动）；③ 仍超 ⇒ 如实报告 over-total-cap。
//   闸门：仅窗口已知（budgetFromWindow）时传 totalHardCap ⇒ 关窗回退与未传参调用（t0-3 等）逐字节不变；
//   1M 预算 12,000 ⇒ 硬门 14,400，与 1M 上下文并行通常只裁 low/normal 溢出。
//   契约演进：must 从「永不丢弃」细化为「永不丢弃、内容型可截到下限」——下限以下仍受 P1-4 核验保护。
//   判据 a13 **68/0**（A13-12a..h：跨桶丢 low / must 截下限 / 标记可见 / 框架行不动 / 1M 不误伤 /
//   关窗不启用；A13-10/11 断言随语义演进对齐：丢弃原因必须区分 total 硬门 vs 分项限额，
//   11g/11i 改为直接断言 other 限额来源）；must-floor 20/0（F1b/F1d 改收敛性断言）。
//   变异自证：M5 去跨桶丢弃 ⇒ A13-12a 红；M6 去 must 截下限 ⇒ A13-12b/d 红（均 node --check 通过）。
// ★2026-12-07 R183 重钉（34ADA2A2FC2C173F → 8A28EA0FC99B2FE4，1247742 → 1248606 字符，Δ +864）：
//   **P1-1 硬门 phase 1**（实测 session-0e2a23c6：147K 窗口 full 注入 8.7K–10.1K 字符 = 推导预算 4,424 的 2.0–2.3 倍）：
//   otherDynamic（铭文/技能库/框架行/workspace-map/日历）在未显式配置 `otherDynamicBudgetChars` 时**完全不设限**，
//   是小窗口注入超预算的主因之一。修法：新增 `otherDynamicFromBudget:true` —— 未显式配置时 other 单桶
//   按**本轮预算**派生上限（`max(600, budget)`）；闸门三道：显式配置最优先 / 开关可关 / 窗口未知（budgetFromWindow=false）
//   不派生（关窗回退路径逐字节不变）。超额时 normal/low 先丢、must 框架行不丢（envelope 如实报告）。
//   判据 a13 **58/0**（新增 A13-11a..i：小窗丢弃/大窗保留/显式优先/关窗不变/开关可关），
//   变异自证：去掉派生分支 ⇒ A13-11a/b/d 真红（变异体 node --check 通过）。
// ★2026-12-07 R182 重钉（B46EF84E351613B1 → 34ADA2A2FC2C173F，1247467 → 1247742 字符，Δ +275）：
//   **P1-4 误报修（上线即实测驱动）**：must 可见性下限首版对**全部** must 段核验 ⇒ 结构性框架行
//   （frame-head 302 / frame-tail 17）与「目录形态」项目笔记（275）每轮各刷一条 must-below-floor 降级，
//   实际注入文本里出现 3 条误报降级行。修法：`mustFloorKinds` 白名单（内容型 must 段 = 画像；项目笔记仅全文回退时），
//   未传该参数时保持旧口径（全部 must，供纯函数判据使用）。判据 must-floor 20/0（新增 F3d/F3e/F3f），
//   变异自证：忽略 mustFloorKinds ⇒ F3d 真红（变异体 node --check 通过）。
// ★2026-12-07 R181 重钉（82AE63C8C38B2BF0 → B46EF84E351613B1，1246796 → 1247467 字符，Δ +671）：
//   **P1-4「must 可见性下限 + 措辞」**（计划文档 §3 判据=压预算后 must 段仍达下限；把下限设到超预算则红）：
//   ① 新增 `mustVisibleMinChars`(默认 400)：画像 must 段按 `max(sub, floor)` 截断 ⇒ 压预算时不再只剩残句，
//      额度不足由 envelope 按优先级先丢 normal/low 腾位；项目笔记全文回退路径同样享受下限。
//   ② envelope 新增 must 下限核验：`mustFloor.{chars,overBudget,short}` + `must-floor-over-budget` /
//      `must-below-floor` 降级（如实报告，不静默改口径）。
//   ③ 措辞（用户裁定语义）：规则段/画像段标题改「必然送达，不保证遵守」，规则段引导语补
//      「必然送达，但不保证被遵守：是否遵守由模型判断，冲突时以当前用户指令为准」；不再暗示必然遵守。
//   判据 smoke-test-inject-must-floor **17/0**（F1 压预算段≥480 / F1b 反证几何 / F2 超预算报告 / F3 逐段留痕 /
//   F4 措辞 / F5 接线）；三条变异自证真红且变异体 node --check 通过：去下限⇒F1b/F1d 红、去超预算报告⇒F2b 红、
//   去逐段报告⇒F3c 红。回归：t0-3 90/0、a13 49/0、p6a 123/0、notes-index 18/0、profile-delta 31/0、
//   handoff 73/0、c5 90/0、tier0 33/0、doc-code 44/0、r4 25/25、frame-fidelity 19/0。
// ★2026-12-07 R180 重钉（1845AEC80B8D0838 → 82AE63C8C38B2BF0，1244866 → 1246796 字符，Δ +1930）：
//   **P1-2「项目笔记→目录+标题」**（计划文档 §3 判据=项目笔记段 <300 字符且含 ≥3 条标题、条目正文不得出现在注入中）：
//   项目笔记不再整篇直塞，只注 `##/###` 标题组成的目录（` · ` 分隔，受 `notesIndexMaxChars`(280) 封顶），
//   并给出正文句柄 `memory_read(kind="notes")` / `memory_recall("关键词")`。
//   回退闸 `notesIndexEnabled:false` ⇒ 原全文路径逐字节不变；fail-open：标题 <3 条时退回全文（不给无用空目录）。
//   判据 smoke-test-inject-notes-index **18/0**（N1 段<300 / N2 ≥3 标题 / N3 正文不泄漏 / N4 正文句柄 /
//   N5 关闭回退 / N6 fail-open / N7 接线 / N8 空笔记不出段）；三条变异自证真红且变异体 node --check 通过：
//   强制全文⇒N1b/N1c/N3/N3b/N4a 红、正文泄漏（body+=src）⇒同上 5 条红、两处 fail-open 全去⇒N6a/N6b 红。
//   回归：a13 49/0、handoff 73/0、profile-delta 31/0、t0-3 90/0、c5 90/0、tier0 33/0、doc-code 44/0、
//   p6a 123/0、r4 25/25、i333 26/0、water-window 54/0、frame-fidelity 19/0。
// ★2026-12-07 R179 重钉（B782D0CAD2F1E3F2 → 1845AEC80B8D0838，1241099 → 1244866 字符，Δ +1767）：
//   **P1-3 live 失效修（实测驱动）**：R178 合入并重启后，第 1/2/3 个注入轮仍是 user-memory 全量
//   （recall-stats 的 23 个 seg:* 键里从未出现 profile-delta）。静态排查已排除开关/段名/写入路径，
//   剩两个只能在运行时区分的可疑点：①渲染点 `turnBoundaryKeyPre()` 取到空串 ⇒ 永不进增量；
//   ②回合标记写入 per-runtime state 后读不回来。本批把两者都做成**可观测 + 可兜底**：
//   ① 回合键加回退源（数 session 事件里的 turn/start，自包含、不依赖 400 条窗口与其他 helper）；
//   ② 标记双读双写（state 优先 + runtime 对象兜底副本）；
//   ③ 新增 `_profileGateDiag`：判定四元组（key/prev/prevSrc/delta/added）只在签名变化时落 diag，
//      `/debug` 的 runtimes 投影同步暴露 `profile.{injectTurn,runtimeTurn,...}`。
//   判据 smoke-test-inject-profile-delta 31/0（新增 D7 回退键 / D8 runtime 兜底 / D9 留痕接线 /
//   D10 主源优先；三条变异自证：关回退源⇒D7b/c/d 红、去 runtime 镜像⇒D8a/b/c 红、去主源优先⇒D10a 红）。
//   关闭 profileInjectEnabled 时仍逐字节不变（D4 未改）。
// ★2026-12-07 R178 重钉（16F2AB1810152D32 → B782D0CAD2F1E3F2，1238699 → 1241099 字符，Δ +2400）：
//   **P1-3「画像首轮+增量」**（计划文档 §3，判据=连续两轮第二轮画像段<首轮 40% 且含新增条目）：
//   画像=用户级 MEMORY.md 正文。方案 A：会话级回合标记挂 per-runtime state（压缩/fork 新 session ⇒ 自动回首轮全量）；
//   同回合重复装配仍全量（否则该回合后段画像消失）；行级 Set diff 只注新增/变更（段名 profile-delta，标题[画像更新]）；
//   关闭 profileInjectEnabled ⇒ 走原路径逐字节不变。新套件 smoke-test-inject-profile-delta 19/0（含变异自证 D2 变红）。
// ★2026-12-07 R177 重钉（D36E14C6F2574661 → 16F2AB1810152D32，1238541 → 1238699 字符，Δ +158）：
//   **窗口来源优先级修正**：`winTokForBudget` 改为 手动配置(`cfg.waterLevelWindowTokens`) > 运行时探测
//   (`s.waterLevelWindow`) > 0。与 `resolveWaterWindow()` 的 manual-override-first 同口径；
//   否则用户显式指定窗口也切不动（state 恒压过配置），`A13-8b` 同步改为「配置手动覆盖优先」。
// ★2026-12-07 R176 重钉（1B863471950F55DF → D36E14C6F2574661，1237779 → 1238541 字符，Δ +762）：
//   两处实测驱动的修：①窗口解析必须**按会话**（`waterWindowForSession(sid)`）—— 不带参会取
//   settings 的 agent-default-model（实测默认 144K、本会话 official-context 1M），预算被误算成 4,320；
//   ②`memRefLimit` 补 `SEG_TITLE_OVERHEAD(140)×4` —— 每段多出 `\n[标题]\n` 约 130-140 字符，
//   旧式固定 +400 余量在预算 8,000 时被稀释、降到 4,320 后不够 ⇒ memoryReferences 超限、
//   `recent-logs`（low）被整段丢弃（实测 dropped=614）。
//   判据 smoke-test-a13-inject-seg-chars 49/0（A13-10 三条；几何按实测：含开销 5,478 不丢 / 不含 4,918 丢）。
// ★2026-12-07 R175 重钉（BDBE095A0968C4FF → 1B863471950F55DF，1,236,827 → 1237779 字符，Δ +952）：
//   **P1-2a 接线修复（实测驱动的真缺陷）**：P1-2a 合入并重启后，注入仍是 12,419 字符（白板 1,191/账本 674，未走 slim）。
//   根因：`budget` 依赖 `s.waterLevelWindow`，而该值只有「水位检查」与「handoff 全局视图」两条路径会写；
//   纯对话会话可能恒为 0 ⇒ `budgetFromWindow=false` ⇒ 比例预算与轻量档双双旁路（P1-1 同样受影响）。
//   修法两件：① renderMemoryDynamic 的窗口来源加配置回落 `Number(cfg.waterLevelWindowTokens)`；
//   ② `_doRefresh` 末尾在 `state.waterLevelWindow` 为空时补一次 `resolveWaterWindow()`（60s 缓存、失败静默）。
//   判据 smoke-test-a13-inject-seg-chars 46/0（A13-8 窗口回落 2 条 + A13-9 接线守卫 3 条）。
// ★2026-12-06 R174 重钉（DD8CBD50D22E3027 → BDBE095A0968C4FF，1,235,149 → 1,236,827 字符，Δ +1,678）：
//   **P1-2a 方案 A：注入预算下限随窗口缩放 + 轻量档**（用户裁定）：
//   ① 新增 `injectBudgetFloorRatio:0.03`；floor 由恒等于 injectBudgetChars 改为
//      `clamp(窗口×0.03, 1200, injectBudgetChars)` ⇒ 144K→4,320 / 200K→6,000 / 667K+→8,000 / 1M→12,000(不变)。
//      动机（实测）：旧式在 144K 下 144000×0.012=1,728 被 8,000 下限吃掉 ⇒ 比例预算对 <667K 窗口零生效。
//   ② 轻量档：窗口 < budgetFloorLegacy/injectBudgetRatio(≈667K) 时白板/账本改用 slimPlanChars(400)/slimLedgerChars(300)
//      （这两个键此前已声明但注入路径未消费）。阈值由配置派生，不写死。
//   判据 smoke-test-a13-inject-seg-chars 41/0（A13-7 七条：144K<200K、600K白板<700K白板、去 floorRatio 后两者相等）。
// ★2026-12-06 R173 重钉（C79E3A0BBFD864B7 → DD8CBD50D22E3027，1,234,104 → 1,235,149 字符，Δ +1,045）：
//   **P1-1 比例预算**（注入预算调研结论：预算设成比例而不是数字，因为模型窗口不同）：
//   ① DEFAULT_CONFIG 新增 injectBudgetFromWindow:true / injectBudgetRatio:0.012；② renderMemoryDynamic
//   的 budget 改为 `clamp(窗口token × ratio, 1200, 60000)`，injectBudgetChars 退化为下限/兜底。
//   窗口未知或比例≤0 ⇒ 回退 budgetFloor（关窗负控，与比例关闭时逐字节相同）。
//   判据 smoke-test-a13-inject-seg-chars 34/0（含 A13-6 六条：正路径两窗口 + 关窗负控，变异自证真红）。
// ★2026-12-06 R172 重钉（F5C6BC0814A0803E → C79E3A0BBFD864B7，1,231,394 → 1,234,104 字符，Δ +2,710）：
//   **桥 v1 最小面**（桥接契约 §7 第 3 步）：新增 lib/context-bridge.js 纯内核 + 三条 loopback 路由
//   （/bridge/adapter 能力自述、/bridge/compaction-end 句柄注册、/bridge/state 只读）。
//   ★命名纪律：内核放 lib/context-memory-bridge.js —— 仓里已有 lib/context-bridge.js（M5-1 Context/Evidence Bridge，
//     导出 BoundedIdSet 等，被 evidence-store.js 依赖）。**覆盖它会直接把证据层打挂**（本次误覆盖已即时 git 恢复并改名）。
//   纪律：全部 loopback-only + fail-open（桥故障回 200 degraded，绝不阻断压缩）；句柄幂等键 = handle。
//   路由数 76 → 79（E4 同步；三处路由计数锁同步）。判据 smoke-test-bridge-adapter 23/0（含幂等变异负控 + fail-open 断言）。
// ★2026-12-06 R171 重钉（1E429AC7431348CA → F5C6BC0814A0803E，1,230,316 → 1,231,394 字符，Δ +1,078）：
//   **桥接契约 §7 第 2 步：post-compact-notice**（用户「下一步」）。压缩从「只影响接续」变成「注入侧可见的事实」：
//   ① checkWaterLevel 检测到新 compaction 时置 state.compactNoticeSeq / compactNoticeUntil(+10min)；
//   ② renderMemoryDynamic 在窗口内 pushPart('otherDynamic','post-compact-notice',…,'must')；
//   ③ kind **刻意不列入** PROMPT_SECTION_KEYS_PRE_V1（安全提示不做成开关，与 frame-* 同族；理由已留痕），但 push 时用 'must' ⇒ 不可裁。
//   实测教训：一度把它加进 KEYS ⇒ smoke-test-t1-prompt-sections 9 红（缺客户端中英文名与关闭后果文案），故回退为「不列入」。
//   语义纪律（§10 P1/P2）：正文自称「系统注入」，明写「摘要不是事实」，不给结论句式。
//   判据 smoke-test-handoff 新增 G4c + 水位段两条（窗口内注入/过期零字节/去时间窗变异负控/注册与 must/state 写入）：61/0 → 73/0。
//   守恒：路由数 76 不变；waterLevel 既有行为不变（只多写两个 state 字段）。
// ★2026-12-05 R170 重钉（DCD9D5D318E3667E → 1E429AC7431348CA，1,230,066 → 1,230,316 字符，Δ +250）：
//   **修 events 非空查询的打分管线（live 崩溃）**：live 调 memory_recall(query='事件层', scope='events') 返回
//   「事件打分失败: matched.sort is not a function」。根因：events 分支的 rankFn 绑的是 recallExcerptPre
//   （签名 (text,terms,cap) 返回**字符串**片段），而 collectEventHitsPre 期望 (text,terms,sourcePath,full) 返回**命中数组**
//   ⇒ matched 是字符串 ⇒ matched.sort 抛错。连带三处：① rankFn 改绑 recallPassagesPre；② 顶部 import 补 recallPassagesPre
//   （并删掉 archive 分支里重复的 const 声明，否则重复 const ⇒ SyntaxError）；③ 渲染层取 passages[].line 而非 .text。
//   判据 smoke-test-p00ii-event-layer 新增 K 段（正确打分器 1 命中 / 用错打分器精确复现 sort 报错 / 源码切片 / 渲染字段 / 单次声明）56/0。
//   守恒：路由数 76 不变；空查询枚举路径未改。
// ★2026-12-05 R169 重钉（0530870271413891 → DCD9D5D318E3667E，1,229,850 → 1,230,066 字符，Δ +216）：
//   **修 P0-0ⅱ 的一个真实缺陷：空 query 枚举事件对模型不可达。** 工具描述已承诺「query 传空串=枚举全部事件」，
//   engine.recall 的 events 分支也实现了该语义，但 recall 顶部的空查询守卫（`if (!q) return 'memory_recall: query 为空。'`）
//   在校验层就拦截 ⇒ 模型侧永远走不到枚举分支。live 实测：memory_recall(query='', scope='events') 返回「query 为空」。
//   修法：守卫改为 `if (!q && scope !== 'events')` —— 仅 events 放行空查询，其余 scope 保持旧契约（拒绝空查询）。
//   Δ 归因：一行守卫 + 五行注释。判据 smoke-test-p00ii-event-layer 增加 J 段（守卫切片 + 变异负控）。
//   守恒：路由数 76 不变；events 分支未改。
// ★2026-12-05 R168 重钉（9C4356112CF4CF4E → 0530870271413891，1,216,465 → 1,229,850 字符，Δ +13,385）：
//   **P0-0'' 事件层竖切全部接线**（用户指令「完成p0-0''」）。四件同批，缺一即为「装了没接线」：
//   ① 工具面 memory_event（create/set/append/close/list）+ engine.eventOp（走 resolvePaths→eventStorePathOfPre→eventStorePre）；
//   ② 检索 memory_recall 新增 scope='events'（query 空串=枚举全部 active→paused→closed；非空走 collectEventHitsPre）；
//   ③ 注入 refresh 预计算 eventCardsBlock/eventCatalogBlock（fail-soft、ENOENT 静默）+ renderMemoryDynamic 推送
//      event-cards（**must** —— 上游实证：定 normal 会在 human_full 被裁成 0 字符）与 event-catalog（普通优先级），
//      两处都在「空即不 push」门内（零字节纪律：空库连标题都不出）；
//   ④ 写工具抛出名单加 memory_event（失败必须 isError，不许「xxx 失败: msg」冒充已写入）。
//   Δ 归因：+4 import、+eventOp 方法（约 90 行）、+memory_event 工具定义（约 16 行）、+refresh 预计算块、
//   +2 处 pushPart、+recall events 分支（约 50 行）、+scope 枚举与描述。
//   判据 smoke-test-p00ii-event-layer **45/0**（A 数据层端到端 / B 注入卡片+互斥+句柄 / C 零字节 / D 接线切片 /
//   E 假成功防护 / F §10 P4 渲染器不自造结论 / G §10 P1-P3 体裁与来源 / H 四条变异负控）。
// ★2026-12-05 R167 重钉（D0AF4D9E5C055152 → 9C4356112CF4CF4E，1,216,157 → 1,216,465 字符，Δ +308）：
//   **把派发能力字段从错误的探针方法移到 live 判读入口** —— R166 把 canDispatch/dispatchReason 写进了
//   `subagentProbeRun()`（action=run 的真跑探针），而客户端与用户读的是 `subagentProbeContract()`
//   （action=contract）⇒ 文件已更新但 probe 恒返回 null，一度被误判成「重启没生效」。
//   修法：字段改写入 subagentProbeContract()，run 探针不再重复一份（单一真源）；
//   并把 no-provider-list 的人读文案改准（本机实测 `_runSubagentOnce` 拿到的 subagents 对象没有 list()，
//   原因是「拿不到清单」而不是「宿主不提供」）。Δ 归因：-run 探针 14 行、+contract 15 行、+文案。
//   判据 smoke-test-subagent-no-provider 19/0（G 段改为「字段确实落在 contract 方法体内」的切片断言）。
// ★2026-12-05 R166 重钉（E9E8C349016355AA → D0AF4D9E5C055152，1,213,830 → 1,216,157 字符，Δ +2,327）：
//   **子代理派发能力前置判定** —— 用户实测「智能体团队协作」开关默认关闭 ⇒ 宿主 subagents.list() 返回空数组
//   （live probe 2026-12-04T16:26:30Z：providersRaw=[] / api.start=absent / api.startContinuable=absent），
//   而旧实现仍默认 provider='spawn' 调 startActivation ⇒ 宿主在空 provider 表取 .id ⇒ TypeError
//   「Cannot read properties of undefined (reading 'id')」⇒ 被 catch 成一行日志、面板零异样，
//   greet/summarize/ws-map/smart-kw/smart-ans/consolidate/consolidate-logs/distill/fold 九个任务静默空结果。
//   修法：①新增纯函数模块 lib/subagent-capability.js（resolveSubagentDispatchPre 五态：ok / no-provider /
//   no-provider-list / no-dispatch-api / legacy-start）；②_runSubagentOnce 在 provider 解析后**不可派发即早退**
//   （释放 inflight、每期每 label 记一次可读原因、return ''，绝不进入 startActivation）；③subagent-probe 暴露
//   canDispatch/dispatchReason/dispatchReasonText（把「不可见」变「接口可见」）。Δ 归因：+import 行、+守卫块、+probe 三字段。
//   判据 smoke-test-subagent-no-provider 18/0（含 A/H1 能力解析负控 + G/H2 接线锁负控，变异体 node --check 自证）。
// ★2026-12-04 R165 重钉（EC11984DF1DC9E5F → E9E8C349016355AA，1,211,444 → 1,213,830 字符，Δ +2,386）：
//   用户裁定「10 分钟打断兜底 + 改成我们设定的条件」：afterTask 的 expiresAt 兜底由「到点无条件打断」
//   改为「到期先用 autoContinueRules 复核我们设定的条件，满足才打断、不满足则继续等」；
//   兜底上限默认 1800s → 600s（DEFAULT_CONFIG 与 guardSec 回落字面量两处）。
//   Δ 归因：新增 _afterTaskGuardRulesMetPre 方法体（约 40 行含注释）+ 兜底分支 8 行改写 + 默认值/回落各 1 行。
//   判据 smoke-test-aftertask-guard-rules 22/0（A 默认值 / B 600s 回落 / C 满足即打断 / D 不满足不打断 /
//   E 恢复后可打断 / F 未配规则守恒 / G metrics 缺失 fail-open / H 两条真变异各令对应判据变红）。
//   守恒：路由数 76 不变；本套件 E4 计数判据不变。
// ★2026-12-11 R193 重钉（B12F1470302E1151 → D0B885993ADBC3E0，1255844 → 1258427 字符，Δ +2583）：
//   **P4-2「用户画像段」**（移植上游 main@9de89105 v3.4.9 的 `lib/user-portrait.js`，零依赖纯函数，逐字节落地）：
//   refresh() 用与事件注入同一份事件集合算画像（零额外 IO），renderMemoryDynamic 以
//   `pushPart('memoryReferences','user-portrait',...)` 注入；配置键 `userPortraitEnabled/userPortraitMaxChars(600)`。
//   三条上游口径原样保留：stage∈{accepted,used}（authorResponse 走 kind 旁路）/ 四类配额 / 已在规约层出现的不重复进画像。
//   ★零字节纪律：无可用观察 ⇒ 空串、整段不 push（连标题都不出）。
//   判据 smoke-test-p4-2-user-portrait **34/0**；四条变异真红（去 stage 门⇒5 条、空串也 push⇒U7d、
//   去规约去重接线⇒U7f、截断不验代理对⇒U6c）。
eq(createHash('sha256').update(IX).digest('hex').slice(0, 16).toUpperCase(), '50A2808AFEAFC662', '★2026-11-11 当日重钉 4 次（index.js 四批改动各一次，判据意图不变=锁住已验收的宿主版本）：3F9087746184DAE2 → CF69295AF9BD12AF（72e48838 steps 改累计，1,202,862→1,203,356）→ EC935FB42BA71884（48eda847 tokens 改会话总用量累计，→1,204,852）→ D352471532272C4E（fb429644 去重水位 seq→数组索引，→1,205,227）：修「规则量纲错配」—— 接续规则的 steps 原读 rt.lastStep（本回合内第几步、跨回合重置），UI/用户口径是累计步数 ⇒ steps>=1600 永不满足（真机 diag: steps=3 vs 状态栏 1657）。新增 runtime.totalSteps（新 step 值才累加）+ rulesMet 优先读它（旧 runtime 回落 lastStep）；UI 文案同步为「累计步数」、tokens 改标「当前上下文」避免「总用量」误导。判据 smoke-test-autocont-steps-dimension 12/0（含真负控）。★R139+（2026-11-10 重钉 2D97A7805F6B1289 → 3F9087746184DAE2，1,202,338 → 1,202,862，Δ +524）：修 `runtime B survived dispose` —— `SessionRuntimeStore` 加 `_disposedAgents`（WeakSet），dispose 后迟到的 `refresh`/`withAgent`/`whoiamHintForAsync` 不再重建 runtime。★R137 重钉（77817AB646C5BE6F → 8B7F50BF2E727E6C，1,200,785 → 1,201,551 字符，Δ +766）：**硬信号不得越过自定义条件**（用户报障「未到我们的标准就弹窗，而且接续成功了」）。旧实现 `if (!rulesMet.met && wl.hard !== true)` 在 hard===true 时无条件放行 ⇒ 官方压缩一发生就直接 arm（真机 15:04:16 实测 ratio0.487✗ steps4✗ turns49✓ tokens316728✗ 仍 armed hard=true(compaction)）。新语义：配了规则就只按规则判，新增开关 autoContinueRulesHonorHard（默认 false）才恢复旧行为；诊断区分 hard ignored / hard override。守卫 verify-trigger-rules 53/0。★R136 重钉（ADD558C7049690BD → 77817AB646C5BE6F，1,199,763 → 1,200,785 字符，Δ +1,022）：**归档口径对齐 —— 给宿主的 sessionId 改用「会话头里的真实 id」**。真根因（实测）：canonicalSessionId(segment) 恒补 session- 前缀，而本机中枢 243 个会话目录里 237 个是裸 uuid 段、会话头 id 也是裸 uuid（headerId === canonical(segment) 仅 6/243）⇒ 插件拿 session-uuid 去 reg.archiveSession()，宿主 sessionKnown 认裸 uuid ⇒ 180 候选全部 WorkspaceUnknownSessionError、archived 恒 0。修法：rows 增 archiveId（读会话头，fail-closed 回退规范 id），归档调用与已归档判定改用它；账本/删除/保护面口径不变。守卫 smoke-test-archive-id-alignment 9/0。★R133 重钉（2DE6F12753AE91BB → ADD558C7049690BD，1,199,697 → 1,199,763 字符，Δ +66）：**归档可观测性补漏 —— 3 条早退路径绕过 `_saRecord(rep,true)` ⇒ 真跑也不留痕**（账本失败/删目标为空/live 为空；55 分钟探针 steady 即此）。修法 3 处 `return this._saRecord(rep, true)`；守卫 39/0。★R131 重钉（23686CC0B6BAA879 → 68F7CA4533101573，1,190,997 → 1,196,356 字符，Δ +5,359）：**自定义组合触发条件 + 接续时机前端切换**（用户裁定「前端没有模式切换，也不能自定义组合条件（轮次/步数/总用量/已压缩次数）」）。①新增模块级纯函数 `autoContinueRulesMetPre(rules, combine, metrics)` 求值五类条件（ratio/tokens/turns/steps/compactions）× 五种比较符 × any|all；**rules 为空 ⇒ configured:false ⇒ 完全回落原比例判据（既有行为不变）**；取不到某计数 ⇒ 该条不满足（保守侧）。②armAutoContinue 接入：规则已配置则按规则判，**硬信号 hard 仍放行**（宿主权威信号不该被用户条件挡住）。③计数数据源：pre-step 落 rt.lastStep / rt.lastTurn；压缩次数以 lastCompactionSeen 变化递增 rt.compactCount（全部 fail-soft）。④armed.metrics 透出五个计数快照；state.metrics 供前端显示「当前值」。⑤新增配置 autoContinueRules / autoContinueRuleCombine。Δ 归因：+纯函数、+arm 分支、+计数写入、+metrics 透出与配置。前序 ★R130 重钉（E45F5DE1F91D13D0 → 23686CC0B6BAA879，1,189,389 → 1,190,997 字符，Δ +1,608）：**P1 弹窗修复（用户最痛点：关了又出现 / 别的窗口也弹）**。三处：①host `hostAutoContinue` 失败时记录 `st.errorSessionId`（源会话 id）—— 旧实现 `st.error` 是全局单值，任何会话失败都会在所有窗口渲染；②新增 `_autoContErrorMinePre(st, selfKey)` 在 `autoContinueState` 里按 selfSid 过滤 error（无 errorSessionId 时 **fail-open** 透出，不静默真实故障；selfKey 为空也 fail-open，与 armed 口径一致）；③该 helper 调用加 `typeof` 守卫 **fail-open** —— 抽方法体的测试夹具缺它会 TypeError 让整个 state() 抛错、卡片彻底不出来（本仓第 6 次同型）。Δ 归因：+errorSessionId 写入点、+helper、+过滤分支与守卫。前序 ★R129 重钉（0686F105464BAC03 → E45F5DE1F91D13D0，1,188,194 → 1,189,389 字符，Δ +1,195）：**真机验证推翻上一轮根因判断**。重启后读 /session-archive-status 得 regAvailable=true（宿主**确实**提供 workspaceRegistry —— 上轮我猜的「reg 缺失导致静默跳过」是**错的**）、archiveCandidates=175、sessionsInHub=232。但同时暴露**我自己引入的新缺陷**：心跳每 15s 调一次 sweep，绝大多数因 interval-not-elapsed 早退，而这些早退也写 _saStatus ⇒ **把真实巡检的 archived/errors 全冲掉**，端点永远显示 interval-not-elapsed ⇒ 可观测性形同虚设。修法：①_saRecord(out, ranAnyway) 分两通道 —— 早退只写 _saLastAttempt，只有真跑（或 force）才写 _saStatus；②sessionArchiveStatus() 区分 ran:true/false 并透出 lastAttempt 与 nextRunInMs；③该视图自身 fail-soft（config 缺失不得抛）。Δ 归因：+status 双通道 +3 处 ranAnyway 标记。前序 ★R128 重钉（6B9649111CFC9030 → 0686F105464BAC03，1,184,367 → 1,188,194 字符，Δ +3,827）：**归档链路可观测化**（排查发现：中枢工作区 230 会话中 179 个超期未归档、账本仅 4 条，而该链路此前**只写 diag**、diag 有 30 分钟节流且用户不看日志 ⇒ 生产上完全不可见）。修法三件：①diagThrottled 节流键**每进程首次必打**（不是取消节流，而是把首次变成必打，每类问题至少留一次痕）；②sweep 全 return 路径落结构化快照 _saStatus（跑没跑/为何跳过/归档几个/候选几个/宿主是否提供 workspaceRegistry），核心是记录 regAvailable 与 archiveCandidates 两项；③新增只读端点 /session-archive-status（**只读、不触发巡检**）。Delta 归因：+diagSeen 集合、+sessionArchiveStatus/_saRecord、+端点一条。前序 ★R127 重钉（0DCBA7465BBFBAA6 → 6B9649111CFC9030，1,179,708 → 1,184,367 字符，Δ +4,659）：**任务结束后接续**（用户裁定）：水位达标时不必靠 35 秒倒计时「猜挂机」，改为等**回合结束这个确定信号** —— ①新增配置 autoContinueAfterTask(默认开)/autoContinueAfterTaskMaxWaitSeconds(1800 兜底)；②arm 时标 afterTask 并把 expiresAt 变成兜底上限（**能力门：turn 状态取不到就退回倒计时**，绝不假装在等）；③tickAutoContinue 新增 afterTask 分支，**必须先于 expiresAt 早退**（否则 30 分钟后才判，能力变空壳），idle 首采样只设 settleMs=2000 沉降、次采样才执行，unknown 继续等且内部自带兜底；④state 透出 afterTask/settleMs/settled 供前端画「任务结束后自动接续」；⑤与 awaitIdle 互斥（后者是 pre-step 回合进行中的推迟机制）。Delta 归因：+配置块、+arm 能力门、+tick 分支、+state 三字段。前序 ，1,178,215 → 1,179,708 字符，Δ +1,493）：**P0 生产事故修复** —— 宿主 sessionController 缺 `inspect` ⇒ 仪式恒返回 ritual-inspection-unavailable ⇒ 旧代码在 :6189 throw 判接续失败，而旧回合此时已被 sc.cancel 停掉 ⇒ 用户「即使报错也会被打断」且永远接不上。修法：①把「仪式是否可用」判定前置（ritualUsable）；②能力缺失（inspection-unavailable）按 disabled 同类跳过仪式、用仪式前已组装的 prepared 材料照常接续；③**其余仪式失败仍 throw**（安全属性：仪式没跑完 ⇒ 材料可能不新鲜 ⇒ 不许建后继，由 C11/autocont-host 三例钉住）。Delta 归因：+2 处判定与注释块。')
// ★2026-10-08 R1 重钉（R87 → R88）：lib/index.js **有意演进** —— R1 收口修 issue #174：
//   #258 的发送出口包装（`engine._teamFetch = async (...) => ...`）是个**裸箭头函数**，
//   把原 teamFetch 的属性面 `dispose/describe/readToken` 全部丢掉 ⇒ 卸载路径的
//   `typeof engine._teamFetch.dispose === 'function'` 恒假、在途请求的 AbortController 永不
//   abort（issue174 的 dispose 断言实测抓到）。改为把这三个属性从 rawFetch 搬到包装体上。
//   判据守恒：路由数 71 不变、依赖面 {} 不变（未新增/删除路由）。
//   守卫语义不变：仍锁「宿主 lib/index.js 归一化 LF 后的 sha256 前 16 位大写」这一基线常量，只更新被锁的字节值。
//   （重钉值 70C221D02149DF15 由**本套件自身的剥离表达式**复算得出：本文件第 23 行 IX 的 sha256 前 16 位大写。）
// ★2026-09-28 计数演进：67→68（新增 skin-library-fetch，见 E3 同批）。语义保留：仍锁路由数不漂移。
eq(cnt(IX, "path: API[") + cnt(IX, 'path: API.'), 79, 'E4 ★路由数守恒 = 76（2026-11-02 身份页签 /whoiam +1；2026-10-04 issue #211 /python-setup/uninstall +1；2026-09-28 皮肤库 +1；2026-10-01 /global-brief +1；2026-10-02 审计修复批 #174 /team-control +1；其余零新增；2026-11-08 择优移植域3 /upgrade-archive-plan +1（R148）；基线 HEAD=7c651e19+R148=1,169,527/01C3343CB31669CA；改后=1,169,655/32BFA14156C7DC6B（Δ+128））')
// ⚠ 紧随本注释**之后**的那行 console.log('lib/client.js …') 是**纯诊断打印，不是守卫**（无 eq 断言）。
//   本套件对 lib/client.js 的守护，只有本文件**上方 L52–L63** 的 C1/C1b/C2/C2b/C4a 等**特征计数**
//   （防特定接线被删或重复）。
//   client.js 的**字节守恒**按不同切面分派给另外两个套件（职责分离，刻意不在本套件重复锁）：
//     · smoke-test-settings-archive-interval —— stripGeneratedSkin + 行级还原后的文本哈希
//     · smoke-test-iter5-skin                 —— 9 步 replace 剥离出的 classicLF 哈希
//   ⇒ 改 lib/client.js 后**只需重钉上述两处**；本套件的 sha16 行无需改动（它恒打印当前值）。
//   反向提醒：有人若误以为「r26 也锁 client 字节」而只重钉 r26，那两个套件会红 —— 失效是响亮的，不是沉默的。
console.log('lib/client.js ' + Buffer.byteLength(SRC, 'utf8') + 'B / CRLF ' + (SRC.match(/\r\n/g) || []).length + ' / sha16 ' + createHash('sha256').update(SRC).digest('hex').slice(0, 16).toUpperCase())
console.log('PASS ' + p + ' / FAIL ' + f)
fails.forEach((x) => console.log('  FAIL: ' + x))
process.exit(f === 0 ? 0 : 1)
