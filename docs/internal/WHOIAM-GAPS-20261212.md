# whoiam 身份层 · 缺口盘点（2026-12-12）

> 主线 ① 的收口件：回答「插件能不能回答我是谁」这条线，**骨架已完整，缺口在内容时效与一致性判据**。
> 依据：`lib/whoiam.js`(436) + `lib/wb-project-split.js`(155) + `lib/team-identity.js` + index 接线；live 读数与 git 实测。

## 0. 结论（先给结果）

| 项 | 结果 |
|---|---|
| 骨架 | **完整**：whoiam.md 只读解析 → 作用域树 → 身份解析（project/scopeChain/source）→ 注入段 `/whoiam` 路由 / `memory_whoiam` 工具 / 白板项目副本 四条消费路径 |
| live | 工作区 `--G--AMup--`，树 **3 节点**（`g-amup` 根 + `dsh-auto-memory` + `parsing`），本会话身份 `source=file · project=g-amup`，注入段 `[身份] wsKey=… · project=g-amup · scope=g-amup` |
| 判据 | `smoke-test-whoiam-identity` **46/0**；相关套件另有 `wb-project-split` / `team-identity-seam` / `a14-plan-card-identity` / `continue-identity-pending` |
| **最大缺口** | **G1 身份卡无时效性判据** —— `G:\AMup\whoiam.md` 里写「HEAD `bbd793ef`、ahead 21 / behind 5」，**实测 HEAD `8ea2693a`、behind 37 / ahead 125** ⇒ 卡片内容已严重失真，而插件**没有任何机制发现它** |
| 次级缺口 | G2 cwd 不参与身份解析、G3 生效面不可观测、G4 副本↔节点一致性无自检、G5 写入侧 project 拼错会造孤儿副本 |

## 1. 现状能力清单（已具备）

| 能力 | 位置 | 证据 |
|---|---|---|
| frontmatter **只读**（不写、不补、不推断） | `whoiam.js` 定案约束 ① | 模块无写入口 |
| `parent` 判空用 `== null`（`parent: null` 会被解析成字符串） | 定案约束 ② | 根节点写 `parent:` 空值；卡片第一行注释就是这个坑 |
| 层级只从 `parent` 读，不从路径推（wsKey 有损） | 定案约束 ③ | `resolveWhoiamIdentityPre` 只走 byName |
| `name` kebab-case + 全局唯一；`archived` 豁免唯一性 | 定案约束 ④⑥ | `WHOIAM_NAME_RE` / `validateWhoiamFrontmatterPre` |
| 缺 whoiam.md 不阻断、降级**可见** | 定案约束 ⑤ | `renderWhoiamSegmentPre` 输出「[身份] 降级：…」 |
| 父不存在 ⇒ orphan 跳过 + diag | 定案约束 ⑦ | `buildWhoiamTreePre` → `tree.orphans` |
| project 指定但不在树 ⇒ 回落根 + **标降级**（不静默换身份） | `resolveWhoiamIdentityPre` | `projectTagMissing` → 专门文案 |
| 首回合身份桥（新会话 `rt.projectTag` 未写时回填） | `whoiamIdentityFor` | 注释标为四条读路径唯一回填点 |
| 白板按项目切副本（`project:` 行内 tag → `handoff/projects/<name>.md`） | `wb-project-split.js` | 本工作区 3 个副本 = 3 个节点 |
| 一次性提示（累计写 5 次后提醒建 whoiam.md） | `bumpWhoiamHintPre` | `WHOIAM_HINT_AFTER_WRITES_PRE_V1 = 5` |
| 显式首建 `memory_whoiam(action:scaffold)`，已存在绝不覆盖 | `renderWhoiamScaffoldPre` | 本次 status 显示「存在」 |

## 2. 缺口清单

| 编号 | 现象 | 实测证据 | 影响 | 数据源可读 | 写入面可达 | 负控可写 | 成本 |
|---|---|---|---|---|---|---|---|
| **G1** | **身份卡内容陈旧，无任何时效性判据** | 卡片写 `HEAD bbd793ef` / `ahead 21 behind 5`；实测 `8ea2693a` / **behind 37 ahead 125**；卡片还指向 `plan/计划书-2026-10-27.md`（旧计划） | 模型把卡片当权威，读到过期坐标即误判当前状态（与 12-12 的「观测字段失真」同形态） | ✅ whoiam.md 正文 + git 坐标 | ✅ 注入 `[身份]` 追加一行 + `memory_whoiam status` 字段 + diag | ✅ 解析失败/阈值改动均可真红 | 低（纯函数 + 一行注入） |
| **G2** | **cwd 不参与身份解析** | 会话在 `G:\AMup`（根）⇒ project=根；在 `G:\AMup\dsh-auto-memory` 子目录工作时，若没显式 `project:` 声明，注入仍显示根项目 | 白板副本/计划副本选到根文档，子项目材料不被选中 | ⚠ 节点带 `path`（`parseWhoiamEntriesPre` 返回 entries.path）但前端树只保留 name/parent | ✅ 注入 + status | ✅ | 中（需防误判，只能提示不能自动切） |
| **G3** | **「身份生效面」不可观测** | `memory_whoiam status` 只给树 + 当前身份，不显示哪四类消费路径在用（注入/路由/工具/副本） | 排障要翻代码；用户无法确认「改了身份卡到底影响什么」 | ✅ 代码内已有清单 | ✅ status 文本 | ✅ | 低 |
| **G4** | **`handoff/projects/` 副本与作用域树无一致性自检** | 当前 3 副本 ↔ 3 节点一致；但无判据检测「有副本无节点」「有节点无副本」 | 孤儿副本静默不参与注入；缺失副本静默回落全量白板（虽有 `[白板来源]` 提示，但仅本会话） | ✅ 目录列举 + 树 | ✅ status / diag | ✅ | 低 |
| **G5** | **写入侧 `project:` 拼错会造孤儿副本** | `extractProjectPre` 只校验字符集（kebab-case），不校验「是否在树里」 | 写 `project: dsh-auto-memroy`（拼错）⇒ 副本落 `projects/dsh-auto-memroy.md`，下次读不到 | ✅ 树 | ✅ 写盘前校验/警告 | ✅ | 低-中（需定「允许预建节点」策略） |
| G6 | 归档节点仍在树里并参与解析 | 定案允许（`archived` 只豁免唯一性） | 归档项目仍可被显式指定 ⇒ 可能选到已归档白板副本 | ✅ | ⚠ | ✅ | 低（是否拒绝：需用户裁定） |
| G7 | 多级项目（parent 链）只在一级目录扫描 | `parseWhoiamEntriesPre` 只扫工作区根 + **一级目录**（定案 §八） | 二级子项目无法被声明为节点 | ✅ | — | — | 结构限制（定案如此，非缺陷） |

## 3. 建议的下一步（按「数据源 + 写入面」双命中筛过）

### 3.1 G1 身份卡时效警戒（推荐先做，成本最低、命中最痛）

- **做法**：`whoiam.md` 正文里出现 `HEAD \`<sha>\`` 与当前 git HEAD 不一致 ⇒ 注入 `[身份]` 尾部追加一行「⚠ 身份卡可能过期：卡片写 `bbd793ef`，当前 `8ea2693a`（behind 37 / ahead 125）」；`memory_whoiam status` 同字段。
- **纪律**：①**只提示不改写**（frontmatter 只读定案）；②卡片里没写 sha ⇒ **零字节**（不猜）；③git 不可用 ⇒ 静默跳过（fail-soft）；④同一会话只提示一次（防刷屏，复用 hint 机制）。
- **负控**：把「sha 提取」改坏 ⇒ 卡片与 HEAD 不一致也不提示（红）；把「零字节」条件去掉 ⇒ 无 sha 卡片也出提示（红）。
- **需要先定**：卡片里「HEAD 坐标」是否作为**约定格式**（建议是：`HEAD \`<7-40 hex>\``；否则启发式会误抓正文里的随机哈希）。

### 3.2 G4 副本↔节点一致性自检（可与 G1 同批）

- **做法**：`memory_whoiam status` 增加「副本一致性」段：列出 `projects/*.md` 中不在树里的（孤儿）、树里但没有副本的（缺失）；`/whoiam` 路由同字段。
- **负控**：造一个孤儿副本文件 ⇒ 必须列出；节点名与副本名同名 ⇒ 不得列出。

### 3.3 G2 cwd→项目推断（**只做提示，不做自动切换**）

- **做法**：cwd 位于某节点 `path` 之下且该节点未被显式指定 ⇒ 注入 `[身份]` 追加「⚠ 当前目录看起来属于项目 `dsh-auto-memory`，但本会话身份是 `g-amup`；要切项目请用 `memory_note(..., project:…)`」。
- **为什么不全自动**：身份自动切换会静默改变「白板副本 / 计划副本」的选择面 —— 属于高风险隐式行为；先观察提示是否被正确理解，再议自动。

## 4. 明确不做

| 项 | 原因 |
|---|---|
| 插件自动改写 `whoiam.md` 正文 | 违反定案约束 ①（frontmatter 只读）；写身份卡是人的决定 |
| 自动按 cwd 切换身份 | 会静默改变副本选择面；风险高于收益（同上 G2） |
| 把一级扫描改成递归 | 定案 §八 明确只扫一级（性能与误扫风险），非缺陷 |
| 归档节点自动剔除 | 需用户裁定（归档项目可能仍需被显式引用） |

## 5. 复审触发条件

- G1：卡片格式约定若改为「不写坐标」，则退化为「提醒人工维护」而非机器校验。
- G2：出现「会话在子目录工作、注入却显示根项目」的**实际误判案例**后再考虑自动切换。
- G5：出现孤儿副本被实际写出的案例后再加写前校验（避免过度拦截正常写入）。

## 6. 评估方法（可复现）

```bash
memory_whoiam(action:'status')            # 树 / 当前身份 / 下一步提示
cat G:\AMup\whoiam.md                    # 卡片正文（含 HEAD 坐标声明）
git rev-parse --short HEAD                # 实测 8ea2693a
git rev-list --left-right --count upstream/main...HEAD   # 37\t125
ls ~/.dsh/memory/workspaces/--G--AMup--/handoff/projects   # 3 个副本
node tests/smoke/smoke-test-whoiam-identity.mjs            # 46/0
```