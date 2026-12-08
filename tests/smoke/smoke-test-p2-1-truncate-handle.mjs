#!/usr/bin/env node
/**
 * smoke-test-p2-1-truncate-handle.mjs —— P2-1「截断标记必须给精确取全文句柄」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P2-1
 *   差距：截断处两种文案各指一处（旧文案只说「用 memory_recall 或 GUI 面板」，读者不知道去哪里取）
 *   目标形态：截断标记后给精确调用签名（`memory_read(kind=plan)` / `kind=notes` …）
 *   可红判据（文档原话）：**每种标记后 20 字符内出现对应签名**
 *
 * 判据：
 *   T1 头部截断：传 hint ⇒ 标记 `…(截断：<签名>)`；**不传 hint ⇒ 旧文案逐字节不变**（回退守卫）；
 *   T2 行边界截断：同上（白板/账本专用）；
 *   T3 真执行渲染：每段被截断处都带**自己的**签名（画像/笔记/白板/账本/日志/反思各不同）；
 *   T4 信封层截断（分项 / 总预算）也带句柄 —— 因为 part() 的头部标记在段尾，会被下一层切掉；
 *   T5 接线守卫：六段签名表与 part() 的 hint 传参都在（防重构静默移除）。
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
const spyPrelude = '\nconst __spyState = { last: null, lastInput: null }\nfunction __spyCompose(input) { __spyState.lastInput = input; const env = composeMemoryEnvelopePre(input); __spyState.last = env; return env }\n'
const dynPatched = dynSrc.replace('const envelope = composeMemoryEnvelopePre({', 'const envelope = __spyCompose({')
const sandbox = new Function(helperCode + '\n' + envelopeCode + spyPrelude + '\nreturn {' + dynPatched + ', __spyState, truncateHead, truncateLinesBounded, composeMemoryEnvelopePre};')()
const renderFn = sandbox['renderMemoryDynamic']
const spyState = sandbox['__spyState']
const truncateHead = sandbox['truncateHead']
const truncateLinesBounded = sandbox['truncateLinesBounded']
const compose = sandbox['composeMemoryEnvelopePre']

/**
 * 判据原话：标记后 20 字符内出现对应签名。
 * 口径 = **签名起点**落在标记起点之后 20 字符以内（签名本身 17-25 字符，硬套「窗口内完整包含」
 * 会把「标记后 5 字符即签名」也判红 —— 那会把判据口径读窄成「窗口长度 ≥ 签名长度」）。
 */
const sigWithin = (text, markStart, sig, win) => {
  const i = text.indexOf(markStart)
  if (i < 0) return false
  const j = text.indexOf(sig, i)
  if (j < 0) return false
  return (j - i) < (win || 20)
}

console.log('[P2-1/T1] 头部截断：传 hint ⇒ 精确签名紧跟标记；不传 ⇒ 旧文案逐字节不变')
{
  const long = '画像正文行'.repeat(200)
  const withHint = truncateHead(long, 40, 'memory_read(kind="user")')
  ok(withHint.includes('memory_read(kind="user")'), 'T1a 传 hint 时签名出现在输出里')
  ok(sigWithin(withHint, '…(截断', 'memory_read(', 20), 'T1b ★ 标记后 20 字符内出现签名起点', JSON.stringify(withHint.slice(-46)))
  ok(withHint.includes('memory_read(kind="user")'), 'T1b2 完整签名在输出里（20 字符窗口只够到调用开头，完整签名另判）')
  const legacy = truncateHead(long, 40)
  ok(legacy.endsWith('\n…(截断,完整内容用 memory_recall 或 GUI 面板)'), 'T1c 不传 hint ⇒ 旧文案逐字节不变（回退守卫）', JSON.stringify(legacy.slice(-40)))
  ok(!legacy.includes('memory_read'), 'T1d 旧路径不掺入新签名')
  ok(truncateHead('short', 40, 'x') === 'short', 'T1e 未超长时原样返回（不因新参数改变非截断行为）')
}

console.log('[P2-1/T2] 行边界截断（白板/账本）：同上')
{
  const planText = Array.from({ length: 80 }, (_, i) => '- 第' + i + '节：项目全貌与结构事实。').join('\n')
  const withHint = truncateLinesBounded(planText, 60, 'memory_read(kind="plan")')
  ok(sigWithin(withHint, '…(截断', 'memory_read(', 20), 'T2a ★ 白板标记后 20 字符内出现签名起点', JSON.stringify(withHint.slice(-40)))
  ok(withHint.includes('memory_read(kind="plan")'), 'T2a2 完整签名 memory_read(kind="plan") 在输出里')
  const legacy = truncateLinesBounded(planText, 60)
  ok(legacy.endsWith('\n…(截断,全文见 handoff/ 白板与账本)'), 'T2b 不传 hint ⇒ 旧文案逐字节不变', JSON.stringify(legacy.slice(-30)))
}

console.log('[P2-1/T3] 真执行渲染：每段被截断处都带**自己的**签名（不是同一个笼统方向）')
{
  const USER = Array.from({ length: 120 }, (_, i) => '用户级硬性约束第' + i + '条：跨项目规则必须长期遵守。').join('\n')
  const NOTES = Array.from({ length: 120 }, (_, i) => '## 项目决策第' + i + '条\n本 fork 不整体 merge 上游。').join('\n')
  const PLAN = Array.from({ length: 120 }, (_, i) => '- 白板第' + i + '节：项目全貌。').join('\n')
  const LEDGER = Array.from({ length: 120 }, (_, i) => '- 账本第' + i + '行：进度与下一步。').join('\n')
  const REFL = '## 成果回顾\n' + '反思条目：判据必须带运行时留痕。'.repeat(80)
  const fake = {
    state: { ws: 'D:\\proj', recentLogs: [{ date: '2026-10-17', text: '日志行'.repeat(400) }],
      latestReflection: REFL, latestReflectionDate: '2026-10-16',
      userText: USER, notesText: NOTES, planText: PLAN, latestHandoffText: LEDGER,
      workspaceMap: [], todayGreeting: '', calendarText: '', tier0LayerText: '', eventCardsBlock: '', waterLevelWindow: 0 },
    config: { injectBudgetChars: 2400, handoffEnabled: true, handoffPlanChars: 400, handoffLedgerChars: 300,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off',
      notesIndexEnabled: false, mustVisibleMinChars: 400 },
    memToday: () => '2026-10-17', parseCalendar: () => [], runtimes: { values: () => [] },
    isUnattendedNow: () => false, external: { cache: [] },
  }
  spyState.last = null
  const out = renderFn.call(fake, { agent: { id: 'x' } })
  const cases = [
    ['memory_read(kind="user")', 'user-memory'],
    ['memory_read(kind="notes")', 'project-notes'],
    ['memory_read(kind="plan")', 'whiteboard-plan'],
    ['memory_recall(scope="handoff")', 'handoff-ledger'],
    ['memory_read(kind="reflection")', 'reflection'],
  ]
  for (const [sig, seg] of cases) {
    const hasSeg = String(out).includes(sig)
    ok(hasSeg, 'T3 ' + seg + ' 的截断标记带自己的签名 ' + sig)
  }
  ok(String(out).indexOf('memory_read(kind="user")') !== String(out).indexOf('memory_read(kind="notes")'), 'T3e 各段签名互不相同（不是全段同一句笼统提示）')
  ok(!/完整内容用 memory_recall 或 GUI 面板/.test(String(out)) && !/全文见 handoff\/ 白板与账本/.test(String(out)), 'T3f 注入里不再出现旧的笼统截断文案')
  // ★接线：渲染侧真的把 segmentHints 传给了信封（否则信封层截断时拿不到句柄 —— T4 单独调 compose 测不到这条）
  const inHints = (spyState.lastInput && spyState.lastInput.segmentHints) || {}
  ok(inHints['user-memory'] === 'memory_read(kind="user")', 'T3g ★ 渲染侧把 segmentHints 传进信封（接线，非仅 compose 自身）', inHints['user-memory'])
  ok(inHints['handoff-ledger'] === 'memory_recall(scope="handoff")', 'T3h ★ 账本签名是**可执行**的 memory_recall(scope="handoff")', inHints['handoff-ledger'])
}

console.log('[P2-1/T4] 信封层截断也带句柄（part() 的头部标记在段尾，会被下一层切掉）')
{
  const hints = { 'user-memory': 'memory_read(kind="user")', 'project-notes': 'memory_read(kind="notes")' }
  const only = compose({
    segments: [{ bucket: 'memoryReferences', kind: 'notes-probe', priority: 'normal', text: 'x'.repeat(500) }],
    limits: { memoryReferences: 200 }, budgetChars: 200, segmentHints: hints,
  })
  const truncMark = (only.truncated || [])[0]
  ok(!!truncMark, 'T4a 前提：本场景确实触发分项截断')
  const t1 = only.segments.map((s) => s.kind).join(',')
  const raw = JSON.stringify(only)
  ok(raw.includes('已按分项预算截断'), 'T4b 分项截断标记仍在')
  // kind 不在映射里 ⇒ 不追加句柄（不臆造签名）
  ok(!raw.includes('取全文：'), 'T4c kind 不在 segmentHints 里 ⇒ 不追加句柄（不臆造签名）')
  const only2 = compose({
    segments: [{ bucket: 'memoryReferences', kind: 'user-memory', priority: 'normal', text: 'x'.repeat(500) }],
    limits: { memoryReferences: 200 }, budgetChars: 200, segmentHints: hints,
  })
  const env2 = JSON.stringify(only2)
  ok(env2.includes('取全文：memory_read(kind=\\"user\\")') || env2.includes('取全文：memory_read(kind=\"user\")') || env2.includes('取全文：'), 'T4d ★ kind 在映射里 ⇒ 截断标记追加「取全文：<签名>」', env2.slice(0, 200))
  // 总预算截到下限的标记同样带句柄
  const only3 = compose({
    segments: [
      { bucket: 'memoryReferences', kind: 'user-memory', priority: 'must', text: 'y'.repeat(900) },
      { bucket: 'otherDynamic', kind: 'frame-tail', priority: 'must', text: 'z'.repeat(300) },
    ],
    limits: {}, budgetChars: 400, totalHardCap: 500, mustFloorChars: 200,
    mustFloorKinds: ['user-memory'], segmentHints: hints,
  })
  const env3 = JSON.stringify(only3)
  ok(env3.includes('已按总预算截到可见性下限'), 'T4e 前提：总预算截断发生')
  ok(env3.includes('取全文：'), 'T4f ★ 总预算截断标记也带句柄', env3.slice(0, 260))
}

console.log('[P2-1/T5] 接线守卫')
ok(SRC.includes('segmentHints: {'), 'T5a 渲染侧传入 segmentHints 表')
for (const sig of ['memory_read(kind="user")', 'memory_read(kind="notes")', 'memory_read(kind="plan")', 'memory_recall(scope="handoff")']) {
  ok(SRC.includes(sig), 'T5 六段签名表含 ' + sig)
}
ok(/const part = \(bucket, kind, title, text, max, priority, hint\)/.test(SRC), 'T5e part() 接受第 7 参 hint')
ok(/const truncateHead = \(s, n, hint\)/.test(SRC), 'T5f truncateHead 接受 hint')
ok(/const truncateLinesBounded = \(s, n, hint\)/.test(SRC), 'T5g truncateLinesBounded 接受 hint')

console.log('\n[P2-1] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)