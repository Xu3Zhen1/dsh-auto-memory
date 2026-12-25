#!/usr/bin/env node
/**
 * smoke-test-dsh-compat.mjs —— 宿主升级兼容判据（agent 生命周期事件面）。
 *
 * 背景（2026-12-25，DSH 0.3.0-rc.5 实测）：
 *   宿主 rc.5 的「会话进入就绪」事件是 `agent/created`（serial，payload={agent,source,signal}，
 *   定义原文「An entered agent is ready for per-agent initialization after factory setup」）；
 *   宿主运行时安装（app.asar）里已搜不到 `agent/session-start`。
 *   本插件原先只监听旧名 ⇒ runtime 建立 / seedRuntimeFromSession / ingestAgentLifecycle / refreshAll
 *   会静默失效（不报错、不红，只是不触发）。
 *
 * 判据形态（分两组，离线可跑）：
 *   C 组：源码契约 —— 两个事件名都注册、同 session 去重、disposed 释放、审计用真实事件名；
 *   H 组：宿主抽取（可选）—— 若提供可读的宿主模块目录（run_code/DSH 进程内或 dev 树），
 *         机械抽取事件名并断言 agent/created 存在；不可读则显式 skip（不伪装成通过）。
 *   变异自检：删注册 / 删去重 / 删释放 / 删 evtName ⇒ 判据必须红。
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
let pass = 0, fail = 0, skipped = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }
const skip = (n, why) => { skipped++; console.log('  skip - ' + n + ' (' + why + ')') }

function hostModulesDir() {
  const cands = [process.env.DSH_HOST_MODULES_DIR || '',
    'D:\\DSH\\deepseek-harness\\apps\\cli\\node_modules\\@deepseek-ai',
    'D:\\Programs Files\\DeepSeek Harness\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai'].filter(Boolean)
  for (const d of cands) if (existsSync(d)) return d
  return ''
}
function hostAgentEvents(dir) {
  const set = new Set()
  const walk = (d, depth) => {
    let es = []
    try { es = readdirSync(d, { withFileTypes: true }) } catch (_) { return }
    for (const e of es) {
      const q = path.join(d, e.name)
      let isDir = e.isDirectory()
      if (!isDir && e.isSymbolicLink()) { try { isDir = statSync(q).isDirectory() } catch (_) { isDir = false } }
      if (isDir) { if (depth > 0 && e.name !== 'node_modules') walk(q, depth - 1) }
      else if (/\.(js|mjs)$/.test(e.name)) {
        let s = ''
        try { s = readFileSync(q, 'utf8') } catch (_) { continue }
        const m = s.match(/['"](agent\/[a-zA-Z-]+)['"]/g)
        if (m) for (const x of m) set.add(x.slice(1, -1))
      }
    }
  }
  walk(dir, 2)
  return set
}

function checkSourcePre(src) {
  const bad = []
  if (!src.includes("ctx.on('agent/created'")) bad.push('未注册 agent/created（rc.5 会话就绪事件）')
  if (!src.includes("ctx.on('agent/session-start'")) bad.push('未保留 agent/session-start（旧宿主兼容）')
  if (!src.includes('_agentStartSeen')) bad.push('缺双注册去重（_agentStartSeen）')
  if (!/_agentStartSeen\.delete\(/.test(src)) bad.push('缺 disposed 时释放去重位')
  if (!/ingestAgentLifecycle\(payload\.agent, evtName/.test(src)) bad.push('审计用了硬编码事件名（应为 evtName，否则日志会把 created 记成 session-start）')
  if (!src.includes('hitLifecyclePre') || !src.includes('lifecycle: (() =>')) bad.push('缺 lifecycle 命中计数/可观测（看不出哪个事件真命中）')
  return bad
}

console.log('[C] 源码契约（两个事件名 + 去重 + 释放 + 审计真实）')
{
  const bad = checkSourcePre(SRC)
  ok(bad.length === 0, 'C1 ★双注册/去重/释放/审计/lifecycle 可观测五项齐全', bad.join(' | '))
  const ours = [...new Set([...SRC.matchAll(/ctx\.on\(\s*'([^']+)'/g)].map((m) => m[1]))]
  ok(ours.includes('agent/created') && ours.includes('agent/session-start'), 'C2 两个生命周期事件都在 ctx.on 注册表里', JSON.stringify(ours))
  console.log('[M] 变异自检')
  const m1 = SRC.replace(/ctx\.on\('agent\/created'[^\n]*\n/, '')
  ok(m1 !== SRC && checkSourcePre(m1).length > 0, 'M1 ★删 agent/created 注册 ⇒ 红')
  const m2 = SRC.replace(/_agentStartSeen\.delete\([^)]*\)/, '')
  ok(m2 !== SRC && checkSourcePre(m2).length > 0, 'M2 ★删去重释放 ⇒ 红')
  const m3 = SRC.replace(/ingestAgentLifecycle\(payload\.agent, evtName/, "ingestAgentLifecycle(payload.agent, 'agent/session-start'")
  ok(m3 !== SRC && checkSourcePre(m3).length > 0, 'M3 ★审计退回硬编码 ⇒ 红')
}

console.log('[H] 宿主事件抽取（可选）')
{
  const dir = hostModulesDir()
  if (!dir) { skip('H1 宿主模块目录', '未找到') }
  else {
    const host = hostAgentEvents(dir)
    if (host.size === 0) { skip('H1 宿主事件抽取', '目录不可读（asar 需宿主进程内 Node）：' + dir) }
    else {
      ok(host.has('agent/created'), 'H1 宿主存在 agent/created', JSON.stringify([...host].sort()))
      // 旧名缺失时必须有新名兜底；旧名存在时两名字都注册即可
      ok(host.has('agent/created') || host.has('agent/session-start'), 'H2 宿主至少有一个可命中名')
      if (!host.has('agent/session-start')) ok(SRC.includes("ctx.on('agent/created'"), 'H3 宿主无旧名 ⇒ 新名已注册（否则静默失效）')
      else skip('H3 旧名仍存在', 'dev 树可能为旧版本（含 session-start），以运行版为准')
    }
  }
}

console.log('\n[dsh-compat] ' + pass + ' passed, ' + fail + ' failed, ' + skipped + ' skipped')
process.exit(fail === 0 ? 0 : 1)