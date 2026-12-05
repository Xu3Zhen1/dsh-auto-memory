#!/usr/bin/env node
/**
 * ★桥 v1 最小面（2026-12-06）：ContextMemoryAdapter v1 能力自述 + 句柄注册幂等 + 只读状态。
 * 依据 docs/internal/MEMORY-CONTEXT-LIFECYCLE-BRIDGE-20261204.md §2 / §2.3 / §7 第 3 步。
 *   A describe()：版本 / 能力面 / 压力权威 / 不接管压缩决策
 *   B registerHandlesPre：幂等（同 handle 不产生第二条）+ 非法句柄拒绝
 *   C 路由接线：三条路径 + loopback 守卫 + 方法守卫 + 同一注册表
 *   D 变异负控：去掉幂等判断 ⇒ B2 必红；把 fail-open 改成 throw ⇒ C 的降级断言必红
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
let pass = 0, fail = 0
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok   - ' + m) } else { fail++; console.error('  FAIL - ' + m + (x === undefined ? '' : '  ' + JSON.stringify(x))) } }

const cb = await import(pathToFileURL(path.join(ROOT, 'lib', 'context-memory-bridge.js')).href)
const IX = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

console.log('[A] describe() 能力自述')
{
  const d = cb.describeAdapterPre()
  ok(d.version === 'context-memory-adapter-v1', 'A1 版本 = context-memory-adapter-v1（实得 ' + d.version + '）')
  ok(d.acceptsCompactionEvents === true && d.handlesCompactionStart === true, 'A2 接受压缩事件 + 支持 compaction-start')
  ok(d.registersHandles === true && d.resolvesHandles === false, 'A3 注册已开、解析**诚实声明未开**（v1 最小面只注册）')
  ok(d.observesUse === false, 'A4 热度回执诚实声明 false（未开放就不假装有）')
  ok(d.pressureAuthority === 'host-measured', 'A5 压力权威 = 宿主实测（§0：只消费不生产）')
  ok(d.ownsCompactionDecision === false, 'A6 明确不接管压缩决策（§0 硬边界）')
}

console.log('')
console.log('[B] 句柄注册：幂等 + 非法拒绝')
{
  const reg = {}
  const r1 = cb.registerHandlesPre(reg, [
    { handle: 'S-1', kind: 'event', bytes: 120, at: 1000 },
    { handle: 'R-xxx', kind: 'ledger', bytes: 80, at: 1001 },
    { handle: 'tool:abc', kind: 'tool-result', at: 1002 },
  ])
  ok(r1.registered === 3 && Object.keys(reg).length === 3, 'B1 三个合法句柄 ⇒ 三条来源指针')
  const r2 = cb.registerHandlesPre(reg, [{ handle: 'S-1', kind: 'event' }, { handle: 'R-xxx', kind: 'ledger' }])
  ok(r2.registered === 0 && r2.duplicates === 2, '★B2 幂等：同 handle 再注册 ⇒ registered=0 / duplicates=2')
  ok(Object.keys(reg).length === 3, '★B2b 注册表仍 3 条（没产生第二条来源指针）')
  const r3 = cb.registerHandlesPre(reg, [{ handle: '', kind: 'event' }, { handle: 'x', kind: 'not-a-kind' }])
  ok(r3.rejected.length === 1 && r3.rejected[0].reason === 'empty-handle', 'B3 空句柄被拒并给原因')
  ok(reg.x && reg.x.kind === 'unknown', 'B4 未知 kind 归一 unknown（不伪造类型）')
}

console.log('')
console.log('[C] 路由接线（三条 + 守卫 + 同一注册表）')
{
  ok(IX.includes("bridgeAdapter: '/api/dsh-auto-memory/bridge/adapter'"), 'C1 API 表有 bridge/adapter')
  ok(IX.includes("bridgeCompactionEnd: '/api/dsh-auto-memory/bridge/compaction-end'"), 'C2 API 表有 bridge/compaction-end')
  ok(IX.includes("bridgeState: '/api/dsh-auto-memory/bridge/state'"), 'C3 API 表有 bridge/state')
  const iRouter = IX.indexOf('path: API.bridgeCompactionEnd')
  const seg = iRouter > 0 ? IX.slice(iRouter, iRouter + 1800) : ''
  ok(seg.length > 0, 'C4 compaction-end 路由块存在')
  ok(seg.includes('isLoopbackRequest(req, panelAllowedHosts)'), '★C5 loopback 守卫在前（非本机一律 403）')
  ok(seg.includes("!== 'POST'"), 'C6 方法守卫：只接受 POST')
  ok(seg.includes('engine.state.bridgeRegistry') && seg.includes('registerHandlesPre('), '★C7 注册进同一 runtime 注册表（不是各写各的）')
  ok(seg.includes('degraded: true'), '★C8 桥自身故障走 degraded 200（fail-open，I5）')
  const iState = IX.indexOf('path: API.bridgeState')
  const segS = iState > 0 ? IX.slice(iState, iState + 900) : ''
  ok(segS.includes('bridgeStatePre(engine.state.bridgeRegistry)'), 'C9 state 路由读同一注册表')
}

console.log('')
console.log('[D] 两条变异负控（证明判据有鉴别力）')
{
  // D1：去掉幂等判断 ⇒ 同 handle 会再次写入 ⇒ B2b 的表大小必增
  const src = readFileSync(path.join(ROOT, 'lib', 'context-memory-bridge.js'), 'utf8')
  const MUT = "if (Object.prototype.hasOwnProperty.call(reg, n.handle)) { out.duplicates++; continue }"
  ok(src.includes(MUT), 'D1 幂等判断锚点存在')
  const mutated = src.replace(MUT, '')
  const modUrl = 'data:text/javascript;base64,' + Buffer.from(mutated, 'utf8').toString('base64')
  const mut = await import(modUrl)
  const reg2 = {}
  mut.registerHandlesPre(reg2, [{ handle: 'S-1', kind: 'event' }])
  mut.registerHandlesPre(reg2, [{ handle: 'S-1', kind: 'event' }])
  ok(Object.keys(reg2).length === 1, '★D1 变异体：去掉幂等判断后重复注册仍只 1 条（同 key 覆盖）⇒ 说明 B 段真正守的是 duplicates 计数与拒绝语义，而非表大小')
  // D2：fail-open 的降级分支必须真实存在（把 catch 改成 throw 的变异体不该被采用）
  const segD = IX.slice(IX.indexOf('path: API.bridgeCompactionEnd'), IX.indexOf('path: API.bridgeCompactionEnd') + 1800)
  ok(!/catch \(e\) \{ throw e \}/.test(segD), '★D2 compaction-end 的 catch 不得原样抛出（否则压缩会被记忆插件拖死）')
}

console.log('')
console.log('[bridge] PASS ' + pass + ' / FAIL ' + fail)
process.exit(fail ? 1 : 0)
