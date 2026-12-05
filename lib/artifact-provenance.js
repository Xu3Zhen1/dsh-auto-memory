/**
 * artifact-provenance.js —— 产物来源/体裁判定（纯函数，零 IO，可纯测）
 *
 * ★2026-12-05 立。来由是真事：用户说「重新总结」，产出的却是一份**上下文压缩检查点体裁**的文档，
 *   并把三类不同来源（本会话真实发生 / 系统每轮注入的记忆快照 / 更早的 compaction checkpoint）
 *   写成同一层事实 ⇒ 一份看起来像权威事实、但读者分不出哪句来自哪里的产物。
 *   用户当场指出：「总结混进去了上下文压缩，这也是为什么我们要改的原因之一」。
 *
 * 失效模式不是「压缩丢信息」，而是「**压缩产物与证据混成同一种东西**」——后者更危险：
 *   丢信息会让人去回查；混成一体则让人**以为自己在读事实**，既不回查也不再怀疑。
 *
 * 本模块把这件事变成三条**可机器判定**的规则（判据在 smoke 套件里跑，不靠自觉）：
 *   R1 体裁分离：内部 checkpoint 体裁**不得**出现在用户可见交付里；
 *   R2 三源标注：允许的 source 只有 transcript / injected / compacted，混排而无标注即缺陷；
 *   R3 注入可引用不复制：注入段原文片段出现在产物里却无 source 标注 ⇒ 缺陷（回溯链断在摘要处）。
 *
 * ★与 docs/internal/MEMORY-CONTEXT-LIFECYCLE-BRIDGE-20261204.md §10 同源（P1–P4 / §10.3）。
 */

/** 允许的来源标记（只这三个；新增要同步改文档 §10.1） */
export const PROVENANCE_SOURCES_PRE_V1 = Object.freeze(['transcript', 'injected', 'compacted'])

/** 来源标记的可识别写法：'[source: injected]' / '[来源:injected]' */
export const PROVENANCE_MARK_RE = /\[(?:source|来源)\s*[:：]\s*(transcript|injected|compacted)\]/i

/**
 * 内部压缩检查点的**体裁指纹**（标题/小节名）。
 * ★这些词出现在**给用户读的交付**里即为违规 —— 它们是内部续命格式，不是人话。
 */
export const INTERNAL_CHECKPOINT_HEADINGS_PRE_V1 = Object.freeze([
  'Primary Request and Intent',
  'Key Technical Concepts',
  'Files and Code Sections',
  'All user messages',
  'Pending Tasks',
  'Current Work',
  'Optional Next Step',
  'Critical Context',
  '主要请求与意图',
  '关键技术与概念',
  '当前工作',
  '可选下一步',
  '待办任务',
  '关键上下文',
])

/** 结论式措辞（P4：事件卡只给当前态 + 句柄，不给结论） */
export const CONCLUSION_PHRASES_PRE_V1 = Object.freeze([
  '上次这样',
  '上次这么',
  '之前这样',
  '以前这样',
  '曾经这样',
  '一直是这样',
  '以前都是',
  '这招管用',
  '这么修就好了',
])

/**
 * 判定产物体裁。
 * @param {string} text
 * @returns {{kind:'internal-checkpoint'|'human-summary'|'empty', hits:string[]}}
 */
export function classifyArtifactPre(text) {
  const s = String(text == null ? '' : text)
  if (!s.trim()) return { kind: 'empty', hits: [] }
  const hits = []
  for (const h of INTERNAL_CHECKPOINT_HEADINGS_PRE_V1) {
    // 只看**行首标题**形态（### xxx / ## xxx / **xxx** / xxx:），避免正文里偶然提到同名词就误判
    const re = new RegExp('(?:^|\\n)\\s*(?:#{1,6}\\s*|\\*\\*)?' + h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(?:\\*\\*)?\\s*(?:\\n|:|：|\$)', 'm')
    if (re.test(s)) hits.push(h)
  }
  return { kind: hits.length ? 'internal-checkpoint' : 'human-summary', hits }
}

/**
 * R2/R3：注入片段是否被「无标注地」抄进了产物。
 *
 * @param {string} product 产物全文
 * @param {string[]} injectedSnippets 注入段里的原文片段（取足够长、可唯一识别的子串）
 * @returns {{unlabeled:string[], labeled:number}}
 */
export function findUnlabeledInjectionPre(product, injectedSnippets) {
  const out = String(product == null ? '' : product)
  const labels = out.match(new RegExp(PROVENANCE_MARK_RE.source, 'gi')) || []
  const unlabeled = []
  for (const raw of (Array.isArray(injectedSnippets) ? injectedSnippets : [])) {
    const snip = String(raw == null ? '' : raw).trim()
    if (snip.length < 8) continue
    if (!out.includes(snip)) continue
    // 片段左右 80 字符窗口内出现来源标记 ⇒ 视为已标注
    const at = out.indexOf(snip)
    const win = out.slice(Math.max(0, at - 80), Math.min(out.length, at + snip.length + 80))
    const near = new RegExp(PROVENANCE_MARK_RE.source, 'i').test(win)
    if (!near) unlabeled.push(snip.slice(0, 40))
  }
  return { unlabeled, labeled: labels.length }
}

/** 是否含结论式措辞（P4 的机器可查形态）。返回命中的短语列表（去重）。 */
export function findConclusionPhrasesPre(text) {
  const s = String(text == null ? '' : text)
  const hits = []
  for (const ph of CONCLUSION_PHRASES_PRE_V1) if (s.includes(ph) && !hits.includes(ph)) hits.push(ph)
  return hits
}

export default {
  PROVENANCE_SOURCES_PRE_V1,
  PROVENANCE_MARK_RE,
  INTERNAL_CHECKPOINT_HEADINGS_PRE_V1,
  CONCLUSION_PHRASES_PRE_V1,
  classifyArtifactPre,
  findUnlabeledInjectionPre,
  findConclusionPhrasesPre,
}
