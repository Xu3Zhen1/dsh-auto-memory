/**
 * subagent-capability.js —— 子代理派发能力解析（纯函数，零 IO、零依赖、可纯测）。
 *
 * ★2026-12-05（用户实测：DSH 输入框上方「启用智能体团队协作」**默认关闭**）
 *
 * 缺陷实证：关闭该开关后宿主 `subagents.list()` 返回 **空数组**（live probe 2026-12-04T16:26:30Z：
 *   `providersRaw: []`、`api.start='absent'`、`api.startContinuable='absent'`），
 *   而旧实现在清单为空时**仍默认 provider='spawn'** 继续调 `startActivation({provider:'spawn'})`
 *   ⇒ 宿主在空的 provider 表里取 `.id` ⇒ TypeError
 *   「Cannot read properties of undefined (reading 'id')」
 *   ⇒ 被上层 catch 成一行日志、函数返回空串。**面板上看不出任何异样**，
 *   而 greet / summarize / ws-map / smart-kw / smart-ans / consolidate / consolidate-logs / distill / fold
 *   九个任务全部静默降级。
 *
 * 本模块把这层判断从"可疑的默认值"变成**显式的三态结论**，并给出**可读原因**：
 *   - `ok`             ：可派发，providerName 已解析
 *   - `no-provider`    ：现代路径（startActivation）且 provider 清单为空 ⇒ **不可派发**（团队协作未启用）
 *   - `no-provider-list`：现代路径但宿主没提供 list() ⇒ 无法确认 provider ⇒ 不可派发（fail-closed）
 *   - `no-dispatch-api`：两代 API 都没有 ⇒ 不可派发
 *   - `legacy-start`   ：只有 0.1.x 的 start() ⇒ 可派发（旧接口不看 provider 清单）
 *
 * ★为什么 fail-closed 而不是"照旧试一次"：
 *   试一次的结果是 TypeError。它既没有信息量（读不出"没开协作"），又会把
 *   真正需要看见的降级吞掉。宁可明确不派发 + 记可读原因，也不制造一次假尝试。
 */

export const SUBAGENT_CAPABILITY_VERSION = 'subagent_capability_pre_v1'

/** 可读原因码（diag / 状态接口共用同一词表，避免两处各写一套） */
export const SUBAGENT_DISPATCH_REASONS = Object.freeze({
  OK: 'ok',
  NO_PROVIDER: 'no-provider',
  NO_PROVIDER_LIST: 'no-provider-list',
  NO_DISPATCH_API: 'no-dispatch-api',
  LEGACY_START: 'legacy-start',
})

/** 原因码 → 人读说明（写日志/面板时用这一份，不许各处自造措辞） */
export const SUBAGENT_REASON_TEXT = Object.freeze({
  'no-provider': '宿主未注册任何子代理实现（「智能体团队协作」未启用）',
  'no-provider-list': '宿主未提供 subagents.list()，无法确认子代理实现',
  'no-dispatch-api': '宿主既不支持 startActivation 也不支持 start',
  'legacy-start': '仅旧接口 start() 可用（不看 provider 清单）',
  ok: '可派发',
})

/**
 * 解析一次派发能力。
 *
 * @param {{registered?:any, hasList?:boolean, hasStartActivation?:boolean, hasLegacyStart?:boolean, preferred?:string}} opts
 * @returns {{canDispatch:boolean, providerName:string, reason:string, registered:string[]}}
 */
export function resolveSubagentDispatchPre(opts = {}) {
  const o = opts || {}
  const preferred = String(o.preferred == null ? 'spawn' : o.preferred) || 'spawn'
  const registered = Array.isArray(o.registered) ? o.registered.map((x) => String(x)) : []
  const hasList = !!o.hasList
  const hasModern = !!o.hasStartActivation
  const hasLegacy = !!o.hasLegacyStart
  const pickFromRegistered = () => (registered.includes(preferred) ? preferred : registered[0])

  if (hasModern) {
    // 现代路径必须有可用的 provider 清单；缺清单与空清单都不派发。
    if (!hasList) return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_PROVIDER_LIST, registered }
    if (registered.length === 0) return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_PROVIDER, registered }
    return { canDispatch: true, providerName: pickFromRegistered(), reason: SUBAGENT_DISPATCH_REASONS.OK, registered }
  }
  if (hasLegacy) {
    // 0.1.x：旧接口自己处理 provider 名，清单为空也仍按历史行为用 preferred。
    return { canDispatch: true, providerName: registered.length ? pickFromRegistered() : preferred, reason: SUBAGENT_DISPATCH_REASONS.LEGACY_START, registered }
  }
  return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_DISPATCH_API, registered }
}

export default { SUBAGENT_CAPABILITY_VERSION, SUBAGENT_DISPATCH_REASONS, SUBAGENT_REASON_TEXT, resolveSubagentDispatchPre }
