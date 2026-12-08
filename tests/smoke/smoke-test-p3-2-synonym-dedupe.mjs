#!/usr/bin/env node
/**
 * smoke-test-p3-2-synonym-dedupe.mjs —— P3-2「同义去重」判据套件。
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P3-2
 *   差距：无去重
 *   目标形态：同义条目只留一条
 *   可红判据（文档原话）：**投喂两条同义，注入只出现 1 条**
 *
 * 验收方式：**真执行** —— import 纯函数 depupe 模块 + 调 Tier-0 唯一的注入文本生产者
 * （allocateTier0QuotaPre → composeTieredInjectionPre），对**注入文本**计数。
 *
 * 判据：
 *   D1 规范化相等即同义（标点/markdown/全半角差异不算不同条）；
 *   D2 ★判据原话：投喂两条同义 ⇒ 注入文本里该条目**只出现 1 条**（按目录行计）且被并入者不再独立出现；
 *   D3 保守性（防误杀）：语义不同但字面相近的两条**不得**合并（宁可漏合并，不可误合并 —— 误合并=丢信息）；
 *   D4 合并必须可见（I7）：注入里出现「目录同义去重：N 条…」降级行，且只看真的合并过才出现；
 *   D5 保留的是**排序键更高**的那条（不是先出现的那条）；
 *   D6 接线守卫：tier0 目录真的 import 并调用 dedupe（防重构静默退回无去重）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
// ⚠ Windows 绝对路径必须转 file:// URL 才能被 ESM loader 接受（裸盘符会 ERR_UNSUPPORTED_ESM_URL_SCHEME）
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const dedupe = await import(asUrl(path.join(ROOT, 'lib', 'dedupe-synonyms.js')))
const t0 = await import(asUrl(path.join(ROOT, 'lib', 'tier0-catalog.js')))
const tli = await import(asUrl(path.join(ROOT, 'lib', 'tier-layer-inject.js')))
const T0_SRC = readFileSync(path.join(ROOT, 'lib', 'tier0-catalog.js'), 'utf8')
const TLI_SRC = readFileSync(path.join(ROOT, 'lib', 'tier-layer-inject.js'), 'utf8')
const SRC_DEDUPE = readFileSync(path.join(ROOT, 'lib', 'dedupe-synonyms.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }
const NOW = '2026-12-08'

console.log('[P3-2/D1] 规范化相等即同义（标点/markdown/全半角差异不算不同条）')
{
  const pairs = [
    ['提交前必须跑全量回归。', '提交前必须跑全量回归！', '标点差异'],
    ['**提交前**必须跑全量回归。', '提交前必须跑全量回归。', 'markdown 标记差异'],
    ['【规则】不改上游代码', '不改上游代码', '行首类别括号差异'],
    ['ＣＭＤ　ＰＯＷＥＲＳＨＥＬＬ', 'cmd powershell', '全角/大小写/空格差异'],
  ]
  for (const [a, b, why] of pairs) {
    const r = dedupe.isSynonymPre(a, b)
    ok(r.same === true, 'D1 ' + why + ' ⇒ 判为同义（' + a + ' ≈ ' + b + '）', JSON.stringify(r))
  }
  ok(dedupe.normalizeForDedupPre('**A** _b_') === 'ab', 'D1e 规范化确实剥掉 markdown 标记', dedupe.normalizeForDedupPre('**A** _b_'))
}

console.log('[P3-2/D2] ★判据原话：投喂两条同义 ⇒ 注入只出现 1 条')
const DUP_TITLE = '提交前必须跑全量回归'
const DUP_TITLE_2 = '提交前必须跑全量回归。'
const OTHER_TITLE = '部署脚本用 PowerShell'
{
  const cands = [
    { layer: 'project', status: 'current', date: '2026-12-07', title: DUP_TITLE, oneLine: '别只看新增套件' },
    { layer: 'project', status: 'current', date: '2026-12-06', title: DUP_TITLE_2, oneLine: '别只看新增套件！' },
    { layer: 'project', status: 'current', date: '2026-12-05', title: OTHER_TITLE, oneLine: '不要用 bash' },
  ]
  const r = t0.allocateTier0QuotaPre(cands, { maxTokens: 800, quota: false, estimateMode: 'conservative', now: NOW })
  ok(r.dedupedCount === 1, 'D2a 去重账：1 条被合并（3 → 2）', r.dedupedCount)
  ok(r.picked.length === 2, 'D2b 进目录 2 条（同义只留 1）', r.picked.length)
  const cat = { items: r.picked.map((p) => ({ title: p.title, oneLine: p.oneLine, layer: p.layer, status: p.status, date: p.date })), text: r.text, tokens: r.tokens, deduped: r.deduped, dedupedCount: r.dedupedCount, quota: null }
  const out = tli.composeTieredInjectionPre({ catalog: cat, catalogSources: [], maxTokens: 800 })
  const text = typeof out === 'string' ? out : (out.text || '')
  // ★口径：按**目录行**计（行 = 以标题开头且含 '· project · current'）。降级行的「保留：」提及不计。
  const entryLines = text.split('\n').filter((l) => l.indexOf(DUP_TITLE) === 0 && l.indexOf('project') >= 0)
  ok(entryLines.length === 1, 'D2c ★注入里该结论只有 1 条目录行（判据原话）', '行数=' + entryLines.length)
  ok(text.indexOf(DUP_TITLE_2) < 0, 'D2d 被并入的那条**不再出现**（连字面都没有）', text.indexOf(DUP_TITLE_2))
  ok(text.indexOf(OTHER_TITLE) >= 0, 'D2e 无关条目照常进目录（去重不误伤）')
}

console.log('[P3-2/D3] 保守性：语义不同但字面相近 ⇒ 不合并（误合并=丢信息）')
{
  const a = '判据必须可复跑'
  const b = '判据必须可复现'
  ok(dedupe.isSynonymPre(a, b).same === false, 'D3a 「可复跑」vs「可复现」不合并（是两条不同要求）', JSON.stringify(dedupe.isSynonymPre(a, b)))
  ok(dedupe.isSynonymPre('用户偏好中文回复', '部署脚本用 PowerShell').same === false, 'D3b 字面完全不相似者不合并')
  ok(dedupe.isSynonymPre('本 fork 不发 npm', '本 fork 不发布到 npm 仓库').same === false, 'D3c 阈值 0.86 偏保守：改写较大的两条不合并（宁可漏）', JSON.stringify(dedupe.isSynonymPre('本 fork 不发 npm', '本 fork 不发布到 npm 仓库')))
}

console.log('[P3-2/D4] 合并必须可见（I7），且只在真的合并过时出现')
{
  const mk = (cands) => {
    const r = t0.allocateTier0QuotaPre(cands, { maxTokens: 800, quota: false, estimateMode: 'conservative', now: NOW })
    const cat = { items: r.picked.map((p) => ({ title: p.title, oneLine: p.oneLine, layer: p.layer, status: p.status, date: p.date })), text: r.text, tokens: r.tokens, deduped: r.deduped, dedupedCount: r.dedupedCount, quota: null }
    const out = tli.composeTieredInjectionPre({ catalog: cat, catalogSources: [], maxTokens: 800 })
    return typeof out === 'string' ? out : (out.text || '')
  }
  const withDup = mk([
    { layer: 'project', status: 'current', date: '2026-12-07', title: DUP_TITLE, oneLine: 'x' },
    { layer: 'project', status: 'current', date: '2026-12-06', title: DUP_TITLE_2, oneLine: 'x' },
  ])
  ok(/\[降级\] 目录同义去重：1 条/.test(withDup), 'D4a ★合并可见：注入里出现「目录同义去重：1 条…」', withDup.slice(0, 200))
  const noDup = mk([
    { layer: 'project', status: 'current', date: '2026-12-07', title: DUP_TITLE, oneLine: 'x' },
    { layer: 'project', status: 'current', date: '2026-12-06', title: OTHER_TITLE, oneLine: 'y' },
  ])
  ok(!/目录同义去重/.test(noDup), 'D4b 反例自检：无同义时**不出现**该降级行（不制造每轮噪声）', noDup.slice(0, 120))
}

console.log('[P3-2/D5] 保留的是排序键更高的那条（不是「先出现」的那条）')
{
  // 低权重在前、高权重在后 ⇒ 排序后高权重先 ⇒ 保留高权重那条
  const r = t0.allocateTier0QuotaPre([
    { layer: 'project', status: 'current', date: '2026-12-07', title: '部署脚本用 PowerShell', oneLine: '重复结论', weight: 0.05 },
    { layer: 'project', status: 'current', date: '2026-06-01', title: '部署脚本用 PowerShell', oneLine: '重复结论', weight: 1.0 },
  ], { maxTokens: 800, quota: false, estimateMode: 'conservative', now: NOW })
  ok(r.picked.length === 1, 'D5a 两条完全同义 ⇒ 只进 1 条', r.picked.length)
  ok((r.picked[0] || {}).date === '2026-06-01', 'D5b ★保留的是高权重（旧日期）那条，不是先出现的新的低权重', JSON.stringify(r.picked.map((p) => p.date)))
}

console.log('[P3-2/D7] 数字骨架保护：数字通常是身份，不能因为「字面很像」就合并')
{
  // ★这一条来自真实回归：去重首版把 a12/c5 两个既有套件打红 —— 它们的夹具标题形如 'T2026-12-01'，
  //   二元组 Dice ≈0.9 会被判同义 ⇒ **丢掉了不同条目**。故数字序列不同一律不合并。
  // 几何必须**让数字保护承重**：相邻日期只差 1 天，二元组 Dice ≈0.9（不靠保护就会合并）；
  //   相隔两个月的日期 Dice 只有 0.67 —— 那种情况本来就合不了，测不出保护（首版就是这样假绿）。
  // 几何必须让数字保护**承重**：整句只差一个日期（Dice 0.94，远超 0.86）⇒ 没有保护就会合并成一条。
  const adjA = dedupe.isSynonymPre('提交前必须跑全量回归 2026-12-07', '提交前必须跑全量回归 2026-12-06')
  ok(adjA.similarity >= 0.86 && adjA.same === false, 'D7a ★只差一个日期（Dice ' + adjA.similarity.toFixed(3) + ' ≥ 阈值）⇒ 数字保护仍判不合并', JSON.stringify(adjA))
  const adjB = dedupe.isSynonymPre('2026-12-07 完成了 P2-2 注入回执落地', '2026-12-06 完成了 P2-2 注入回执落地')
  ok(adjB.similarity >= 0.86 && adjB.same === false, 'D7a2 日志行只差日期 ⇒ 不合并（Dice ' + adjB.similarity.toFixed(3) + '）', JSON.stringify(adjB))
  ok(dedupe.isSynonymPre('第 12 条', '第 13 条').same === false, 'D7b 序号不同 ⇒ 不合并')
  ok(dedupe.isSynonymPre('v1.2 阈值', 'v1.3 阈值').same === false, 'D7c 版本号不同 ⇒ 不合并')
  ok(dedupe.isSynonymPre('阈值 0.86', '阈值 0.85').same === false, 'D7d 阈值不同 ⇒ 不合并')
  ok(SRC_DEDUPE.indexOf('digitsOfPre(na) !== digitsOfPre(nb)') >= 0, 'D7e 数字骨架保护在源码里（防重构移除）')
}

console.log('[P3-2/D8] 日期不参与比较：同一条结论换个日期仍是同一条')
{
  const r = t0.allocateTier0QuotaPre([
    { layer: 'project', status: 'current', date: '2026-12-07', title: '提交前必须跑全量回归', oneLine: '别只看新增套件' },
    { layer: 'project', status: 'current', date: '2026-11-01', title: '提交前必须跑全量回归。', oneLine: '别只看新增套件！' },
  ], { maxTokens: 800, quota: false, estimateMode: 'conservative', now: NOW })
  ok(r.dedupedCount === 1, 'D8a ★同一条结论换个日期 ⇒ 仍然合并（比较只看内容，不看 date）', r.dedupedCount)
}

console.log('[P3-2/D6] 接线守卫')
ok(T0_SRC.indexOf("from './dedupe-synonyms.js'") >= 0, 'D6a tier0-catalog 真的 import 了 dedupe-synonyms')
ok(T0_SRC.indexOf('dedupeBySynonymPre(sortedAll') >= 0, 'D6b 去重作用在**排序后**的候选上（故保留排序键最高者）')
ok(T0_SRC.indexOf('dedupedCount') >= 0, 'D6c 去重账进返回值（可观测）')
ok(TLI_SRC.indexOf('目录同义去重') >= 0, 'D6d 注入层渲染去重降级行（I7 可见）')

console.log('\n[P3-2] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)