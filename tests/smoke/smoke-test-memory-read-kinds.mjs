#!/usr/bin/env node
/**
 * smoke-test-memory-read-kinds.mjs —— `memory_read` 的 **kind 文案与实现同步** 判据。
 *
 * 缺陷（2026-12-23 用户截图实证）：
 *   某会话调 `memory_read({kind:'handoff'})`，插件返回「kind 无效(可选 log/reflection/user/notes/calendar)」。
 *   两个问题：① handoff 本就不是 memory_read 的 kind（该用 read 读 handoff/*.md）；
 *            ② 兜底文案**漏了 plan 与 archive**（后加的实现分支没同步文案）⇒ 模型无从知道正确路径。
 *   另附一处措辞缺陷：交接账本摘要行写「全文：memory_recall(scope="handoff")」，
 *   但该 scope 走 searchHandoffCorpus **只回命中行**，不是全文。
 *
 * 判据形态：把「文案是否与实现枚举一致」抽成**纯函数** checkWordingPre(src)，
 *   ① 对真实源码断言通过；② 对**变异副本**断言失败（证明判据有鉴别力，不是恒绿）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }

/** 从 memory_read 定义里机械抽取 enum 列表（不手抄，避免判据自己漂移）。 */
function enumKindsPre(src) {
  const i = src.indexOf("defineTool('memory_read'")
  if (i < 0) return []
  const seg = src.slice(i, i + 4000)
  const m = seg.match(/enum:\s*\[([^\]]+)\]/)
  if (!m) return []
  return [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1])
}

/** 实现兜底文案（'kind 无效…' 所在语句）。 */
function fallbackTextPre(src) {
  const i = src.indexOf('memory_read: kind 无效')
  if (i < 0) return ''
  return src.slice(i, i + 400)
}

/** 交互式判据：返回失败原因数组（空 = 通过）。 */
function checkWordingPre(src) {
  const bad = []
  const kinds = enumKindsPre(src)
  if (!kinds.length) return ['无法从源码抽取 memory_read enum（判据失去依据）']
  const fb = fallbackTextPre(src)
  if (!fb) return ['找不到兜底文案（kind 无效…）']
  // ① 文案必须覆盖**每一个**实现枚举值
  const missing = kinds.filter((k) => !fb.includes(k))
  if (missing.length) bad.push('兜底文案漏枚举: ' + missing.join('/'))
  // ② handoff 不是 kind，文案必须给出正确读法（read + handoff 路径）
  if (!/read\s+handoff/.test(fb)) bad.push('兜底文案未给「账本用 read handoff/…」的正确读法')
  // ③ 摘要行不得把检索说成全文
  const li = src.indexOf('[账本摘要] ')
  if (li >= 0) {
    const seg = src.slice(li, li + 500)
    if (/全文：memory_recall/.test(seg)) bad.push('摘要行仍把 memory_recall(scope=handoff) 说成「全文」')
    if (!/read\s+handoff/.test(seg)) bad.push('摘要行未给「read handoff/…」的全文读法')
  }
  return bad
}

console.log('[K] 真实源码：文案与实现枚举同步')
{
  const kinds = enumKindsPre(SRC)
  ok(kinds.length >= 7, 'K1 机械抽取到 memory_read enum（≥7 类）', kinds.join('/'))
  ok(kinds.includes('plan') && kinds.includes('archive'), 'K2 enum 含后加的 plan / archive（判据覆盖新枚举）', JSON.stringify(kinds))
  const bad = checkWordingPre(SRC)
  ok(bad.length === 0, 'K3 ★兜底文案覆盖全部枚举值 + 给出账本正确读法', bad.join(' | '))
  ok(!/可选 log\/reflection\/user\/notes\/calendar\)/.test(SRC), 'K4 ★旧的「只列 5 类」文案已移除（防回退）')
  const li = SRC.indexOf('[账本摘要] ')
  ok(li >= 0 && !/全文：memory_recall/.test(SRC.slice(li, li + 500)), 'K5 ★摘要行不再把检索命中行说成「全文」')
}

console.log('[M] 变异自检：判据必须能真红')
{
  // M1 回退成「只列 5 类」
  const m1 = SRC.replace(/memory_read: kind 无效\(可选 log\/reflection\/user\/notes\/calendar\/plan\/archive\)/, 'memory_read: kind 无效(可选 log/reflection/user/notes/calendar)')
  ok(m1 !== SRC, 'M1a 变异可应用（回退文案）')
  ok(checkWordingPre(m1).length > 0, 'M1b ★变异后判据变红（漏枚举被抓）', JSON.stringify(checkWordingPre(m1)).slice(0, 120))
  // M2 删掉 handoff 正确读法
  const m2 = SRC.replace(/★交接账本不属 memory_read[^']*/, '')
  ok(m2 !== SRC, 'M2a 变异可应用（删 handoff 指引）')
  ok(checkWordingPre(m2).length > 0, 'M2b ★变异后判据变红（缺正确读法被抓）')
  // M3 摘要行改回「全文：memory_recall」
  const m3 = SRC.replace(/（取全文：read handoff\/ 目录下对应 \.md；按关键词定位：memory_recall\(scope="handoff"\)）/, '（全文：memory_recall(scope="handoff")）')
  ok(m3 !== SRC, 'M3a 变异可应用（摘要行回退）')
  ok(checkWordingPre(m3).length > 0, 'M3b ★变异后判据变红（把检索说成全文被抓）')
}

console.log('\n[memory-read-kinds] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)