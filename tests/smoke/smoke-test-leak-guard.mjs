#!/usr/bin/env node
/**
 * smoke-test-leak-guard.mjs —— 思考块/协议标记在**搬运路径**上的折叠判据（本地模型泄漏防护）。
 *
 * 背景：本地模型会把 reasoning 整段写进正文并用思考标记包裹（2026-12-13 用户截图实证：
 *   会话里出现带标记的整段思考残片）。接续材料 L2/L3 是**原文切片** ⇒ 这些块会被逐字搬进新会话继续模仿。
 * 本套件锁三件事：①思考块整块折叠且**不留思考正文**；②结论仍活（折叠不删信息）；③无泄漏时逐字节回退。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const ms = await import(asUrl(path.join(ROOT, 'lib', 'marker-strip.js')))
const idx = await import(asUrl(path.join(ROOT, 'lib', 'index.js')))
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (x == null ? '' : ' << ' + x)) } }

const T = String.fromCharCode(116, 104, 105, 110, 107, 105, 110, 103) // thinking（码点构造，判据源码不出现肉眼标记）
const OPEN = '<' + T + '>', CLOSE = '</' + T + '>'

console.log('[L1] 思考块整块折叠（不留思考正文）')
{
  const leak = '前文。' + OPEN + '\n内部判断：这里有一些推理文字。\n' + CLOSE + '\n最终结论：保留我。'
  const r = ms.stripMarkersPre(leak)
  ok(r.stripped === true && r.families.thinkBlock >= 1, 'L1a 成对思考块被识别（thinkBlock 族）', JSON.stringify(r.families))
  ok(r.text.indexOf('内部判断') < 0, 'L1b ★思考正文被折掉（不是只折尾部留半截）', r.text.slice(0, 120))
  ok(r.text.indexOf('最终结论：保留我') >= 0, 'L1c 结论仍在（折叠不删信息）')
  ok(r.text.indexOf('协议标记已折叠') >= 0 || r.text.indexOf('已折叠') >= 0, 'L1d 有可读标注（不静默）')
}

console.log('[L2] 半截残片与三类标记仍覆盖')
{
  const half = '只有开头没闭合：' + OPEN + '\n往下全是推理。结论：也保留。'
  const r2 = ms.stripMarkersPre(half)
  ok(r2.stripped === true, 'L2a 只有开标签的残片也被折（不放过半截形态）')
  ok(r2.text.indexOf('结论：也保留') >= 0, 'L2b 残片后的结论仍活')
  const tail = '尾巴 ' + CLOSE + ' 结束。'
  ok(ms.stripMarkersPre(tail).stripped === true, 'L2c 只有闭合标签的残片被折')
}

console.log('[L3] 无损回退与假阳锁')
{
  const normal = '正常回复：27 套件全绿，没有标记。'
  const r3 = ms.stripMarkersPre(normal)
  ok(r3.stripped === false && r3.text === normal, 'L3a 无泄漏 ⇒ 逐字节原样返回')
  ok(ms.stripMarkersPre('讨论 `' + OPEN + '` 这种写法时用反引号包裹。').stripped === false, 'L3b ★代码内引用不误伤')
  ok(ms.stripMarkersPre('```\n' + OPEN + '\n```').stripped === false, 'L3c ★围栏代码块内不误伤')
}

console.log('[L4] 接线与真实路径')
ok(SRC.indexOf("from './marker-strip.js'") >= 0, 'L4a index.js 导入 marker-strip')
ok((SRC.match(/stripMarkersPre\(/g) || []).length >= 2, 'L4b 两处接线（slim + 第2层）')
ok(SRC.indexOf('markerCollapsed') >= 0, 'L4c 第2层计数变量存在')
{
  const leak = '前缀' + OPEN + '\n大段推理文字'.repeat(30) + '\n' + CLOSE + '结论：' + 'vision-like = 0。'
  const slim = idx.slimTranscriptPre([{ role: 'user', text: '问' }, { role: 'assistant', text: leak }], { perMsgChars: 200 })
  ok(slim.body.indexOf('vision-like = 0') >= 0, 'L4d ★真实 slim 路径：泄漏块被折后结论仍在', slim.body.slice(-60))
  ok(slim.body.indexOf('大段推理文字大段推理文字') < 0, 'L4e ★真实 slim 路径：推理正文没有进接续材料')
}

console.log('[X] DSH 0.3.0 路由鉴权兼容（webserver 路由 auth 缺省 required ⇒ 一律 401）')
ok(SRC.indexOf("auth: 'anonymous'") >= 0, 'X1 路由注册显式声明 auth anonymous（不给默认 required 拦死）')
ok(/route && route\.auth === undefined/.test(SRC), 'X2 只对未声明的路由补齐（已有策略不被覆盖）')
ok(/ctx\.webServer\.register\(withAuth\)/.test(SRC), 'X3 注册处使用补齐后的路由对象（不是原对象）')
console.log('\n[leak-guard] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)