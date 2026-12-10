#!/usr/bin/env node
/**
 * smoke-test-p4-1-degenerate-fold.mjs —— P4-1「接续材料折叠循环复读」判据套件。
 *
 * 用户报障（2026-12-10）：模型偶发把**循环复读文本与思考腔**混进正文；这些内容不在记忆里，
 *   但在会话上下文里，接续时第 2 层「近期线程」是原文切片 ⇒ 复读块被逐字带到新会话。
 *
 * 判据：
 *   F1 周期块识别：2 行交替重复（`**执行**。`/`**时间**：23:30。`）⇒ 判定为退化（既有 detectStutter 的盲区：CJK 多字 token）；
 *   F2 折叠不删信息：保留首段 + 一行标注「同一段重复 N 次，已折叠」，原文其余部分（如真正结论）**必须仍在**；
 *   F3 ★端到端（几何承重）：复读块 > 单条上限时，**旧实现只剩复读、结论丢失**；新实现结论仍在；
 *   F4 无损回退：正常文本逐字节不变（不误伤）；
 *   F5 第 2 层标题自述折叠条数（可观测，不静默）；
 *   F6 接线守卫：index.js 在第 2 层与 slim 转写两处都调用折叠。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const deg = await import(asUrl(path.join(ROOT, 'lib', 'degenerate-text.js')))
const idx = await import(asUrl(path.join(ROOT, 'lib', 'index.js')))
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }
const LOOP = '**执行**。\n\n**时间**：23:30。\n\n'

console.log('[P4-1/F1] 周期块识别（CJK 多字 token 交替重复 = 既有 detectStutter 的盲区）')
{
  const sample = LOOP.repeat(8) + '**执行**。'
  const hit = deg.findRepeatCyclePre(sample)
  ok(hit !== null, 'F1a 交替复读块被识别（detectStutter 对「执行」这类 CJK 多字 token 的周期复读是盲区）', JSON.stringify(hit && { period: hit.period, repeats: hit.repeats }))
  ok(hit && hit.repeats >= 8, 'F1b 重复次数统计正确（≥8）', hit && hit.repeats)
  ok(deg.findRepeatCyclePre('第一行结论。\n第二行补充。\n第三行结论不同。') === null, 'F1c 正常三行文本不判退化（不误伤）')
}

console.log('[P4-1/F2] 折叠不删信息：首段保留 + 标注，其余正文仍在')
{
  const sample = LOOP.repeat(10) + '最终结论：这个 GGUF 只有文本权重，没有 vision encoder。'
  const r = deg.collapseRepetitionPre(sample)
  ok(r.collapsed === true, 'F2a 触发折叠', r.collapsed)
  ok(r.text.indexOf('**执行**。') >= 0, 'F2b 首段仍保留（不是全删）')
  ok(r.text.indexOf('同一段重复') >= 0, 'F2c 有可读标注（重复次数可核对）', r.text.slice(0, 80))
  ok(r.text.indexOf('最终结论：这个 GGUF 只有文本权重') >= 0, 'F2d ★真正的结论没有被折叠吃掉（信息不丢）')
  ok(r.text.length < sample.length / 2, 'F2e 体积显著下降（≥50%）', sample.length + '→' + r.text.length)
}

console.log('[P4-1/F3] ★端到端：复读块超单条上限时，结论必须活下来')
{
  const bigLoop = LOOP.repeat(40)
  const conclusion = '最终结论：vision-like = 0，需要单独 mmproj。'
  const msgs = [
    { role: 'user', text: '查这个 GGUF 有没有 vision 权重' },
    { role: 'assistant', text: bigLoop + conclusion },
  ]
  const slim = idx.slimTranscriptPre(msgs, { perMsgChars: 700 })
  ok(slim.body.indexOf(conclusion) >= 0, 'F3a ★结论在 slim 转写里保留（旧实现被 700 字上限切成只剩复读）', slim.body.slice(-120))
  ok(slim.body.indexOf('同一段重复') >= 0, 'F3b 折叠标注在转写里可见')
  // 反例自证：不折叠、直接 slice(0,700) ⇒ 结论必然丢失（证明 F3a 有鉴别力）
  const naive = ('**assistant**: ' + (bigLoop + conclusion)).slice(0, 700 + 14)
  ok(naive.indexOf(conclusion) < 0, 'F3c 反例自检：直接按 700 截断 ⇒ 结论丢失（判据非恒真）', naive.length)
}

console.log('[P4-1/F4] 无损回退：正常文本逐字节不变')
{
  const normal = '用户: 帮我跑一下回归\n助手: 27 套件全绿，p3-1 21/0。'
  const r = deg.collapseRepetitionPre(normal)
  ok(r.collapsed === false && r.text === normal, 'F4a 无周期 ⇒ 逐字节原样返回', JSON.stringify(r.text))
  ok(r.saved === 0, 'F4b saved=0')
}

console.log('[P4-1/F5] 第 2 层标题自述折叠条数（可观测）')
ok(SRC.indexOf('条含循环复读，已折叠为一行标注') >= 0, 'F5a 标题写明折叠了几条（I7：降级不静默）')
ok(SRC.indexOf('degCollapsed') >= 0, 'F5b 折叠计数从 pack 传到标题')

console.log('[P4-1/F6] 接线守卫：第 2 层与 slim 转写两处都折叠')
ok(SRC.indexOf('import { collapseRepetitionPre } from \'./degenerate-text.js\'') >= 0, 'F6a index.js 真的 import 了 collapseRepetitionPre')
ok((SRC.match(/collapseRepetitionPre\(/g) || []).length >= 2, 'F6b 至少两处调用（slim 转写 + 第 2 层 tail）', (SRC.match(/collapseRepetitionPre\(/g) || []).length)

console.log('\n[P4-1] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)