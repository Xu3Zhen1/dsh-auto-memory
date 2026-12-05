/**
 * event-inject.js —— 事件层「注入侧」装配（纯函数，零 IO，可纯测）
 *
 * ★P0-0'' 第 3 段。为什么单独成模块而不是内联进 lib/index.js：
 *   ① index.js 已 1.2M 字符，注入装配逻辑散在里面无法单测；
 *   ② 两段（卡片 + 目录）的**互斥关系**是易错点（同一事件不许出现两次），
 *      把它做成一个函数的返回值，就能用断言钉死「cardIds ∩ catalogIds = ∅」；
 *   ③ 本模块只依赖 event-render.js（上游零依赖模块），保持纯函数 ⇒ 可在套件里直接驱动。
 *
 * ★两段的职责（与上游同一口径，但**我们不照抄其 1,000+ 行注入接线**）：
 *   · 事件卡片（cardsText）：active 里最近更新的前 N 个，**展开全文**（四段 + 检查点 + 成果）；
 *   · 事件目录（catalogText）：其余事件的一行索引（≤400 字符），**排除已被卡片展开的 id**。
 *
 * ★零字节纪律（上游踩过的坑，直接抄结论）：
 *   · 无 active 事件 ⇒ cardsText = '' 且**不 push 任何标题**（否则每个空库工作区都多出一段
 *     「[事件卡片]」空标题，纯噪声）；
 *   · 目录被排除后为空 ⇒ 同样 ''。
 *
 * ★优先级：卡片必须是 must（上游实证：定成 normal 时 human_full 档被裁成 0 字符，
 *   而 run_slim 因不投白板反而保住了 ⇒ 「完整档看不到当前在做哪件事」）。本模块只产出文本，
 *   优先级由调用方（lib/index.js 的 pushPart）决定，但**调用处必须写 'must'**，套件有断言。
 */

import {
  pickT2EventsPre,
  renderT2Pre,
  renderEventCatalogPre,
  DEFAULT_RECENT_CLOSED_DAYS,
} from './event-render.js'
// ★2026-12-05 §10 P4：事件卡只给「当前态 + 句柄」，不给结论。
//   这里只做**度量**（不静默改写模型写入的正文 —— 改写正文会制造「渲染器篡改证据」这个更坏的问题）。
//   真正的红条件在套件里：渲染输出的结论式措辞集合必须 ⊆ 源事件正文的集合（渲染器不得自行加结论）。
import { findConclusionPhrasesPre } from './artifact-provenance.js'

/** 卡片最多展开几个 active 事件（契约：1–2 个；超过 2 必然挤掉检查点预算） */
export const EVENT_CARDS_MAX_PRE = 2
/** 单卡最多展示几个检查点（越新的越靠后，这里取尾部） */
export const EVENT_CARDS_MAX_CHECKPOINTS_PRE = 2
/** 目录段字符上限（与上游同值） */
export const EVENT_CATALOG_MAX_CHARS_PRE = 400

/** 卡片段标题（**只在 cardsText 非空时**由调用方前置） */
export const EVENT_CARDS_TITLE_PRE =
  '\n[事件卡片 — 当前在做什么（事件记忆；append-only，检查点只增不改）]\n'
/** 目录段标题 */
export const EVENT_CATALOG_TITLE_PRE =
  '\n[事件目录 — 其余事件索引（卡片已展开的不再重复；需要全文用 memory_recall scope="events"）]\n'

/**
 * 从事件数组装配两段注入文本。
 *
 * @param {Array} events event-store.json 里的 events 数组
 * @param {{maxCards?:number, maxCheckpoints?:number, maxChars?:number, recentClosedDays?:number, now?:number, includeClosed?:boolean}} [opts]
 * @returns {{cardsText:string, catalogText:string, cardIds:string[], catalogIds:string[], counts:object}}
 */
export function buildEventInjectionPre(events, opts = {}) {
  const evs = Array.isArray(events) ? events.filter(Boolean) : []
  const o = opts || {}
  const maxCards = Number.isFinite(o.maxCards) ? Math.max(0, Math.floor(o.maxCards)) : EVENT_CARDS_MAX_PRE
  const maxCk = Number.isFinite(o.maxCheckpoints) ? Math.max(0, Math.floor(o.maxCheckpoints)) : EVENT_CARDS_MAX_CHECKPOINTS_PRE
  const maxChars = Number.isFinite(o.maxChars) ? Math.max(0, Math.floor(o.maxChars)) : EVENT_CATALOG_MAX_CHARS_PRE
  const now = Number.isFinite(o.now) ? Number(o.now) : Date.now()
  const recentClosedDays = Number.isFinite(o.recentClosedDays) ? Number(o.recentClosedDays) : DEFAULT_RECENT_CLOSED_DAYS

  const counts = { events: evs.length, active: 0, paused: 0, closed: 0, cards: 0, catalog: 0 }
  for (const e of evs) {
    const st = String((e && e.status) || '')
    if (st === 'active') counts.active++
    else if (st === 'paused') counts.paused++
    else if (st === 'closed') counts.closed++
  }

  const picks = pickT2EventsPre(evs, maxCards)
  const cardIds = picks.map((e) => String((e && e.id) || '')).filter(Boolean)
  const cardsText = picks.length
    ? picks.map((e) => renderT2Pre(e, { maxCheckpoints: maxCk })).join('\n\n')
    : ''
  counts.cards = picks.length
  counts.conclusionPhrases = findConclusionPhrasesPre(cardsText)

  // 目录：排除已展开的 id（互斥），并按可见性筛选（active + 最近 closed）
  const cat = renderEventCatalogPre(evs, {
    excludeIds: cardIds,
    applyVisibility: true,
    // ★withId: true —— 目录行带 #evt_xxxxxxxx。两个理由：① 模型可据此直接 memory_recall
    //   scope="events" 下钻；② 让我们能**确定性地**反推「目录里到底出现了哪些 id」，
    //   从而用断言钉死「卡片与目录互斥」（否则只能靠文本模糊匹配，是不可靠的判据）。
    withId: true,
    recentClosedDays,
    now,
    maxChars,
  })
  const catalogText = String((cat && cat.text) || '')
  counts.catalog = Number((cat && cat.included) || 0)

  // 目录里实际出现的 id：从 #evt_xxxxxxxx 标签反推（确定性，不依赖名称匹配）
  const catalogIds = []
  for (const m of catalogText.matchAll(/#(evt_[0-9a-f]{8})/g)) {
    const id = String(m[1])
    if (!catalogIds.includes(id)) catalogIds.push(id)
  }

  return { cardsText, catalogText, cardIds, catalogIds, counts }
}

/**
 * 把两段拼成最终注入块（调用方直接 pushPart）。
 * ★标题只在对应正文非空时出现 —— 零字节纪律的可执行形态。
 */
export function composeEventInjectionPre(inj) {
  const cardsText = String((inj && inj.cardsText) || '')
  const catalogText = String((inj && inj.catalogText) || '')
  return {
    cardsBlock: cardsText ? EVENT_CARDS_TITLE_PRE + cardsText : '',
    catalogBlock: catalogText ? EVENT_CATALOG_TITLE_PRE + catalogText : '',
  }
}

export default {
  EVENT_CARDS_MAX_PRE,
  EVENT_CARDS_MAX_CHECKPOINTS_PRE,
  EVENT_CATALOG_MAX_CHARS_PRE,
  EVENT_CARDS_TITLE_PRE,
  EVENT_CATALOG_TITLE_PRE,
  buildEventInjectionPre,
  composeEventInjectionPre,
}
