/**
 * 排序键 · P3-1（memory_rank_score_pre_v1）
 *
 * 计划文档：docs/internal/INJECTION-BUDGET-SURVEY-20261206.md §3 P3-1
 *   差距：纯按顺序截断
 *   目标形态：排序键 score × confidence × 0.5^(age/halfLife) × 类别权重
 *   可红判据：构造「旧但高权重」条目，断言仍在注入内
 *
 * **为什么需要它**：旧实现（Tier-0 目录）在同层内**只按日期倒序**选谁进注入 —— 于是一条
 * 「三个月前写下、但被反复验证过的高价值结论」会输给一条「昨天随手记的低价值流水」。
 * 日期不是价值，顺序不是价值。
 *
 * 外部同向（计划文档 §1）：Microsoft Learn Agent Memory 模块的排序 =
 * **相似度 × 置信度 × 时效(半衰期 180d) × 类别权重**，并明确「记忆只有在你为其投入的
 * 几百个 token 范围内才有用」⇒ 该预算内的名额必须按价值挑，不能按写入顺序挑。
 *
 * **边界（不越权）**：本模块只算**排序键**，不做召回、不做过滤、不做语义判断。
 * weight/confidence 缺失时取中性值 ⇒ 对**同质条目**（同层同状态）排序退化为「时效优先」，
 * 与旧行为等价（有意的向后兼容：不改变既有注入字节）。
 *
 * **P3-1b（2026-12-10，用户裁定「召回命中率」）**：`score` 的**真实来源**。
 *   `score = 0.5 + 0.5 × min(hits / K, 1)`（K=10，饱和口径）。
 *   · `hits = 0`（含新条目）⇒ **0.5 冷启动中性分**，不惩罚、也不消失；
 *   · `hits = K` ⇒ 1.0 满分；**单调递增**（0→0.5、2→0.6、5→0.75、10→1.0）。
 *   ⚠ 不用「`min(h/K,1)` 且 hits=0 时特判 0.5」——那样 1~9 次命中的条目分数**低于**从未命中的新条目
 *     （新条目 0.5 > 3 次命中 0.3），与「被召回过 ⇒ 更有价值」的方向相反。冷启动分必须**垫底**。
 *
 * 纯函数、零 IO、零依赖、无 LLM、无子进程、全同步（S9）。

 */

export const RANK_SCORE_VERSION = 'memory_rank_score_pre_v1'

/** 默认半衰期（天）：180 —— 与计划文档 §1 的外部实践同口径。 */
export const RANK_HALF_LIFE_DAYS = 180

/**
 * 类别（层）权重。值域 0–1：结论层最高、流水层最低。
 *
 * 依据：六层索引的既有优先级（project > whiteboard > user > reflection > log）是真源；
 * 本表只是把它映射成**可乘的数**，新增层时必须同步补（缺省 0.4 兜底，不抛错）。
 */
export const RANK_CATEGORY_WEIGHTS = Object.freeze({
  project: 1.0,
  whiteboard: 0.95,
  user: 0.9,
  reflection: 0.6,
  log: 0.5,
})

/** 未知类别的兜底权重（fail-soft：不因为出现新层就让排序崩掉）。 */
export const RANK_UNKNOWN_WEIGHT = 0.4

/**
 * 状态 → 置信度。**retracted 不是垃圾，是教训**（用户裁定，见 l0-extract.js 的 isRetrievablePre 注释），
 * 故它仍有非零置信度、仍可参与排序，只是排在 current 之后。
 */
const STATUS_CONFIDENCE = Object.freeze({
  current: 1.0,
  superseded: 0.5,
  retracted: 0.4,
})

/** 召回命中数的饱和点：命中 K 次即视为满分（K=10，见头部 P3-1b）。 */
export const RECALL_HITS_SATURATION = 10

/** 冷启动中性分：从未被召回（含新条目）时的 score。**必须垫底**，不能低于有命中的条目。 */
export const RECALL_COLD_START_SCORE = 0.5

/**
 * 召回命中数 → score（单调递增，区间 [0.5, 1.0]）。
 *
 * @param {number} hits 被召回次数（model 通道；非有限/负数 ⇒ 0）
 * @param {{saturation?:number, cold?:number}} [opts]
 */
export function scoreFromRecallHitsPre(hits, opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {}
  const cold = clamp01(num(cfg.cold, RECALL_COLD_START_SCORE))
  const kRaw = num(cfg.saturation, RECALL_HITS_SATURATION)
  const k = kRaw > 0 ? kRaw : RECALL_HITS_SATURATION
  const h = num(hits, 0)
  if (!(h > 0)) return cold
  const frac = Math.min(h / k, 1)
  return clamp01(cold + (1 - cold) * frac)
}

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d }
const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v))

/**
 * 计算一条记忆条目的排序键（**越大越该进注入**）。
 *
 * 公式：`key = score × confidence × 0.5^(ageDays/halfLifeDays) × categoryWeight`
 *
 * @param {object} item 条目（可含 weight(0–1 显式价值)/score(检索分)/confidence(0–1)/category|layer/status/date(YYYY-MM-DD)/ageDays(优先于 date)）
 * @param {object} [opts] { halfLifeDays?:number, now?:number|string|Date, categoryWeights?:object }
 * @returns {{key:number, score:number, confidence:number, decay:number, categoryWeight:number, ageDays:number}}
 */
export function rankScorePre(item, opts = {}) {
  const o = item && typeof item === 'object' ? item : {}
  const cfg = opts && typeof opts === 'object' ? opts : {}
  const hl = num(cfg.halfLifeDays, RANK_HALF_LIFE_DAYS)
  const halfLife = hl > 0 ? hl : RANK_HALF_LIFE_DAYS
  // score 取值优先级（P3-1b 起）：**召回命中数 > 显式 weight > 检索分 > 中性 1**。
  // 为什么命中数优先：它是「事后被证明有用」的**外部**信号；weight 只是来源侧声明。
  let score
  if (o.hits !== undefined && Number.isFinite(Number(o.hits))) {
    score = scoreFromRecallHitsPre(o.hits, cfg)
  } else {
    const rawScore = o.weight !== undefined ? o.weight : (o.score !== undefined ? o.score : 1)
    score = clamp01(num(rawScore, 1))
  }
  // confidence：显式值 > 状态推断 > 中性 1
  const st = o.status === undefined || o.status === null || o.status === '' ? 'current' : String(o.status)
  const rawConf = o.confidence !== undefined ? o.confidence : (STATUS_CONFIDENCE[st] !== undefined ? STATUS_CONFIDENCE[st] : 1)
  const confidence = clamp01(num(rawConf, 1))
  const weights = (cfg.categoryWeights && typeof cfg.categoryWeights === 'object') ? cfg.categoryWeights : RANK_CATEGORY_WEIGHTS
  const cat = String(o.category !== undefined ? o.category : (o.layer !== undefined ? o.layer : ''))
  const cw = weights[cat] !== undefined ? weights[cat] : RANK_UNKNOWN_WEIGHT
  const categoryWeight = clamp01(num(cw, RANK_UNKNOWN_WEIGHT))
  const ageDays = ageDaysPre(o, cfg.now)
  const decay = Math.pow(0.5, ageDays / halfLife)
  return { key: score * confidence * decay * categoryWeight, score, confidence, decay, categoryWeight, ageDays }
}

/** 条目年龄（天，≥0）：显式 ageDays 优先，其次 date 与 now 的差；无法解析 ⇒ 0（视为最新，不惩罚）。 */
export function ageDaysPre(item, now) {
  const o = item && typeof item === 'object' ? item : {}
  if (o.ageDays !== undefined) {
    const n = num(o.ageDays, 0)
    return n > 0 ? n : 0
  }
  if (!o.date) return 0
  const t = Date.parse(String(o.date) + 'T00:00:00Z')
  if (!Number.isFinite(t)) return 0
  const nowMs = now === undefined ? Date.now() : (now instanceof Date ? now.getTime() : Date.parse(String(now)))
  if (!Number.isFinite(nowMs)) return 0
  const d = (nowMs - t) / 86400000
  return d > 0 ? d : 0
}

/** 便捷比较器（降序 = 高价值优先）。同键返回 0，交由调用方的次级键（日期/原序）决定。 */
export function compareByRankScorePre(a, b, opts = {}) {
  const ka = rankScorePre(a, opts).key
  const kb = rankScorePre(b, opts).key
  if (ka === kb) return 0
  return kb - ka
}