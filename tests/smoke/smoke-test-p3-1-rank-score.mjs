#!/usr/bin/env node
/**
 * smoke-test-p3-1-rank-score.mjs —— P3-1「排序键」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P3-1
 *   差距：纯按顺序截断
 *   目标形态：排序键 `score × confidence × 0.5^(age/halfLife) × 类别权重`
 *   可红判据（文档原话）：**构造「旧但高权重」条目，断言仍在注入内**
 *
 * 验收方式：**真执行** —— 直接 import 纯函数模块 lib/rank-score.js，并调 Tier-0 目录的
 * 唯一注入文本生产者 allocateTier0QuotaPre（它的 `text` 就是进注入的那段目录）。
 *
 * 判据：
 *   S1 公式：四项独立可控 + 半衰期语义（age=180 ⇒ decay=0.5）；
 *   S2 ★判据原话：「旧但高权重」在紧预算下**仍在注入文本里**，而新的低权重被裁掉；
 *   S3 向后兼容：同层同状态同质条目 ⇒ 排序与旧「日期倒序」**完全一致**（不改变既有注入字节）；
 *   S4 旧口径保留：无日期的条目**恒排最后**（缺字段不代表最新）；
 *   S5 类别权重：同分情况下 project 先于 log；
 *   S6 接线守卫：tier0 目录排序真的用 rankScorePre（防重构静默退回日期排序）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
// ⚠ Windows 绝对路径必须转成 file:// URL 才能被 ESM loader 接受（裸盘符 G:\ 会报 ERR_UNSUPPORTED_ESM_URL_SCHEME）。
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const { rankScorePre, ageDaysPre, RANK_HALF_LIFE_DAYS, RANK_CATEGORY_WEIGHTS } = await import(asUrl(path.join(ROOT, 'lib', 'rank-score.js')))
const { allocateTier0QuotaPre } = await import(asUrl(path.join(ROOT, 'lib', 'tier0-catalog.js')))
const T0_SRC = readFileSync(path.join(ROOT, 'lib', 'tier0-catalog.js'), 'utf8')
const RANK_SRC = readFileSync(path.join(ROOT, 'lib', 'rank-score.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }
const NOW = '2026-12-08'
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-9)

console.log('[P3-1/S1] 公式：四项独立可控 + 半衰期语义')
{
  const base = rankScorePre({ date: NOW, weight: 1, confidence: 1, category: 'project' }, { now: NOW })
  ok(near(base.key, 1), 'S1a 全新/满权重/满置信/project ⇒ key = 1（上限可预期）', base.key)
  const half = rankScorePre({ ageDays: RANK_HALF_LIFE_DAYS, weight: 1, confidence: 1, category: 'project' }, { now: NOW })
  ok(near(half.decay, 0.5), 'S1b ★半衰期语义：age=180 天 ⇒ decay=0.5（' + half.decay + '）')
  ok(near(RANK_HALF_LIFE_DAYS, 180), 'S1c 半衰期默认 180 天（与计划文档 §1 外部实践同口径）')
  const lowW = rankScorePre({ date: NOW, weight: 0.25, category: 'project' }, { now: NOW })
  ok(near(lowW.key, 0.25), 'S1d 权重线性可控（0.25 ⇒ key 0.25）', lowW.key)
  const lowC = rankScorePre({ date: NOW, confidence: 0.4, category: 'project' }, { now: NOW })
  ok(near(lowC.key, 0.4), 'S1e 置信度线性可控（0.4 ⇒ key 0.4）', lowC.key)
  const logItem = rankScorePre({ date: NOW, category: 'log' }, { now: NOW })
  ok(near(logItem.categoryWeight, RANK_CATEGORY_WEIGHTS.log), 'S1f 类别权重生效（log = ' + RANK_CATEGORY_WEIGHTS.log + '）', logItem.categoryWeight)
  const unknown = rankScorePre({ date: NOW, category: '没这层' }, { now: NOW })
  ok(unknown.categoryWeight > 0 && unknown.categoryWeight < 1, 'S1g 未知类别 fail-soft（0.4 兜底，不抛错）', unknown.categoryWeight)
  ok(rankScorePre({ date: NOW, status: 'retracted', category: 'project' }, { now: NOW }).confidence === 0.4, 'S1h retracted 仍有非零置信度（是教训不是垃圾）')
  ok(near(ageDaysPre({ date: '2026-12-07' }, NOW), 1), 'S1i ageDays 由 date 与 now 推出（1 天）', ageDaysPre({ date: '2026-12-07' }, NOW))
  ok(ageDaysPre({}, NOW) === 0 && ageDaysPre({ date: '坏日期' }, NOW) === 0, 'S1j 缺日期/非法日期 ⇒ age=0（不惩罚，也不抛错）')
}

console.log('[P3-1/S2] ★判据原话：「旧但高权重」在紧预算下仍在注入文本里')
{
  const OLD_TITLE = '三个月前定案的高价值结论'
  const NEW_TITLE = '昨天随手记的低价值流水'
  const candidates = [
    { layer: 'project', status: 'current', date: '2026-09-09', title: OLD_TITLE, oneLine: '被反复验证过的结论正文', weight: 1.0 },
    { layer: 'project', status: 'current', date: '2026-12-07', title: NEW_TITLE, oneLine: '随手记的流水正文', weight: 0.05 },
  ]
  const rat = allocateTier0QuotaPre(candidates, // 几何：一条目录行 ≈ 30 token（conservative 口径）⇒ 50 恰好只装一条，两条需 ≈60+。
    { maxTokens: 50, quota: false, estimateMode: 'conservative', now: NOW })
  const text = rat.text || ''
  ok(text.length > 0, 'S2a 前提：紧预算下目录仍有内容（' + text.length + ' 字符）')
  ok(text.indexOf(OLD_TITLE) >= 0, 'S2b ★旧但高权重条目**仍在注入文本里**（判据原话）', JSON.stringify(text.slice(0, 120)))
  ok(text.indexOf(NEW_TITLE) < 0, 'S2c 新的低权重条目被裁掉（预算只够一条）', JSON.stringify(rat.picked.map((x) => x.title)))
  // 反例：把两者权重拉平 ⇒ 旧的应因时效被新的挤掉（证明 S2 不是恒真）
  const flat = candidates.map((c) => Object.assign({}, c, { weight: 1 }))
  const ratFlat = allocateTier0QuotaPre(flat, // 几何：一条目录行 ≈ 30 token（conservative 口径）⇒ 50 恰好只装一条，两条需 ≈60+。
    { maxTokens: 50, quota: false, estimateMode: 'conservative', now: NOW })
  ok((ratFlat.text || '').indexOf(NEW_TITLE) >= 0 && (ratFlat.text || '').indexOf(OLD_TITLE) < 0,
    'S2d 反例自检：权重拉平后由时效决定 ⇒ 新的进、旧的出（判据非恒真）', JSON.stringify((ratFlat.text || '').slice(0, 100)))
}

console.log('[P3-1/S3] 向后兼容：同层同状态同质条目 ⇒ 排序与旧「日期倒序」完全一致')
{
  const mk = (d) => ({ layer: 'project', status: 'current', date: d, title: 'T' + d, oneLine: 'x' })
  const dates = ['2026-12-01', '2026-11-15', '2026-10-20', '2026-09-01', '2026-12-07']
  const rat = allocateTier0QuotaPre(dates.map(mk), { maxTokens: 800, quota: false, estimateMode: 'conservative', now: NOW })
  const got = rat.picked.map((r) => r.date)
  const want = dates.slice().sort((a, b) => (a < b ? 1 : -1))
  ok(JSON.stringify(got) === JSON.stringify(want), 'S3a ★同质条目排序 === 日期倒序（既有注入字节不变）', JSON.stringify(got))
}

console.log('[P3-1/S4] 旧口径保留：无日期条目恒排最后')
{
  // 几何必须让「守卫」成为**承重件**：无日期者给满权重、有日期者给低权重 ——
  //   若没有「无日期恒排最后」这道守卫，排序键会把无日期者（age=0 ⇒ decay=1）推到最前。
  const list = [
    { layer: 'project', status: 'current', date: '', title: '无日期条目', oneLine: 'x', weight: 1.0 },
    { layer: 'project', status: 'current', date: '2026-01-01', title: '很旧但有日期', oneLine: 'x', weight: 0.05 },
  ]
  const rat = allocateTier0QuotaPre(list, { maxTokens: 800, quota: false, estimateMode: 'conservative', now: NOW })
  const got = rat.picked.map((r) => r.title)
  ok(got[got.length - 1] === '无日期条目', 'S4a ★无日期者排最后（缺字段不代表最新 —— 不因新排序键反转）', JSON.stringify(got))
}

console.log('[P3-1/S5] 类别权重：同分情况下 project 先于 log')
{
  const rat = allocateTier0QuotaPre([
    { layer: 'log', status: 'current', date: NOW, title: '日志流水', oneLine: 'x' },
    { layer: 'project', status: 'current', date: NOW, title: '项目结论', oneLine: 'x' },
  ], { maxTokens: 80, quota: false, estimateMode: 'conservative', now: NOW })
  ok((rat.picked[0] || {}).title === '项目结论', 'S5a project 权重高于 log ⇒ 同日期时 project 先', JSON.stringify(rat.picked.map((x) => x.title)))
}

console.log('[P3-1/S6] 接线守卫（防重构静默退回日期排序）')
ok(T0_SRC.indexOf("from './rank-score.js'") >= 0, 'S6a tier0-catalog 真的 import 了 rank-score')
ok(T0_SRC.indexOf('rankScorePre(a, RANK_OPTS_PRE)') >= 0 && T0_SRC.indexOf('rankScorePre(b, RANK_OPTS_PRE)') >= 0,
  'S6b compareRecordsPre 用 rankScorePre 比较（不是直接比 date）')
ok(RANK_SRC.indexOf('0.5, ageDays / halfLife') >= 0 || RANK_SRC.indexOf('Math.pow(0.5') >= 0, 'S6c 公式本体（半衰期衰减）在源码里')
ok(RANK_SRC.indexOf('score * confidence * decay * categoryWeight') >= 0, 'S6d 四项相乘口径在源码里')

console.log('\n[P3-1] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)