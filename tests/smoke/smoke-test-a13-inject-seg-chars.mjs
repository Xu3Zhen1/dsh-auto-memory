#!/usr/bin/env node
/**
 * smoke-test-a13-inject-seg-chars.mjs —— #433 守卫套件（注入段字符记账恒 0）。
 *
 * 缺陷（改前实测）：生产者 lib/memory-envelope.js 的 segments 只出 {bucket,kind,chars}
 * （**刻意不导出 text**，避免二次持有正文）；而 lib/index.js 的注入统计埋点读
 * (sg.text || '').length ⇒ **恒 0** ⇒ 面板「谁最占注入预算」永远为 0；
 * droppedList 更是硬编码 chars: 0（而 envelope.dropped 本来就带 chars）。
 *
 * 验收方式（**真执行**，不是源码字符串断言）：按仓内既有范式把 renderMemoryDynamic
 * 从 lib/index.js 抽出来（花括号配平 + 逐行抓全部依赖 helper，见 smoke-test-handoff.mjs 同款），
 * 注入 _recallStats 探针捕获 observeInjection 的**真实入参**，再与同一轮 envelope 的
 * segments / dropped 逐项比对。
 *
 * 负路径：① 截断场景记的是**截断后**长度；② 丢弃段 name 以 (dropped) 结尾且 chars 等于
 *          envelope.dropped[i].chars（>0）；③ _recallStats 缺失 ⇒ 不抛、注入文本逐字节不变。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }
const eq = (a, b, n) => ok(JSON.stringify(a) === JSON.stringify(b), n, 'got=' + JSON.stringify(a) + ' want=' + JSON.stringify(b))

// —— 源码抽取器（照抄 smoke-test-handoff.mjs 的既有范式）——
function extractFn(header) {
  const start = SRC.indexOf(header)
  if (start < 0) throw new Error('not found: ' + header)
  let depth = 0, end = -1
  for (let i = start + header.length - 1; i < SRC.length; i++) {
    if (SRC[i] === '{') depth++
    else if (SRC[i] === '}') { depth--; if (depth === 0) { end = i; break } }
  }
  if (end < 0) throw new Error('unbalanced: ' + header)
  return SRC.slice(start, end + 1)
}
function grab(name) {
  const lines = SRC.split('\n')
  let li = lines.findIndex((l) => { const t = l.trim(); return t.startsWith('const ' + name + ' ') || t.startsWith('const ' + name + '=') || t.startsWith('function ' + name + '(') || t.startsWith('var ' + name + ' ') || t.startsWith('export const ' + name) })
  if (li < 0) throw new Error('helper not found: ' + name)
  let buf = '', depth = 0, started = false
  for (; li < lines.length; li++) {
    buf += lines[li] + '\n'
    for (const ch of lines[li]) {
      if (ch === '(' || ch === '{') { depth++; started = true }
      else if (ch === ')' || ch === '}') depth--
    }
    if (started && depth <= 0) break
    if (!started && / = \//.test(lines[li])) break
  }
  return buf
}

const dynSrc = extractFn('renderMemoryDynamic(context) {')
const helpers = ['pad', 'DEFAULT_PROMPT_LAYERS', 'neutralizePromptTemplateVars', 'truncateHead', 'truncateLinesBounded', 'sanitizeForInjection', 'scrubJunkLines', 'reflectionDigest', 'mojibakeDensity', 'MOJIBAKE_RE', 'detectStutter', 'hasStutter', 'BASE64_LINE', 'todayStr']
const helperCode = helpers.map((h) => grab(h)).join('\n')
  + '\nconst DEFAULT_WATER_LEVEL_THRESHOLD = 0.75\nconst DEFAULT_AUTO_CONTINUE_THRESHOLD = 0.75\n'
  + readFileSync(path.join(ROOT, 'lib', 'injection-policy.js'), 'utf8').replace(/^export /gm, '') + '\n'
const envelopeCode = readFileSync(path.join(ROOT, 'lib', 'memory-envelope.js'), 'utf8').replace(/^export /gm, '')
// 旁路探针：把 renderMemoryDynamic 里唯一一次 `composeMemoryEnvelopePre(...)` 换成 __spyCompose，
// 以便拿到**完整 envelope**（生产投影 state.envelopeMeta 只留 bucket/kind，拿不到 dropped[i].chars）。
// 这一步只改测试沙箱里的调用名，被测函数本体与生产调用点逐字未变（dynSrc 其余部分原样）。
if (dynSrc.split('const envelope = composeMemoryEnvelopePre({').length !== 2) throw new Error('compose 调用点不唯一，抽取范式需复核')
const dynPatched = dynSrc.replace('const envelope = composeMemoryEnvelopePre({', 'const envelope = __spyCompose({')
const spyPrelude = '\nconst __spyState = { last: null }\n'
  + 'function __spyCompose(input) { const env = composeMemoryEnvelopePre(input); __spyState.last = env; return env }\n'
const sandbox = new Function(helperCode + '\n' + envelopeCode + spyPrelude + '\nreturn {' + dynPatched + ', __spyState};')()
const renderFn = sandbox['renderMemoryDynamic']
const spyState = sandbox['__spyState']

// —— 夹具 ——
function makeFakeThis(over = {}) {
  const o = over || {}
  return {
    state: {
      ws: 'D:\\proj',
      recentLogs: o.recentLogs || [{ date: '2026-10-17', text: '完成了 A' }],
      latestReflection: o.latestReflection || '', latestReflectionDate: '',
      userText: o.userText != null ? o.userText : '用户级规则正文'.repeat(30),
      notesText: o.notesText != null ? o.notesText : '项目笔记正文'.repeat(30),
      planText: o.planText || '', latestHandoffText: o.latestHandoffText || '',
      workspaceMap: o.workspaceMap || [], todayGreeting: '', calendarText: o.calendarText || '',
      skillsCatalogText: o.skillsCatalogText || '',
      tier0LayerText: o.tier0LayerText || '',
      eventCardsBlock: o.eventCardsBlock || '',
      waterLevelWindow: o.waterLevelWindow || 0,
    },
    config: {
      injectBudgetChars: o.injectBudgetChars || 2400,
      handoffEnabled: o.handoffEnabled !== undefined ? o.handoffEnabled : false,
      handoffPlanChars: o.handoffPlanChars || 500, handoffLedgerChars: o.handoffLedgerChars || 400,
      slimPlanChars: o.slimPlanChars, slimLedgerChars: o.slimLedgerChars,
      otherDynamicBudgetChars: o.otherDynamicBudgetChars,
      otherDynamicFromBudget: o.otherDynamicFromBudget,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {},
      rulesLayeringMode: o.rulesLayeringMode || 'off',
      injectBudgetFromWindow: o.injectBudgetFromWindow,
      injectBudgetRatio: o.injectBudgetRatio,
      injectBudgetFloorRatio: o.injectBudgetFloorRatio,
      waterLevelWindowTokens: o.waterLevelWindowTokens,
    },
    memToday: () => '2026-10-17',
    parseCalendar: () => [],
    runtimes: { values: () => [] },
    isUnattendedNow: () => false,
    external: { cache: [] },
    _recallStats: o._recallStats,
  }
}
/** 探针：捕获 observeInjection 的真实入参（真调用，不是静态断言）。 */
function makeProbe() {
  const calls = []
  return {
    calls,
    observeInjection(segs) { calls.push(JSON.parse(JSON.stringify(segs))) },
  }
}
const runCase = (over) => {
  const probe = makeProbe()
  const fake = makeFakeThis({ ...over, _recallStats: probe })
  spyState.last = null
  const out = renderFn.call(fake, {})
  return { out, probe, fake, segs: probe.calls[0] || [], env: fake.state.envelopeMeta || null, full: spyState.last }
}

console.log('[A13-1] 正路径：每段 chars > 0，且段字符合计 === envelope.chars.total（改前恒 0）')
{
  const r = runCase({ tier0LayerText: 'Tier-0 目录行'.repeat(20) })
  ok(typeof r.out === 'string' && r.out.length > 0, 'A13-1a 注入文本非空')
  eq(r.probe.calls.length, 1, 'A13-1b observeInjection 恰被调用 1 次（真走埋点）')
  ok(r.segs.length > 0, 'A13-1c 记录了段（' + r.segs.length + ' 段）')
  const named = r.segs.filter((s) => !String(s.name).endsWith('(dropped)'))
  ok(named.length > 0, 'A13-1d 有非丢弃段')
  ok(named.every((s) => s.chars > 0), 'A13-1e ★ 每段 chars > 0（改前读 sg.text 恒 0）', JSON.stringify(named.map((s) => [s.name, s.chars])))
  ok(!!r.env, 'A13-1f state.envelopeMeta 已挂（生产行为，非测试专用）')
  const sum = named.reduce((a, s) => a + s.chars, 0)
  eq(sum, r.env.chars.total, 'A13-1g ★ 段字符合计 === envelope.chars.total（同一本账，不是第二套算法）')
}

console.log('[A13-2] 与 envelope.segments 逐项相等（name=kind、chars=chars）')
{
  const r = runCase({ tier0LayerText: 'Tier-0 目录行'.repeat(20) })
  const named = r.segs.filter((s) => !String(s.name).endsWith('(dropped)'))
  eq(named.map((s) => [s.name, s.chars]), (r.env.segments || []).map((s) => [s.kind, s.chars]),
    'A13-2a ★ 探针账本与 envelope.segments 逐项相等（同源口径）')
  eq(named.map((s) => s.layer), (r.env.segments || []).map((s) => s.bucket), 'A13-2b layer = bucket，逐项相等')
  ok(named.every((s) => s.chars > 0), 'A13-2c 每段 chars 为正')
}

console.log('[A13-3] 负路径①：截断场景记录的是**截断后**长度')
{
  // otherDynamic 里可丢的只有 frame-meta 一段（日历/地图/规则层都关），上限压到 80
  // ⇒ 命中「只剩一段可丢 ⇒ 截断」分支（envelope.truncated 有该段）。
  const r = runCase({ otherDynamicBudgetChars: 80 })
  const truncated = r.env.truncated || []
  ok(truncated.length > 0, 'A13-3a 前提：本场景确实触发了截断（' + JSON.stringify(truncated.map((t) => t.kind)) + '）')
  const t0 = truncated[0]
  if (t0) {
    const s = r.segs.find((x) => x.name === t0.kind)
    const e = (r.env.segments || []).find((x) => x.kind === t0.kind)
    ok(!!s && !!e, 'A13-3b 截断段同时出现在探针与 envelope.segments 里')
    if (s && e) {
      eq(s.chars, e.chars, 'A13-3c ★ 截断段记账 chars = envelope 的**最终**长度')
      const ft = ((r.full && r.full.truncated) || []).find((x) => x.kind === t0.kind)
      ok(!!ft, 'A13-3d 拿到完整 envelope 的 truncated 记录（含 charsBefore/charsAfter）')
      if (ft) {
        eq(s.chars, ft.charsAfter, 'A13-3e ★ 记账 chars === truncated.charsAfter（截断**后**长度，不是 charsBefore=' + ft.charsBefore + '）')
        ok(ft.charsAfter < ft.charsBefore, 'A13-3f 前提：确实变短了（' + ft.charsBefore + ' → ' + ft.charsAfter + '）')
      }
      ok(String(r.out).includes('已按分项预算截断'), 'A13-3g ★ 注入正文里带截断标记（截断确实发生且可见）')
    }
  }
}

console.log('[A13-4] 负路径②：丢弃段 name 以 (dropped) 结尾且 chars === envelope.dropped[i].chars（>0）')
{
  // otherDynamic 上限压到 200 ⇒ calendar / workspace-map 整段丢弃、frame-meta 被截断。
  // （memoryReferences 那侧有 must 保护，压制预算通常只触发截断而丢不掉段；这里走 otherDynamic 更贴近真实。）
  const cal = [{ date: '2026-10-18', time: '08:00', quadrant: '重要紧急', title: '交报告', done: false }]
  const r = runCase({ otherDynamicBudgetChars: 200, workspaceMap: ['wsA', 'wsB'], parseCalendar: () => cal, calendarText: 'x' })
  const envDropped = r.env.dropped || []
  const probeDropped = r.segs.filter((s) => String(s.name).endsWith('(dropped)'))
  ok(envDropped.length > 0, 'A13-4a 前提：本场景确实触发了整段丢弃（dropped=' + envDropped.length + '）')
  eq(probeDropped.length, envDropped.length, 'A13-4b 探针丢弃段数量 = envelope.dropped 数量（不漏不重）')
  eq(probeDropped.map((s) => s.name), envDropped.map((d) => d.kind + '(dropped)'), 'A13-4c 丢弃段 name = kind + (dropped)，逐条对齐')
  eq(probeDropped.map((s) => s.layer), envDropped.map((d) => d.bucket), 'A13-4d 丢弃段 layer = bucket，逐条对齐')
  ok(probeDropped.every((s) => s.chars > 0), 'A13-4e ★ 丢弃段 chars > 0（改前硬编码 0）', JSON.stringify(probeDropped.map((s) => [s.name, s.chars])))
  const fullDropped = (r.full && r.full.dropped) || []
  eq(fullDropped.length, envDropped.length, 'A13-4f 完整 envelope 的 dropped 数量与投影一致')
  eq(probeDropped.map((s) => s.chars), fullDropped.map((d) => d.chars), 'A13-4g ★★ 丢弃段 chars === envelope.dropped[i].chars（逐条精确相等，spec 原话）')
  ok(fullDropped.every((d) => d.chars > 0), 'A13-4h 对照：envelope.dropped 自身 chars 就 > 0（证明 4g 不是两边同为 0 的真空等价）')
}

console.log('[A13-5] 负路径③：_recallStats 缺失 ⇒ 不抛、不写、注入文本逐字节不变')
{
  const fakeA = makeFakeThis({ _recallStats: null, tier0LayerText: 'T0 '.repeat(20) })
  let threw = null
  let outA = ''
  try { outA = renderFn.call(fakeA, {}) } catch (e) { threw = e }
  ok(threw === null, 'A13-5a _recallStats=null 不抛（fail-soft）', threw ? String(threw && threw.message) : '')
  const rB = runCase({ tier0LayerText: 'T0 '.repeat(20) })
  eq(outA, rB.out, 'A13-5b ★ 有无埋点，注入文本**逐字节相同**（埋点只读，不改注入）')
  eq(rB.probe.calls.length, 1, 'A13-5c 有埋点时恰好记一次')
}

console.log('[A13-6] ★P1-1 正路径：比例预算随窗口变化，段不消失；关窗负控：window=0 回退兜底')
{
  // ★长多行夹具（每行独立、<5000 字符）：只有长文本才能让 budget 成为实际约束。
  //   （教训 2026-12-06：曾用单行 repeat(1500) = 12000 字符，被 scrubJunkLines 的
  //   「单行 >5000 疑似 base64」整行丢弃 ⇒ user-memory/project-notes 恒为 0，夹具假红。）
  const LONG_USER = Array.from({ length: 80 }, (_, i) => '用户级规则第' + i + '条：跨项目约束必须遵守，不得绕过记忆写入纪律。').join('\n')
  const LONG_NOTES = Array.from({ length: 80 }, (_, i) => '项目决策第' + i + '条：本 fork 不整体 merge 上游，只做自包含模块移植。').join('\n')
  const base = { userText: LONG_USER, notesText: LONG_NOTES, tier0LayerText: 'Tier-0 目录行'.repeat(20) }
  const w1m = runCase({ ...base, waterLevelWindow: 1000000, injectBudgetFromWindow: true, injectBudgetRatio: 0.012 })
  const w200k = runCase({ ...base, waterLevelWindow: 200000, injectBudgetFromWindow: true, injectBudgetRatio: 0.012 })
  const w0 = runCase({ ...base, waterLevelWindow: 0, injectBudgetFromWindow: true, injectBudgetRatio: 0.012 })
  const ratioOff = runCase({ ...base, waterLevelWindow: 200000, injectBudgetFromWindow: false, injectBudgetRatio: 0.012 })

  const hasSeg = (r, kind) => (r.env.segments || []).some((s) => s.kind === kind)
  ok(hasSeg(w1m, 'user-memory') && hasSeg(w1m, 'project-notes'), 'A13-6a 1M 窗口：user-memory/project-notes 段存在（长多行夹具可产出）')
  ok(hasSeg(w200k, 'user-memory') && hasSeg(w200k, 'project-notes'), 'A13-6b 200k 窗口：user-memory/project-notes 段存在')
  ok(w1m.out.length > w200k.out.length, 'A13-6c ★ 比例预算生效：1M 窗口注入 > 200k 窗口注入（budget 随窗口增长）', w1m.out.length + ' vs ' + w200k.out.length)
  const u1 = ((w1m.env.segments || []).find((s) => s.kind === 'user-memory') || {}).chars || 0
  const u200 = ((w200k.env.segments || []).find((s) => s.kind === 'user-memory') || {}).chars || 0
  ok(u1 > u200, 'A13-6d user-memory 段 1M > 200k（budget 松 → 段更大）', u1 + ' vs ' + u200)
  eq(w0.out, ratioOff.out, 'A13-6e ★ 关窗负控：window=0 与比例关闭时注入文本**逐字节相同**（回退兜底）')
  ok(hasSeg(w0, 'user-memory') && hasSeg(w0, 'project-notes'), 'A13-6f 关窗回退后 user-memory/project-notes 仍存在（兜底路径正常注入）')
}

console.log('[A13-7] ★P1-2a 方案 A：下限随窗口缩放 + 轻量档（slim 白板/账本）')
{
  const LONG_USER = Array.from({ length: 80 }, (_, i) => '用户级规则第' + i + '条：跨窗口缩放验证，每行独立不复读。').join('\n')
  const LONG_NOTES = Array.from({ length: 80 }, (_, i) => '项目决策第' + i + '条：轻量档只改额度不改语义。').join('\n')
  const LONG_PLAN = Array.from({ length: 60 }, (_, i) => '## 白板卡第' + i + '张：本行用于验证 slim 额度与完整额度之差。').join('\n')
  const base = { userText: LONG_USER, notesText: LONG_NOTES, planText: LONG_PLAN, latestHandoffText: LONG_PLAN,
    tier0LayerText: 'Tier-0 目录行'.repeat(20), injectBudgetChars: 8000, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03, handoffEnabled: true, handoffPlanChars: 1200, handoffLedgerChars: 800 }
  const w144 = runCase({ ...base, waterLevelWindow: 144000 })
  const w200 = runCase({ ...base, waterLevelWindow: 200000 })
  const w600 = runCase({ ...base, waterLevelWindow: 600000 })
  const w700 = runCase({ ...base, waterLevelWindow: 700000 })
  const w1m = runCase({ ...base, waterLevelWindow: 1000000 })
  const noFloor144 = runCase({ ...base, injectBudgetFloorRatio: undefined, waterLevelWindow: 144000 })
  const noFloor200 = runCase({ ...base, injectBudgetFloorRatio: undefined, waterLevelWindow: 200000 })
  const seg = (r, kind) => ((r.env.segments || []).find((s) => s.kind === kind) || {}).chars || 0

  ok(seg(w144, 'user-memory') > 0 && seg(w144, 'project-notes') > 0, 'A13-7a 144K 窗口 must 两段仍在（缩预算不丢段）')
  ok(w144.out.length < w200.out.length, 'A13-7b ★ 下限随窗口缩放：144K 注入 < 200K 注入（旧式都吃 8,000 下限 ⇒ 两者相等）', w144.out.length + ' vs ' + w200.out.length)
  ok(w200.out.length <= w1m.out.length, 'A13-7c 200K ≤ 1M（不越序）')
  ok(seg(w600, 'whiteboard-plan') < seg(w700, 'whiteboard-plan'), 'A13-7d ★ 轻量档按窗口切：600K(低于 667K 门槛)白板 < 700K(高于门槛)白板', seg(w600, 'whiteboard-plan') + ' vs ' + seg(w700, 'whiteboard-plan'))
  ok(seg(w600, 'handoff-ledger') < seg(w700, 'handoff-ledger'), 'A13-7e ★ 同上，账本段也切 slim', seg(w600, 'handoff-ledger') + ' vs ' + seg(w700, 'handoff-ledger'))
  eq(noFloor144.out.length, noFloor200.out.length, 'A13-7f ★★ 负控：去掉 floorRatio ⇒ 144K 与 200K 注入**相等**（回退旧式恒定下限，证明 7b 真测了 floor）')
  ok(w144.env && (w144.env.chars || {}).total > 0, 'A13-7g 账本仍自洽（envelope.chars.total > 0）')
}
console.log('[A13-8] ★P1-2a 补：窗口来源回落配置（waterLevelWindowTokens）')
{
  const LONG_USER8 = Array.from({ length: 80 }, (_, i) => '用户级规则第' + i + '条：窗口来源回落验证，每行独立不复读。').join('\n')
  const LONG_NOTES8 = Array.from({ length: 80 }, (_, i) => '项目决策第' + i + '条：状态窗口优先于配置窗口。').join('\n')
  const base8 = { userText: LONG_USER8, notesText: LONG_NOTES8, tier0LayerText: 'Tier-0 目录行'.repeat(20),
    injectBudgetChars: 8000, injectBudgetFromWindow: true, injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03 }
  const cfg144 = runCase({ ...base8, waterLevelWindow: 0, waterLevelWindowTokens: 144000 })
  const cfg1m = runCase({ ...base8, waterLevelWindow: 0, waterLevelWindowTokens: 1000000 })
  const stateWins = runCase({ ...base8, waterLevelWindow: 1000000, waterLevelWindowTokens: 144000 })
  ok(cfg144.out.length < cfg1m.out.length, 'A13-8a ★ 运行时窗口缺失时回落配置窗口：cfg144K < cfg1M', cfg144.out.length + ' vs ' + cfg1m.out.length)
  eq(stateWins.out.length, cfg144.out.length, 'A13-8b ★ 手动配置优先于运行时探测：state=1M 但 cfg=144K ⇒ 按 144K 算（与纯 cfg144K 同长）')
}
console.log('[A13-9] ★P1-2a 接线守卫：refresh 必须解析窗口（否则比例预算在纯对话会话恒旁路）')
{
  // 说明：这是**接线守卫**（源码级），不是行为判据 —— 行为侧由 A13-7/8 覆盖。
  //   它钉的是「_doRefresh 里补窗口解析」这条接线不被后续重构静默移除；
  //   负控：删掉该 if 块或改掉调用名，本条即红。
  ok(SRC.includes('if (!Number(this.state.waterLevelWindow))'), 'A13-9a refresh 内有「窗口为空才解析」的守卫条件')
  ok(SRC.includes('waterWindowForSession(String(sidWin))'), 'A13-9b refresh 内**按会话**解析窗口（waterWindowForSession，带 sessionId）')
  ok(SRC.includes('this.state.waterLevelWindow = Number(wiWin.window)'), 'A13-9c 解析结果写回 state.waterLevelWindow（注入侧唯一读取源）')
}
console.log('[A13-10] ★2026-12-07 修：轻量档下分项限额须计入段标题开销（否则 recent-logs 被整段丢）')
{
  // 场景按**实测 live 几何**构造：Tier-0 目录 ~1.3K（实测 1,276）+ 事件卡 must 段 ~300，
  // 使 memoryReferences 总量落在两条限额之间：含标题开销 5,478（不丢）/ 不含 4,918（丢 recent-logs）。
  const LONG_USER10 = Array.from({ length: 200 }, (_, i) => '用户级规则第' + i + '条：轻量档下限额验证，每行独立不复读。').join('\n')
  const LONG_NOTES10 = Array.from({ length: 200 }, (_, i) => '项目决策第' + i + '条：日志尾部必须保住。').join('\n')
  const logs10 = Array.from({ length: 160 }, (_, i) => ({ date: '2026-10-17', text: '日志行第' + i + '条：用于压满分项限额，验证标题开销。' }))
  const PLAN10 = Array.from({ length: 80 }, (_, i) => '## 白板卡第' + i + '张：压满分项限额用。').join('\n')
  const REFL10 = Array.from({ length: 300 }, (_, i) => '反思行第' + i + '条：压满分项限额用。').join('\n')
  const r144b = runCase({ userText: LONG_USER10, notesText: LONG_NOTES10, recentLogs: logs10,
    planText: PLAN10, latestHandoffText: PLAN10, latestReflection: REFL10, latestReflectionDate: '2026-10-16',
    eventCardsBlock: '事件卡'.repeat(100),
    tier0LayerText: 'Tier-0 目录行'.repeat(160), waterLevelWindow: 144000, injectBudgetChars: 8000,
    injectBudgetFromWindow: true, injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03,
    handoffEnabled: true, handoffPlanChars: 1200, handoffLedgerChars: 800 })
  const dropped10 = (r144b.segs || []).filter((s) => String(s.name).endsWith('(dropped)')).map((s) => String(s.name))
  ok(!!r144b.out && r144b.out.length > 0, 'A13-10a 前提：144K 轻量档场景可渲染')
  // ★A13-10b 语义演进（用户裁定 2A 后）：total 硬门会跨桶按优先级丢 low/normal ⇒ 该场景丢弃属预期；
  //   本判据改为守住「丢弃原因全部是 over-total-cap-dropped（跨桶硬门），而非分项限额 over-limit-dropped」——
  //   即 memRefLimit 的标题开销修复仍然成立（分项限额不丢日志）。
  const reasons10 = ((r144b.full && r144b.full.dropped) || []).map((d) => [d.kind, d.reason])
  ok(reasons10.every(([k, reason]) => reason === 'over-total-cap-dropped'), 'A13-10b ★（演进）丢弃全部来自 total 硬门（分项限额仍不丢日志）', JSON.stringify(reasons10))
  ok(((r144b.full && r144b.full.chars.total) || 0) > 0, 'A13-10c 注入账本非空（total 账照常记账）')
}

console.log('[A13-11] ★P1-1 硬门 phase 1：otherDynamic 未显式配置时按本轮预算派生上限')
const SKILLS = Array.from({ length: 50 }, (_, i) => '技能条目' + i + '：给 KiCad 差分对补等长蛇形而不同时弄坏阻抗（id=proc_pre_da5）。').join('\n')
{
  // G1 小窗口（32K ⇒ budget=1,200）：技能库（normal）必须被派生上限整段丢弃，must 框架行保留
  const r = runCase({ waterLevelWindowTokens: 32768, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03, skillsCatalogText: SKILLS })
  const dropped = (r.env.dropped || []).map((d) => d.kind)
  ok(dropped.indexOf('skills-catalog') >= 0, 'A13-11a ★ 小窗口下技能库被派生上限丢弃（other ≤ budget 生效）', JSON.stringify(dropped))
  ok(String(r.out).indexOf('技能条目49') < 0, 'A13-11b 被丢技能库内容不在注入文本里')
  ok(String(r.out).indexOf('</memory_system>') >= 0, 'A13-11c must 框架尾行仍保留（must 不丢）')
  ok((r.full && r.full.degradations || r.env.degradations || []).some((d) => d.code === 'over-limit-dropped' && d.bucket === 'otherDynamic'), 'A13-11d 丢弃可见（over-limit-dropped 降级，不静默）')
}
{
  // G2 大窗口（1M ⇒ budget=12,000）：派生上限不咬人，技能库保留
  const r = runCase({ waterLevelWindowTokens: 1000000, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03, skillsCatalogText: SKILLS })
  const dropped = (r.env.dropped || []).map((d) => d.kind)
  ok(dropped.indexOf('skills-catalog') < 0, 'A13-11e ★ 大窗口下技能库保留（派生上限不误伤）', JSON.stringify(dropped))
  ok(String(r.out).indexOf('技能条目49') >= 0, 'A13-11f 技能库内容在注入文本里')
}
{
  // G3 显式配置最优先：小窗口 + 显式 5000 ⇒ 派生被跳过，技能库保留
  const r = runCase({ waterLevelWindowTokens: 32768, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03, skillsCatalogText: SKILLS, otherDynamicBudgetChars: 5000 })
  ok(r.full && r.full.limits.otherDynamic === 5000, 'A13-11g ★ 显式 otherDynamicBudgetChars 最优先（other 限额 = 显式值，非派生 budget）', r.full && r.full.limits.otherDynamic)
  const reasonsG = ((r.full && r.full.dropped) || []).filter((d) => d.kind === 'skills-catalog').map((d) => d.reason)
  ok(reasonsG.every((reason) => reason === 'over-total-cap-dropped'), 'A13-11g2 skills 若被丢，原因必为 total 硬门（非 other 派生分项限额）', JSON.stringify(reasonsG))
}
{
  // G4 关窗回退路径逐字节旧口径：窗口未知 ⇒ 不派生，技能库保留
  const r = runCase({ waterLevelWindowTokens: 0, skillsCatalogText: SKILLS })
  const dropped = (r.env.dropped || []).map((d) => d.kind)
  ok(dropped.indexOf('skills-catalog') < 0, 'A13-11h ★ 窗口未知（budgetFromWindow=false）不派生（旧路径不变）', JSON.stringify(dropped))
}
{
  // G5 显式关闭派生开关：otherDynamicFromBudget=false ⇒ 回到「未配置即不设限」
  const r = runCase({ waterLevelWindowTokens: 32768, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03, skillsCatalogText: SKILLS, otherDynamicFromBudget: false })
  ok(r.full && r.full.limits.otherDynamic === null, 'A13-11i ★ otherDynamicFromBudget=false ⇒ other 无派生限额（未配置即不设限）', r.full && r.full.limits.otherDynamic)
  const reasonsI = ((r.full && r.full.dropped) || []).filter((d) => d.kind === 'skills-catalog').map((d) => d.reason)
  ok(reasonsI.every((reason) => reason === 'over-total-cap-dropped'), 'A13-11i2 skills 若被丢，原因必为 total 硬门（非 other 分项限额）', JSON.stringify(reasonsI))
}
console.log('[A13-12] ★P1-1 硬门 phase 2（用户裁定 2A）：total 级硬门 + must 截到下限')
{
  // H1 小窗口（32K ⇒ budget 1,200 ⇒ totalHardCap 1,440）：跨桶先丢 low（recent-logs），再把内容型 must 截到下限
  const r = runCase({ waterLevelWindowTokens: 32768, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03,
    userText: Array.from({ length: 40 }, (_, i) => '用户级硬性约束第' + i + '条：跨项目规则必须长期遵守。').join('\n'),
    notesText: '', skillsCatalogText: '技能条目'.repeat(400) })
  const dropped2 = (r.env.dropped || [])
  const fullDropped2 = (r.full && r.full.dropped || [])
  ok(fullDropped2.some((d) => d.kind === 'recent-logs' && d.reason === 'over-total-cap-dropped'), 'A13-12a ★ 跨桶丢弃 low（recent-logs，reason=over-total-cap-dropped）', JSON.stringify(fullDropped2.map((d) => [d.kind, d.reason])))
  const trunc2 = (r.full && r.full.truncated || [])
  const umTrim = trunc2.find((t) => t.kind === 'user-memory' && t.reason === 'over-total-cap-truncated')
  ok(!!umTrim, 'A13-12b ★ 内容型 must 截到下限（user-memory，over-total-cap-truncated）', JSON.stringify(trunc2.map((t) => [t.kind, t.reason])))
  if (umTrim) ok(umTrim.charsAfter <= 400, 'A13-12c ★ 截后 ≤ 可见性下限 400', umTrim.charsAfter)
  ok(String(r.out).indexOf('已按总预算截到可见性下限') >= 0, 'A13-12d 截断标记可见（用户裁定 2A 留痕）')
  const codes2 = ((r.full && r.full.degradations) || []).map((d) => d.code)
  ok(codes2.indexOf('over-total-cap') >= 0 || (r.full && r.full.chars.total <= 1440), 'A13-12e 要么压到硬门内、要么如实报告 over-total-cap', JSON.stringify({ total: r.full && r.full.chars.total, codes: codes2 }))
  ok((trunc2.every((t) => t.kind !== 'frame-head' && t.kind !== 'frame-tail' && t.kind !== 'frame-inscription')), 'A13-12f ★ 结构性 must 框架行不被截（2A 只动内容型）', JSON.stringify(trunc2.map((t) => t.kind)))
}
{
  // H2 大窗口（1M ⇒ budget 12,000 ⇒ 硬门 14,400）：与 1M 并行、通常不触发
  const r = runCase({ waterLevelWindowTokens: 1000000, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03,
    userText: Array.from({ length: 40 }, (_, i) => '用户级硬性约束第' + i + '条：跨项目规则必须长期遵守。').join('\n'),
    notesText: '', skillsCatalogText: '技能条目'.repeat(400) })
  const dropped2 = (r.env.dropped || []).map((d) => d.kind + ':' + String(d.reason))
  ok(dropped2.every((x) => x.indexOf('over-total-cap') < 0), 'A13-12g ★ 1M 窗口不触发 total 硬门（并行不误伤）', JSON.stringify(dropped2))
}
{
  // H3 关窗回退：窗口未知 ⇒ 不传 totalHardCap ⇒ 无任何 over-total-cap* 码（旧契约逐字节）
  const r = runCase({ waterLevelWindowTokens: 0,
    userText: Array.from({ length: 40 }, (_, i) => '用户级硬性约束第' + i + '条：跨项目规则必须长期遵守。').join('\n'),
    notesText: '', skillsCatalogText: '技能条目'.repeat(400) })
  const codes3 = ((r.full && r.full.degradations) || []).map((d) => d.code)
  ok(codes3.every((c) => String(c).indexOf('over-total-cap') < 0), 'A13-12h ★ 窗口未知不启用 total 硬门（旧路径不变）', JSON.stringify(codes3))
}

console.log('[A13-13] ★P1-1 验收修：预算可见性口径必须与硬门同源（1M 不误报 over-budget-total）')
// ⚠ 夹具必须声明在块外：A13-13a/13b 与 13c/13d 是两个独立块，块内 const 跨不过去（首版踩过 ReferenceError）。
const U13 = Array.from({ length: 120 }, (_, i) => '用户级硬性约束第' + i + '条：跨项目规则必须长期遵守，不得绕过记忆写入纪律。').join('\n')
const P13 = Array.from({ length: 200 }, (_, i) => '白板第' + i + '节：项目全貌与结构事实，含架构决策与发布边界。').join('\n')
const R13 = Array.from({ length: 200 }, (_, i) => '日志第' + i + '行：完成了阶段性工作并复跑全量判据，记录实测读数与归因。').join('\n')
const F13 = '## 成果回顾\n' + '反思条目：判据必须带运行时留痕，且几何要可区分。'.repeat(40)
{
  // 造一份「总量 > 旧绝对常量 8,000 但 < 1M 真实预算 12,000」的真实内容
  // 几何：窗口 1M ⇒ sub=(12000-500)/4≈2875；填满 user/plan/ledger/logs 四段 ⇒ 总量落在 (8,000, 12,000]
  const r = runCase({ waterLevelWindowTokens: 1000000, injectBudgetFromWindow: true,
    injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03, injectBudgetChars: 8000,
    userText: U13, notesText: '', planText: P13, latestHandoffText: P13,
    latestReflection: F13, latestReflectionDate: '2026-10-16', recentLogs: [{ date: '2026-10-17', text: R13 }],
    handoffEnabled: true, handoffPlanChars: 2800, handoffLedgerChars: 2800 })
  const total = r.full ? r.full.chars.total : -1
  ok(total > 8000 && total <= 12000, 'A13-13a 前提：总量落在（旧常量 8,000, 真实预算 12,000] 区间内', total)
  const codes = ((r.full && r.full.degradations) || []).map((d) => d.code)
  ok(codes.indexOf('over-budget-total') < 0, 'A13-13b ★ 1M 窗口下不再误报 over-budget-total（可见性口径 = 比例预算）', JSON.stringify(codes))
}
{
  // 关窗回退：窗口未知 ⇒ budgetChars 仍等于 max(injectBudgetChars, 400) = 旧常量 ⇒ 行为逐字节不变
  const r = runCase({ waterLevelWindowTokens: 0, injectBudgetChars: 8000, userText: U13, notesText: '',
    planText: P13, latestHandoffText: P13, latestReflection: F13, latestReflectionDate: '2026-10-16',
    recentLogs: [{ date: '2026-10-17', text: R13 }], handoffEnabled: true, handoffPlanChars: 2800, handoffLedgerChars: 2800 })
  const codes = ((r.full && r.full.degradations) || []).map((d) => d.code)
  const total = r.full ? r.full.chars.total : -1
  ok(total > 8000, 'A13-13c 前提：回退路径总量 > 8,000', total)
  ok(codes.indexOf('over-budget-total') >= 0, 'A13-13d ★ 关窗回退仍按旧常量报超预算（回退路径行为不变）', JSON.stringify(codes))
}

console.log('\n[A13] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail ? 1 : 0)
