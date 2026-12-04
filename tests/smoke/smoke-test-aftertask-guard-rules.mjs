/**
 * ★2026-12-04 用户裁定「10 分钟打断兜底 + 改成我们设定的条件」。
 *
 * 缺陷/缺口：afterTask 模式等的是「源会话回合变 idle」这个确定性信号；目标是永不结束的长任务时，
 * 该信号不会到来，唯一出路是 expiresAt 兜底。旧兜底 = 「时间到就无条件打断并接续」，判据是**时钟**，
 * 与用户配置的接续条件（autoContinueRules）毫无关系。真机实测：3 天 140 轮的目标，被每 30 分钟强插一次，
 * 已滚到「接续 #22」。
 *
 * 本次改动（lib/index.js）：
 *   ① 兜底上限默认 1800s → **600s（10 分钟）**（DEFAULT_CONFIG + guardSec 回落字面量两处）。
 *   ② 兜底到期时**先用我们设定的条件复核**（_afterTaskGuardRulesMetPre）：
 *      条件仍满足 ⇒ 打断接续；条件已不满足 ⇒ **不打断，继续等**。
 *      ③未配置规则 / 取不到 armed.metrics / 求值抛错 ⇒ 返回 true（保持旧的到点即打断，绝不因此永不接续）。
 *
 * 判据分层（缺任一层都可能假绿）：
 *   A 默认值：DEFAULT_CONFIG 的 autoContinueAfterTaskMaxWaitSeconds === 600，且 guardSec 回落字面量是 600。
 *   B 兜底窗口：配置值非法（越界）时按 600s 兜底（真机/老配置没写该键时走这条）。
 *   C 条件仍满足 ⇒ 兜底真打断一次（防「加了条件复核导致永不打断」）。
 *   D 条件不满足 ⇒ **必须不打断**（核心修复点；若 helper 恒 true 则本段必红）。
 *   E 后续条件恢复 ⇒ 下一次 tick 必须能打断（防「一旦拦一次就永久卡死」）。
 *   F 未配置规则 ⇒ 维持旧的到点即打断（行为守恒）。
 *   G 取不到 metrics ⇒ fail-open（保持旧行为）。
 *   H 变异负控：把守卫改成 if(true) ⇒ D 必红；把 600 改回 1800 ⇒ B 必红。变异体须 node --check 通过。
 *
 * 纯 Node、零依赖、不联网。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
let pass = 0, fail = 0
const ok = (cond, name) => { if (cond) { pass++; console.log('  ok - ' + name) } else { fail++; console.error('  FAIL - ' + name) } }
const eq = (a, b, name) => { const ja = JSON.stringify(a), jb = JSON.stringify(b); ok(ja === jb, name + (ja === jb ? '' : ' got=' + ja + ' want=' + jb)) }

const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8').replace(/\r\n/g, '\n')
const tmps = []
const mkroot = (t) => { const d = mkdtempSync(path.join(tmpdir(), 'dam-gr-' + t + '-')); tmps.push(d); return d }
let seq = 0
async function loadEngine(mutations = []) {
  const shim = path.join(ROOT, 'tests', 'lib', 'audit-engine.mjs')
  if (!mutations.length) { delete process.env.DAM_AUDIT_ENGINE_SOURCE; return await import(pathToFileURL(shim).href + '?v=' + (++seq)) }
  let src = SRC
  for (const [from, to] of mutations) {
    const hits = src.split(from).length - 1
    assert.equal(hits, 1, 'mutation anchor must hit exactly once: ' + JSON.stringify(String(from).slice(0, 80)) + ' hits=' + hits)
    src = src.replace(from, to)
  }
  assert.notEqual(src, SRC, 'mutation must change the source')
  const dir = mkroot('mut')
  const f = path.join(dir, 'idx-' + (++seq) + '.mjs')
  writeFileSync(f, src, 'utf8')
  const chk = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
  assert.equal(chk.status, 0, 'mutant must be syntactically valid: ' + (chk.stderr || '').slice(0, 300))
  process.env.DAM_AUDIT_ENGINE_SOURCE = f
  const m = await import(pathToFileURL(shim).href + '?v=' + (++seq))
  delete process.env.DAM_AUDIT_ENGINE_SOURCE
  return m
}
function isolate(tag) {
  const root = mkroot(tag), home = path.join(root, 'home')
  mkdirSync(home, { recursive: true })
  const saved = {}
  for (const k of ['HOME', 'USERPROFILE', 'DSH_HOME']) { saved[k] = process.env[k]; process.env[k] = home }
  return { root, home, restore: () => { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } } }
}
const SID = 'src-1'
/** 手工摆放一个「已到期、回合 running」的 afterTask armed，再驱动 tick。 */
function mkExpired (mod, home, cfgExtra, armedExtra) {
  const eng = new mod.MemoryEngine()
  eng.config = Object.assign({}, eng.config, {
    autoContinueEnabled: true, autoContinueThreshold: 0.75, autoContinueCooldownMinutes: 1,
    autoContinueConfirmSeconds: 35, autoContinueAfterTask: true,
    autoContinueRules: [],
  }, cfgExtra)
  eng.state.ws = home
  eng._agentSvc = { get: () => ({ status: 'running' }) }
  eng.hostAutoContinueCalls = 0
  eng.hostAutoContinue = async function () { this.hostAutoContinueCalls++ }
  eng._autoContState = {
    armed: Object.assign({
      sessionId: SID, edgeAt: Date.now() - 601000, expiresAt: Date.now() - 1000,
      afterTask: true, settleMs: 2000, ratio: 0.8, tokens: 800000, window: 1000000,
      hard: true, hardReason: 'compaction', metrics: null,
    }, armedExtra || {}),
  }
  return eng
}
const agent = { session: { id: SID, header: { id: SID, cwd: '' } } }
const WTURNS = [{ k: 'turns', op: '>=', v: 20 }]

console.log('[A] 默认值：兜底上限 10 分钟（600s）')
{
  const iso = isolate('A')
  try {
    const mod = await loadEngine()
    eq(new mod.MemoryEngine().config.autoContinueAfterTaskMaxWaitSeconds, 600, '★DEFAULT_CONFIG 实际生效值 === 600（旧 1800）')
    eq(SRC.split('autoContinueAfterTaskMaxWaitSeconds: 600,').length - 1, 1, '★默认值字面量恰 1 处且为 600')
    ok(SRC.includes('afterTaskSec >= 60 && afterTaskSec <= 14400 ? afterTaskSec : 600'), '★guardSec 回落字面量同为 600（旧 1800）')
    ok(!SRC.includes('? afterTaskSec : 1800'), '旧 1800 回落字面量已不存在')
  } finally { iso.restore() }
}

console.log('')
console.log('[B] 配置值非法 ⇒ 兜底窗口按 600s（老配置/未写该键走这条）')
{
  const iso = isolate('B')
  try {
    const mod = await loadEngine()
    const eng = new mod.MemoryEngine()
    eng.config = Object.assign({}, eng.config, {
      autoContinueEnabled: true, autoContinueThreshold: 0.75, autoContinueCooldownMinutes: 1,
      autoContinueAfterTask: true, autoContinueAfterTaskMaxWaitSeconds: 10, autoContinueRules: [],
    })
    eng.state.ws = iso.home
    eng._agentSvc = { get: () => ({ status: 'idle' }) }
    const t0 = Date.now()
    eng.armAutoContinue(agent, { ratio: 0.8, hard: false, tokens: 800000, window: 1000000, source: 'auto', modelKnown: true }, { awaitIdle: true })
    const a = eng._autoContState.armed
    const left = a.expiresAt - t0
    ok(left > 590000 && left < 610000, '★越界值(10s) ⇒ 回落到 600s 兜底，实测 ' + Math.round(left / 1000) + 's')
    eq(a.afterTask, true, 'afterTask 仍为 true')
  } finally { iso.restore() }
}

console.log('')
console.log('[C] 条件仍满足 ⇒ 兜底必须真打断一次')
{
  const iso = isolate('C')
  try {
    const mod = await loadEngine()
    const eng = mkExpired(mod, iso.home, { autoContinueRules: WTURNS, autoContinueRuleCombine: 'any' }, { metrics: { turns: 140, steps: 2016, tokens: 8e8, ratio: 0.4871, compactions: 8, compactionsAfterBase: 2, baseMet: true } })
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 1, '★规则满足(turns 140>=20) ⇒ 兜底到期真执行一次')
  } finally { iso.restore() }
}

console.log('')
console.log('[D] ★核心：条件已不满足 ⇒ 必须不打断（helper 若恒 true 本段必红）')
{
  const iso = isolate('D')
  try {
    const mod = await loadEngine()
    const eng = mkExpired(mod, iso.home, { autoContinueRules: WTURNS, autoContinueRuleCombine: 'any' }, { metrics: { turns: 3, steps: 40, tokens: 1000, ratio: 0.1, compactions: 0, compactionsAfterBase: 0, baseMet: false } })
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 0, '★★条件不满足(turns 3<20) ⇒ 不打断 running 回合')
    ok(Number(eng._autoContState.armed.guardBlockedAt) > 0, '★记录 guardBlockedAt（可观测：是「等」不是「丢」）')
    const first = eng._autoContState.armed.guardBlockedAt
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 0, '连续第二次 tick 仍不打断')
    eq(eng._autoContState.armed.guardBlockedAt, first, 'guardBlockedAt 只记首次（不每 15s 刷 diag）')
  } finally { iso.restore() }
}

console.log('')
console.log('[E] 条件后来恢复 ⇒ 下一次 tick 必须能打断（防「拦一次就永久卡死」）')
{
  const iso = isolate('E')
  try {
    const mod = await loadEngine()
    const eng = mkExpired(mod, iso.home, { autoContinueRules: WTURNS, autoContinueRuleCombine: 'any' }, { metrics: { turns: 3 } })
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 0, '先：条件不满足 ⇒ 等')
    eng._autoContState.armed.metrics = { turns: 140 }
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 1, '★后：条件满足 ⇒ 同一 armed 下一次 tick 即打断（非永久阻断）')
    eq(eng._autoContState.armed === null || eng._autoContState.armed.guardBlockedAt === 0 || eng._autoContState.armed.guardBlockedAt === undefined, true, '打断路径清掉 guardBlockedAt 标记')
  } finally { iso.restore() }
}

console.log('')
console.log('[F] 未配置规则 ⇒ 维持旧的到点即打断（行为守恒）')
{
  const iso = isolate('F')
  try {
    const mod = await loadEngine()
    const eng = mkExpired(mod, iso.home, { autoContinueRules: [] }, { metrics: { turns: 0 } })
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 1, '★rules=[] ⇒ 到点即打断（与改动前逐字节一致）')
  } finally { iso.restore() }
}

console.log('')
console.log('[G] 取不到 armed.metrics ⇒ fail-open（保持旧行为，绝不永不接续）')
{
  const iso = isolate('G')
  try {
    const mod = await loadEngine()
    const eng = mkExpired(mod, iso.home, { autoContinueRules: WTURNS, autoContinueRuleCombine: 'any' }, { metrics: null })
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 1, '★metrics 缺失 + 配了规则 ⇒ 仍打断（fail-open）')
  } finally { iso.restore() }
}

console.log('')
console.log('[H] 变异负控：两条真变异 ⇒ 对应判据必红，且变异体 node --check 通过')
{
  // H1：守卫改成 if (true) ⇒ D 段「条件不满足必须不打断」必红
  const G1 = ['if (this._afterTaskGuardRulesMetPre(st.armed)) {', 'if (true) {']
  ok(SRC.includes(G1[0]), 'H1 变异锚点存在（守卫调用行）')
  eq(SRC.split(G1[0]).length - 1, 1, 'H1 守卫调用行恰 1 处（防锚点漂移）')
  const iso = isolate('H1')
  try {
    const mod = await loadEngine([[G1[0], G1[1]]])
    const eng = mkExpired(mod, iso.home, { autoContinueRules: WTURNS, autoContinueRuleCombine: 'any' }, { metrics: { turns: 3 } })
    await eng.tickAutoContinue()
    eq(eng.hostAutoContinueCalls, 1, '★H1 变异体：条件不满足仍打断（D 段判据此时必然不成立 ⇒ 有鉴别力）')
  } finally { iso.restore() }

  // H2：600 回落改回 1800 ⇒ B 段「600s 兜底」必红
  const G2 = ['? afterTaskSec : 600', '? afterTaskSec : 1800']
  ok(SRC.includes(G2[0]), 'H2 变异锚点存在（guardSec 600 回落）')
  eq(SRC.split(G2[0]).length - 1, 1, 'H2 锚点恰 1 处')
  const iso2 = isolate('H2')
  try {
    const mod = await loadEngine([[G2[0], G2[1]]])
    const eng = new mod.MemoryEngine()
    eng.config = Object.assign({}, eng.config, {
      autoContinueEnabled: true, autoContinueThreshold: 0.75, autoContinueCooldownMinutes: 1,
      autoContinueAfterTask: true, autoContinueAfterTaskMaxWaitSeconds: 10, autoContinueRules: [],
    })
    eng.state.ws = iso2.home
    eng._agentSvc = { get: () => ({ status: 'idle' }) }
    const t0 = Date.now()
    eng.armAutoContinue(agent, { ratio: 0.8, hard: false, tokens: 800000, window: 1000000, source: 'auto', modelKnown: true }, { awaitIdle: true })
    const left = eng._autoContState.armed.expiresAt - t0
    ok(left > 1790000, '★H2 变异体：兜底窗口回到 1800s（B 段判据必然不成立），实测 ' + Math.round(left / 1000) + 's')
  } finally { iso2.restore() }
}

for (const d of tmps) { try { rmSync(d, { recursive: true, force: true }) } catch (_) {} }
console.log('')
console.log('[aftertask-guard-rules] PASS ' + pass + ' / FAIL ' + fail)
process.exit(fail ? 1 : 0)
