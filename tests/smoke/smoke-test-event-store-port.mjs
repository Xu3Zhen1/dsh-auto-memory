/**
 * ★P0-0″ 竖切 · 第 1 段（数据层）判据
 *
 * 移植来源：Aik358/dsh-auto-memory @ origin/main b93f3989（v3.4.6）
 *   本仓新增文件：lib/event-store.js(1,144) / lib/event-write.js(952) / lib/event-recall.js(191) / lib/ledger-doc/protocol.js(101)
 *   依赖（本仓已有）：lib/shared-state-lock.js
 *
 * 本套件只验**数据层自身**（不碰 index.js 接线、不碰注入）——先证明搬过来的东西在本仓真能跑：
 *   A 建事件：create(name) 产出合法 id（fact ?: event 前缀），落盘文件是原子写（存在且可 JSON.parse）
 *   B 设四段：set(sections{goal,state,dead,next}) 后读回四段逐字一致
 *   C append 检查点 + 幂等：同 idemKey 追加两次 ⇒ 检查点只增 1（这是 append-only 下唯一的纠错机会）
 *   D 枚举：list() 能按 active 优先返回，且 recall 侧 collectEventHitsPre/textOfEventPre 可命中
 *   E create 幂等：显式 id 重复 create ⇒ deduped=true 且事件数不变（#513 事故形态）
 *   F 负控：把 append 里去重判据改坏 ⇒ C 必红；把 create 的 deduped 分支改坏 ⇒ E 必红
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
const eq = (a, b, m) => { const ja = JSON.stringify(a), jb = JSON.stringify(b); ok(ja === jb, m + (ja === jb ? '' : ' got=' + ja + ' want=' + jb)) }

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dam-ev-'))
const storePath = (tag) => path.join(tmpRoot, tag, 'event-store.json')
const mkdirp = (p) => fs.mkdirSync(path.dirname(p), { recursive: true })

const { eventStorePre, EVENT_STORE_FILENAME } = await import(pathToFileURL(path.join(ROOT, 'lib', 'event-store.js')).href)
const recall = await import(pathToFileURL(path.join(ROOT, 'lib', 'event-recall.js')).href)

console.log('[A] 建事件 · 落盘原子 · 档名正确')
{
  const sp = storePath('a'); mkdirp(sp)
  const ev = await eventStorePre.create(sp, { name: '竖切验证事件', summary: '数据层是否真跑通' })
  ok(!!ev && typeof ev.id === 'string' && ev.id.length > 0, 'A create 返回带 id 的事件（实得 ' + JSON.stringify(ev && ev.id) + '）')
  ok(String(ev.id).includes('event') || /^[a-z]+_/.test(String(ev.id)), 'A id 形态合法：' + ev.id)
  eq(ev.status, 'active', 'A 新事件状态为 active')
  ok(fs.existsSync(sp), 'A 落盘文件存在：' + path.basename(sp))
  const disk = JSON.parse(fs.readFileSync(sp, 'utf8'))
  eq(disk.schema, 'v4_event_store_v2', 'A 落盘 schema = v4_event_store_v2')
  eq(disk.events.length, 1, 'A 落盘事件数 = 1')
  eq(EVENT_STORE_FILENAME, 'event-store.json', 'A 档名常量为 event-store.json')
  ok(!fs.existsSync(sp + '.tmp'), 'A 无 .tmp 残留（tmp→rename 原子写完成）')
}

console.log('')
console.log('[B] 设四段 · 读回逐字一致 · 且 sections 与 checkpoint 是两套键名')
{
  const sp = storePath('b'); mkdirp(sp)
  const ev = await eventStorePre.create(sp, { name: '四段事件' })
  // ★实测：event.sections 的四段键是 goal/doing/deadend/next；
  //   而 checkpoint 的四段键是 goal/state/dead/next（CHECKPOINT_QUAD_FIELDS）。
  //   **两套键名部分重叠但不是同一套** —— 拿 state 去设 sections 会被拒（下面这条就是这个判据）。
  const sections = { goal: '目标X', doing: '正在做Y', deadend: '踩过坑Z', next: '下一步W' }
  await eventStorePre.set(sp, ev.id, { sections })
  const disk = JSON.parse(fs.readFileSync(sp, 'utf8'))
  const got = disk.events.find((x) => x.id === ev.id)
  eq(got.sections, sections, 'B 四段 goal/doing/deadend/next 逐字读回')
  let rejected = false
  try { await eventStorePre.set(sp, ev.id, { sections: { state: 'x' } }) } catch (_) { rejected = true }
  ok(rejected, '★B sections 用错键名（state）必须被拒 —— 两套四段不可混用')
}

console.log('')
console.log('[C] append 检查点 · 同 idemKey 幂等（append-only 下唯一纠错机会）')
{
  const sp = storePath('c'); mkdirp(sp)
  const ev = await eventStorePre.create(sp, { name: '检查点事件' })
  const ck = { kind: 'checkpoint', text: '第一步完成', goal: 'g', state: 's', dead: 'd', next: 'n', idemKey: 'idem-fixed-001' }
  await eventStorePre.append(sp, ev.id, { checkpoint: ck })
  const after1 = JSON.parse(fs.readFileSync(sp, 'utf8')).events.find((x) => x.id === ev.id)
  const n1 = (after1.checkpoints || []).length
  ok(n1 >= 1, 'C 首次 append 后检查点数 ≥1（实得 ' + n1 + '）')
  await eventStorePre.append(sp, ev.id, { checkpoint: { ...ck } })
  const after2 = JSON.parse(fs.readFileSync(sp, 'utf8')).events.find((x) => x.id === ev.id)
  const n2 = (after2.checkpoints || []).length
  eq(n2, n1, '★C 同 idemKey 再 append ⇒ 检查点数不变（实得 ' + n2 + ' vs ' + n1 + '）')
  const ck2 = { ...ck, idemKey: 'idem-fixed-002', text: '第二步' }
  await eventStorePre.append(sp, ev.id, { checkpoint: ck2 })
  const after3 = JSON.parse(fs.readFileSync(sp, 'utf8')).events.find((x) => x.id === ev.id)
  ok((after3.checkpoints || []).length > n2, 'C 换 idemKey ⇒ 正常追加（不是一律不写）')
}

console.log('')
console.log('[D] 枚举 · list 可读 · recall 可命中')
{
  const sp = storePath('d'); mkdirp(sp)
  await eventStorePre.create(sp, { name: '枚举事件甲', summary: '关于 gradle 构建' })
  await eventStorePre.create(sp, { name: '枚举事件乙', summary: '关于记忆检索' })
  const l = await eventStorePre.list(sp, { all: true, withCheckpointQuad: true })
  const items = Array.isArray(l?.events) ? l.events : (Array.isArray(l) ? l : [])
  ok(items.length === 2, 'D list 返回 2 个事件（实得 ' + items.length + '）')
  const disk = JSON.parse(fs.readFileSync(sp, 'utf8'))
  const text = recall.textOfEventPre(disk.events[0])
  ok(typeof text === 'string' && text.length > 0, 'D textOfEventPre 产出可检索文本（长度 ' + String(text || '').length + '）')
  // collectEventHitsPre 返回 { hits, readFailures }，且必须**注入打分器**（模块零依赖设计）
  const stubRank = (body, terms) => terms.filter((t) => String(body).includes(t)).map((t) => ({ score: 1, text: t }))
  const res = recall.collectEventHitsPre(disk.events, ['gradle'], stubRank, {})
  ok(Array.isArray(res.hits) && res.hits.length === 1, 'D collectEventHitsPre 按关键词命中恰 1 条（实得 ' + (res.hits && res.hits.length) + '）')
  eq(res.readFailures.length, 0, 'D 无读失败')
  const corpus = recall.eventToL0CorpusPre(res.hits[0])
  ok(!!corpus && String(corpus.id) === String(res.hits[0].ev.id), '★D eventToL0CorpusPre 一条事件只产一条（id = eventId，聚合保证）')
}

console.log('')
console.log('[E] create 幂等：显式 id 重复 ⇒ deduped=true 且事件数不变（#513 事故形态）')
{
  const sp = storePath('e'); mkdirp(sp)
  // ★实测：id 必须匹配 /^evt_[0-9a-f]{8}$/（event-store.js:208 bad-id），不能自造 'event_xxx'
  const FIXED_ID = 'evt_deadbeef'
  const first = await eventStorePre.create(sp, { name: '幂等事件', id: FIXED_ID })
  ok(!!first, 'E 首次带显式 id 创建成功')
  const before = JSON.parse(fs.readFileSync(sp, 'utf8')).events.length
  const again = await eventStorePre.create(sp, { name: '幂等事件', id: FIXED_ID })
  const after = JSON.parse(fs.readFileSync(sp, 'utf8')).events.length
  eq(after, before, '★E 同 id 再 create ⇒ 事件数不变（实得 ' + after + ' vs ' + before + '）')
  ok(again && again.deduped === true, '★E 返回 deduped=true（不是静默换随机 id；实得 ' + JSON.stringify(again && again.deduped) + '）')
}

console.log('')
console.log('[F] 变异负控：两条真变异 ⇒ 对应判据必红，变异体 node --check 通过')
{
  const SRC = fs.readFileSync(path.join(ROOT, 'lib', 'event-store.js'), 'utf8')
  const loadMutant = async (pairs, label) => {
    let src = SRC
    for (const [from, to] of pairs) {
      const hits = src.split(from).length - 1
      assert.equal(hits, 1, 'mutation anchor must hit exactly once: ' + JSON.stringify(String(from).slice(0, 70)) + ' hits=' + hits)
      src = src.replace(from, to)
    }
    assert.notEqual(src, SRC, 'mutation must change the source')
    const f = path.join(ROOT, 'lib', '.__mut_' + label + '_event-store.mjs')
    fs.writeFileSync(f, src, 'utf8')
    const chk = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
    assert.equal(chk.status, 0, 'mutant must be syntactically valid: ' + (chk.stderr || '').slice(0, 300))
    try { return await import(pathToFileURL(f).href + '?v=' + Date.now()) }
    finally { try { fs.unlinkSync(f) } catch (_) {} }
  }
  // F1：把 idemKey 重放判据改成「永不命中」⇒ 重复 append 真写进去 ⇒ C 段必红
  const M1 = [
    'if (opReplay || (replayKey && ev.checkpoints.some((x) => x.idemKey === replayKey))) {',
    'if (opReplay || (false && replayKey && ev.checkpoints.some((x) => x.idemKey === replayKey))) {',
  ]
  ok(SRC.includes(M1[0]), 'F1 idemKey 重放判据锚点存在且唯一')
  const ck = { kind: 'checkpoint', text: 't', goal: 'g', state: 's', dead: 'd', next: 'n', idemKey: 'dup-1' }

  // ★F1a：**只**破坏重放判据 ⇒ 第二层（写入前校验 duplicate-idemKey）会拦住并抛错
  //   ⇒ 说明这条不变量是**双保险**：单点破坏不足以致红，C 段本身仍然成立。
  const m1 = await loadMutant([M1], 'f1')
  const sp1 = storePath('f1'); mkdirp(sp1)
  const ev1 = await m1.eventStorePre.create(sp1, { name: '变异事件1' })
  await m1.eventStorePre.append(sp1, ev1.id, { checkpoint: ck })
  let threw = ''
  try { await m1.eventStorePre.append(sp1, ev1.id, { checkpoint: { ...ck } }) } catch (e) { threw = String(e && e.message || e) }
  ok(/duplicate-idemKey/.test(threw), '★F1a 单点破坏被第二层拦住：重复 idemKey 写入抛 duplicate-idemKey（实得 ' + JSON.stringify(threw.slice(0, 80)) + '）')
  const n1 = (JSON.parse(fs.readFileSync(sp1, 'utf8')).events.find((x) => x.id === ev1.id).checkpoints || []).length
  eq(n1, 1, '★F1a 只破坏重放判据时，落盘检查点仍只有 1 条 ⇒ C 段判据「不足以致红」（双保险属实）')

  // ★F1b：两层同时破坏 ⇒ 重复真被写入 2 条 ⇒ C 段判据此时必然不成立（这才证明 C 测的是真行为）
  const M1B = [
    'if (new Set(keys).size !== keys.length) bad.push(\'duplicate-idemKey\')',
    'if (false) bad.push(\'duplicate-idemKey\')',
  ]
  ok(SRC.split(M1B[0]).length - 1 === 1, 'F1b 第二层校验锚点存在且唯一')
  const m1b = await loadMutant([M1, M1B], 'f1b')
  const sp1b = storePath('f1b'); mkdirp(sp1b)
  const ev1b = await m1b.eventStorePre.create(sp1b, { name: '变异事件1b' })
  await m1b.eventStorePre.append(sp1b, ev1b.id, { checkpoint: ck })
  await m1b.eventStorePre.append(sp1b, ev1b.id, { checkpoint: { ...ck } })
  const n1b = (JSON.parse(fs.readFileSync(sp1b, 'utf8')).events.find((x) => x.id === ev1b.id).checkpoints || []).length
  ok(n1b === 2, '★F1b 两层都破坏 ⇒ 同 idemKey 真被写入 2 条（C 段判据此时必然不成立 ⇒ 有鉴别力；实得 ' + n1b + '）')

  // F2：把 create 的「显式 id 已存在 ⇒ deduped」分支改成照常新建 ⇒ E 段必红
  const M2 = [
    'if (wantId && used.has(wantId)) {',
    'if (false && wantId && used.has(wantId)) {',
  ]
  const hit2 = SRC.split(M2[0]).length - 1
  ok(hit2 === 1, 'F2 create 幂等锚点存在且唯一（hits=' + hit2 + '）')
  const ID2 = 'evt_0000abcd'
  if (hit2 === 1) {
    // ★F2a：只破坏 create 的幂等分支 ⇒ 写入前校验（事件 id 重复）拦住 ⇒ E 段判据不足以致红
    const m2 = await loadMutant([M2], 'f2')
    const sp2 = storePath('f2'); mkdirp(sp2)
    await m2.eventStorePre.create(sp2, { name: '变异事件2', id: ID2 })
    let threw2 = ''
    try { await m2.eventStorePre.create(sp2, { name: '变异事件2', id: ID2 }) } catch (e) { threw2 = String(e && e.message || e) }
    ok(/事件 id 重复/.test(threw2), '★F2a 单点破坏被第二层拦住：重复 id 写入抛「事件 id 重复」（实得 ' + JSON.stringify(threw2.slice(0, 60)) + '）')
    const cnt2 = JSON.parse(fs.readFileSync(sp2, 'utf8')).events.length
    eq(cnt2, 1, '★F2a 只破坏幂等分支时，落盘事件仍只有 1 条 ⇒ E 段判据「不足以致红」（双保险属实）')

    // ★F2b：两层同时破坏 ⇒ 同 id 真被写成 2 条 ⇒ E 段判据此时必然不成立
    const M2B = [
      "if (ids.has(ev.id)) throw new Error('事件 id 重复: ' + ev.id + '（本次写入）')",
      "if (false && ids.has(ev.id)) throw new Error('事件 id 重复: ' + ev.id + '（本次写入）')",
    ]
    ok(SRC.split(M2B[0]).length - 1 === 1, 'F2b 第二层 id 去重锚点存在且唯一')
    const m2b = await loadMutant([M2, M2B], 'f2b')
    const sp2b = storePath('f2b'); mkdirp(sp2b)
    await m2b.eventStorePre.create(sp2b, { name: '变异事件2b', id: ID2 })
    await m2b.eventStorePre.create(sp2b, { name: '变异事件2b', id: ID2 })
    const cnt2b = JSON.parse(fs.readFileSync(sp2b, 'utf8')).events.length
    ok(cnt2b === 2, '★F2b 两层都破坏 ⇒ 同 id 真被写成 2 条（E 段判据此时必然不成立 ⇒ 有鉴别力；实得 ' + cnt2b + '）')
  }
}

try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3 }) } catch (_) {}
console.log('')
console.log('[event-store-port] PASS ' + pass + ' / FAIL ' + fail)
process.exit(fail ? 1 : 0)
