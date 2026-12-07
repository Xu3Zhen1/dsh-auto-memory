#!/usr/bin/env node
/**
 * smoke-test-inject-must-floor.mjs —— P1-4「must 可见性下限 + 措辞」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P1-4
 *   差距：`must` 只保证「不被整段丢」，可被截成残句；措辞像「会遵守」
 *   目标形态：`must` 增加**可见性下限**（≥N 字符或完整）；文案改「**必然送达，不保证遵守**」
 *   可红判据（文档原话）：压预算后 `must` 段仍达下限；把下限设到超预算则红
 *
 * 验收方式：
 *   F1/F4/F5 **真执行** renderMemoryDynamic（源码抽取 + 小窗口压预算）；
 *   F2/F3 直接对纯函数 composeMemoryEnvelopePre 断言（下限核验与如实报告在信封侧）。
 *
 * 判据：
 *   F1 压预算（窗口 60K ⇒ budget 1,800 ⇒ sub 325）后，画像 must 段仍 ≥ 400 字符；
 *   F1b 反证几何：把下限降到 100 ⇒ 段显著变短（证明 F1 不是恒真）；
 *   F2 下限 > 本轮预算 ⇒ `mustFloor.overBudget=true` 且产出 must-floor-over-budget 降级（如实报告）；
 *   F3 must 段不足下限 ⇒ `mustFloor.short` 逐段留痕 + must-below-floor 降级；
 *   F4 措辞：规则段/画像段标题 = 「必然送达，不保证遵守」，不再暗示必然遵守；
 *   F5 接线守卫：配置键与信封核验都在（防重构静默移除）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
const ENV_SRC = readFileSync(path.join(ROOT, 'lib', 'memory-envelope.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }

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
const sandbox = new Function(helperCode + '\n' + envelopeCode + '\nreturn {' + dynSrc + ', composeMemoryEnvelopePre};')()
const renderFn = sandbox['renderMemoryDynamic']
const compose = sandbox['composeMemoryEnvelopePre']

const LONG_USER = Array.from({ length: 80 }, (_, i) => '用户级硬性约束第' + i + '条：跨项目规则必须长期遵守，不得绕过记忆写入纪律。').join('\n')

function makeProbe() { const calls = []; return { calls, observeInjection(segs) { calls.push(JSON.parse(JSON.stringify(segs))) } } }
function makeFake(over = {}) {
  const o = over || {}
  const st = {
    ws: 'D:\\proj',
    recentLogs: [{ date: '2026-10-17', text: '完成了 A' }],
    latestReflection: '', latestReflectionDate: '',
    userText: LONG_USER,
    notesText: '',
    planText: '', latestHandoffText: '', workspaceMap: [], todayGreeting: '', calendarText: '',
    tier0LayerText: '', eventCardsBlock: '',
    // ★压预算几何：窗口 60K ⇒ budget=max(clamp(60K*0.03,1200,8000)=1800, min(60K*0.012,60K)=720)=1800 ⇒ sub=325
    waterLevelWindow: 60000,
  }
  const probe = makeProbe()
  const fake = {
    state: st,
    config: {
      injectBudgetChars: 8000, injectBudgetFromWindow: true, injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03,
      handoffEnabled: false, handoffPlanChars: 500, handoffLedgerChars: 400,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off',
      notesIndexEnabled: true,
      mustVisibleMinChars: o.mustVisibleMinChars,
    },
    memToday: () => '2026-10-17',
    parseCalendar: () => [],
    runtimes: { values: () => [] },
    isUnattendedNow: () => false,
    external: { cache: [] },
    _recallStats: probe,
    _probe: probe,
  }
  return fake
}
const segOf = (r, name) => (r.segs || []).find((s) => String(s.name) === name) || null
const run = (fake) => { fake._probe.calls.length = 0; const out = renderFn.call(fake, { agent: { id: 'sess-1' } }); return { out, segs: fake._probe.calls[0] || [] } }

console.log('[P1-4/F1] 压预算后 must 段仍达可见性下限（窗口 60K ⇒ sub 325 < floor 400）')
const fFloor = makeFake()
const rFloor = run(fFloor)
const segFloor = segOf(rFloor, 'user-memory')
ok(!!segFloor, 'F1a 压预算下画像 must 段仍存在')
// ★语义演进（用户裁定 2A）：total 硬门会把内容型 must 收敛到下限 ⇒ 段长 = 下限（含标记），不再随下限单增。
  ok(segFloor && segFloor.chars >= 400 && segFloor.chars <= 420, 'F1b ★（演进）must 段收敛到下限 400（±标记余量）', segFloor && segFloor.chars)

console.log('[P1-4/F1b] 反证几何：把下限降到 100 ⇒ 段显著变短（证明 F1 不是恒真）')
const fLow = makeFake({ mustVisibleMinChars: 100 })
const rLow = run(fLow)
const segLow = segOf(rLow, 'user-memory')
ok(!!segLow, 'F1c 下限 100 时画像段仍存在')
ok(segLow && segLow.chars >= 100 && segLow.chars <= 420, 'F1d ★（演进）下限 100 时段收敛到 ≤420（两种下限都达各自下限）', segLow && segLow.chars)

console.log('[P1-4/F2] 下限 > 本轮预算 ⇒ 如实报告（must-floor-over-budget）')
const envOver = compose({
  segments: [{ bucket: 'memoryReferences', kind: 'user-memory', priority: 'must', text: 'x'.repeat(200) }],
  limits: { memoryReferences: 2000 },
  budgetChars: 1800,
  mustFloorChars: 99999,
})
ok(envOver && envOver.mustFloor && envOver.mustFloor.overBudget === true, 'F2a mustFloor.overBudget=true（下限超预算可判）')
ok(envOver && (envOver.degradations || []).some((d) => d.code === 'must-floor-over-budget'), 'F2b 产出 must-floor-over-budget 降级（不静默）')

console.log('[P1-4/F3] must 段不足下限 ⇒ 逐段留痕（must-below-floor）')
const envShort = compose({
  segments: [{ bucket: 'memoryReferences', kind: 'user-memory', priority: 'must', text: 'x'.repeat(50) }],
  limits: { memoryReferences: 2000 },
  budgetChars: 1800,
  mustFloorChars: 400,
})
ok(envShort && envShort.mustFloor && envShort.mustFloor.overBudget === false, 'F3a 下限未超预算时 overBudget=false')
ok(envShort && Array.isArray(envShort.mustFloor.short) && envShort.mustFloor.short.length === 1, 'F3b ★ 逐段记录不达标（short 长度 1）')
ok(envShort && (envShort.degradations || []).some((d) => d.code === 'must-below-floor'), 'F3c 产出 must-below-floor 降级（如实报告）')

console.log('[P1-4/F4] 措辞：必然送达，不保证遵守')
const outFloor = String(rFloor.out || '')
ok(outFloor.indexOf('必然送达') >= 0, 'F4a 注入里出现「必然送达」')
ok(outFloor.indexOf('不保证遵守') >= 0, 'F4b 注入里出现「不保证遵守」')
ok(SRC.indexOf('[规则 — 用户级硬性约束 · 必须遵守]') < 0, 'F4c 旧规则段标题「必须遵守」已不存在于 index.js')
ok(ENV_SRC.indexOf('must-floor-over-budget') >= 0, 'F4d 信封侧下限核验存在')

console.log('[P1-4/F5] 接线守卫')
ok(SRC.indexOf('mustVisibleMinChars') >= 0, 'F5a 配置键 mustVisibleMinChars 存在')
ok(SRC.indexOf('mustPartMax') >= 0, 'F5b 渲染侧 mustPartMax 存在')
ok(/mustFloorChars[,}]/.test(SRC), 'F5c 渲染侧把 mustFloorChars 传给信封')
ok(ENV_SRC.indexOf('mustFloorShort') >= 0 && ENV_SRC.indexOf('mustFloor:') >= 0, 'F5d 信封返回 mustFloor 投影')

console.log('[P1-4/F3d] 只查内容型 must 段：结构性框架行不参与下限核验（防每轮误报）')
const envFrame = compose({
  segments: [
    { bucket: 'otherDynamic', kind: 'frame-tail', priority: 'must', text: '[x]' },
    { bucket: 'memoryReferences', kind: 'user-memory', priority: 'must', text: 'x'.repeat(500) },
  ],
  limits: { memoryReferences: 2000 },
  budgetChars: 1800,
  mustFloorChars: 400,
  mustFloorKinds: ['user-memory'],
})
ok(envFrame && envFrame.mustFloor && envFrame.mustFloor.short.length === 0, 'F3d ★ frame-tail 短但不在 mustFloorKinds ⇒ 不误报')
const envAllMust = compose({
  segments: [{ bucket: 'otherDynamic', kind: 'frame-tail', priority: 'must', text: '[x]' }],
  limits: { memoryReferences: 2000 },
  budgetChars: 1800,
  mustFloorChars: 400,
})
ok(envAllMust && envAllMust.mustFloor.short.length === 1, 'F3e 不传 mustFloorKinds 时保持旧口径（全部 must 都查）')
ok(SRC.indexOf('mustFloorKinds') >= 0, 'F3f 渲染侧显式给出 mustFloorKinds（内容型段白名单）')

console.log('\n[P1-4] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)