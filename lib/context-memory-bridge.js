/**
 * lib/context-memory-bridge.js —— 记忆 × 上下文管理「桥」v1 最小面的**纯函数**内核。
 *
 * ★命名纪律：仓里已有一个同名概念的文件 `lib/context-bridge.js`（M5-1，Context/Evidence Bridge，
 *   服务于证据/策略预算，导出 BoundedIdSet 等）。本文件是**另一个**桥（压缩插件 ↔ 记忆插件），
 *   两者语义无关 ⇒ 必须分开命名，绝不覆盖。
 *
 * 契约见 docs/internal/MEMORY-CONTEXT-LIFECYCLE-BRIDGE-20261204.md §2 / §2.3。
 * 三条硬性质（§2.2）：句柄解析目标在窗口之外；resolve 直接返回可注入文本；幂等（去重键 = handle）。
 * 本文件零 import、零 IO —— 路由层负责读盘。
 */

export const ADAPTER_VERSION = 'context-memory-adapter-v1'

/** 能力自述：调用方据此决定要不要走这条桥；缺能力只是降级，不是失败。 */
export function describeAdapterPre() {
  return {
    version: ADAPTER_VERSION,
    acceptsCompactionEvents: true,
    handlesCompactionStart: true,
    registersHandles: true,
    resolvesHandles: false, // v1 最小面：只注册；resolve 在下一步开（诚实声明）
    observesUse: false,     // 热度回执未开放（等 userPercept 移植）
    pressureAuthority: 'host-measured',
    ownsCompactionDecision: false, // §0 硬边界：不接管压缩决策
  }
}

export const HANDLE_KINDS = Object.freeze(['event', 'transcript', 'tool-result', 'ledger', 'unknown'])

export function normalizeHandlePre(raw) {
  const h = String((raw && raw.handle) || '').trim()
  if (!h) return { ok: false, reason: 'empty-handle' }
  const kind = String((raw && raw.kind) || 'unknown').trim()
  return {
    ok: true,
    handle: h,
    kind: HANDLE_KINDS.includes(kind) ? kind : 'unknown',
    bytes: Number.isFinite(Number(raw && raw.bytes)) ? Number(raw.bytes) : undefined,
    summaryRef: (raw && raw.summaryRef != null) ? String(raw.summaryRef) : undefined,
    at: Number.isFinite(Number(raw && raw.at)) ? Number(raw.at) : Date.now(),
  }
}

/** 注册句柄 → 来源指针。幂等：同 handle 再注册不产生第二条。 */
export function registerHandlesPre(registry, handles) {
  const reg = (registry && typeof registry === 'object') ? registry : {}
  const out = { registered: 0, duplicates: 0, rejected: [], total: 0, registry: reg }
  for (const raw of (Array.isArray(handles) ? handles : [])) {
    const n = normalizeHandlePre(raw)
    if (!n.ok) { out.rejected.push({ handle: String((raw && raw.handle) || ''), reason: n.reason }); continue }
    out.total++
    if (Object.prototype.hasOwnProperty.call(reg, n.handle)) { out.duplicates++; continue }
    reg[n.handle] = { handle: n.handle, kind: n.kind, bytes: n.bytes, summaryRef: n.summaryRef, at: n.at, registeredAt: Date.now() }
    out.registered++
  }
  return out
}

/** 只读桥状态（§2.3 /bridge/state）。 */
export function bridgeStatePre(registry) {
  const reg = (registry && typeof registry === 'object') ? registry : {}
  const keys = Object.keys(reg)
  let lastAt = 0
  for (const k of keys) lastAt = Math.max(lastAt, Number(reg[k] && reg[k].registeredAt) || 0)
  return { handleCount: keys.length, lastRegisteredAt: lastAt || null, adapter: describeAdapterPre() }
}

export default { ADAPTER_VERSION, HANDLE_KINDS, describeAdapterPre, normalizeHandlePre, registerHandlesPre, bridgeStatePre }
