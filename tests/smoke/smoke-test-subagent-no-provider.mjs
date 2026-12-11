/**
 * ★2026-12-05 「智能体团队协作关闭 ⇒ 插件子代理全线静默降级」修复判据
 *
 * 缺陷：DSH 输入框上方「启用智能体团队协作」默认关闭 ⇒ 宿主 subagents.list() 返回空数组
 *   （live probe 2026-12-04T16:26:30Z：providersRaw=[]、api.start=absent、api.startContinuable=absent）
 *   ⇒ 旧实现 provider 仍默认 spawn ⇒ startActivation({provider:'spawn'}) 在空 provider 表里取 .id
 *   ⇒ TypeError「Cannot read properties of undefined (reading 'id')」⇒ 被 catch 成一行日志，
 *   greet/summarize/ws-map/smart-kw/smart-ans/consolidate/consolidate-logs/distill/fold 九个任务静默空结果。
 *
 * 修法两段都要锁：① 能力解析抽成纯函数 lib/subagent-capability.js；② index.js 不可派发即早退并记可读原因。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
let pass = 0, fail = 0
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok   - ' + m) } else { fail++; console.error('  FAIL - ' + m + (extra === undefined ? '' : '  ' + extra)) } }
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' got=' + JSON.stringify(a) + ' want=' + JSON.stringify(b)))

const MOD = path.join(ROOT, 'lib', 'subagent-capability.js')
const cap = await import(pathToFileURL(MOD).href)
const IX = fs.readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
const EMPTY = "''"

console.log('[A] 空清单 + 现代 API ⇒ 不可派发（本机团队协作关闭的真实形态）')
{
  const r = cap.resolveSubagentDispatchPre({ registered: [], hasList: true, hasStartActivation: true, hasLegacyStart: false })
  ok(r.canDispatch === false, '★A canDispatch=false（实得 ' + r.canDispatch + '）')
  eq(r.reason, 'no-provider', '★A reason=no-provider')
  ok(r.providerName === '', 'A 不给 providerName（不再默认 spawn 去撞表）')
}

console.log('')
console.log('[B/C] 清单非空 ⇒ 选择逻辑守恒')
{
  const b = cap.resolveSubagentDispatchPre({ registered: ['spawn', 'codex'], hasList: true, hasStartActivation: true })
  ok(b.canDispatch === true && b.providerName === 'spawn', 'B 含 spawn ⇒ 用 spawn（实得 ' + JSON.stringify(b) + '）')
  const c = cap.resolveSubagentDispatchPre({ registered: ['codex', 'claude'], hasList: true, hasStartActivation: true })
  ok(c.canDispatch === true && c.providerName === 'codex', 'C 不含 spawn ⇒ 取清单首个（实得 ' + c.providerName + '）')
}

console.log('')
console.log('[D] 现代 API 但无 list() ⇒ fail-closed')
{
  const r = cap.resolveSubagentDispatchPre({ registered: undefined, hasList: false, hasStartActivation: true })
  ok(r.canDispatch === false && r.reason === 'no-provider-list', '★D hasList=false ⇒ false / no-provider-list（实得 ' + JSON.stringify(r) + '）')
}

console.log('')
console.log('[E/F] 旧接口兼容 与 无接口边界')
{
  const e = cap.resolveSubagentDispatchPre({ registered: [], hasList: false, hasStartActivation: false, hasLegacyStart: true })
  ok(e.canDispatch === true && e.reason === 'legacy-start' && e.providerName === 'spawn', 'E 只有 start() ⇒ 可派发 / legacy-start（实得 ' + JSON.stringify(e) + '）')
  const f = cap.resolveSubagentDispatchPre({ registered: [], hasList: false, hasStartActivation: false, hasLegacyStart: false })
  ok(f.canDispatch === false && f.reason === 'no-dispatch-api', 'F 两代皆无 ⇒ false / no-dispatch-api')
}

console.log('')
console.log('[G] 接线锁：guard 必须在 startActivation 之前，且早退 + 释放 inflight + 可读原因')
{
  const iCap = IX.indexOf('const _saCap = resolveSubagentDispatchPre(_capInput)')
  const iGuard = IX.indexOf('if (!_saCap.canDispatch) {')
  const iStart = IX.indexOf('run = await callSubagentStartPre(subagents, providerName, {')
  ok(iCap > 0, 'G index.js 调用了 resolveSubagentDispatchPre（i=' + iCap + '）')
  ok(iGuard > iCap, '★G guard 在能力解析之后（i=' + iGuard + '）')
  ok(iStart > iGuard, '★★G startActivation 调用在 guard 之后（start=' + iStart + ' > guard=' + iGuard + '）')
  const guardBody = IX.slice(iGuard, iStart)
  ok(guardBody.includes('return ' + EMPTY), '★G guard 体内 return 空串（不进入派发）')
  ok(guardBody.includes('_wbReleaseInflight()'), '★G 早退前释放 inflight 占位（否则并发闸门漏泄）')
  ok(guardBody.includes('SUBAGENT_REASON_TEXT[_saCap.reason]'), '★G 记录可读原因（把「不可见」变成「可读」）')
  // ★2026-12-05 修：字段必须落在 **subagentProbeContract()**（action=contract 的 live 判读入口），
  //   不能落在 subagentProbeRun()（action=run 真跑探针）—— 首次就把字段放错了，导致「代码已新、probe 仍 null」。
  const iFn = IX.indexOf('async subagentProbeContract() {')
  const iField = IX.indexOf('out.canDispatch = _capProbe.canDispatch')
  // 用「从 contract 方法起点到下一个类方法起点」的切片判定字段确实在该方法体内
  const _nextM = IX.indexOf('\n  async ', iFn + 10)
  const _nextM2 = IX.indexOf('\n  static ', iFn + 10)
  const _end = Math.min(...[_nextM, _nextM2].filter((x) => x > 0), IX.length)
  const _body = IX.slice(iFn, _end)
  ok(iFn > 0 && iField > iFn && _body.includes('out.canDispatch = _capProbe.canDispatch'),
    '★G canDispatch 落在 subagentProbeContract() 方法体内（i=' + iField + '）')
  ok(!IX.includes('rep.canDispatch'), '★G run 探针里不再重复一份（单一真源）')
}

console.log('')
console.log('[I] DSH 0.2.2-rc.5 真形状（providers Map + getProvider，无 list）')
{
  // ★2026-12-12 实测：rc.5 的 subagents 服务没有 list()，实现清单在 providers Map 上。
  //   旧实现只认 list() ⇒ 恒判 no-provider-list ⇒ 九个后台子代理任务全部降级（而派发其实可用）。
  const i1 = cap.resolveSubagentDispatchPre({ hasStartActivation: true, hasGetProvider: true, preferredRegistered: true })
  ok(i1.canDispatch === true && i1.providerName === 'spawn' && i1.reason === 'ok', '★I1 getProvider(spawn) 命中 ⇒ 可派发（rc.5 正路）', JSON.stringify(i1))
  const i2 = cap.resolveSubagentDispatchPre({ hasStartActivation: true, hasGetProvider: true, preferredRegistered: false, providerNames: ['fork'] })
  ok(i2.canDispatch === true && i2.providerName === 'fork', 'I2 preferred 缺失但有实现清单 ⇒ 取清单首个', JSON.stringify(i2))
  const i3 = cap.resolveSubagentDispatchPre({ hasStartActivation: true, hasGetProvider: true, preferredRegistered: false })
  ok(i3.canDispatch === false && i3.reason === 'no-provider', '★I3 反向负控：getProvider 探到空且无清单 ⇒ fail-closed（不误放）', JSON.stringify(i3))
  const i4 = cap.resolveSubagentDispatchPre({ hasStartActivation: true, hasGetProvider: true, preferredRegistered: false, providerNames: ['spawn', 'fork'] })
  ok(i4.canDispatch === true && i4.providerName === 'spawn', 'I4 有清单时优先 preferred=spawn', JSON.stringify(i4))
}

console.log('')
console.log('[J] /debug 的 providers 字段与派发门同源（rc.5 上不再恒空）')
{
  // ★2026-12-12：该字段旧写法 `subagents.list()` 在 rc.5 恒 []，把「字段失真」伪装成「团队协作被禁用」。
  ok(IX.includes('const _pr = probeSubagentCapPre(this._subagents') || IX.includes('const _pr = probeSubagentCapPre(this._subagents, '), 'J1 providers 取数改走 probeSubagentCapPre（与派发门同一真源）')
  ok(!IX.includes('providers = this._subagents && this._subagents.list ? this._subagents.list() : []'), 'J2 旧写法已移除（不留双源）')
  // 真执行：从源码切出 probe 函数 + providers 赋值块，喂 rc.5 形状假宿主
  const iFn = IX.indexOf('function probeSubagentCapPre(')
  let d = 0, endFn = -1
  for (let i = iFn + 'function probeSubagentCapPre('.length - 1; i < IX.length; i++) {
    if (IX[i] === '{') d++
    else if (IX[i] === '}') { d--; if (d === 0) { endFn = i; break } }
  }
  const fnSrc = IX.slice(iFn, endFn + 1)
  const iBlock = IX.indexOf('      if (typeof probeSubagentCapPre === \'function\') {')
  const iBlockEnd = IX.indexOf('    } catch (e) {}', iBlock)
  const blockSrc = iBlock >= 0 ? IX.slice(iBlock, iBlockEnd) : ''
  ok(iFn > 0 && blockSrc.length > 0, 'J3 能从源码切出「probe 函数 + providers 赋值块」（i=' + iFn + '）')
  const rc5 = {
    providers: new Map([['spawn', {}], ['fork', {}]]),
    getProvider (n) { return this.providers.get(n) },
  }
  const legacy = { list: () => ['spawn'] }
  const runBlock = (host) => {
    const code = fnSrc + '\nlet providers = []\n' + blockSrc.replace(/^\s+/gm, '') + '\nreturn providers'
    const fn = new Function('self', 'let self_ = self; const this_ = { _subagents: self };' + code.replace(/this\._subagents/g, 'self'))
    return fn(host)
  }
  const got = runBlock(rc5)
  ok(JSON.stringify(got) === JSON.stringify(['spawn', 'fork']), '★J4 rc.5 真形状 ⇒ providers=[' + "'spawn','fork'" + ']（不再恒空）', JSON.stringify(got))
  const gotLegacy = runBlock(legacy)
  ok(JSON.stringify(gotLegacy) === JSON.stringify(['spawn']), 'J5 旧宿主（有 list、无 getProvider）⇒ 走 list() 兜底', JSON.stringify(gotLegacy))
}

console.log('')
console.log('[H] 变异负控')
{
  const loadMutant = async (file, pairs, label) => {
    let src = fs.readFileSync(file, 'utf8')
    const orig = src
    for (const [from, to] of pairs) {
      const n = src.split(from).length - 1
      assert.equal(n, 1, 'mutation anchor must hit exactly once: ' + JSON.stringify(String(from).slice(0, 60)) + ' hits=' + n)
      src = src.replace(from, to)
    }
    assert.notEqual(src, orig, 'mutation must change the source')
    const f = path.join(ROOT, 'lib', '.__mut_' + label + '_' + path.basename(file))
    fs.writeFileSync(f, src, 'utf8')
    const chk = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
    assert.equal(chk.status, 0, 'mutant must be syntactically valid: ' + (chk.stderr || '').slice(0, 300))
    try { return { mod: await import(pathToFileURL(f).href + '?v=' + Date.now()), src } } finally { try { fs.unlinkSync(f) } catch (_) {} }
  }

  // H1：空清单分支改成「可派发」⇒ A 判据必红
  // ★2026-12-12：锚点随实现更新（旧实现按 registered.length 判定；新实现按 inventory/appendix 判定）。
  // ★2026-12-12：锚点改成「清单合成处」——它是空清单判定链的唯一上游，且全文件唯一。
  const H1 = [
    '  const inventory = providerNames.length ? providerNames : registered',
    "  const inventory = ['spawn']",
  ]
  const h1 = await loadMutant(MOD, [H1], 'cap')
  const r1 = h1.mod.resolveSubagentDispatchPre({ registered: [], hasList: true, hasStartActivation: true })
  ok(r1.canDispatch === true, '★H1 变异体：空清单也报可派发 ⇒ A 段判据必然不成立（有鉴别力；实得 ' + JSON.stringify(r1.canDispatch) + '）')

  // H2：接线 guard 短路 ⇒ G 判据必红（早退形同不存在）
  const H2 = ['if (!_saCap.canDispatch) {', 'if (false && !_saCap.canDispatch) {']
  ok(IX.split(H2[0]).length - 1 === 1, 'H2 接线锚点存在且唯一')
  const h2 = await loadMutant(path.join(ROOT, 'lib', 'index.js'), [H2], 'ix')
  const iGuardM = h2.src.indexOf('if (false && !_saCap.canDispatch) {')
  const tail = iGuardM >= 0 ? h2.src.slice(iGuardM, iGuardM + 400) : ''
  ok(iGuardM > 0 && !tail.includes('return ' + EMPTY), '★H2 变异体：guard 被短路 ⇒ 早退失效（G 段判据此时必然不成立）')
}

console.log('')
console.log('[subagent-no-provider] PASS ' + pass + ' / FAIL ' + fail)
process.exit(fail ? 1 : 0)
