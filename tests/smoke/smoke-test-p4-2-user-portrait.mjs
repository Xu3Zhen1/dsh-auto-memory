#!/usr/bin/env node
/**
 * smoke-test-p4-2-user-portrait.mjs —— P4-2「用户画像段」（移植上游 user-portrait）判据套件。
 *
 * 上游来源：`Aik358/dsh-auto-memory` main @ 9de89105（v3.4.9）的 `lib/user-portrait.js` 与其
 *   `tests/smoke/smoke-test-v4-h5-user-portrait.mjs`（本套件按 fork 侧接线重写，保留上游承重判据）。
 *
 * 本套件要防的三类假绿（沿用上游的口径）：
 *   ① 只测计算、不测注入 ⇒ 段算出来了但没注入（「只存不用」的注入版）；
 *   ② 只测注入、不测计算 ⇒ 空壳标题也能过；
 *   ③ 只测「能改错」不测「现在真的对」 ⇒ 只证明可被改坏，没证明当前正确。
 *
 * 判据：
 *   U1 stage 口径：只收 accepted/used；retrieved/delivered/mentioned 逐条过滤；逐条而非整批；
 *   U2 分类与配额：三类标题 + 各自配额 + counts；
 *   U3 空值纪律：空输入/无 userPercept/全被过滤 ⇒ **严格空串**（零字节，不出空标题壳）；
 *   U4 规约去重：已在规约层出现的偏好不进画像（否则双耗预算 + 语义越界）；
 *   U5 authorResponse：stage 为空也进（kind 旁路，上游审计缺陷 D2 的修复点）；
 *   U6 截断可观测：超上限 ⇒ truncated=true 且不切断代理对；
 *   U7 接线守卫：refresh 计算 + 注入 push + 配置键 + 零字节纪律（空串不 push）；
 *   U8 ★**真执行注入**（沙箱跑 renderMemoryDynamic）：这一段本轮真踩到假绿 ——
 *      U7 只是源码守卫生，第一版把 push 插在 `if (handoffEnabled && (planText||ledgerText))` **内部**，
 *      源码守卫照样绿、套件 34/0，但沙箱实跑注入里**一个字节都没有**。故必须有 E2E 判据。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const UP = await import(asUrl(path.join(ROOT, 'lib', 'user-portrait.js')))
const { buildUserPortraitPre, PORTRAIT_MAX_CHARS, PORTRAIT_LIMITS } = UP
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok - ' + n + (d == null ? '' : ' >> ' + d)) } else { fail++; console.error('  FAIL - ' + n + (d == null ? '' : ' >> ' + d)) } }
const mkEv = (o) => Object.assign({ id: 'evt_00000001', name: 'e', status: 'active' }, o)
const P = (stage, text, kind) => ({ at: 1, stage, kind: kind || 'preference', text })

console.log('[P4-2/U1] stage 口径：只收 accepted/used，逐条过滤')
{
  const r = buildUserPortraitPre([mkEv({ userPercept: [P('accepted', '偏好甲'), P('used', '用过的乙')] })])
  ok(r.text.includes('偏好甲') && r.text.includes('用过的乙'), 'U1a accepted + used 都进画像', JSON.stringify(r.counts))
  for (const st of ['retrieved', 'delivered', 'mentioned']) {
    ok(buildUserPortraitPre([mkEv({ userPercept: [P(st, '噪声-' + st)] })]).text === '', 'U1b stage=' + st + ' 不进画像（严格空串）')
  }
  const mixed = buildUserPortraitPre([mkEv({ userPercept: [P('retrieved', '噪声X'), P('accepted', '真偏好Y')] })])
  ok(mixed.text.includes('真偏好Y') && !mixed.text.includes('噪声X'), 'U1c ★逐条过滤（不是整批放过/整批拒绝）')
}

console.log('[P4-2/U2] 分类与配额')
{
  const r = buildUserPortraitPre([mkEv({ userPercept: [
    P('accepted', '偏好一', 'preference'), P('used', '状态一', 'state'), P('accepted', '目标一', 'unfinished-goal'),
  ] })])
  ok(r.text.includes('偏好：') && r.text.includes('偏好一'), 'U2a 偏好类标题与条目')
  ok(r.text.includes('当前状态：') && r.text.includes('状态一'), 'U2b 当前状态类')
  ok(r.text.includes('未完成目标：') && r.text.includes('目标一'), 'U2c 未完成目标类')
  ok(r.counts.preference === 1 && r.counts.state === 1 && r.counts.unfinished === 1, 'U2d counts 三类各 1', JSON.stringify(r.counts))
  const many = buildUserPortraitPre([mkEv({ userPercept: Array.from({ length: 8 }, (_, i) => P('accepted', '偏好条目' + i + 'xxxx')) })])
  ok(many.counts.preference <= PORTRAIT_LIMITS.preference, 'U2e ★偏好类配额 ≤' + PORTRAIT_LIMITS.preference, String(many.counts.preference))
}

console.log('[P4-2/U3] 空值纪律：严格空串（零字节，不出空标题壳）')
{
  const emptyCases = [
    ['空数组', []], ['undefined', undefined], ['null', null], ['非数组', 'x'],
    ['事件无 userPercept', [mkEv({})]], ['userPercept 空数组', [mkEv({ userPercept: [] })]],
    ['全被 stage 过滤', [mkEv({ userPercept: [P('retrieved', 'x')] })]],
  ]
  for (const [label, input] of emptyCases) {
    const r = buildUserPortraitPre(input)
    ok(r.text === '', 'U3 空值纪律：' + label + ' ⇒ text 严格空串', JSON.stringify(r.text))
  }
}

console.log('[P4-2/U4] 规约去重：已在规约层出现的不重复进画像')
{
  const rule = '绝不对 emulator-5554 执行任何 adb 操作'
  const ev = mkEv({ userPercept: [P('accepted', rule), P('accepted', '用户偏好中文回复')] })
  const noDedupe = buildUserPortraitPre([ev])
  ok(noDedupe.text.includes(rule), 'U4a 前提：不给 excludeIfInRules 时该条会在画像里')
  const deduped = buildUserPortraitPre([ev], { excludeIfInRules: [rule] })
  ok(!deduped.text.includes(rule), 'U4b ★与规约重复的条目被挡下（不双耗预算）', JSON.stringify({ excludedByRules: deduped.excludedByRules }))
  ok(deduped.text.includes('用户偏好中文回复'), 'U4c 不误杀其它条目（反向证据）')
  ok(Number(deduped.excludedByRules) === 1, 'U4d 去重计数可观测（excludedByRules=1）', String(deduped.excludedByRules))
}

console.log('[P4-2/U5] authorResponse：stage 为空也进（kind 旁路）')
{
  const r = buildUserPortraitPre([mkEv({ userPercept: [{ at: 1, kind: 'authorResponse', text: '这个方案我不同意' }] })])
  ok(r.text.includes('这个方案我不同意'), 'U5a ★stage 缺失但 kind=authorResponse ⇒ 仍然进画像', JSON.stringify(r.text))
  ok(r.text.includes('作者回应：'), 'U5b 有独立的「作者回应」分类（不混进偏好）')
}

console.log('[P4-2/U6] 截断可观测 + 代理对不被切断')
{
  const long = '很长的偏好描述'.repeat(80)
  const r = buildUserPortraitPre([mkEv({ userPercept: [P('accepted', long)] })], { maxChars: 120 })
  ok(r.text.length <= 120, 'U6a 整段 ≤ maxChars', String(r.text.length))
  ok(r.truncated === true, 'U6b ★截断可观测（truncated=true，不静默丢）', String(r.truncated))
  // 真判据：**孤代理**检测（高代理后必须跟低代理；低代理前必须是高代理）。
  //   旧版写成 `!re.test(...) || true` 是恒真式（自欺），此处改成独立函数并配变异。
  const hasLoneSurrogate = (t) => {
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i)
      if (c >= 0xd800 && c <= 0xdbff) { const n = t.charCodeAt(i + 1); if (!(n >= 0xdc00 && n <= 0xdfff)) return true; i++ }
      else if (c >= 0xdc00 && c <= 0xdfff) return true
    }
    return false
  }
  const emoji = '😀'.repeat(200)
  const r2 = buildUserPortraitPre([mkEv({ userPercept: [P('accepted', emoji)] })], { maxChars: 40 })
  ok(!hasLoneSurrogate(r2.text), 'U6c ★代理对未被切半（无孤代理）', JSON.stringify(r2.text.slice(-6)))
  ok(r2.text.indexOf('\uFFFD') < 0, 'U6d 输出不含替换字符', JSON.stringify(r2.text.slice(-6)))
}

console.log('[P4-2/U7] ★接线：refresh 计算 + 注入 push + 配置键 + 零字节纪律')
ok(SRC.indexOf("from './user-portrait.js'") >= 0, 'U7a index.js 导入画像模块')
ok(SRC.indexOf('buildUserPortraitPre(_evEvents') >= 0, 'U7b refresh 用「同一份事件集合」计算画像（零额外 IO）')
ok(SRC.indexOf("pushPart('memoryReferences', 'user-portrait'") >= 0, 'U7c 注入侧真的 push 了 user-portrait 段')
ok(/if \(s\.userPortraitBlock\) \{/.test(SRC), 'U7d ★零字节纪律：空串不 push（连标题都不出）')
ok(SRC.indexOf('userPortraitEnabled: true') >= 0 && SRC.indexOf('userPortraitMaxChars: 600') >= 0, 'U7e 配置键：userPortraitEnabled/userPortraitMaxChars')
ok(SRC.indexOf('excludeIfInRules: portraitRules') >= 0, 'U7f 接线把规约层文本传给去重（否则 U4 的防护在 live 上不生效）')
ok(SRC.indexOf('userPortraitMeta') >= 0, 'U7g 画像账挂 state（counts/dropped/truncated/excludedByRules 可观测）')


console.log('[P4-2/W] 写入路径（P4-2b）：用户表态 → 事件库 → 画像')
{
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const ES = await import(asUrl(path.join(ROOT, 'lib', 'event-store.js')))
  const dir = mkdtempSync(path.join(tmpdir(), 'dam-p42-w-'))
  const storePath = path.join(dir, 'event-store.json')
  try {
    const created = await ES.eventStorePre.create(storePath, { name: '写入路径自证事件', summary: 'P4-2b' })
    const evId = created && created.event && created.event.id ? created.event.id : (created && created.id)
    ok(!!evId, 'W0 事件创建成功（真 store）', String(evId))
    await ES.eventStorePre.append(storePath, evId, { userPercept: { kind: 'preference', stage: 'accepted', text: '用户偏好中文回复' } })
    let d2ok = true, d2err = ''
    try { await ES.eventStorePre.append(storePath, evId, { userPercept: { kind: 'authorResponse', text: '这个方案我不同意' } }) }
    catch (e) { d2ok = false; d2err = String((e && e.message) || e) }
    ok(d2ok, 'W1 ★缺 stage 的 authorResponse 能落盘（store 侧缺省 mentioned，不是硬拒）', d2err)
    // ★与 refresh() 完全同一读法（withPercept:true）—— 本轮实测：默认投影里没有 userPercept，
    //   用默认参数测「写→读→画像」会假绿（画像恒空但测试照样过）。
    const st = await ES.eventStorePre.list(storePath, { all: true, withPercept: true })
    const evs = Array.isArray(st && st.events) ? st.events : []
    const one = evs.find((e) => e.id === evId)
    const percepts = (one && Array.isArray(one.userPercept)) ? one.userPercept : []
    ok(percepts.length >= 2, 'W2 list(withPercept:true) 能读回 userPercept（写→读链路通）', String(percepts.length))
    ok(percepts.some((p) => p && p.stage === 'mentioned'), 'W2b 缺 stage 的被归一为 mentioned（可观测，不是静默丢）', JSON.stringify(percepts.map((p) => p && p.stage)))
    const plain = await ES.eventStorePre.list(storePath, { all: true })
    const plainOne = (plain && plain.events || []).find((e) => e.id === evId)
    ok(!plainOne || plainOne.userPercept === undefined, 'W2c ★对照：默认投影确实**不含** userPercept（证明 withPercept 开关承重，不是可省）')
    const portrait = buildUserPortraitPre(evs)
    ok(portrait.text.includes('用户偏好中文回复'), 'W3 ★★端到端：写进去的 accepted 观察**出现在画像段**')
    ok(portrait.text.includes('这个方案我不同意'), 'W4 ★★端到端：缺 stage 的 authorResponse 也进画像（两端口径一致）')
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch (_) {} }
  ok(SRC.indexOf('userPercept: { type:') >= 0, 'W5 memory_event 工具 schema 暴露 userPercept')
  ok(/if \(a\.userPercept != null\)/.test(SRC), 'W6 eventOp 读取入参 userPercept')
  ok(SRC.indexOf('userPercept: percept') >= 0, 'W7 ★透传给 eventStorePre.append（少了它 schema 等于摆设）')
  ok(SRC.indexOf('userPercept 必须是') >= 0, 'W8 数组入参有明确报错（不静默）')
  ok(SRC.indexOf('{ all: true, withPercept: true }') >= 0, 'W9 ★refresh 读事件库时带 withPercept:true（少了它：库里有关观察、画像恒为空）')
}

console.log('[P4-2/U8] ★真执行注入（沙箱跑 renderMemoryDynamic，防「源码有、注入无」的假绿）')
{
  const DYN = (() => {
    const start = SRC.indexOf('renderMemoryDynamic(context) {')
    let depth = 0, end = -1
    for (let i = start + 'renderMemoryDynamic(context) {'.length - 1; i < SRC.length; i++) {
      if (SRC[i] === '{') depth++
      else if (SRC[i] === '}') { depth--; if (depth === 0) { end = i; break } }
    }
    return SRC.slice(start, end + 1)
  })()
  const grab = (name) => {
    const lines = SRC.split('\n')
    let li = lines.findIndex((l) => { const t = l.trim(); return t.startsWith('const ' + name + ' ') || t.startsWith('const ' + name + '=') || t.startsWith('function ' + name + '(') || t.startsWith('var ' + name + ' ') || t.startsWith('export const ' + name) })
    if (li < 0) return ''
    let buf = '', depth = 0, started = false
    for (; li < lines.length; li++) {
      buf += lines[li] + '\n'
      for (const ch of lines[li]) { if (ch === '(' || ch === '{') { depth++; started = true } else if (ch === ')' || ch === '}') depth-- }
      if (started && depth <= 0) break
      if (!started && / = \//.test(lines[li])) break
    }
    return buf
  }
  const helpers = ['pad', 'DEFAULT_PROMPT_LAYERS', 'neutralizePromptTemplateVars', 'truncateHead', 'truncateLinesBounded', 'sanitizeForInjection', 'scrubJunkLines', 'reflectionDigest', 'mojibakeDensity', 'MOJIBAKE_RE', 'detectStutter', 'hasStutter', 'BASE64_LINE', 'todayStr'].map(grab).join('\n')
    + '\nconst DEFAULT_WATER_LEVEL_THRESHOLD = 0.75\nconst DEFAULT_AUTO_CONTINUE_THRESHOLD = 0.75\n'
    + readFileSync(path.join(ROOT, 'lib', 'injection-policy.js'), 'utf8').replace(/^export /gm, '')
    + '\n' + readFileSync(path.join(ROOT, 'lib', 'memory-envelope.js'), 'utf8').replace(/^export /gm, '')
    + '\n' + readFileSync(path.join(ROOT, 'lib', 'inject-guard.js'), 'utf8').replace(/^export /gm, '')
  const sb = new Function(helpers + '\nreturn {' + DYN + '};')()
  const render = sb['renderMemoryDynamic']
  const mk = (portrait) => ({
    state: {
      ws: 'D:\\proj', recentLogs: [{ date: '2026-12-11', text: '正常日志'.repeat(20) }],
      latestReflection: '', latestReflectionDate: '', userText: '用户约定：回复中文',
      notesText: '## 一\n笔记'.repeat(5), planText: '', latestHandoffText: '', workspaceMap: [],
      todayGreeting: '', calendarText: '', tier0LayerText: '', eventCardsBlock: '',
      userPortraitBlock: portrait, waterLevelWindow: 0,
    },
    config: {
      injectBudgetChars: 8000, handoffEnabled: false, handoffPlanChars: 500, handoffLedgerChars: 400,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off',
      notesIndexEnabled: true, mustVisibleMinChars: 400,
    },
    memToday: () => '2026-12-11', parseCalendar: () => [], runtimes: { values: () => [] },
    isUnattendedNow: () => false, external: { cache: [] },
  })
  const PORTRAIT = '[用户画像 — 这是谁（跨事件聚合）]\n· 偏好：\n  - 用户偏好中文回复'
  const withP = String(render.call(mk(PORTRAIT), { agent: { id: 'x' } }) || '')
  const without = String(render.call(mk(''), { agent: { id: 'x' } }) || '')
  ok(withP.includes('[用户画像]'), 'U8a ★画像段**真的进了**注入文本', String(withP.length))
  ok(withP.includes('用户偏好中文回复'), 'U8b 条目正文在注入里（不是空壳标题）')
  ok(!without.includes('[用户画像]'), 'U8c 空串 ⇒ 注入里**没有**该段（零字节纪律的接收端证据）')
  ok(withP.length > without.length, 'U8d 有/无画像的注入长度真的有差（不是恒等）', String(withP.length) + ' vs ' + String(without.length))
  // ★本判据的鉴别力自证：把 push 挪回 handoff 分支内（=本轮踩到的真实缺陷形态）⇒ U8a/U8b 必红
  const DP = (() => {
    const start = SRC.indexOf('renderMemoryDynamic(context) {')
    let depth = 0, end = -1
    for (let i = start + 'renderMemoryDynamic(context) {'.length - 1; i < SRC.length; i++) {
      if (SRC[i] === '{') depth++
      else if (SRC[i] === '}') { depth--; if (depth === 0) { end = i; break } }
    }
    const body = SRC.slice(start, end + 1)
    const block = "    if (s.userPortraitBlock) {\n      pushPart('memoryReferences', 'user-portrait', '\\n[用户画像]\\n' + s.userPortraitBlock, 'normal')\n    }"
    const stripped = body.split(block).join('')
    const hk = stripped.indexOf("if (cfg.handoffEnabled !== false && (s.planText || s.latestHandoffText)) {")
    if (hk < 0) return ''
    let i = stripped.indexOf('{', hk), d = 0, close = -1
    for (; i < stripped.length; i++) { if (stripped[i] === '{') d++; else if (stripped[i] === '}') { d--; if (d === 0) { close = i; break } } }
    return stripped.slice(0, close) + '\n' + block + '\n' + stripped.slice(close)
  })()
  if (!DP) { ok(false, 'U8e 变异体构造失败（锚点漂移，需同步更新本判据）') } else {
    const sb2 = new Function(helpers + '\nreturn {' + DP + '};')()
    const mp = String(sb2['renderMemoryDynamic'].call(mk(PORTRAIT), { agent: { id: 'x' } }) || '')
    ok(!mp.includes('[用户画像]'), 'U8e ★变异自证：push 挪回 handoff 分支内 ⇒ 画像**注入不到**（本判据真有鉴别力）', String(mp.length))
  }
}

console.log('\n[P4-2] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)