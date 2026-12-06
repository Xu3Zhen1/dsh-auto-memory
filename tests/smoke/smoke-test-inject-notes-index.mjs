#!/usr/bin/env node
/**
 * smoke-test-inject-notes-index.mjs —— P1-2「项目笔记→目录+标题」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P1-2
 *   差距：项目笔记/用户级**正文直塞**
 *   目标形态：项目笔记改**目录+标题**注入，正文走 memory_recall / memory_read
 *   可红判据（文档原话）：注入里项目笔记段 < 300 字符且含 ≥3 条标题；条目正文不得出现在注入中
 *
 * 验收方式：**真执行** —— 按仓内既有范式抽出 renderMemoryDynamic，用 _recallStats 探针捕获
 * observeInjection 的真实入参（段名/字符数），并对注入文本做内容断言。
 *
 * 判据：
 *   N1 索引模式：project-notes 段存在且 < 300 字符；
 *   N2 仍是目录：≥3 条标题出现在注入文本里；
 *   N3 正文不泄漏：条目正文的独特句子不得出现在注入里；
 *   N4 取正文句柄：注入里带 memory_read(kind="notes") 提示；
 *   N5 关闭开关 ⇒ 逐字节回退旧行为（正文出现、段长 > 300）；
 *   N6 fail-open：标题 < 3 条 ⇒ 退回全文（不给无用的空目录）；
 *   N7 接线守卫：配置键/段标题在源码里（防重构静默移除）。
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

const BODY_MARK = '这是条目正文，绝不应出现在注入里'
// ⚠ 夹具几何必须**可区分**：正文全量必须显著 > 300 字符（否则「关闭开关退回全文」与「索引模式」
//   段长都 < 300，N5a 会变成假绿/假红）。本套件第一版正文仅 278 字符 ⇒ N5a 当场变红，属夹具缺陷。
const LONG_PARA = '这一段是项目笔记的条目正文，用于拉开「全文注入」与「目录注入」的体量差；正文只应在按需读取时出现，绝不能整段塞进注入。'
const NOTES = [
  '## 一、架构决策',
  BODY_MARK + '：本项目不整体 merge 上游，只做自包含模块移植。' + LONG_PARA,
  '## 二、发布边界',
  '不发 npm，包名不得改；辨识 fork 只看依赖里的 sha。' + LONG_PARA,
  '## 三、哈希锁纪律',
  '改 index.js 必须重钉 r26（归一化 LF 后 sha256 前 16 位大写）。' + LONG_PARA,
  '## 四、备份策略',
  '冷存储归档不删副本；取原文走 memory_read(kind="archive")。' + LONG_PARA,
  '## 五、日志格式',
  '每日日志 append-only，绝不覆盖既有内容。' + LONG_PARA,
].join('\n')

function makeProbe() { const calls = []; return { calls, observeInjection(segs) { calls.push(JSON.parse(JSON.stringify(segs))) } } }
function makeFake(over = {}) {
  const o = over || {}
  const st = {
    ws: 'D:\\proj',
    recentLogs: [{ date: '2026-10-17', text: '完成了 A' }],
    latestReflection: '', latestReflectionDate: '',
    userText: '',
    notesText: o.notesText != null ? o.notesText : NOTES,
    notesPath: 'C:\\mem\\proj\\MEMORY.md',
    planText: '', latestHandoffText: '', workspaceMap: [], todayGreeting: '', calendarText: '',
    tier0LayerText: '', eventCardsBlock: '', waterLevelWindow: 0,
  }
  const probe = makeProbe()
  const fake = {
    state: st,
    config: {
      injectBudgetChars: 8000,
      handoffEnabled: false, handoffPlanChars: 500, handoffLedgerChars: 400,
      dayBoundaryMinutes: 450, autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off',
      notesIndexEnabled: o.notesIndexEnabled,
      notesIndexMaxChars: o.notesIndexMaxChars,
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

console.log('[P1-2/N1] 索引模式：project-notes 段存在且 < 300 字符')
const f1 = makeFake()
const r1 = run(f1)
const seg1 = segOf(r1, 'project-notes')
ok(!!seg1, 'N1a project-notes 段存在')
ok(seg1 && seg1.chars > 0 && seg1.chars < 300, 'N1b ★ 段字符数 < 300（文档判据）', seg1 && seg1.chars)
ok(!!(r1.out && r1.out.indexOf('· 目录') >= 0), 'N1c 段标题标出「目录」形态')

console.log('[P1-2/N2] 仍是目录：≥3 条标题在注入文本里')
const out1 = String(r1.out || '')
const titleHits = ['一、架构决策', '二、发布边界', '三、哈希锁纪律'].filter((t) => out1.indexOf(t) >= 0).length
ok(titleHits >= 3, 'N2 ★ 注入里含 ≥3 条标题（文档判据）', 'hits=' + titleHits)

console.log('[P1-2/N3] 正文不泄漏：条目正文不得出现在注入中')
ok(out1.indexOf(BODY_MARK) < 0, 'N3 ★ 条目标记正文未出现在注入文本里')
ok(out1.indexOf('每日日志 append-only') < 0, 'N3b 末尾条目的正文同样未泄漏')

console.log('[P1-2/N4] 取正文句柄：注入里带 memory_read(kind="notes")')
ok(out1.indexOf('memory_read(kind="notes")') >= 0, 'N4a 注入内给出正文句柄 memory_read(kind="notes")')
ok(out1.indexOf('memory_recall') >= 0, 'N4b 同时给出 memory_recall 检索口径')

console.log('[P1-2/N5] 关闭开关 ⇒ 回退旧行为（正文出现、段长 > 300）')
const fOff = makeFake({ notesIndexEnabled: false })
const rOff = run(fOff)
const segOff = segOf(rOff, 'project-notes')
ok(!!segOff && segOff.chars > 300, 'N5a 关闭后回退全文（段长 > 300）', segOff && segOff.chars)
ok(String(rOff.out || '').indexOf(BODY_MARK) >= 0, 'N5b 关闭后正文出现在注入里（旧行为）')
ok(String(rOff.out || '').indexOf('· 目录') < 0, 'N5c 关闭后不带「目录」段标题')

console.log('[P1-2/N6] fail-open：标题 < 3 条 ⇒ 退回全文')
const fFew = makeFake({ notesText: '## 只有一个标题\n' + BODY_MARK + '：正文仍需可读。' })
const rFew = run(fFew)
ok(String(rFew.out || '').indexOf(BODY_MARK) >= 0, 'N6a 标题不足时退回全文（正文出现）')
ok(String(rFew.out || '').indexOf('· 目录') < 0, 'N6b 标题不足时不产出空目录')

console.log('[P1-2/N7] 接线守卫：配置键与段标题在源码里')
ok(SRC.indexOf('notesIndexEnabled') >= 0, 'N7a 开关 notesIndexEnabled 存在')
ok(SRC.indexOf('notesIndexMaxChars') >= 0, 'N7b 上限 notesIndexMaxChars 存在')
ok(SRC.indexOf('· 目录') >= 0, 'N7c 目录段标题存在')
ok(SRC.indexOf('正文不在此处') >= 0, 'N7d 取正文提示存在')

console.log('[P1-2/N8] 空笔记 ⇒ 不出段（回归守卫）')
const fEmpty = makeFake({ notesText: '' })
const rEmpty = run(fEmpty)
ok(!segOf(rEmpty, 'project-notes'), 'N8 空笔记不产出 project-notes 段')

console.log('\n[P1-2] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)