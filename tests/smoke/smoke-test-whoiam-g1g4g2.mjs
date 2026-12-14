#!/usr/bin/env node
/**
 * smoke-test-whoiam-g1g4g2.mjs —— G1 身份卡时效 / G4 副本一致性 / G2 cwd 提示的判据套件。
 *
 * A 组：模块层（坐标提取 / 时效判定 / 副本差集 / cwd 匹配，含零字节边界）；
 * B 组：接线层（refresh 计算 + finalizePre 每会话一次 + status/route 共用同一措辞 + 不 spawn git）；
 * C 组：★真执行 —— 切出 `readGitHeadPre` + `whoiamAuditPre` 的源码在沙箱里跑**真实工作区**数据（真读 whoiam.md、真读 git HEAD、真列副本）；
 * D 组：变异自证（正则位宽 / 零字节守卫 / cwd 判等 / 每会话一次 各一条）。
 */
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const AUDIT = path.join(ROOT, 'lib', 'whoiam-audit.js')
const IX = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')
const M = await import(pathToFileURL(AUDIT).href)
const { extractCardHeadPre, whoiamStaleTextPre, copyConsistencyPre, cwdProjectHintPre, renderWhoiamAuditLinesPre } = M

let pass = 0, fail = 0
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (d == null ? '' : ' >> ' + d)) } }

console.log('[G1/A] 坐标提取与时效判定')
{
  ok(extractCardHeadPre('HEAD `bbd793ef`').head === 'bbd793ef', 'A1 标准形态 `HEAD `<hex>`` 提取成功')
  ok(extractCardHeadPre('head `BBd793EF`').head === 'bbd793ef', 'A2 大小写归一（转小写）')
  ok(extractCardHeadPre('HEAD bbd793ef（无反引号）').head === '', 'A3 ★无反引号 ⇒ 不算坐标声明（零字节纪律）')
  ok(extractCardHeadPre('HEAD `abc`').head === '', 'A4 短于 7 位 ⇒ 不算声明')
  ok(extractCardHeadPre('随意 `1234567890abcdef`').head === '', 'A5 无反引号包裹的 HEAD 前缀 ⇒ 不算')
  const s1 = whoiamStaleTextPre({ cardText: 'HEAD `bbd793ef`', repoHead: '950026fd', repoLabel: 'R' })
  ok(s1.stale === true && s1.text.includes('bbd793ef') && s1.text.includes('950026fd'), 'A6 不等 ⇒ stale + 文案含两侧坐标')
  ok(s1.text.includes('不会改写') || s1.text.includes('不改写'), 'A7 文案声明「插件不改写身份卡」')
  const s2 = whoiamStaleTextPre({ cardText: 'HEAD `950026f`', repoHead: '950026fd' })
  ok(s2.stale === false && s2.text === '', 'A8 短 sha 前缀相等 ⇒ 不算过期（git 惯例）')
  const s3 = whoiamStaleTextPre({ cardText: '没有坐标', repoHead: '950026fd' })
  ok(s3.stale === false && s3.text === '', 'A9 ★卡片无声明 ⇒ 零字节（不猜）')
  const s4 = whoiamStaleTextPre({ cardText: 'HEAD `bbd793ef`', repoHead: '' })
  ok(s4.stale === false && s4.text === '', 'A10 ★拿不到 git HEAD ⇒ 零字节（fail-soft）')
}

console.log('[G4/A] 副本 ↔ 树一致性')
{
  const a = copyConsistencyPre({ nodeNames: ['g-amup', 'a', 'b'], copyNames: ['g-amup', 'a', 'c'] })
  ok(JSON.stringify(a.orphans) === JSON.stringify(['c']), 'A11 孤儿副本（有文件无节点）', JSON.stringify(a.orphans))
  ok(JSON.stringify(a.missing) === JSON.stringify(['b']), 'A12 缺失副本（有节点无文件）', JSON.stringify(a.missing))
  const b = copyConsistencyPre({ nodeNames: ['x', 'y'], copyNames: ['x', 'y'] })
  ok(b.orphans.length === 0 && b.missing.length === 0, 'A13 全一致 ⇒ 两个空数组')
  const c = copyConsistencyPre({ nodeNames: null, copyNames: undefined })
  ok(Array.isArray(c.orphans) && Array.isArray(c.missing), 'A14 非法入参 ⇒ 空数组（不抛错）')
}

console.log('[G2/A] cwd → 项目提示（只提示，不自动切换）')
{
  const nodes = [
    { name: 'g-amup', kind: 'workspace', path: 'G:\\AMup\\whoiam.md' },
    { name: 'dsh-auto-memory', kind: 'project', path: 'G:\\AMup\\dsh-auto-memory\\whoiam.md' },
  ]
  const h1 = cwdProjectHintPre({ cwd: 'G:\\AMup\\dsh-auto-memory\\lib', nodes, currentProject: 'g-amup' })
  ok(h1.includes('dsh-auto-memory') && h1.includes('g-amup'), 'A15 子目录 cwd 命中项目 ⇒ 文案含两者名')
  ok(h1.includes('不会自动切换'), 'A16 明确声明「不自动切换」')
  ok(cwdProjectHintPre({ cwd: 'G:\\AMup\\dsh-auto-memory', nodes, currentProject: 'dsh-auto-memory' }) === '', 'A17 已是当前项目 ⇒ 零字节')
  ok(cwdProjectHintPre({ cwd: 'G:\\AMup', nodes, currentProject: 'g-amup' }) === '', 'A18 工作区根 cwd ⇒ 零字节')
  ok(cwdProjectHintPre({ cwd: 'D:\\other', nodes, currentProject: 'g-amup' }) === '', 'A19 无关目录 ⇒ 零字节')
  ok(cwdProjectHintPre({ cwd: '', nodes, currentProject: 'g-amup' }) === '', 'A20 无 cwd ⇒ 零字节')
  ok(cwdProjectHintPre({ cwd: 'G:\\AMupp\\x', nodes, currentProject: 'g-amup' }) === '', 'A21 ★前缀相似但不是子目录 ⇒ 零字节（不误命中）')
}

console.log('[B] 接线守卫')
ok(IX.includes("from './whoiam-audit.js'"), 'B1 index 导入审计模块')
ok(/whoiamAuditPre\(\{/.test(IX) && /this\.state\.whoiamAudit = _wa/.test(IX), 'B2 refresh 计算审计并存进 state')
ok(/if \(_rt && !_rt\.whoiamAuditShown\)/.test(IX) && /_rt\.whoiamAuditShown = true/.test(IX), 'B3 ★每会话只提示一次')
ok(/renderWhoiamAuditLinesPre\(\{ stale: wa\.stale, copies: wa\.copies, cwdHint: wa\.cwdHint \}\)/.test(IX), 'B4 status/route 共用同一措辞（单一真源）')
ok(!/child_process/.test(IX.slice(IX.indexOf('async function readGitHeadPre'), IX.indexOf('async function readGitHeadPre') + 2600)), 'B5 ★readGitHeadPre 不 spawn git（纯 fs）')

console.log('[C] ★真执行：在沙箱里对真实工作区跑 readGitHeadPre + whoiamAuditPre')
{
  // ★从**函数体第一个 `{`** 起算深度（从签名后的位置起算会被默认参数里的 `{}` 提前闭合 —— 本轮踩到）
  const grab = (name) => {
    const start = IX.indexOf('async function ' + name + '(')
    if (start < 0) return ''
    // ★不能取「签名后的第一个 `{`」—— 会被默认参数 `o = {}` 抢先命中（本轮踩到）。
    const sigEnd = IX.indexOf(') {', start)
    const bodyStart = sigEnd < 0 ? -1 : sigEnd + 2
    if (bodyStart < 0) return ''
    let d = 1, end = -1
    for (let i = bodyStart + 1; i < IX.length; i++) {
      if (IX[i] === '{') d++
      else if (IX[i] === '}') { d--; if (d === 0) { end = i; break } }
    }
    return IX.slice(start, end + 1)
  }
  const src = grab('readGitHeadPre') + '\n' + grab('whoiamAuditPre')
  ok(src.includes('readGitHeadPre') && src.includes('whoiamAuditPre'), 'C1 能切出两个函数源码')
  const run = new Function('staleFn', 'copyFn', 'cwdFn', 'return (async () => {\n' +
    'const whoiamStaleTextPre = staleFn; const copyConsistencyPre = copyFn; const cwdProjectHintPre = cwdFn;\n' +
    src + '\nreturn await whoiamAuditPre(arguments[3]) })()')
  const wa = await run(whoiamStaleTextPre, copyConsistencyPre, cwdProjectHintPre, {
    ws: 'G:\\AMup', handoffDir: 'C:\\Users\\ZHAN_ZC\\.dsh\\memory\\workspaces\\--G--AMup--\\handoff',
    nodes: [
      { name: 'g-amup', kind: 'workspace', path: 'G:\\AMup\\whoiam.md' },
      { name: 'dsh-auto-memory', kind: 'project', path: 'G:\\AMup\\dsh-auto-memory\\whoiam.md' },
    ],
    projectTag: 'g-amup',
    cwd: 'G:\\AMup\\dsh-auto-memory\\lib',
  })
  ok(wa.stale && /^[0-9a-f]{7,16}$/.test(wa.stale.cardHead), 'C2 ★真读 whoiam.md 抽到卡片坐标（形态合法，不钉死具体值：坐标会随提交更新）', JSON.stringify(wa.stale && wa.stale.cardHead))
  ok(!!wa.stale.repoHead && wa.stale.repoHead.length >= 7, 'C3 ★真读 git HEAD（不 spawn）', String(wa.stale.repoHead))
  // C4 判据从「钉死为过期」改为**不变量**：判定结果必须等于「卡片坐标是否等于当前 HEAD」。
//   为什么改：卡片坐标是**会随每次提交更新的真实数据**（2026-12-14 用户批准把 bbd793ef 更新为 a88e961b），
//   钉死 stale===true 会让「把卡坐标更新正确」这个正确动作把套件打红。
//   ★一致时必须**零字节**（这是本项目的零字节纪律：没有异常就不要产出提醒文本），
//   所以「一致 ⇒ text === ''」是断言，不是缺陷。
//   ★判等口径是**前缀比较**（git 惯例：卡片写 8 位、repoHead 是 40 位 ⇒ 前缀相等即一致），
//   不是「字符串全等」——写成全等会把「坐标正确」误判为过期（本套件 2026-12-14 正是踩了这个）。
//   一致时必须**零字节**（零字节纪律：无异常不产出提醒文本）。
const _headEq = wa.stale.repoHead.startsWith(wa.stale.cardHead) || wa.stale.cardHead.startsWith(wa.stale.repoHead)
ok(wa.stale.stale === !_headEq && (wa.stale.stale ? /可能过期/.test(wa.stale.text) : wa.stale.text === ''), 'C4 ★不变量：stale === !前缀相等；stale 时文案含「可能过期」，一致时零字节', JSON.stringify({ cardHead: wa.stale.cardHead, repoHead: wa.stale.repoHead.slice(0, 12), stale: wa.stale.stale, text: wa.stale.text.slice(0, 40) }))
  ok(Array.isArray(wa.copies.orphans) && wa.copies.orphans.includes('parsing'), 'C5 ★副本差集来自真实 handoff/projects（给了 2 个节点 ⇒ parsing 成孤儿副本）', JSON.stringify(wa.copies))
  ok(/dsh-auto-memory/.test(wa.cwdHint), 'C6 ★cwd 提示命中真实子项目目录', wa.cwdHint.slice(0, 60))
  const lines = renderWhoiamAuditLinesPre({ stale: wa.stale, copies: wa.copies, cwdHint: wa.cwdHint })
  ok(lines.some((l) => (wa.stale.stale ? /可能过期/ : /一致/).test(l)) && lines.some((l) => /孤儿副本/.test(l)), 'C7 渲染行含坐标判定（随 C4 状态切换）+ 孤儿副本', lines.join(' | ').slice(0, 120))
}

console.log('[D] 变异自证')
{
  const writeMut = (file, from, to, label) => {
    const src = readFileSync(file, 'utf8')
    const n = src.split(from).length - 1
    if (n !== 1) throw new Error('anchor must hit once: ' + label + ' hits=' + n)
    const out = path.join(ROOT, 'lib', '.__mut_' + label + '_' + path.basename(file))
    writeFileSync(out, src.replace(from, to), 'utf8')
    return out
  }
  const D1 = writeMut(AUDIT, '{7,40}', '{41,60}', 'g1re')
  try {
    const mm = await import(pathToFileURL(D1).href + '?v=' + Date.now())
    ok(mm.extractCardHeadPre('HEAD `bbd793ef`').head === '', 'D1 变异「位宽 41-60」⇒ 标准坐标提取失败（A1 有鉴别力）')
  } finally { try { unlinkSync(D1) } catch (_) {} }
  // ★零字节守卫是「两处」共同承重：缺一声明的卡片仍会被 equal 判等挡住 ⇒ 变异必须同时去掉两处（本轮踩到第一条变异假红）
  const D2 = (() => {
    const src = readFileSync(AUDIT, 'utf8')
    const f1 = 'if (!card.head || !repoHead) return none'
    const f2 = 'const equal = repoHead.startsWith(card.head) || card.head.startsWith(repoHead)'
    if (src.split(f1).length - 1 !== 1 || src.split(f2).length - 1 !== 1) throw new Error('D2 anchor missing')
    const out = path.join(ROOT, 'lib', '.__mut_g1zero_' + path.basename(AUDIT))
    writeFileSync(out, src.replace(f1, 'if (!repoHead) return none').replace(f2, 'const equal = card.head === repoHead'), 'utf8')
    return out
  })()
  try {
    const mm = await import(pathToFileURL(D2).href + '?v=' + Date.now())
    ok(mm.whoiamStaleTextPre({ cardText: '没有坐标', repoHead: '950026fd' }).text !== '', 'D2 变异「去掉零字节守卫（两处）」⇒ 无声明也提示（A9 有鉴别力）')
  } finally { try { unlinkSync(D2) } catch (_) {} }
  const D3 = writeMut(AUDIT, "if (!best || best.name === cur) return ''", "if (!best) return ''", 'g2cur')
  try {
    const mm = await import(pathToFileURL(D3).href + '?v=' + Date.now())
    ok(mm.cwdProjectHintPre({ cwd: 'G:\\AMup\\dsh-auto-memory', nodes: [{ name: 'dsh-auto-memory', kind: 'project', path: 'G:\\AMup\\dsh-auto-memory\\whoiam.md' }], currentProject: 'dsh-auto-memory' }) !== '', 'D3 变异「删 cwd 判等」⇒ 已是当前项目也提示（A17 有鉴别力）')
  } finally { try { unlinkSync(D3) } catch (_) {} }
  const D4 = writeMut(path.join(ROOT, 'lib', 'index.js'), 'if (_rt && !_rt.whoiamAuditShown) {', 'if (_rt) {', 'g1once')
  try {
    const mm = readFileSync(D4, 'utf8')
    ok(!/!_rt\.whoiamAuditShown/.test(mm) && /if \(_rt\) \{/.test(mm), 'D4 变异「去掉每会话一次」⇒ 提示会每轮回放（B3 有鉴别力）')
  } finally { try { unlinkSync(D4) } catch (_) {} }
}

console.log('')
console.log('[whoiam-g1g4g2] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)