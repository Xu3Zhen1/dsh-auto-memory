/**
 * 同义去重 · P3-2（memory_dedupe_synonyms_pre_v1）
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P3-2
 *   差距：无去重
 *   目标形态：同义条目只留一条
 *   可红判据：投喂两条同义，注入只出现 1 条
 *
 * 为什么需要：常驻目录只有 800 token 的名额，而记忆是**手写 Markdown** —— 同一条结论很容易被
 * 反复重写（换个日期、补一句、markdown 标记不同、全角半角不同），结果是同一条结论占掉好几个名额，
 * 真正的新信息被挤掉。去重不是「清理数据」，是「把名额还给新信息」。
 *
 * 判定两级（刻意保守，防误杀）：
 *   ① **规范化后完全相等** ⇒ 同一条（标点/空白/markdown 标记/全半角差异不影响判定）；
 *   ② 规范化后**字符二元组 Dice 相似度 ≥ 阈值**（默认 0.86）⇒ 视为同义（改写/补语/顺序微调）。
 *   阈值取高值：宁可漏合并，不可把两条相邻但不同的结论合成一条（那是**丢信息**，比冗余贵得多）。
 *
 * 纯函数、零 IO、零依赖、无 LLM、全同步（S9）。
 */

export const DEDUPE_SYNONYMS_VERSION = 'memory_dedupe_synonyms_pre_v1'

/** 默认相似度阈值：0.86（偏保守 —— 误合并会丢信息，冗余只是浪费名额）。 */
export const DEDUPE_SIMILARITY_THRESHOLD = 0.86

/**
 * 规范化：去 markdown 标记、去标点、全角转半角近似、小写、压缩空白。
 * 保留 CJK 与字母数字（其余一律当分隔符）。
 */
export function normalizeForDedupPre(text) {
  let s = String(text == null ? '' : text)
  // 全角 ASCII（！-～）→ 半角，全角空格 → 空格
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ')
  // ★行首的类别/标记括号（【规则】【硬性约束】[must] 等）不参与比较 —— 它们标的是**种类**，不是内容；
  //   「【规则】不改上游代码」与「不改上游代码」是同一条（实测 Dice 0.833 < 阈值，靠这条收敛）。
  s = s.replace(/^\s*(?:【[^】]{0,20}】|\[[^\]]{0,20}\]|（[^）]{0,20}）|\([^)]{0,20}\))\s*/g, ' ')
  // markdown 标记与常见装饰
  s = s.replace(/[*_`~#>\[\]()【】「」『』《》]/g, ' ')
  s = s.toLowerCase()
  // 只保留 CJK 与字母数字（标点/空白全部吃掉 —— 这正是「同一条换个标点」不该算不同条的原因）
  s = s.replace(/[^0-9a-z\u4e00-\u9fff\u3040-\u30ff]+/g, '')
  return s
}

/** 抽出全部数字（数字骨架：用于「数字不同 ⇒ 不同事实」的保守挡板）。 */
export function digitsOfPre(s) {
  return String(s == null ? '' : s).replace(/[^0-9]/g, '')
}

/** 字符二元组（bigram）集合；长度 1 时退回单字符集合。 */
export function bigramsPre(s) {
  const t = String(s == null ? '' : s)
  const out = new Set()
  if (!t) return out
  if (t.length === 1) { out.add(t); return out }
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  return out
}

/** 字符二元组 Dice 相似度（0..1）。两串都空 ⇒ 1；一个空 ⇒ 0。 */
export function diceSimilarityPre(a, b) {
  const A = bigramsPre(a)
  const B = bigramsPre(b)
  if (!A.size && !B.size) return 1
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter += 1
  return (2 * inter) / (A.size + B.size)
}

/**
 * 两条文本是否同义。
 * @param {string} a @param {string} b
 * @param {{threshold?:number}} [opts]
 * @returns {{same:boolean, similarity:number, reason:'normalized-equal'|'similar'|''}}
 */
export function isSynonymPre(a, b, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {}
  const th = Number(cfg.threshold)
  const threshold = Number.isFinite(th) && th > 0 && th <= 1 ? th : DEDUPE_SIMILARITY_THRESHOLD
  const na = normalizeForDedupPre(a)
  const nb = normalizeForDedupPre(b)
  if (!na && !nb) return { same: true, similarity: 1, reason: 'normalized-equal' }
  if (na === nb) return { same: true, similarity: 1, reason: 'normalized-equal' }
  // ★数字骨架保护（2026-12-08 实测回归）：**数字通常是身份**（版本号 v1.2/v1.3、第 12 条/第 13 条、
  //   阈值 0.86/0.9、日期）。两条文本若数字序列不同，几乎一定是**不同事实**，但二元组相似度会很高
  //   （"t20261201" vs "t20260901" Dice≈0.9）⇒ 必须单独挡下，否则去重会合并掉不同条目（= 丢信息）。
  if (digitsOfPre(na) !== digitsOfPre(nb)) return { same: false, similarity: diceSimilarityPre(na, nb), reason: '' }
  const sim = diceSimilarityPre(na, nb)
  return { same: sim >= threshold, similarity: sim, reason: sim >= threshold ? 'similar' : '' }
}

/**
 * 去重（**保持输入顺序**：第一条留下，后续同义者记为 dupOf）。
 *
 * @param {Array} items 条目数组（顺序即优先级：调用方应先按排序键排好）
 * @param {{textOf?:(it:any)=>string, threshold?:number}} [opts]
 * @returns {{kept:Array, dropped:Array<{item:any, dupOf:any, similarity:number, reason:string}>}}
 */
export function dedupeBySynonymPre(items, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {}
  const list = Array.isArray(items) ? items : []
  const textOf = typeof cfg.textOf === 'function' ? cfg.textOf : (it) => String(it == null ? '' : it)
  const threshold = cfg.threshold
  const kept = []
  const dropped = []
  const keptTexts = []
  for (const it of list) {
    const t = textOf(it)
    let hit = null
    for (let i = 0; i < kept.length; i++) {
      const r = isSynonymPre(t, keptTexts[i], { threshold })
      if (r.same) { hit = { item: kept[i], similarity: r.similarity, reason: r.reason }; break }
    }
    if (hit) dropped.push({ item: it, dupOf: hit.item, similarity: hit.similarity, reason: hit.reason })
    else { kept.push(it); keptTexts.push(t) }
  }
  return { kept, dropped }
}