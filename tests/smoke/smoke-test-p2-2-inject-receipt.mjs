#!/usr/bin/env node
/**
 * smoke-test-p2-2-inject-receipt.mjs —— P2-2「每轮一行人可读注入回执」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P2-2
 *   差距：注入过程不可观测（只有内部术语「层账/降级」）
 *   目标形态：每轮一行**人可读回执**——注入哪些段、哪些被裁、原因
 *   可红判据（文档原话）：**关掉某段配置 ⇒ 回执标 `skipped(reason)`，不标则红**
 *
 * 判据：
 *   R1 存在且单行：`[注入回执]` 恰 1 行，含段数/合计字符 + ≥3 个「段名 字符数」条目；
 *   R2 ★关掉配置 ⇒ 回执标 `skipped(配置关闭)`，且该段不出现在保留列表里；
 *   R3 被裁 ⇒ 回执标 `裁 N：kind(reason)`；被截 ⇒ 标 `截 N：kind(reason)`；
 *   R4 ★极小预算下回执**仍然存在**（观测手段不得在最需要时消失）；
 *   R5 回执不参与分项预算/不可被关掉（不进 PROMPT_SECTION_KEYS）+ 接线守卫。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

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
const sandbox = new Function(helperCode + '\n' + envelopeCode + '\nreturn {' + dynSrc + '};')()
const renderFn = sandbox['renderMemoryDynamic']

function run(cfgOver) {
  const fake = {
    state: { ws: 'D:\\proj', recentLogs: [{ date: '2026-10-17', text: '日志行'.repeat(80) }],
      latestReflection: '', latestReflectionDate: '', userText: '用户规则。'.repeat(60),
      notesText: '## 一、架构\n项目笔记正文。'.repeat(20), planText: '', latestHandoffText: '',
      workspaceMap: ['wsA', 'wsB', 'wsC'], todayGreeting: '', calendarText: '',
      tier0LayerText: 'Tier0 目录行'.repeat(30), eventCardsBlock: '', waterLevelWindow: 0 },
    config: Object.assign({
      injectBudgetChars: 8000, handoffEnabled: false, handoffPlanChars: 500, handoffLedgerChars: 400,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off',
      notesIndexEnabled: true, mustVisibleMinChars: 400,
    }, cfgOver || {}),
    memToday: () => '2026-10-17', parseCalendar: () => [], runtimes: { values: () => [] },
    isUnattendedNow: () => false, external: { cache: [] },
  }
  return renderFn.call(fake, { agent: { id: 'x' } })
}
const receiptsOf = (out) => String(out).split('\n').filter((l) => l.indexOf('[注入回执]') >= 0)

console.log('[P2-2/R1] 存在且单行：段数/合计 + ≥3 条「段名 字符数」')
{
  const out = run({})
  const rs = receiptsOf(out)
  ok(rs.length === 1, 'R1a ★回执恰 1 行（不多行刷屏）', 'got=' + rs.length)
  const r = rs[0] || ''
  ok(/\[注入回执\] 段 \d+（合计 \d+ 字符）/.test(r), 'R1b 回执含「段 N（合计 M 字符）」', r.slice(0, 90))
  const pairs = (r.match(/[a-z][a-z0-9-]* \d+/g) || [])
  ok(pairs.length >= 3, 'R1c ★含 ≥3 条「段名 字符数」明细', JSON.stringify(pairs.slice(0, 5)))
  ok(/；裁 0/.test(r), 'R1d 无裁剪时明确写「裁 0」（不留空白歧义）', r.slice(-40))
}

console.log('[P2-2/R2] ★关掉某段配置 ⇒ 回执标 skipped(配置关闭)，且该段不在保留列表')
{
  const out = run({ promptSectionToggles: { 'tier0-catalog': false } })
  const rs = receiptsOf(out)
  ok(rs.length === 1, 'R2a 回执仍存在')
  const r = rs[0] || ''
  ok(r.includes('skipped(配置关闭)'), 'R2b ★判据原话：回执标 skipped(reason)', r.slice(-90))
  ok(/关 1：tier0-catalog skipped\(配置关闭\)/.test(r), 'R2c 明确点名被关的段与原因', r.slice(-90))
  const keptPart = r.split('；裁')[0] || ''
  ok(keptPart.indexOf('tier0-catalog') < 0, 'R2d 被关的段不出现在「保留」明细里', keptPart.slice(0, 120))
  // 反例：不关时不该出现 skipped
  ok(!receiptsOf(run({}))[0].includes('skipped('), 'R2e 反例自检：全开时回执不含 skipped（判据非恒真）')
}

console.log('[P2-2/R3] 被裁/被截 ⇒ 回执标原因')
{
  const out = run({ otherDynamicBudgetChars: 150 })
  const r = receiptsOf(out)[0] || ''
  ok(/裁 \d+：/.test(r) && r.includes('over-limit-dropped'), 'R3a ★回执标「裁 N：kind(over-limit-dropped)」', r.slice(-110))
  ok(/截 \d+：/.test(r) && r.includes('over-limit-truncated'), 'R3b ★回执标「截 N：kind(over-limit-truncated)」', r.slice(-110))
  ok(r.includes('workspace-map'), 'R3c 被裁的具体段名出现在回执里（可定位）')
}

console.log('[P2-2/R4] ★极小预算下回执仍然存在（观测手段不得在最需要时消失）')
{
  for (const cfg of [{ otherDynamicBudgetChars: 60 }, { injectBudgetChars: 400 }, { waterLevelWindow: 32768, injectBudgetFromWindow: true, injectBudgetRatio: 0.012, injectBudgetFloorRatio: 0.03 }]) {
    const rs = receiptsOf(run(cfg))
    ok(rs.length === 1, 'R4 预算极紧（' + JSON.stringify(cfg) + '）时回执仍在', 'got=' + rs.length)
  }
}

console.log('[P2-2/R5] 回执不可关 / 不进分区键 / 接线守卫')
ok(SRC.indexOf('inject-receipt') >= 0 || SRC.indexOf('[注入回执]') >= 0, 'R5a 回执文案在源码里')
ok(SRC.indexOf('skipped(配置关闭)') >= 0, 'R5b skipped(reason) 文案在源码里')
const keysBlock = SRC.slice(SRC.indexOf('export const PROMPT_SECTION_KEYS_PRE_V1'), SRC.indexOf('])', SRC.indexOf('export const PROMPT_SECTION_KEYS_PRE_V1')))
ok(keysBlock.indexOf('inject-receipt') < 0, 'R5c 回执**不进** PROMPT_SECTION_KEYS（可观测性不该被关掉）')
ok(SRC.indexOf('sectionsOff') >= 0, 'R5d 复用既有 sectionsOff（配置关闭账）作为 skipped 来源')
// ★2026-12-08 补（live 回执暴露）：任何段都不得用非法 bucket —— envelope 只认 3 个值，
//   否则每轮产出「[降级] 第 N 段分项名非法」噪声（全局简报曾用 'external'，已修）。
ok(SRC.indexOf("bucket: 'external'") < 0, 'R5e 源码里不得再出现非法 bucket external（否则每轮一条降级噪声）')

console.log('\n[P2-2] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)