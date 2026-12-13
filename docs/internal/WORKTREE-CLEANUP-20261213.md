# 本地旧版本仓库整理（2026-12-13）

## 已移除（工作树）
| 路径 | HEAD | 分支 | 移除前状态 |
|---|---|---|---|
| `eval/bugs2/v334` | 832e2562 | detached | clean |
| `eval/bugs2/v335` | 9c7b02e5 | detached | clean |
| `eval/wt336` | ef367175 | detached | clean |
| `eval/wt339` | 8463086a | detached | dirty 1 |
| `pr-clean` | 9de89105 | detached | clean |
| `upstream-work/alpha5` | b989a5f9 | detached | dirty 1 |
| `upstream-work/c2dee738-realgate` | c2dee738 | detached | dirty 6 |
| `upstream-work/preview-base` | e1a49251 | detached | dirty 1 |
| `upstream-work/v339` | c81a9328 | fix/archive-index | dirty 1 |
| `upstream-work/v340a2` | 8514a469 | fix/inject-sanitize-cap-alpha2 | dirty 2（worktree 元数据已坏，目录直删） |
| `upstream-work/wt-pr-dedup2` | 7d1236a0 | feat/procedure-similarity-dedup-wiring | clean |
| `upstream-work/wt-pr-lifecycle` | 6f9f2bd3 | fix/procedure-terminal-state-and-downgrade-gate | dirty 1 |

## 已移除（非 worktree 的旧副本）
- `upstream-work/pristine`（HEAD ef36717，已包含在 main 历史里）
- `_pr-continue-popup`（无 `.git`，纯旧工作副本；分支 `pr/continue-goal-plan` 仍在仓库中）

## 保留
- `dsh-auto-memory`（main，在用）
- `pr-upstream`（`pr/degenerate-fold`，PR #603 活动分支）
- `upstream-work/preview`（上游 preview 审计参考线，detached c2dee738）
- `upstream-work/v336`（**独立旧克隆**：HEAD 11cf829 不在本仓历史里 ⇒ 未动，需人工决定）

## 安全前提（已核）
- 被删 worktree 的 HEAD 全部 `git branch -a --contains` 命中 ⇒ 提交不丢；
- 移除前把每个目标的 `status`/`diffstat`/未跟踪文件清单记到 `artifacts/worktree-cleanup-evidence-20261213.txt` 与 `artifacts/v340a2-status-before-remove.txt`；
- `git fsck --no-progress --no-dangling` 无损坏；`git worktree list` 现为 3 条。

## 体积
- 顶层目录合计从约 6.9GB 降到约 3.6GB（`upstream-work` 2.1GB→1.7GB、`_pr-continue-popup` 190MB→0、`eval` 各 worktree 移除、`pristine` 417MB 移除）。
- 剩余大项：`upstream-work/preview` 1,323MB、`v336` 418MB（未动）、`refactor` 641MB、`upstream-v4` 184MB。