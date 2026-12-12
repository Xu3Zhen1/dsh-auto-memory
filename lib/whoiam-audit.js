/**
 * whoiam-audit.js —— 身份卡审计（G1 时效 / G4 副本一致性 / G2 cwd 提示），纯函数。
 *
 * 为什么单独成模块：三条判据都要能被单测直接 import，且都不写盘、不改 whoiam.md（定案①：frontmatter 只读）。
 * 约定格式（用户 2026-12-13 拍板）：卡片里写 `HEAD \`<7-40 hex>\`` 才是**可校验的坐标声明**；
 *   没有该形态 ⇒ 一律当作「未声明」⇒ **零字节**（不猜、不启发式抓其它哈希）。
 */

/** 坐标声明：`HEAD ` + 反引号包裹的 7–40 位十六进制 */
export const WHOIAM_HEAD_RE = /HEAD\s+`([0-9a-fA-F]{7,40})`/i

/** 从卡片正文抽坐标声明；返回 { head, index }。无声明 ⇒ head=''。 */
export function extractCardHeadPre(text) {
  const src = String(text == null ? '' : text)
  const m = WHOIAM_HEAD_RE.exec(src)
  if (!m) return { head: '', index: -1 }
  return { head: m[1].toLowerCase(), index: m.index }
}

/**
 * G1：时效判定 + 人读文案。
 * @param {{cardText?:string, repoHead?:string, repoLabel?:string}} o
 * @returns {{stale:boolean, cardHead:string, repoHead:string, text:string}}
 *   纪律：卡片无坐标声明 ⇒ stale=false 且 text=''（零字节）；repoHead 为空（拿不到 git）⇒ 同样 text=''。
 */
export function whoiamStaleTextPre(o = {}) {
  const card = extractCardHeadPre(o.cardText)
  const repoHead = String(o.repoHead == null ? '' : o.repoHead).toLowerCase()
  const repoLabel = String(o.repoLabel == null ? '' : o.repoLabel)
  const none = { stale: false, cardHead: card.head, repoHead, text: '' }
  if (!card.head || !repoHead) return none
  // 7–40 位前缀比较：卡片写短 sha 时按前缀判等（git 惯例）
  const equal = repoHead.startsWith(card.head) || card.head.startsWith(repoHead)
  if (equal) return none
  const where = repoLabel ? '（' + repoLabel + '）' : ''
  return {
    stale: true,
    cardHead: card.head,
    repoHead,
    text: '[身份卡] ⚠ 可能过期：卡片写 `' + card.head + '`，当前 `' + repoHead + '`' + where + '。若坐标已变，请人工更新 whoiam.md 的坐标行（插件不改写身份卡）。',
  }
}

/**
 * G4：副本 ↔ 作用域树一致性。
 * @param {{nodeNames?:string[], copyNames?:string[]}} o
 * @returns {{orphans:string[], missing:string[]}}
 *   orphans = 有副本但树里没有该节点（副本永远选不到）；missing = 树里有节点但无副本（注入会回落全量白板）。
 */
export function copyConsistencyPre(o = {}) {
  const nodes = Array.isArray(o.nodeNames) ? o.nodeNames.map((x) => String(x)).filter(Boolean) : []
  const copies = Array.isArray(o.copyNames) ? o.copyNames.map((x) => String(x)).filter(Boolean) : []
  const nodeSet = new Set(nodes)
  const copySet = new Set(copies)
  const orphans = copies.filter((c) => !nodeSet.has(c))
  const missing = nodes.filter((n) => !copySet.has(n))
  return { orphans, missing }
}

/**
 * G2：cwd 落在某项目节点目录下、但会话身份不是它 ⇒ 提示（**只提示，不自动切换**）。
 * @param {{cwd?:string, nodes?:Array<{name:string,kind?:string,path?:string}>, currentProject?:string, wsRoot?:string}} o
 * @returns {string} 提示文案；无命中/已是该项目/信息不足 ⇒ ''（零字节）。
 */
export function cwdProjectHintPre(o = {}) {
  const cwd = String(o.cwd == null ? '' : o.cwd).replace(/[\\/]+$/, '').toLowerCase()
  const cur = String(o.currentProject == null ? '' : o.currentProject)
  const nodes = Array.isArray(o.nodes) ? o.nodes : []
  if (!cwd) return ''
  // 最长匹配优先（更深目录先命中）
  let best = null
  for (const n of nodes) {
    if (!n || typeof n !== 'object' || n.kind === 'workspace') continue
    const name = String(n.name || '')
    const p = String(n.path || '')
    if (!name || !p) continue
    const dir = p.replace(/[\\/][^\\/]*$/, '').replace(/[\\/]+$/, '').toLowerCase()
    if (!dir) continue
    if (cwd === dir || cwd.startsWith(dir + '\\') || cwd.startsWith(dir + '/')) {
      if (!best || dir.length > best.dir.length) best = { name, dir }
    }
  }
  if (!best || best.name === cur) return ''
  return '[身份提示] 当前目录看起来属于项目 `' + best.name + '`，但本会话身份是 `' + (cur || '（工作区根）') + '`；要切项目请用 memory_note 的 project 参数指定「' + best.name + '」（插件不会自动切换）。'
}

/** 把三条审计结果渲染成 status 追加行（status 路由与 `memory_whoiam status` 共用一份措辞）。 */
export function renderWhoiamAuditLinesPre(o = {}) {
  const L = []
  const stale = o.stale && typeof o.stale === 'object' ? o.stale : null
  if (stale && stale.cardHead) {
    L.push('- 身份卡坐标：卡片 `' + stale.cardHead + '`' + (stale.repoHead ? ' · 当前 `' + stale.repoHead + '`' : '') + (stale.stale ? ' · ⚠ **可能过期**' : ' · 一致'))
  } else {
    L.push('- 身份卡坐标：未声明（卡片里没有 `HEAD `<hex>`` 形态 ⇒ 不做校验）')
  }
  const copies = o.copies && typeof o.copies === 'object' ? o.copies : null
  if (copies) {
    const or = Array.isArray(copies.orphans) ? copies.orphans : []
    const mi = Array.isArray(copies.missing) ? copies.missing : []
    if (!or.length && !mi.length) L.push('- 项目副本一致性：`handoff/projects/` 与作用域树一致')
    else {
      if (or.length) L.push('- ⚠ 孤儿副本（有文件、树里没有该节点 ⇒ 永不参与注入）：' + or.map((x) => '`' + x + '`').join('、'))
      if (mi.length) L.push('- ⚠ 缺失副本（树里有节点、没有副本 ⇒ 注入回落全量白板）：' + mi.map((x) => '`' + x + '`').join('、'))
    }
  }
  const cwdHint = String(o.cwdHint == null ? '' : o.cwdHint)
  if (cwdHint) L.push('- ' + cwdHint)
  return L
}

export default { WHOIAM_HEAD_RE, extractCardHeadPre, whoiamStaleTextPre, copyConsistencyPre, cwdProjectHintPre, renderWhoiamAuditLinesPre }