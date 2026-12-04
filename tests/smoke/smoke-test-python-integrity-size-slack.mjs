/**
 * ★2026-12-04（用户裁定方案 B）Python 档资产判据：**精确字节 → 单侧容忍带**。
 *
 * 缺陷/缺口：`verifyArtifact` 对模型件用 `size !== expected ⇒ 抛`（精确相等），
 *   于是「同族但不同量化器」的 BGE-M3 int8 一律被判成「下载不完整」。
 *   实测：`G:\llm-memory\var\models\bge-m3-onnx-int8\model.onnx` = 568,765,638 B，
 *   上游声明 568,456,694 B，差 +308,944 B（+0.054%）⇒ 旧判据必拒，逼用户为同等能力再下 542 MB。
 *
 * 改动：`MODEL_SPEC.bytesSlack = 0.02`，判据变为**单侧**容忍带：
 *   · size <  expected               ⇒ 仍拒绝（截断/半截体，issue #235 的原事故形态，不许松）；
 *   · size ∈ [expected, expected*(1+slack)] ⇒ 接受，但口径记 `size-range`（**不得冒充已验证**）；
 *   · size >  expected*(1+slack)     ⇒ 拒绝（明显不是本档资产）。
 *   slack 缺省 0 ⇒ 行为与改动前逐字节相同。
 *
 * 判据分层（缺任一层都可能假绿）：
 *   A 守恒：精确字节 ⇒ 仍 accept，口径仍是 `size-only`（旧行为逐字节不变）；
 *   B 收益：上游 +0.054%（本机真实值 568,765,638）⇒ accept，口径 `size-range`；
 *   C 截断：少 1 字节 ⇒ 仍拒绝（#235 不许回归）；落盘残件被清；
 *   D 超上限：+3%（> 2%）⇒ 拒绝（拦住「换了个模型」）；
 *   E 口径外露：snapshot 必须带 `modelVerify` 与 `modelBytesSlack`，
 *     且 `size-range != size-only`（把「像不像」与「能不能跑」分开报）；
 *   F 变异负控：①把下界判断改成永假 ⇒ C 必红；②把上界判断改成永假 ⇒ D 必红；
 *     变异体必须 `node --check` 通过（防「因崩溃而红」冒充「因判据而红」）。
 *
 * 纯 Node、零依赖、不联网（detect 只读盘 + 探测本机 python，不发网络请求）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { createPythonSetupPre } from '../../lib/python-setup.js'

const MODEL_BYTES = 568456694
const LOCAL_REAL = 568765638           // 本机 bge-m3-onnx-int8 实测值
const TOKENS = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'sentencepiece.bpe.model']
let pass = 0, fail = 0
const ok = (c, m, extra) => { if (c) { pass++; console.log('  ok   - ' + m) } else { fail++; console.error('  FAIL - ' + m + (extra === undefined ? '' : '  ' + extra)) } }

const SRC_PATH = path.resolve(import.meta.dirname, '..', '..', 'lib', 'python-setup.js')
const SRC = fs.readFileSync(SRC_PATH, 'utf8')
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dam-pyslack-')))

/** 造受控 home：<home>/python-engine/models/{model_int8.onnx, 5 tokenizer}。
 *  模型用 **稀疏文件** 造（truncate），568 MB 瞬时完成且不占实盘。 */
function mkHome(label, modelBytes, opts = {}) {
  const home = path.join(tmp, label)
  const models = path.join(home, 'python-engine', 'models')
  fs.mkdirSync(models, { recursive: true })
  if (modelBytes > 0) {
    const f = path.join(models, 'model_int8.onnx')
    const fd = fs.openSync(f, 'w')
    fs.ftruncateSync(fd, modelBytes)
    fs.closeSync(fd)
  }
  for (const t of TOKENS) {
    if (opts.skip && opts.skip.includes(t)) continue
    const p = path.join(models, t)
    fs.writeFileSync(p, t.endsWith('.json') ? '{"ok":true}' : 'spm-bytes', 'utf8')
  }
  return { home, models, modelFile: path.join(models, 'model_int8.onnx') }
}

async function detectWith(mod, home) {
  const ps = createPythonSetupPre({ dshHome: home })
  const snap = await ps.detect()
  return snap
}

console.log('[A] 守恒：精确字节 ⇒ 仍 accept，口径 size-only（旧行为逐字节不变）')
{
  const h = mkHome('exact', MODEL_BYTES)
  const snap = await detectWith(null, h.home)
  ok(snap.modelReady === true, 'A 精确字节 568,456,694 ⇒ modelReady=true（实得 ' + snap.modelReady + '）')
  ok(snap.modelVerify === 'size-only', 'A ★口径仍为 size-only（未因本次改动而升级或降级；实得 ' + JSON.stringify(snap.modelVerify) + '）')
  ok(snap.modelBytes === MODEL_BYTES, 'A modelBytes 如实回读（实得 ' + snap.modelBytes + '）')
}

console.log('')
console.log('[B] 收益：上游 +0.054%（本机真实值 568,765,638）⇒ accept，口径 size-range')
{
  const h = mkHome('local', LOCAL_REAL)
  const snap = await detectWith(null, h.home)
  ok(snap.modelReady === true, '★B 本机那份 bge-m3 int8（+308,944 B）现在判为就绪（实得 ' + snap.modelReady + '）')
  ok(snap.modelVerify === 'size-range', '★B 口径如实标为 size-range（不得冒充 size-only/sha256；实得 ' + JSON.stringify(snap.modelVerify) + '）')
  ok(snap.modelBytesSlack === 0.02, 'B snapshot 外露 bytesSlack=0.02（实得 ' + snap.modelBytesSlack + '）')
  ok(snap.modelExpectedBytes === MODEL_BYTES, 'B 期望值仍是上游声明值（不因容忍带而漂移）')
}

console.log('')
console.log('[C] 截断：少 1 字节 ⇒ 仍拒绝（issue #235 不许回归）')
{
  const h = mkHome('short', MODEL_BYTES - 1)
  const snap = await detectWith(null, h.home)
  ok(snap.modelReady === false, '★★C 少 1 字节 ⇒ modelReady=false（下界不许松；实得 ' + snap.modelReady + '）')
  ok(/大小不符/.test(String(snap.error || '')), 'C error 带「大小不符」原因（实得 ' + JSON.stringify(snap.error) + '）')
  const h2 = mkHome('half', Math.floor(MODEL_BYTES / 2))
  const snap2 = await detectWith(null, h2.home)
  ok(snap2.modelReady === false, '★C 半截体（#235 原事故形态）⇒ 仍 modelReady=false')
}

console.log('')
console.log('[D] 超上限：+3% ⇒ 拒绝（拦住「换了个模型」）')
{
  const over = Math.floor(MODEL_BYTES * 1.03)
  const h = mkHome('over', over)
  const snap = await detectWith(null, h.home)
  ok(snap.modelReady === false, '★D +3% ⇒ modelReady=false（实得 ' + snap.modelReady + '）')
  ok(/大小超上限/.test(String(snap.error || '')), 'D error 带「大小超上限」原因（实得 ' + JSON.stringify(snap.error) + '）')
}

console.log('')
console.log('[E] 口径外露 + tokenizer 缺件仍不得就绪')
{
  const h = mkHome('notok', MODEL_BYTES, { skip: ['tokenizer.json'] })
  const snap = await detectWith(null, h.home)
  ok(snap.modelReady === false, '★E 模型合格但 tokenizer 缺件 ⇒ 不得就绪（五件齐才算）')
  const keys = ['modelVerify', 'modelBytesSlack']
  ok(keys.every((k) => k in snap), 'E snapshot 必带 modelVerify / modelBytesSlack（诊断面可观测）')
  ok(snap.modelVerify !== 'size-range' || snap.modelReady === true, 'E size-range 与 modelReady 不矛盾（range 只是资产口径，不是运行验证）')
}

console.log('')
console.log('[F] 变异负控：两条真变异 ⇒ 对应判据必红，且变异体 node --check 通过')
{
  const loadMutant = async (mutations, label) => {
    let src = SRC
    for (const [from, to] of mutations) {
      const hits = src.split(from).length - 1
      assert.equal(hits, 1, 'mutation anchor must hit exactly once: ' + JSON.stringify(String(from).slice(0, 60)) + ' hits=' + hits)
      src = src.replace(from, to)
    }
    assert.notEqual(src, SRC, 'mutation must change the source')
    const dir = path.join(tmp, 'mut-' + label)
    fs.mkdirSync(dir, { recursive: true })
    const f = path.join(dir, 'python-setup.mut.mjs')
    fs.writeFileSync(f, src, 'utf8')
    const chk = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
    assert.equal(chk.status, 0, 'mutant must be syntactically valid: ' + (chk.stderr || '').slice(0, 300))
    // 依赖相对路径：把变体放仓库 lib 同目录的临时名，避免 import './embedding-config.js' 断链
    const inLib = path.join(SRC_PATH, '..', '.__mut_' + label + '.mjs')
    fs.writeFileSync(inLib, src, 'utf8')
    try {
      const m = await import(pathToFileURL(inLib).href + '?v=' + Date.now())
      return m
    } finally { try { fs.unlinkSync(inLib) } catch (_) {} }
  }

  // F1：下界判断永假 ⇒ C 段「少 1 字节必须拒」必红
  const M1 = ["      if (size < expected) throw bad('大小不符(' + size + ' < ' + expected + ' bytes): ' + path.basename(file))",
              "      if (false && size < expected) throw bad('大小不符(' + size + ' < ' + expected + ' bytes): ' + path.basename(file))"]
  ok(SRC.includes(M1[0]), 'F1 下界判断锚点存在且唯一')
  const mod1 = await loadMutant([M1], 'f1')
  const h1 = mkHome('m1', MODEL_BYTES - 1)
  const snap1 = await mod1.createPythonSetupPre({ dshHome: h1.home }).detect()
  ok(snap1.modelReady === true, '★F1 变异体：少 1 字节被当作就绪（C 段判据此时必然不成立 ⇒ 有鉴别力）')
  ok(!!mod1, 'F1 变异体模块可加载（防「因崩溃而红」）')

  // F2：上界判断永假 ⇒ D 段「+3% 必须拒」必红
  const M2 = ["      if (slackOk && size > upper) throw bad('大小超上限(' + size + ' > ' + upper + ' bytes, 期望 ' + expected + '): ' + path.basename(file))",
              "      if (false && slackOk && size > upper) throw bad('大小超上限(' + size + ' > ' + upper + ' bytes, 期望 ' + expected + '): ' + path.basename(file))"]
  ok(SRC.includes(M2[0]), 'F2 上界判断锚点存在且唯一')
  const mod2 = await loadMutant([M2], 'f2')
  const h2 = mkHome('m2', Math.floor(MODEL_BYTES * 1.03))
  const snap2 = await mod2.createPythonSetupPre({ dshHome: h2.home }).detect()
  ok(snap2.modelReady === true, '★F2 变异体：+3% 被当作就绪（D 段判据此时必然不成立 ⇒ 有鉴别力）')
}

try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) } catch (_) {}
console.log('')
console.log('[python-integrity-size-slack] PASS ' + pass + ' / FAIL ' + fail)
process.exit(fail ? 1 : 0)
