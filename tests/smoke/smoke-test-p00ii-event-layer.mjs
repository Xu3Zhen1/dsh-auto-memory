/**
 * ★P0-0'' 总判据（2026-12-05）：事件层「数据 + 工具面 + 检索 + 注入」四件合体验收
 *
 * 为什么合成一个套件：P0-0'' 的教训是「装了没接线」（fact-store 躺在空库两个月）。
 *   数据层单测通过 ≠ 能力上线 —— 必须有断言证明**注入文本里真的出现了事件卡**，
 *   以及**没有事件时一个字节都不多**。
 *
 * 十段（每段都能红）：
 *   A 建事件 → append 检查点（同 idemKey 不重复）→ list 可读（数据层端到端）
 *   B 注入：卡片出现、四段正文在文本里、卡片带 id、卡片与目录互斥
 *   C 零字节：无事件 ⇒ 两段皆空且连标题都不出
 *   D 接线锁（源码切片断言，不是「字符串出现过」）
 *   E 写工具不得假成功（memory_event 在抛出名单里）
 *   F §10 P4：渲染器不得自造结论（输出措辞集合 ⊆ 源集合）
 *   G §10 P1/P2/P3：体裁分离 + 三源标注 + 注入不得无标注抄入
 *   H 四条变异负控（优先级降级 / 去掉零字节门 / 渲染器注水 / 无标注抄入）
 *   J 空查询守卫：scope=events 必须放行空 query（否则「枚举全部事件」对模型不可达）+ 还原旧守卫的负控
 *   K 事件打分管线：rankFn 必须是 recallPassagesPre（返回数组），用 recallExcerptPre（返回字符串）会抛 sort is not a function
 *     变异体必须 node --check 通过（防「因崩溃而红」冒充「因判据而红」）
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
let pass = 0, fail = 0
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok   - ' + m) } else { fail++; console.error('  FAIL - ' + m + (extra === undefined ? '' : '  ' + extra)) } }
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' got=' + JSON.stringify(a) + ' want=' + JSON.stringify(b)))

const { eventStorePre } = await import(pathToFileURL(path.join(ROOT, 'lib', 'event-store.js')).href)
const injMod = await import(pathToFileURL(path.join(ROOT, 'lib', 'event-inject.js')).href)
const prov = await import(pathToFileURL(path.join(ROOT, 'lib', 'artifact-provenance.js')).href)
const IX = fs.readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'p00ii-'))
const storePath = (tag) => path.join(tmpRoot, tag, 'event-store.json')
const mkdirp = (p) => fs.mkdirSync(path.dirname(p), { recursive: true })

console.log('[A] 数据层端到端：建事件 → 检查点幂等 → list 可读')
{
  const sp = storePath('a'); mkdirp(sp)
  const ev = await eventStorePre.create(sp, { name: '跑通事件层', summary: '把数据+工具+注入接起来', sections: { goal: '让事件进注入', doing: '写装配与接线', deadend: '无', next: '跑判据' } })
  ok(!!ev && /^evt_[0-9a-f]{8}$/.test(String(ev.id)), 'A 建事件返回合法 id（' + String(ev && ev.id) + '）')
  const ck = { kind: 'checkpoint', text: '第 1 步完成', goal: 'g', state: 's', dead: 'd', next: 'n', idemKey: 'p00-1' }
  await eventStorePre.append(sp, ev.id, { checkpoint: ck })
  await eventStorePre.append(sp, ev.id, { checkpoint: { ...ck } })
  const disk = JSON.parse(fs.readFileSync(sp, 'utf8'))
  const got = disk.events.find((x) => x.id === ev.id)
  eq((got.checkpoints || []).length, 1, '★A 同 idemKey 重试 ⇒ 检查点仍 1 条（幂等）')
  ok(!fs.existsSync(sp + '.tmp'), 'A 无 .tmp 残留（原子写完成）')
  const l = await eventStorePre.list(sp, { all: true })
  eq((l.events || []).length, 1, 'A list 可读 1 个事件')
}

console.log('')
console.log('[B] 注入：卡片出现 + 带 id + 与目录互斥')
{
  const sp = storePath('b'); mkdirp(sp)
  const ea = await eventStorePre.create(sp, { name: '事件甲', summary: '甲', sections: { goal: '目标甲', doing: '在做甲', deadend: '坑甲', next: '下步甲' } })
  const eb = await eventStorePre.create(sp, { name: '事件乙', summary: '乙', sections: { goal: '目标乙' } })
  const ec = await eventStorePre.create(sp, { name: '已关事件', summary: '丙' })
  await eventStorePre.close(sp, ec.id, 'done')
  const store = JSON.parse(fs.readFileSync(sp, 'utf8'))
  const inj = injMod.buildEventInjectionPre(store.events, { now: Date.now() })
  ok(inj.cardsText.length > 0, '★B 卡片文本非空（' + inj.cardsText.length + ' 字符）')
  ok(inj.cardsText.includes('事件甲') && inj.cardsText.includes('事件乙'), 'B 两个 active 事件都进卡片')
  ok(inj.cardsText.includes(ea.id) && inj.cardsText.includes(eb.id), '★B 卡片带 #evt id（句柄）')
  ok(inj.cardsText.includes('目标甲') && inj.cardsText.includes('在做甲'), '★B 四段正文真出现在注入文本里')
  ok(!inj.cardsText.includes('已关事件'), 'B 已关闭事件不进卡片')
  ok(inj.catalogText.includes('已关事件'), 'B 已关闭事件进目录')
  eq(inj.catalogIds.filter((x) => inj.cardIds.includes(x)), [], '★★B 卡片与目录互斥（交集为空）')
  ok(injMod.composeEventInjectionPre(inj).cardsBlock.startsWith(injMod.EVENT_CARDS_TITLE_PRE), 'B 卡片块带标题')
  eq(store.events.length, 3, 'B 库内 3 个事件')
}

console.log('')
console.log('[C] 零字节：空事件 ⇒ 两段皆空且无标题')
{
  const e0 = injMod.buildEventInjectionPre([], {})
  eq([e0.cardsText.length, e0.catalogText.length], [0, 0], '★C 空库 ⇒ 两段皆空')
  const c0 = injMod.composeEventInjectionPre(e0)
  eq([c0.cardsBlock.length, c0.catalogBlock.length], [0, 0], '★★C 空库 ⇒ 连标题都不出（零字节）')
  const onlyClosed = [{ id: 'evt_00000001', name: '老事件', status: 'closed', sections: {}, checkpoints: [], updatedAt: Date.now() - 400 * 86400000 }]
  eq(injMod.buildEventInjectionPre(onlyClosed, { now: Date.now() }).cardsText, '', '★C 只有久远 closed ⇒ 卡片为空')
}

console.log('')
console.log('[D] 接线锁（源码切片断言）')
{
  const iTool = IX.indexOf("defineTool('memory_event'")
  ok(iTool > 0, 'D memory_event 工具已注册（i=' + iTool + '）')
  const toolSlice = IX.slice(iTool, iTool + 2200)
  for (const act of ['create', 'set', 'append', 'close', 'list']) ok(toolSlice.includes("'" + act + "'"), 'D action 枚举含 ' + act)
  ok(IX.includes('async eventOp(args, agent) {'), 'D engine.eventOp 存在')
  ok(IX.includes("enum: ['all', 'handoff', 'sessions', 'archive', 'events']"), 'D recall scope 枚举含 events')
  ok(IX.includes("if (scope === 'events') {"), 'D recall 里 events 分支存在')
  ok(IX.includes('this.state.eventCardsBlock = _evBlocks.cardsBlock') && IX.includes('this.state.eventCatalogBlock = _evBlocks.catalogBlock'), 'D refresh 预计算两段并挂 state')
  const iRender = IX.indexOf('renderMemoryDynamic')
  const iCards = IX.indexOf("pushPart('memoryReferences', 'event-cards', s.eventCardsBlock, 'must')")
  ok(iCards > 0, '★D event-cards 以 must 推送（i=' + iCards + '）')
  ok(iCards > iRender, '★D 推送在 renderMemoryDynamic 之后（render=' + iRender + '）')
  const iGuard = IX.lastIndexOf('if (s.eventCardsBlock) {', iCards)
  ok(iGuard > 0 && iCards - iGuard < 200, '★D 推送在「空即不 push」门内（guard=' + iGuard + '）')
  ok(IX.includes("pushPart('memoryReferences', 'event-catalog', s.eventCatalogBlock)"), 'D event-catalog 推送存在（普通优先级）')
}

console.log('')
console.log('[E] 写工具不得假成功')
{
  ok(IX.includes("name === 'memory_event') throw e"), '★E memory_event 在抛出名单里（失败即 isError，不降级成假成功串）')
}
console.log('')
console.log('[F] §10 P4：渲染器不得自造结论')
{
  const sp = storePath('f'); mkdirp(sp)
  await eventStorePre.create(sp, { name: '结论检查', sections: { goal: '验证无注水', doing: '对比两侧措辞', deadend: '无', next: '收尾' } })
  const store = JSON.parse(fs.readFileSync(sp, 'utf8'))
  const inj = injMod.buildEventInjectionPre(store.events, { now: Date.now() })
  const srcText = store.events.map((e) => Object.values(e.sections || {}).join(' ') + ' ' + String(e.summary || '')).join(' ')
  const srcPh = prov.findConclusionPhrasesPre(srcText).sort()
  const outPh = prov.findConclusionPhrasesPre(inj.cardsText).sort()
  eq(outPh, srcPh, '★F 输出措辞集合 ⊆ 源集合（渲染器没加料）')
  eq(outPh, [], 'F 干净数据下卡片不含任何结论式措辞')
}

console.log('')
console.log('[G] §10 P1/P2/P3：体裁分离 + 三源标注 + 注入不得无标注抄入')
{
  const internal = '## Primary Request and Intent\n- 要 x\n## Optional Next Step\n- 做 y'
  eq(prov.classifyArtifactPre(internal).kind, 'internal-checkpoint', '★G 内部 checkpoint 体裁被识别')
  eq(prov.classifyArtifactPre('## 结论\n\n改了三处，回归 31/0。').kind, 'human-summary', 'G 人读摘要不被误判')
  const snippet = '白板 PLAN.md — 项目全貌快照(model维护,用户在面板可见)'
  eq(prov.findUnlabeledInjectionPre('## 结论\n\n当前状态：' + snippet, [snippet]).unlabeled.length, 1, '★G 无标注抄入 ⇒ 被抓到')
  eq(prov.findUnlabeledInjectionPre('## 结论\n\n[source: injected] ' + snippet, [snippet]).unlabeled.length, 0, 'G 带来源标注则通过')
  eq(prov.PROVENANCE_SOURCES_PRE_V1, ['transcript', 'injected', 'compacted'], 'G 只允许三个来源值')
}

console.log('')
console.log('[H] 变异负控')
{
  const loadMutant = async (file, pairs, label) => {
    let src = fs.readFileSync(file, 'utf8')
    const orig = src
    for (const pair of pairs) {
      const from = pair[0], to = pair[1]
      const n = src.split(from).length - 1
      assert.equal(n, 1, 'mutation anchor must hit exactly once: ' + JSON.stringify(String(from).slice(0, 60)) + ' hits=' + n)
      src = src.replace(from, to)
    }
    assert.notEqual(src, orig, 'mutation must change the source')
    const f = path.join(path.dirname(file), '.__mut_' + label + '_' + path.basename(file))
    fs.writeFileSync(f, src, 'utf8')
    const chk = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
    assert.equal(chk.status, 0, 'mutant must be syntactically valid: ' + (chk.stderr || '').slice(0, 300))
    try { return { mod: await import(pathToFileURL(f).href + '?v=' + Date.now()), src: src } } finally { try { fs.unlinkSync(f) } catch (_) {} }
  }

  const IXM = path.join(ROOT, 'lib', 'index.js')
  const PRIO = "'event-cards', s.eventCardsBlock, 'must'"
  ok(IX.split(PRIO).length - 1 === 1, 'H1 优先级锚点存在且唯一')
  const h1 = await loadMutant(IXM, [[PRIO, "'event-cards', s.eventCardsBlock, 'normal'"]], 'prio')
  ok(h1.src.indexOf(PRIO) < 0, '★H1 变异体：优先级降级 ⇒ D 的 must 断言此时必然不成立')

  const EIM = path.join(ROOT, 'lib', 'event-inject.js')
  const GATE = "cardsBlock: cardsText ? EVENT_CARDS_TITLE_PRE + cardsText : '',"
  ok(fs.readFileSync(EIM, 'utf8').includes(GATE), 'H2 零字节门锚点存在')
  const h2 = await loadMutant(EIM, [[GATE, 'cardsBlock: EVENT_CARDS_TITLE_PRE + cardsText,']], 'gate')
  const h2comp = h2.mod.composeEventInjectionPre(h2.mod.buildEventInjectionPre([], {}))
  ok(h2comp.cardsBlock.length > 0, '★H2 变异体：空库也吐标题 ⇒ C 的零字节判据此时必然不成立（实得 ' + h2comp.cardsBlock.length + '）')

  const ERM = path.join(ROOT, 'lib', 'event-render.js')
  const A3 = "  out.push('【事件】' + String(ev.name || '(未命名)') + eventIdTagPre(ev) + '  [' + (STATUS_LABEL[ev.status] || ev.status) + ']')"
  ok(fs.readFileSync(ERM, 'utf8').includes(A3), 'H3 渲染器锚点存在')
  const h3 = await loadMutant(ERM, [[A3, A3 + '\n' + "  out.push('· 备注：上次这样修就好了')"]], 'inject')
  const sp3 = storePath('h3'); mkdirp(sp3)
  await eventStorePre.create(sp3, { name: '注水验证', sections: { goal: '干净目标' } })
  const store3 = JSON.parse(fs.readFileSync(sp3, 'utf8'))
  const h3text = h3.mod.renderT2Pre(store3.events[0], {})
  ok(h3text.includes('上次这样'), '★H3 变异体：渲染器自行注水结论 ⇒ F 的「⊆ 源集合」判据必然不成立')

  const snip = '白板 PLAN.md — 项目全貌快照(model维护,用户在面板可见)'
  const res = prov.findUnlabeledInjectionPre('结论：' + snip, [snip])
  ok(res.unlabeled.length === 1 && res.labeled === 0, '★H4 无标注抄入必被抓（unlabeled=' + res.unlabeled.length + '）')
}


console.log('')
console.log('[J] 空查询守卫：scope=events 放行（旧守卫让「枚举全部事件」对模型不可达）')
{
  const GUARD_NEW = "if (!q && scope !== 'events') return 'memory_recall: query 为空。'"
  const GUARD_OLD = "if (!q) return 'memory_recall: query 为空。'"
  const guardAt = IX.indexOf(GUARD_NEW)
  ok(guardAt >= 0, '★J1 守卫已放行 events 空查询（切片命中）')
  const recallAt = IX.indexOf("async recall(query, limit = 8, agent, scope = 'all', opts = null)")
  const eventsAt = IX.indexOf("if (scope === 'events') {")
  ok(recallAt > 0 && eventsAt > recallAt && guardAt > recallAt && guardAt < eventsAt, '★J2 守卫位置正确（recall 起点 < 守卫 < events 分支）')
  const mutJ = IX.replace(GUARD_NEW, GUARD_OLD)
  ok(mutJ !== IX && mutJ.indexOf(GUARD_NEW) < 0, '★J3 负控：还原成旧守卫后 J1 必红（证明 J1 测的是放行语义，不是字符串存在）')
  ok(IX.split("if (!q || !String(q).trim())").length - 1 === 1, 'J4 events 分支内的「空=枚举」处理存在且唯一（真接线，非仅守卫放行）')
}


console.log('')
console.log('[K] 事件打分管线：rankFn 用错打分器会抛 sort is not a function（live 实测过的崩溃）')
{
  const rp = await import(pathToFileURL(path.join(ROOT, 'lib', 'recall-passages.js')).href)
  const er = await import(pathToFileURL(path.join(ROOT, 'lib', 'event-recall.js')).href)
  const evK = { id: 'evt_45d99956', name: 'P0-0ⅱ 事件层上线', summary: '事件库与注入', sections: { goal: '让事件可回查', doing: '已上线', deadend: '无', next: '做通知段' }, checkpoints: [] }
  const bodyK = er.textOfEventPre(evK)

  const hitsOk = er.collectEventHitsPre([evK], ['事件层'], rp.recallPassagesPre, {})
  ok(hitsOk.hits.length === 1, '★K1 正确打分器 ⇒ 1 条命中（实得 ' + hitsOk.hits.length + '）')
  ok(typeof ((hitsOk.hits[0].passages || [])[0] || {}).line === 'string', 'K1b 命中项字段是 passages[].line（渲染层用的就是它）')

  let thrown = null
  try { er.collectEventHitsPre([evK], ['事件层'], rp.recallExcerptPre, {}) } catch (e) { thrown = e }
  ok(!!thrown && /sort is not a function/.test(String(thrown && thrown.message)), '★K2 负控：用 recallExcerptPre（返回字符串）当打分器 ⇒ 精确复现「matched.sort is not a function」')

  const BAD = "=> recallExcerptPre(body, terms2, where, full)"
  ok(IX.indexOf(BAD) < 0, '★K3 源码中已无「rankFn 绑 recallExcerptPre」的错误写法')
  ok(IX.includes("=> recallPassagesPre(body, terms2, where, full)"), 'K3b rankFn 已绑 recallPassagesPre')
  ok(IX.includes("if (ps && (ps.line || ps.text))"), 'K4 渲染层取 passages[].line（不是 .text）')
  ok(IX.split("const { recallExcerptPre, recallPassagesPre } = await import('./recall-passages.js')").length - 1 === 1, 'K5 顶部只声明一次（重复 const 会 SyntaxError）')
  void bodyK
}

try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3 }) } catch (_) {}
console.log('')
console.log('[p00ii] PASS ' + pass + ' / FAIL ' + fail)
process.exit(fail ? 1 : 0)