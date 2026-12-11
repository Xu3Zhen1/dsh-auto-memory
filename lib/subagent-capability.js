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
 * ★★2026-12-12 第二次修正（本机实测）：**「list() 就是实现清单」这个前提在 DSH 0.2.2-rc.5 上是错的** ——
 *   该版本 subagents 服务的实现清单在 `providers` Map 上（`getProvider(name)` 查询），根本没有 list()；
 *   于是旧实现恒判 no-provider-list，九个后台子代理任务全部降级，**而派发其实是好的**（真机探针能派出子代理）。
 *   ⇒ 探针改为 getProvider → providers 键 → 旧 list() 的优先序。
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
  'no-provider-list': '当前上下文拿不到子代理实现清单（团队协作未启用或实现未注册）',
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
  // ★2026-12-12 修：宿主 0.2.2-rc.5 的 subagents 服务**没有 list()**，实现清单在 `providers` Map 上，
  //   查询用 `getProvider(name)`。旧实现只认 list() ⇒ 在 rc.5 上恒判 no-provider-list ⇒
  //   九个一次性子代理（自动沉淀/蒸馏/问候/时段总结…）全部静默降级，而实际上派发是好的。
  //   实测证据（2026-12-12）：`subagent` 工具真能派出子代理（探针回答「可用」），但 debug 的
  //   providers=[] 且 diag 记 no-provider-list。
  //   ⇒ 探针顺序：getProvider 探针 → providers Map 键 → 旧 list() 清单。
  const hasGetProvider = !!o.hasGetProvider
  const preferredRegistered = o.preferredRegistered === true
  const providerNames = Array.isArray(o.providerNames) ? o.providerNames.map((x) => String(x)) : []
  const inventory = providerNames.length ? providerNames : registered
  const pickFromInventory = () => (inventory.includes(preferred) ? preferred : inventory[0])

  if (hasModern) {
    // ① 最准的探针：宿主给了 getProvider ⇒ 直接问「preferred 在不在」。
    if (hasGetProvider) {
      if (preferredRegistered) return { canDispatch: true, providerName: preferred, reason: SUBAGENT_DISPATCH_REASONS.OK, registered: inventory }
      if (inventory.length) return { canDispatch: true, providerName: pickFromInventory(), reason: SUBAGENT_DISPATCH_REASONS.OK, registered: inventory }
      return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_PROVIDER, registered: inventory }
    }
    // ② 有可枚举的实现清单（providers Map 键 / 旧 list() 返回值）
    if (inventory.length) return { canDispatch: true, providerName: pickFromInventory(), reason: SUBAGENT_DISPATCH_REASONS.OK, registered: inventory }
    // ③ 什么清单都拿不到 ⇒ 保持原有的 fail-closed 语义（宁可明确不派发，也不制造一次假 TypeError）
    if (!hasList) return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_PROVIDER_LIST, registered: inventory }
    return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_PROVIDER, registered: inventory }
  }
  if (hasLegacy) {
    // 0.1.x：旧接口自己处理 provider 名，清单为空也仍按历史行为用 preferred。
    return { canDispatch: true, providerName: registered.length ? pickFromInventory() : preferred, reason: SUBAGENT_DISPATCH_REASONS.LEGACY_START, registered }
  }
  return { canDispatch: false, providerName: '', reason: SUBAGENT_DISPATCH_REASONS.NO_DISPATCH_API, registered }
}

export default { SUBAGENT_CAPABILITY_VERSION, SUBAGENT_DISPATCH_REASONS, SUBAGENT_REASON_TEXT, resolveSubagentDispatchPre }
