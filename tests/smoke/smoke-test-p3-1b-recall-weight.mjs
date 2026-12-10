#!/usr/bin/env node
/**
 * smoke-test-p3-1b-recall-weight.mjs —— P3-1b「排序键 score 取召回命中率」判据套件。
 *
 * 用户裁定（2026-12-10）：**① 召回命中率**作为 P3-1 排序键 `weight` 的真实来源。
 *   命中口径的决策（用户提问点）：**只取 model 通道（被模型主动 memory_recall 命中）**，
 *   不取 inject 通道 —— inject 是「系统按排序结果自动注入的」，拿它当权重 = 自己给自己打分
 *   ⇒ 富者愈富的正反馈闭环。model 是脱离注入也成立的外部信号。
 *
 * 判据：
 *   W1 公式：hits=0 ⇒ 0.5 冷启动；hits=10 ⇒ 1.0；**单调递增**；hits 缺失 ⇒ 回落 weight/score；
 *   W2 ★端到端：同层同日期两条，命中多的排前（紧预算下命中少的被裁）；
 *   W3 ★冷启动兜底：零命中条目**不被清零**，仍能进目录；
 *   W4 ★口径守卫：源码只读 `channels.model`，不得读 `channels.inject`（防自证循环）；
 *   W5 接线守卫：index.js 构造 hitOf 并传入；tier-layer-inject 透传；tier0 挂 hits；可一键关掉。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const rank = await import(asUrl(path.join(ROOT, 'lib', 'rank-score.js')))
const t0 = await import(asUrl(path.join(ROOT, 'lib', 'tier0-catalog.js')))
const IDX = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
const TLI = readFileSync(path.join(ROOT, 'lib', 'tier-layer-inject.js'), 'utf8')
const T0 = readFileSync(path.join(ROOT, 'lib', 'tier0-catalog.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }
const NOW = '2026-12-11'
const idA = 'mem_' + 'a'.repeat(32)
const idB = 'mem_' + 'b'.repeat(32)

console.log('[P3-1b/W1] 命中数 → score：0 ⇒ 0.5 冷启动，10 ⇒ 1.0，单调递增')
{
  const f = rank.scoreFromRecallHitsPre
  ok(f(0) === 0.5, 'W1a ★hits=0 ⇒ 冷启动中性分 0.5（不惩罚新条目）', f(0))
  ok(f(10) === 1, 'W1b ★hits=10（饱和点 K）⇒ 满分 1.0', f(10))
  const seq = [0, 1, 2, 3, 5, 10, 30].map((h) => f(h))
  ok(seq.every((v, i) => i === 0 || v >= seq[i - 1]), 'W1c ★单调不减（0→0.5, 1→0.55, 5→0.75, 10→1.0）', JSON.stringify(seq))
  ok(f(1) > f(0) && f(3) > f(1), 'W1d ★有命中必然 > 无命中（旧写法 min(h/10,1) 会让 3 次命中 0.3 < 新条目 0.5，方向相反）', JSON.stringify([f(0), f(1), f(3)]))
  ok(rank.rankScorePre({ hits: 0, date: NOW, category: 'project' }, { now: NOW }).score === 0.5, 'W1e rankScorePre 接受 hits 并把 score 设为 0.5')
  ok(rank.rankScorePre({ weight: 0.7, date: NOW, category: 'project' }, { now: NOW }).score === 0.7, 'W1f hits 缺失 ⇒ 回落 weight（既有行为不变）', rank.rankScorePre({ weight: 0.7, date: NOW, category: 'project' }, { now: NOW }).score)
  ok(rank.rankScorePre({ hits: 8, date: NOW, category: 'project' }, { now: NOW }).score > rank.rankScorePre({ weight: 1, date: NOW, category: 'project' }, { now: NOW }).score === false, 'W1g hits 优先于 weight（8 次命中 0.9 低于满 weight 1.0 —— 优先级是取值来源，不是数值大小）')
}

console.log('[P3-1b/W2] ★端到端：命中多的排前（紧预算下命中少的被裁）')
{
  const A = { layer: 'project', status: 'current', date: '2026-12-10', title: '被频繁召回的高价值结论', oneLine: '正文A', id: idA }
  const B = { layer: 'project', status: 'current', date: '2026-12-10', title: '从未被召回的条目', oneLine: '正文B', id: idB }
  const counts = { [idA]: 8, [idB]: 0 }
  const hitOf = (id) => counts[id] || 0
  const withHits = t0.allocateTier0QuotaPre([B, A], { maxTokens: 50, quota: false, estimateMode: 'conservative', now: NOW, hitOf })
  ok(withHits.picked.length === 1 && withHits.picked[0].title === A.title, 'W2a ★命中 8 次的条目被保留，零命中的被裁', JSON.stringify(withHits.picked.map((x) => x.title)))
  ok(withHits.picked[0].hits === 8, 'W2b 记录上真的挂到了 hits=8（可追溯）', withHits.picked[0].hits)
  // 反例自检：不给 hitOf ⇒ 旧口径（同日期按原序），B 在前 ⇒ 证明 W2a 不是恒真
  const noHits = t0.allocateTier0QuotaPre([B, A], { maxTokens: 50, quota: false, estimateMode: 'conservative', now: NOW })
  ok(noHits.picked[0].title === B.title, 'W2c 反例自检：不给 hitOf 时按旧口径（B 先出现）⇒ W2a 非恒真', JSON.stringify(noHits.picked.map((x) => x.title)))
}

console.log('[P3-1b/W3] ★冷启动兜底：零命中条目不被清零，仍能进目录')
{
  const solo = t0.allocateTier0QuotaPre(
    [{ layer: 'project', status: 'current', date: '2026-12-10', title: '从未被召回', oneLine: '正文', id: idB }],
    { maxTokens: 200, quota: false, estimateMode: 'conservative', now: NOW, hitOf: () => 0 },
  )
  ok(solo.picked.length === 1, 'W3a ★hits=0 的条目仍然进目录（冷启动不清零、不消失）', solo.picked.length)
  ok(String(solo.text).indexOf('从未被召回') >= 0, 'W3b 它的标题真的出现在注入文本里')
  ok(rank.rankScorePre({ hits: 0, date: NOW, category: 'log' }, { now: NOW }).key > 0, 'W3c 冷启动条目 key > 0（不会因 score=0 被排到消失）')
}

console.log('[P3-1b/W4] ★口径守卫：只读 model 通道（防「自己给自己打分」的正反馈）')
ok(IDX.indexOf('channels.model') >= 0, 'W4a index.js 读 channels.model')
ok(IDX.indexOf('channels.inject') < 0, 'W4b ★index.js 不得读 channels.inject（inject 是我们自己排序的结果）')
ok(IDX.indexOf('rankUseRecallHits') >= 0, 'W4c 有开关 rankUseRecallHits（可一键回落旧口径）')
ok(IDX.indexOf('cfg.rankUseRecallHits === false) return null') >= 0, 'W4d 关掉开关 ⇒ 返回 null ⇒ 不查表')

console.log('[P3-1b/W5] 接线守卫')
ok(IDX.indexOf('const recallHitsOf = (() => {') >= 0 && IDX.indexOf('hitOf: recallHitsOf') >= 0, 'W5a index.js 构造 hitOf 并传入 compose')
ok(TLI.indexOf("hitOf: typeof o.hitOf === 'function' ? o.hitOf : null") >= 0, 'W5b tier-layer-inject 透传 hitOf 到目录构建')
ok(T0.indexOf("hitOf: typeof o.hitOf === 'function' ? o.hitOf : null") >= 0, 'W5c tier0 resolveOptsPre 收下 hitOf')
ok(T0.indexOf('const rid = r && (r._id || r.id)') >= 0 && T0.indexOf('base.hits = hitOf(String(rid))') >= 0, 'W5d tier0 只在有 id 时挂 hits（内部 _id 优先）')
ok(T0.indexOf('if (rawId && TIER0_ANCHOR_ID_RE.test(rawId)) cand._id = rawId') >= 0, 'W5e 内部候选的 id 必须形态合法（mem_<32hex>），且**不进公开五字段形状**')

console.log('\n[P3-1b] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)