#!/usr/bin/env node
/**
 * smoke-test-p4-4-ledger-digest.mjs —— P4-4「账本检查点摘要」判据套件。
 *
 * 上游来源：`Aik358/dsh-auto-memory` main @ 9de89105 的 `lib/handoff-checkpoint.js`（逐字节移植）。
 * 接线动机：账本注入用**尾部截断**（truncateLinesBounded），长账本最常被裁掉的正是末段
 *   「进度与下一步」—— 而那恰是接续时最需要的一段。摘要带四段标签、≤300 字符、先于截断点。
 *
 * 判据：
 *   M 组：模块层（≤300 字 / 四段标签 / 确定性 / 剥 HTML 注释 / 输入不可变 / 非法入参拒绝）；
 *   W 组：接线层（导入/配置/零字节纪律）+ ★真执行 renderMemoryDynamic 的两种账本长度；
 *   X 组：变异自证（阈值恒假 ⇒ 长账本无摘要；阈值恒真 ⇒ 短账本也有摘要）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const HC = await import(asUrl(path.join(ROOT, 'lib', 'handoff-checkpoint.js')))
const { buildHandoffCheckpointSummaryPre, HANDOFF_CHECKPOINT_SUMMARY_CHARS } = HC
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (d == null ? '' : ' >> ' + d)) } }
const LEDGER = '# 交接账本 · 测试\n\ntype:state\n## 任务状态\n- 正在做 A\n\n## 目标\n- 完成 B\n\n## 已试方案与失败原因\n- 方案 C 失败：报错 D\n\n## 进度与下一步\n- 下一步 E\n'
const QUAD = { goal: '完成 B', state: '正在做 A', dead: '方案 C 失败：报错 D', next: '下一步 E' }

console.log('[P4-4/M1] 基本形态：四段标签 + 上限 + 确定性')
{
  const r = buildHandoffCheckpointSummaryPre({ kind: 'handoff', text: LEDGER, quad: QUAD })
  ok(r.ok === true, 'M1a handoff + quad ⇒ ok', JSON.stringify(r).slice(0, 120))
  ok(r.text.length <= HANDOFF_CHECKPOINT_SUMMARY_CHARS, 'M1b ≤' + HANDOFF_CHECKPOINT_SUMMARY_CHARS + ' 字符', String(r.text.length))
  ok(/目标：/.test(r.text) && /现状：/.test(r.text) && /失败：/.test(r.text) && /下一步：/.test(r.text), 'M1c 四段标签齐（目标/现状/失败/下一步）', r.text)
  const r2 = buildHandoffCheckpointSummaryPre({ kind: 'handoff', text: LEDGER, quad: QUAD })
  ok(r2.text === r.text, 'M1d ★确定性：同输入逐字节同输出')
}

console.log('[P4-4/M2] 边界与纪律')
{
  const long = '# 交接账本\n## 任务状态\n- ' + '甲'.repeat(400) + '\n## 目标\n- ' + '乙'.repeat(400) + '\n## 已试方案与失败原因\n- ' + '丙'.repeat(400) + '\n## 进度与下一步\n- ' + '丁'.repeat(400) + '\n'
  const lq = { goal: '乙'.repeat(400), state: '甲'.repeat(400), dead: '丙'.repeat(400), next: '丁'.repeat(400) }
  const r = buildHandoffCheckpointSummaryPre({ kind: 'handoff', text: long, quad: lq })
  ok(r.ok === true && r.text.length <= HANDOFF_CHECKPOINT_SUMMARY_CHARS, 'M2a 超长正文仍 ≤ 上限', String(r.text && r.text.length))
  ok(r.truncated === true, 'M2b ★截断可观测（truncated=true，不静默丢）', String(r.truncated))
  const withAnchor = '# x\n<!-- memory:mem_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa -->\n## 目标\n- 真内容\n'
  const ra = buildHandoffCheckpointSummaryPre({ kind: 'handoff', text: withAnchor, quad: { goal: '真内容', state: '', dead: '', next: '' } })
  ok(ra.text.indexOf('memory:mem_') < 0 && ra.text.indexOf('<!--') < 0, 'M2c ★HTML 注释/锚点不进摘要（防污染注入面）', ra.text)
  ok(!/\uFFFD/.test(r.text), 'M2d 输出无替换字符')
  const bad = [null, {}, { kind: 'x', text: 'a' }, { kind: 'handoff', text: '' }, { kind: 'handoff', text: 'abc' }]
  for (const [i, b] of bad.entries()) {
    const rb = buildHandoffCheckpointSummaryPre(b)
    ok(rb.ok === false && typeof rb.code === 'string', 'M2e#' + i + ' 非法/缺 quad/空文本 ⇒ ok=false + 可读 code', JSON.stringify(rb))
  }
}

console.log('[P4-4/W] 接线守卫')
ok(SRC.indexOf("from './handoff-checkpoint.js'") >= 0, 'W1a index.js 导入摘要模块')
ok(SRC.indexOf('handoffCheckpointSummaryEnabled: true') >= 0, 'W1b 配置键默认开')
ok(SRC.indexOf("[账本摘要] ") >= 0, 'W1c 注入里带 [账本摘要] 前缀（人可读）')
ok(/ledgerRaw\.length > ledgerCap/.test(SRC), 'W1d ★零字节纪律：只有账本**真的超预算**才生成摘要')
ok(SRC.indexOf('if (ledgerPart || ledgerDigest) pushPart') >= 0, 'W1e 摘要与账本同一段 push（不额外开段）')

console.log('[P4-4/W2] ★真执行 renderMemoryDynamic（沙箱）：长账本有摘要、短账本零字节')
{
  const ANCHOR = readFileSync(path.join(ROOT, 'lib', 'handoff-anchor.js'), 'utf8').replace(/^export default[\s\S]*$/m, '').replace(/^export /gm, '')
  const HCSRC = readFileSync(path.join(ROOT, 'lib', 'handoff-checkpoint.js'), 'utf8').replace(/^export default[\s\S]*$/m, '').replace(/^export /gm, '')
  const makeRender = (sourceText) => {
    const mark = 'renderMemoryDynamic(context) {'
    const start = sourceText.indexOf(mark)
    let depth = 0, end = -1
    for (let i = start + mark.length - 1; i < sourceText.length; i++) {
      if (sourceText[i] === '{') depth++
      else if (sourceText[i] === '}') { depth--; if (depth === 0) { end = i; break } }
    }
    const DYN = sourceText.slice(start, end + 1)
    const grab = (name) => {
      const lines = sourceText.split('\n')
      let li = lines.findIndex((l) => { const t = l.trim(); return t.startsWith('const ' + name + ' ') || t.startsWith('const ' + name + '=') || t.startsWith('function ' + name + '(') || t.startsWith('var ' + name + ' ') || t.startsWith('export const ' + name) })
      if (li < 0) return ''
      let buf = '', d = 0, started = false
      for (; li < lines.length; li++) {
        buf += lines[li] + '\n'
        for (const ch of lines[li]) { if (ch === '(' || ch === '{') { d++; started = true } else if (ch === ')' || ch === '}') d-- }
        if (started && d <= 0) break
        if (!started && / = \//.test(lines[li])) break
      }
      return buf
    }
    const helpers = ['pad', 'DEFAULT_PROMPT_LAYERS', 'neutralizePromptTemplateVars', 'truncateHead', 'truncateLinesBounded', 'sanitizeForInjection', 'scrubJunkLines', 'reflectionDigest', 'mojibakeDensity', 'MOJIBAKE_RE', 'detectStutter', 'hasStutter', 'BASE64_LINE', 'todayStr'].map(grab).join('\n')
      + '\nconst DEFAULT_WATER_LEVEL_THRESHOLD = 0.75\nconst DEFAULT_AUTO_CONTINUE_THRESHOLD = 0.75\n'
      + readFileSync(path.join(ROOT, 'lib', 'injection-policy.js'), 'utf8').replace(/^export /gm, '')
      + '\n' + readFileSync(path.join(ROOT, 'lib', 'memory-envelope.js'), 'utf8').replace(/^export /gm, '')
      + '\n' + readFileSync(path.join(ROOT, 'lib', 'inject-guard.js'), 'utf8').replace(/^export /gm, '')
      + '\n' + ANCHOR
      + '\n' + HCSRC
    const full = helpers + '\nreturn {' + DYN + '};'
    if (process.env.DUMP_HELPERS) writeFileSync(process.env.DUMP_HELPERS, full, 'utf8')
    const sb = new Function(full)()
    return sb['renderMemoryDynamic']
  }
  const mk = (ledger) => ({
    state: {
      ws: 'D:\\proj', recentLogs: [{ date: '2026-12-12', text: '日志' }], latestReflection: '', latestReflectionDate: '',
      userText: '约定', notesText: '## 一\n笔记', planText: '', latestHandoffText: ledger, workspaceMap: [],
      todayGreeting: '', calendarText: '', tier0LayerText: '', eventCardsBlock: '', userPortraitBlock: '', waterLevelWindow: 0,
    },
    config: { injectBudgetChars: 8000, handoffEnabled: true, handoffPlanChars: 500, handoffLedgerChars: 400, dayBoundaryMinutes: 450,
      autoConsolidate: true, promptLayerOverrides: {}, rulesLayeringMode: 'off', notesIndexEnabled: true, mustVisibleMinChars: 400 },
    memToday: () => '2026-12-12', parseCalendar: () => [], runtimes: { values: () => [] }, isUnattendedNow: () => false, external: { cache: [] },
  })
  const render = makeRender(SRC)
  const MARK = 'NEXT_UNIQUE_MARK'
  const vary = (tag) => Array.from({ length: 24 }, (_, i) => tag + '第' + i + '项检查通过').join('；')
  const LONG = '# 交接账本 · 测试\n\ntype:state\n## 任务状态\n- ' + vary('现状') + '\n\n## 目标\n- ' + vary('目标') + '\n\n## 已试方案与失败原因\n- ' + vary('失败') + '\n\n## 进度与下一步\n- ' + MARK + ' ' + vary('下一步') + '\n'
  const SHORT = '# 交接账本 · 短\n\ntype:state\n## 任务状态\n- 一句话\n\n## 目标\n- 一句话\n\n## 已试方案与失败原因\n- 一句话\n\n## 进度与下一步\n- 一句话\n'
  const lng = String(render.call(mk(LONG), { agent: { id: 'x' } }) || '')
  const sht = String(render.call(mk(SHORT), { agent: { id: 'x' } }) || '')
  ok(/\[账本摘要\]/.test(lng), 'W2a ★长账本 ⇒ 注入里出现 [账本摘要]', String(lng.length))
  const seg = lng.slice(lng.indexOf('[账本摘要]'), lng.indexOf('[账本摘要]') + 600)
  ok(seg.indexOf(MARK) >= 0, 'W2b ★★摘要里含「下一步」段内容（该段在正文尾部、原本会被截断）', seg.slice(0, 140))
  ok(seg.indexOf('目标：') >= 0 && seg.indexOf('失败：') >= 0, 'W2c 摘要带四段标签（可判读，不是纯截断）')
  ok(/\[账本摘要\]/.test(sht) === false, 'W2d ★短账本 ⇒ 无摘要（零字节纪律）')
  ok(sht.length > 0 && sht.indexOf('交接账本') >= 0, 'W2e 短账本仍正常注入账本正文')

  console.log('[P4-4/X] 变异自证')
  {
    const mutOff = SRC.split('ledgerRaw.length > ledgerCap').join('false')
    const r1 = String(makeRender(mutOff).call(mk(LONG), { agent: { id: 'x' } }) || '')
    ok(!/\[账本摘要\]/.test(r1), 'X1 变异「阈值恒假」⇒ 长账本也没摘要（W2a 有鉴别力）')
  }
  {
    const mutOn = SRC.split('ledgerRaw.length > ledgerCap').join('true')
    const r2 = String(makeRender(mutOn).call(mk(SHORT), { agent: { id: 'x' } }) || '')
    ok(/\[账本摘要\]/.test(r2), 'X2 变异「阈值恒真」⇒ 短账本也有摘要（W2d 有鉴别力）')
  }
}

console.log('\n[P4-4] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)