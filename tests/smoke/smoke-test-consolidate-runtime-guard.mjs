#!/usr/bin/env node
/**
 * smoke-test-consolidate-runtime-guard.mjs —— 「定时器在 agent 已 dispose 后仍调 consolidateTurn」的判据。
 *
 * 病症（本机诊断日志实测 12 次，2026-12-13~12-14，跨 rc1/rc2）：
 *   `consolidate pre-flight error: TypeError: Cannot read properties of undefined (reading 'consolidating')`
 * 真因：turn-stopping 后 600ms 的定时器调用 consolidateTurn，此时该 agent 的 runtime 已被 dispose；
 *   `runtimeFor()` 是只读查询 ⇒ undefined ⇒ 直接读 `.consolidating` 抛 TypeError。
 * 修法：抽出 `pickConsolidateRuntimePre(engine, agent)` 只读判空（**不调 get()**，不复活已 dispose 会话）。
 *
 * 判据分两侧：
 *   M 模块层（真执行纯函数，假引擎）：undefined/抛错/回落/default 五态；
 *   W 接线层：consolidateTurn 必须**先判空再读 consolidating**，且不得用 get() 复活。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const idx = await import(asUrl(path.join(ROOT, 'lib', 'index.js')))
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
const pick = idx.pickConsolidateRuntimePre

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }

console.log('[M] 纯函数五态（假引擎，真执行）')
ok(typeof pick === 'function', 'M1 已导出 pickConsolidateRuntimePre（可被行为测试直接驱动）')
{
  const dead = { runtimeFor: () => undefined, currentRuntime: () => undefined }
  ok(pick(dead, { id: 'a' }) === null, 'M2 ★agent 已 dispose（runtimeFor 返回 undefined）⇒ null（不抛）')
  const RT_A = { tag: 'rt-a' } // 稳定引用：同一 runtime 多次查询必须拿到**同一个对象**（不是新副本）
  const alive = { runtimeFor: (a) => (a && a.id === 'a' ? RT_A : undefined), currentRuntime: () => ({ agent: { id: 'a' } }) }
  ok(pick(alive, { id: 'a' }) === RT_A, 'M3 有 runtime ⇒ 原样返回同一个对象（不是副本）')
  const unknown = { runtimeFor: () => { throw new Error('boom') }, currentRuntime: () => ({ agent: { id: 'x' } }) }
  ok(pick(unknown, { id: 'x' }) === null, 'M4 runtimeFor 抛错 ⇒ null（吞掉，不放成未捕获异常）')
  const throwCur = { runtimeFor: () => undefined, currentRuntime: () => { throw new Error('cur') } }
  ok(pick(throwCur, { id: 'z' }) === null, 'M5 currentRuntime 抛错 ⇒ null')
  const noAgent = { runtimeFor: (a) => (a && a.id === 'cur' ? { tag: 'rt-cur' } : undefined), currentRuntime: () => ({ agent: { id: 'cur' } }) }
  ok(pick(noAgent, undefined) && pick(noAgent, undefined).tag === 'rt-cur', 'M6 agent 为空 ⇒ 回落到 currentRuntime().agent')
}

console.log('[W] 接线守卫（源码顺序与禁用项）')
ok(SRC.indexOf('pickConsolidateRuntimePre(this, agent)') >= 0, 'W1 consolidateTurn 使用该守卫')
ok(SRC.indexOf("why('runtime missing (agent disposed?)')") >= 0, 'W2 缺失时留痕（why 原因码，不静默）')
{
  const iGuard = SRC.indexOf('if (!runtime) { why(\'runtime missing (agent disposed?)\')')
  const iUse = SRC.indexOf('if (runtime.consolidating)')
  ok(iGuard >= 0 && iUse > iGuard, 'W3 ★判空在读取之前（顺序锁：先 if(!runtime) 再 runtime.consolidating）', 'guard=' + iGuard + ' use=' + iUse)
  ok(!/const runtime = this\.runtimeFor\(/.test(SRC), 'W4 旧写法 `this.runtimeFor(...)` 直取已移除', SRC.match(/const runtime = [^\n]+/) ? SRC.match(/const runtime = [^\n]+/)[0].slice(0,80) : '')
  const iFn = SRC.indexOf('export function pickConsolidateRuntimePre')
  const body = SRC.slice(iFn, iFn + 700)
  ok(!/engine\.get\(|this\.get\(/.test(body), 'W5 ★守卫内部不调用 get()（不复活已 dispose 的会话）')
}

console.log('\n[consolidate-runtime-guard] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)