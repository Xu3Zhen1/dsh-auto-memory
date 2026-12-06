#!/usr/bin/env node
/**
 * smoke-test-inject-profile-delta.mjs —— P1-3「画像首轮+增量」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P1-3
 *   差距：画像每轮全量重注
 *   目标形态：会话首轮全量；后续仅注「自上次以来的新增/变更」
 *   可红判据（文档原话）：连续两轮，第二轮画像段 < 首轮 40%，且仍含新增条目
 *
 * 验收方式：**真执行**（不是源码字符串断言）——按仓内既有范式把 renderMemoryDynamic
 * 抽出来执行，注入 _recallStats 探针捕获 observeInjection 的真实入参（段名/字符数）。
 *
 * 判据：
 *   D1 首轮全量：首回合出现 user-memory 段，字符数 > 0；
 *   D2 第二轮 < 首轮 40%，且【仍含新增条目】（文档原话）；
 *   D3 同回合重复装配仍全量（防「多段模型调用导致画像在后段消失」）；
 *   D4 关闭开关 profileInjectEnabled=false ⇒ 逐字节回退旧行为（每轮全量、无 profile-delta）；
 *   D5 无变化 ⇒ 零字节（增量段整段不 push）。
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

// —— 源码抽取器（照抄 smoke-test-handoff.mjs / a13 的既有范式）——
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
const sandbox = new Function(helperCode + '\n' + envelopeCode + '\nreturn {' + dynSrc + '};')()
const renderFn = sandbox['renderMemoryDynamic']

const USER_TEXT = Array.from({ length: 24 }, (_, i) => '用户级画像第' + i + '条：跨项目偏好与硬性约束，每条独立不复读。').join('\n')
const NEW_LINE = '用户级画像第99条：★本轮新增的偏好（增量判据必须看到它）。'

function makeProbe() { const calls = []; return { calls, observeInjection(segs) { calls.push(JSON.parse(JSON.stringify(segs))) } } }
function makeFake(over = {}) {
  const o = over || {}
  const st = {
    ws: 'D:\\proj',
    recentLogs: [{ date: '2026-10-17', text: '完成了 A' }],
    latestReflection: '', latestReflectionDate: '',
    userText: o.userText != null ? o.userText : USER_TEXT,
    notesText: '项目笔记正文'.repeat(10),
    planText: '', latestHandoffText: '', workspaceMap: [], todayGreeting: '', calendarText: '',
    tier0LayerText: '', eventCardsBlock: '', waterLevelWindow: 0,
  }
  if (o.state) Object.assign(st, o.state)
  const probe = makeProbe()
  const fake = {
    state: st,
    config: {
      injectBudgetChars: o.injectBudgetChars || 8000,
      handoffEnabled: false, handoffPlanChars: 500, handoffLedgerChars: 400,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off',
      profileInjectEnabled: o.profileInjectEnabled,
      profileDeltaChars: o.profileDeltaChars,
    },
    // ★接线：生产侧 context.agent 可用，本夹具用「可变回合键」模拟 turnBoundaryKeyPre()。
    //   ⚠ 必须读 fake._turn（运行时可变），不能闭包捕获 o.turnKey —— 否则永远同一回合，
    //     D2 永远走不到增量（本套件第一版就踩了这个夹具缺陷，判据当场变红）。
    _turn: String(o.turnKey || ''),
    memToday: () => '2026-10-17',
    parseCalendar: () => [],
    runtimes: { values: () => [] },
    isUnattendedNow: () => false,
    external: { cache: [] },
    _recallStats: probe,
    _probe: probe,
  }
  fake.turnBoundaryKeyPre = () => (o.turnKeyAlwaysEmpty ? '' : String(fake._turn || ''))
  // ★P1-3 二次修（2026-12-07）接线：runtime 兜底副本 + 判定留痕探针
  //   `currentRuntime()` 是生产引擎的既有方法；夹具必须提供它，否则「标记双读」永远只读 state,
  //   等于没测到兜底路径（本套件第三次踩的夹具缺口：新接线要有对应的假依赖）。
  fake.runtime = {}
  fake.currentRuntime = () => fake.runtime
  fake._diagCalls = []
  fake._profileGateDiag = (info) => { fake._diagCalls.push(JSON.parse(JSON.stringify(info || {}))) }
  return fake
}
const segOf = (r, name) => (r.segs || []).find((s) => String(s.name) === name) || null
const run = (fake, turnKey) => {
  fake._probe.calls.length = 0
  fake._turn = turnKey
  const out = renderFn.call(fake, { agent: { id: 'sess-1' } })
  return { out, segs: fake._probe.calls[0] || [] }
}
/** 带 session 事件的调用（回退键判据用）：回合键由事件里的 turn/start 计数派生。 */
const runWithEvents = (fake, events) => {
  fake._probe.calls.length = 0
  const out = renderFn.call(fake, { agent: { id: 'sess-1', session: { events } } })
  return { out, segs: fake._probe.calls[0] || [] }
}

console.log('[P1-3/D1] 首轮全量：首回合有 user-memory 段')
const f1 = makeFake({ turnKey: 'turn:1' })
// ⚠ 首轮必须显式给回合键：`run()` 会把传入值写进 fake._turn；不传 ⇒ tk='' ⇒ 不写回合标记，
//   后续回合就永远判不出「不是首轮」（本套件第二版踩的第二个夹具缺陷）。
const r1 = run(f1, 'turn:1')
const segFull = segOf(r1, 'user-memory')
ok(!!segFull, 'D1a 首回合出现 user-memory 段')
ok(segFull && segFull.chars > 200, 'D1b 首轮画像是全量（chars > 200）', segFull && segFull.chars)

console.log('[P1-3/D3] 同回合重复装配仍全量（不因第二次装配退化为零增量）')
const r1b = run(f1, 'turn:1')
const segFull2 = segOf(r1b, 'user-memory')
ok(!!segFull2, 'D3a 同回合第二次装配仍出现 user-memory 段')
eq(segFull2 && segFull2.chars, segFull && segFull.chars, 'D3b 同回合两次装配字符数相同（幂等）')
ok(!segOf(r1b, 'profile-delta'), 'D3c 同回合不出现增量段')

console.log('[P1-3/D2] 第二轮：画像段 < 首轮 40%，且仍含新增条目（文档原话）')
// 新回合 + 新增一行
f1.state.userText = USER_TEXT + '\n' + NEW_LINE
const r2 = run(f1, 'turn:2')
const segDelta = segOf(r2, 'profile-delta')
ok(!!segDelta, 'D2a 第二轮出现 profile-delta 段')
ok(!segOf(r2, 'user-memory'), 'D2b 第二轮不再整段重注 user-memory')
ok(segDelta && segDelta.chars * 10 < (segFull && segFull.chars) * 4, 'D2c ★ 第二轮画像段 < 首轮 40%', (segDelta && segDelta.chars) + '/' + (segFull && segFull.chars))
ok(!!(r2.out && r2.out.indexOf('本轮新增的偏好') >= 0), 'D2d ★ 增量段仍含新增条目（新增行出现在注入文本里）')

console.log('[P1-3/D5] 无变化 ⇒ 零字节（增量段整段不 push）')
const r3 = run(f1, 'turn:3')
ok(!segOf(r3, 'profile-delta'), 'D5a 无变化时不出现 profile-delta 段')
ok(!segOf(r3, 'user-memory'), 'D5b 无变化时也不回退成全量')

console.log('[P1-3/D4] 关闭开关 ⇒ 逐字节回退旧行为（每轮全量、无增量段）')
// 同一份内容、不同回合键：关闭开关 ⇒ 两回合注入文本必须**逐字节相同**（=每轮全量重注）。
const fOffA = makeFake({ turnKey: 'turn:1', profileInjectEnabled: false })
const off1 = run(fOffA)
const fOffB = makeFake({ turnKey: 'turn:2', profileInjectEnabled: false })
const off2 = run(fOffB)
ok(!!segOf(off1, 'user-memory'), 'D4a 关闭后首回合仍是 user-memory 全量段')
ok(!!segOf(off2, 'user-memory'), 'D4b 关闭后第二回合仍然重注全量（旧行为）')
ok(!segOf(off2, 'profile-delta'), 'D4c 关闭后不出现增量段')
ok(off1.out === off2.out, 'D4d ★ 关闭开关：两回合（同内容）注入文本逐字节相同（=每轮全量重注）')

console.log('[P1-3/D6] 接线守卫：渲染逻辑与配置键都在（防重构静默移除）')
ok(SRC.includes('profileInjectTurn'), 'D6a state 上有回合标记 profileInjectTurn')
ok(SRC.includes("'profile-delta'"), 'D6b 增量段名 profile-delta 存在')
ok(SRC.includes('profileDeltaChars'), 'D6c 配置键 profileDeltaChars 存在')
ok(SRC.includes('profileInjectEnabled'), 'D6d 开关 profileInjectEnabled 存在')

console.log('[P1-3/D7] 回合键回退源：主源恒空 ⇒ 用 turn/start 计数切增量（live 失效的修法判据）')
const f7 = makeFake({ turnKeyAlwaysEmpty: true })
const ev1 = [{ type: 'turn/start', data: { turn: 1 } }, { type: 'step/start', data: { turn: 1, step: 1 } }]
const r7a = runWithEvents(f7, ev1)
ok(!!segOf(r7a, 'user-memory'), 'D7a 回退键首轮仍是全量 user-memory')
ok(f7.state.profileInjectTurn === 'turn-start:1', 'D7b 回退键写进 state 标记', f7.state.profileInjectTurn)
f7.state.userText = USER_TEXT + '\n' + NEW_LINE
const ev2 = ev1.concat([{ type: 'turn/start', data: { turn: 2 } }])
const r7b = runWithEvents(f7, ev2)
ok(!!segOf(r7b, 'profile-delta'), 'D7c 回退键第二轮出现 profile-delta')
ok(!segOf(r7b, 'user-memory'), 'D7d 回退键第二轮不再整段重注')
ok(!!(r7b.out && r7b.out.indexOf('本轮新增的偏好') >= 0), 'D7e 回退键增量仍含新增条目')

console.log('[P1-3/D8] 标记丢失兜底：state 标记被抹掉但 runtime 副本在 ⇒ 仍判增量')
const f8 = makeFake({ turnKey: 'turn:1' })
run(f8, 'turn:1')
ok(f8.runtime.profileInjectTurn === 'turn:1', 'D8a 首轮同时把标记镜像到 runtime', f8.runtime.profileInjectTurn)
delete f8.state.profileInjectTurn
delete f8.state.profileInjectedLines
f8.state.userText = USER_TEXT + '\n' + NEW_LINE
f8._diagCalls.length = 0
const r8 = run(f8, 'turn:2')
ok(!!segOf(r8, 'profile-delta'), 'D8b state 标记丢失时靠 runtime 副本仍走增量')
const lastDiag = f8._diagCalls[f8._diagCalls.length - 1] || {}
eq(lastDiag.prevSrc, 'runtime', 'D8c diag 明确记录标记来自 runtime 兜底')

console.log('[P1-3/D9] 判定留痕接线（防「live 失效时无任何证据」重演）')
ok(SRC.includes('_profileGateDiag'), 'D9a 判定留痕方法存在')
ok(SRC.includes('this._profileGateDiag({'), 'D9b 渲染函数内调用留痕')
ok(f8._diagCalls.length > 0, 'D9c 渲染真的产出了判定记录', f8._diagCalls.length)

console.log('[P1-3/D10] 主源优先：有回合键时不得被回退源覆盖')
const f10 = makeFake({ turnKey: 'turn:7' })
f10._diagCalls.length = 0
const ev10 = Array.from({ length: 42 }, (_, i) => ({ type: 'turn/start', data: { turn: i + 1 } }))
runWithEvents(f10, ev10)
const d10 = f10._diagCalls[0] || {}
eq(d10.key, 'turn:7', 'D10a 主源 turn 键优先于 turn/start 计数')

console.log('\n[P1-3] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)
