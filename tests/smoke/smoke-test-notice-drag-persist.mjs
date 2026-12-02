/**
 * smoke-test-notice-drag-persist.mjs
 * 判据：notice 浮层（「欢迎回来」等）可鼠标拖动，并记住最后位置。
 *
 * 判据设计纪律：
 *   1. 同时查**生成源**（skins/iter5/native-messages.js）与**产物**（lib/client.js）——
 *      「源里有、产物里没有」= 生成区漏了。
 *   2. 每条断言都要能被一行变异打红（M-1..M-4 自证），否则是空转假绿。
 *   3. 断言看**接线是否成立**（谁起拖 / 谁更新 / 谁落盘 / 谁恢复），不看字面像不像。
 *   4. 实现必须**无 hooks**：该组件会被 lb1-welcomeback-render 在无 React 的沙箱里直接 eval。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = readFileSync(path.join(ROOT, 'skins/iter5/native-messages.js'), 'utf8')
const ART = readFileSync(path.join(ROOT, 'lib/client.js'), 'utf8')

let pass = 0
let fail = 0
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ok   - ' + msg) } else { fail++; console.log('  FAIL - ' + msg) } }

console.log('[notice-drag] A · 生成源：几何持久化与夹取')
ok(SRC.indexOf("'dsh-auto-memory.notice.geom.'") >= 0, 'A1 位置持久化前缀存在（按 kind 分开存，多个 notice 互不干扰）')
ok(/function noticeGeomKeyPre\(kind\)/.test(SRC), 'A2 有关键名构造函数 noticeGeomKeyPre(kind)')
ok(/function noticeReadGeomPre\(kind\)[\s\S]{0,600}?JSON\.parse\(raw\)/.test(SRC), 'A3 有读取并解析已存位置的函数（带 try/catch 容错）')
ok(/function noticeClampPre\(x, y, w, h\)[\s\S]{0,700}?Math\.max\(0, Math\.min\(x, maxX\)\)/.test(SRC), 'A4 clamp 对横向做上下界（拖不出视口）')
ok(/Math\.max\(0, Math\.min\(y, maxY\)\)/.test(SRC), 'A5 clamp 对纵向也做上下界')

console.log('[notice-drag] B · 拖拽接线（起拖 → 跟随 → 落盘）')
ok(/onPointerDown: noticeDragStart/.test(SRC), 'B1 元素上挂了 pointerdown 处理器（挂上才算能拖）')
ok(/function noticeDragStart\(e\)[\s\S]{0,500}?getBoundingClientRect\(\)/.test(SRC), 'B2 起拖时取元素真实几何（不靠猜 CSS 值）')
ok(/closest\('button, a, input, textarea, select, \[role="button"\]'\)/.test(SRC), 'B3 交互控件被排除（按钮/链接/输入框照常点击）')
ok(/window\.addEventListener\('pointermove', onDragMove\)/.test(SRC) && /window\.addEventListener\('pointerup', onDragUp\)/.test(SRC), 'B4 用 window 级 pointermove/pointerup（拖出元素边界也不断）')
ok(/function onDragMove\(ev\)[\s\S]{0,900}?el\.style\.left = latest\.left \+ 'px'[\s\S]{0,200}?el\.style\.top = latest\.top \+ 'px'/.test(SRC), 'B5 拖动过程中真的改 el.style.left/top（UI 在动，不是只记状态）')
ok(/latest = noticeClampPre\(baseLeft \+ dx, baseTop \+ dy, cardW, cardH\)/.test(SRC), 'B6 每帧按视口夹取新位置（拖到边缘会停住）')
ok(/localStorage\.setItem\(noticeGeomKeyPre\(props\.kind\), JSON\.stringify\(latest\)\)/.test(SRC), 'B7 ★抬起时把**最终位置**写入 localStorage（记住最后位置）')

console.log('[notice-drag] C · 挂载恢复 + 窗口缩放夹回')
ok(/ref: onNoticeRef/.test(SRC), 'C1 ref 回调接管挂载时机（无 hooks；沙箱 eval 不会 ReferenceError）')
ok(/function onNoticeRef\(el\)[\s\S]{0,300}?noticeApplyGeomPre\(el, props\.kind\)/.test(SRC), 'C2 挂载即应用已保存位置')
ok(/function noticeApplyGeomPre\(el, kind\)[\s\S]{0,700}?el\.style\.right = 'auto'[\s\S]{0,120}?el\.style\.bottom = 'auto'/.test(SRC), 'C3 恢复时同时把 right/bottom 置 auto（否则 CSS 的 right/bottom 会赢）')
ok(/window\.addEventListener\('resize', onResize\)/.test(SRC), 'C4 监听窗口缩放')
ok(/noticeClampPre\(saved\.left, saved\.top, el\.offsetWidth \|\| 0, el\.offsetHeight \|\| 0\)/.test(SRC), 'C5 缩放后按新视口夹回（不会留在屏幕外）')
ok(!/useRef\(|useState\(|useEffect\(/.test(SRC.slice(SRC.indexOf('function Iter5Notice'))), 'C6 ★组件体内零 hooks（否则无 React 的渲染判据会炸）')

console.log('[notice-drag] D · 产物（lib/client.js 生成区）与源一致')
ok(ART.indexOf("'dsh-auto-memory.notice.geom.'") >= 0, 'D1 产物含持久化前缀')
ok(ART.indexOf('onPointerDown: noticeDragStart') >= 0, 'D2 产物含 pointerdown 接线（生成区没漏）')
ok(ART.indexOf('function noticeClampPre(') >= 0 && ART.indexOf('function noticeApplyGeomPre(') >= 0, 'D3 产物含 clamp / apply 两个辅助函数')

console.log('[notice-drag] E · 负控（每条变异必须真打红）')
function mutateOnce(text, from, to) {
  const n = text.split(from).length - 1
  if (n !== 1) throw new Error('变异锚点命中 ' + n + ' 次（应为 1）: ' + from.slice(0, 70))
  return text.replace(from, to)
}
const SRC_GUARD = {
  'M-1 去掉元素上的 pointerdown 接线': [
    'onPointerDown: noticeDragStart', '',
    (m) => /onPointerDown: noticeDragStart/.test(m),
  ],
  'M-2 抬起时不写 localStorage': [
    "try { localStorage.setItem(noticeGeomKeyPre(props.kind), JSON.stringify(latest)) } catch (eNoticeSave) {}", '',
    (m) => /localStorage\.setItem\(noticeGeomKeyPre\(props\.kind\), JSON\.stringify\(latest\)\)/.test(m),
  ],
  'M-3 去掉交互控件排除（点按钮也会起拖）': [
    'if (e.target && e.target.closest && e.target.closest(\'button, a, input, textarea, select, [role="button"]\')) return', '',
    (m) => /closest\('button, a, input, textarea, select, \[role="button"\]'\)/.test(m),
  ],
  'M-4 去掉挂载恢复（每次都在默认位置）': [
    'ref: onNoticeRef', 'ref: null',
    (m) => /ref: onNoticeRef/.test(m),
  ],
  // ★判据必须**按函数体切片**看：el.style.right='auto' 在拖拽回调里也有一份，
  //   全文件搜索会让这条变异假绿（本轮实测踩到：删了恢复里的那份，判据仍见另一份而报 FAIL）。
  'M-5 恢复时不置 right/bottom=auto（CSS 会覆盖回来）': [
    "      el.style.right = 'auto'\n      el.style.bottom = 'auto'\n      el.style.cursor = 'grab'", "      el.style.cursor = 'grab'",
    (m) => {
      const k = m.indexOf('function noticeApplyGeomPre(')
      const seg = k >= 0 ? m.slice(k, k + 900) : ''
      return /el\.style\.right = 'auto'/.test(seg)
    },
  ],
}
for (const [name, [from, to, guardFn]] of Object.entries(SRC_GUARD)) {
  let mut = null
  try { mut = mutateOnce(SRC, from, to) } catch (e) { ok(false, name + '｜锚点未命中：' + e.message); continue }
  ok(guardFn(mut) === false, name + ' ⇒ 对应断言必红（变异体已真改且判据能察觉）')
}

console.log('')
console.log('[notice-drag] 结果: ' + pass + ' PASS / ' + fail + ' FAIL')
process.exit(fail > 0 ? 1 : 0)
