#!/usr/bin/env node
/**
 * smoke-test-p4-3-subagent-guard.mjs —— P4-3「后台子代理 prompt 统一护栏」判据套件。
 *
 * 上游来源：`Aik358/dsh-auto-memory` main @ 9de89105（v3.4.9）`lib/subagent-prompt-guard.js`（逐字节移植）。
 * 上游缺陷实证：某次用户收到一条**不该出现的通知** —— 那是 auto-memory-consolidate 子代理的
 *   `[TOPIC]/[LOG]/[NOTE]/[USER]` 结构化结果，本该只作为最终回复被父代理解析，
 *   但子代理是完整 agent（继承父会话工具面）⇒ 它顺手调了 `send_message` 投给父会话，
 *   还触发了一轮回复。根因：7 个 auto-memory-* prompt 只约束**输出格式**，没有一句约束**行为**。
 *
 * 判据：
 *   S1 纯函数：标记常量 / 身份行含 label / 四条约束齐（不主动发消息、不调无关工具、唯一交付方式、父代理解析）
 *      / 放开 memory_* 那一句在位（否则砍掉 consolidate 的正常业务能力）/ 空 label 回退 / 幂等；
 *   S2 接线：导入 + 配置键 + 单一收口（callSubagentStartPre 的 prompt 使用它）；
 *   S3 ★真执行接线表达式：把源码里 `prompt: [{type:'text', text:(…)}]` 的**那个表达式**抽出来，
 *      用 fake `this.config` 真跑两种开关状态 —— 开 ⇒ 含护栏；关 ⇒ 逐字节回退；身份行优先 dispLabel。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const asUrl = (p) => new URL('file://' + p.replace(/\\/g, '/'))
const G = await import(asUrl(path.join(ROOT, 'lib', 'subagent-prompt-guard.js')))
const { SUBAGENT_GUARD_MARK, buildSubagentGuardPre, withSubagentGuardPre } = G
const SRC = readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

let pass = 0, fail = 0
const ok = (c, n, d) => { if (c) { pass++; console.log('  ok - ' + n) } else { fail++; console.error('  FAIL - ' + n + (d == null ? '' : ' >> ' + d)) } }

console.log('[P4-3/S1] 纯函数：标记 / 身份 / 四条行为约束 / 幂等')
{
  const g = buildSubagentGuardPre('auto-memory-consolidate')
  ok(g.startsWith(SUBAGENT_GUARD_MARK), 'S1a 护栏以固定标记开头（诊断与测试据此定位）')
  ok(g.includes('auto-memory-consolidate'), 'S1b 身份行写明真实 label（模型才知道自己是子代理）', g.slice(0, 60))
  ok(g.includes('不要主动向用户/其他会话发送消息') && g.includes('send_message'), 'S1c ★直接路径：禁止主动发消息（本次事故的路径）')
  ok(g.includes('不要调用与你任务无关的工具'), 'S1d 禁止无关工具（防写盘/套娃）')
  ok(g.includes('允许并鼓励') && g.includes('memory_*'), 'S1e ★放开 memory_*：不能一刀切砍掉 consolidate 的写记忆能力')
  ok(g.includes('唯一的交付方式') && g.includes('最终回复正文里'), 'S1f 给出正解：结果写在最终回复里')
  ok(g.includes('父代理会自行读取'), 'S1g 消除「不发出去父代理收不到」的误解')
  ok(buildSubagentGuardPre('').includes('auto-memory-task'), 'S1h 空 label ⇒ 通用称呼（不抛错）')
  ok(buildSubagentGuardPre(null).includes('auto-memory-task'), 'S1i null label ⇒ 通用称呼')
  const once = withSubagentGuardPre('原始 prompt', 'auto-memory-fold')
  ok(once.startsWith(SUBAGENT_GUARD_MARK) && once.endsWith('原始 prompt'), 'S1j 前置而非替换（原文完整保留在后）')
  ok(withSubagentGuardPre(once, 'auto-memory-fold') === once, 'S1k ★幂等：已含标记不重复堆叠')
}

console.log('[P4-3/S2] 接线守卫')
ok(SRC.indexOf("from './subagent-prompt-guard.js'") >= 0, 'S2a index.js 导入护栏模块')
ok(SRC.indexOf('subagentPromptGuardEnabled: true') >= 0, 'S2b 配置键默认开（关掉 ⇒ 逐字节回退）')
  // 文件里有两处 `callSubagentStartPre(subagents`（helper 定义 + 唯一调用点）⇒ 取最后一处。
  const _iGuard = SRC.indexOf('withSubagentGuardPre(text, dispLabel || job || label)')
  // 从护栏那行**向前**找最近的 `callSubagentStartPre(subagents, providerName` ⇒ 证明它就在那次调用的参数里。
  const _iCall = _iGuard > 0 ? SRC.lastIndexOf('callSubagentStartPre(subagents, providerName', _iGuard) : -1
  ok(_iGuard > 0 && _iCall > 0 && (_iGuard - _iCall) < 2000, 'S2c ★单一收口：callSubagentStartPre 的 prompt 真的经护栏（在同一调用的参数里）', String(_iCall > 0 ? _iGuard - _iCall : 'not-found'))
ok(!/text: \(this\.config\.subagentPromptGuardEnabled === false \? text : text\)/.test(SRC), 'S2d 反例守卫：不是「开关判断了但两边一样」的空接')

console.log('[P4-3/S3] ★真执行接线表达式（两种开关状态）')
{
  // 从源码抽出 prompt 里那个 text 表达式，原样执行 —— 这样测的是**接线本身**，不是复制一份逻辑。
  const m = SRC.match(/prompt: \[\{ type: 'text', text: (\([^\n]*?\)) \}\],/)
  ok(!!m, 'S3a 能从源码抽到接线表达式（锚点漂移则本判据需同步）', m ? m[1].slice(0, 120) : 'not found')
  if (m) {
    const expr = m[1]
    const mk = (on) => new Function('withSubagentGuardPre', 'text', 'dispLabel', 'job', 'label', 'return (function(){ return ' + expr + ' }).call({ config: { subagentPromptGuardEnabled: ' + (on ? 'true' : 'false') + ' } })')
    const runOn = mk(true)
    const runOff = mk(false)
    const PROMPT = '【任务】整理今天的工作日志'
    const on = runOn(withSubagentGuardPre, PROMPT, 'auto-memory-consolidate-s1', 'consolidate', 'consolidate')
    const off = runOff(withSubagentGuardPre, PROMPT, 'auto-memory-consolidate-s1', 'consolidate', 'consolidate')
    ok(on.includes(SUBAGENT_GUARD_MARK), 'S3b ★开关开 ⇒ 真正发给子代理的 prompt 含护栏（真执行，不是源码字面）', String(on.length))
    ok(on.includes('auto-memory-consolidate-s1'), 'S3c ★身份行用 dispLabel（带代次，便于排查）', on.slice(0, 80))
    ok(on.endsWith(PROMPT), 'S3d 原 prompt 完整保留在护栏之后')
    ok(off === PROMPT, 'S3e ★开关关 ⇒ **逐字节回退**（零字节纪律：等于原始 prompt）', JSON.stringify(off))
    const fb = runOn(withSubagentGuardPre, PROMPT, '', '', 'auto-memory-greet')
    ok(fb.includes('auto-memory-greet'), 'S3f dispLabel 为空时回退 job/label（身份行不空）')
  }
}

console.log('\n[P4-3] ' + pass + ' passed, ' + fail + ' failed')
process.exit(fail === 0 ? 0 : 1)