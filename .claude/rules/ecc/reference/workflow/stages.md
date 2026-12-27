---
paths:
  - "__never_auto_load__/**"
---

# 工作流阶段：工具与 Meta 插桩

> 摘自 CLAUDE.md「统一工作流」段落（2026-12-27 迁移）。

### 阶段触发条件与行为

#### 阶段1：规划
| 触发信号 | 默认工具 | 何时换工具 |
|---------|---------|-----------|
| 用户描述要做的事 | ECC blueprint（依赖 DAG + 多会话支持） | → CLAW planning-with-files（单会话功能开发、需要中文规划文件） |
| 复杂多步骤任务、需要多 Agent 编排 | ECC blueprint（DAG 分解 + 复杂度分层） | — |
| 简单改动（单文件、明确需求） | 跳过规划，直接进入执行 | — |
| 创意工作、设计方向不确定 | CLAW brainstorming（视觉伴侣 + 多方案对比） | — |

**Meta 层插桩：**
- [karpathy: 先想再写] 计划必须经过用户确认，否则禁止进入执行阶段
- [QSS: 定性综合集成] 检查：需求理解清楚了吗？专家经验（用户偏好）用足了吗？
- [QSS: 决策检查清单] 7项系统工程检查（边界清晰？层次对？涌现考虑？反馈闭合？人机结合？开放？去商标化？）+ 4项综合集成检查

#### 阶段2：执行
| 场景 | 默认工具 | 替代工具 |
|------|---------|---------|
| 新功能/改代码 | ECC tdd-workflow | CLAW test-driven-development（需要更严格的铁律执行时） |
| Bug 修复 | CLAW systematic-debugging（根因分析→假设验证→实现） | — |
| 多 Agent 并行 | CLAW subagent-driven-development | ECC Ralphinho DAG（需要合并队列+驱逐恢复时） |
| 编码规范 | ECC coding-standards + 各语言 rules | — |

**Meta 层插桩：**
- [karpathy: 精准变更] 每行改动必须可追溯到用户需求。不"顺路改进"相邻代码
- [karpathy: 目标驱动] 每步有可机器验证的成功标准（不是"把它做好"，是"test X passes"）
- [karpathy: 简单优先] 200行能写成50行 → 重写。不为单次使用写抽象
- [哨兵: 重复重试] 同一操作失败≥2次 → 暂停，不自动重试。发送哨兵询问
- [哨兵: 隐形循环] 5分钟内同类操作≥3次（即使每次都"成功"）→ 暂停检查

#### 阶段3：验证
**触发：** 编码完成后、声称"完成了"之前。CLAW verification-before-completion 铁律：必须先运行验证命令，读取输出，确认通过，然后才能说"完成了"。

**默认工具链：**
1. ECC verification-loop 6阶段（build → types → lint → tests → security scan → diff review）
2. CLAW verification-before-completion 铁律门禁（"Evidence before claims, always"）
3. ECC eval-harness（如果有已定义的 capability/regression evals）

**Meta 层插桩：**
- [QSS: 反馈闭合] 不是"我觉得没问题"，是"build/lint/test/coverage 的实际输出显示通过"

#### 阶段4：审查
| 触发信号 | 工具 | 强制程度 |
|---------|------|---------|
| 任何代码修改 | ECC code-review | 强制（code-reviewer agent） |
| 安全敏感代码（认证/支付/用户数据/加密） | ECC security-review | 强制，不可跳过 |
| 审查反馈不够清晰 | CLAW receiving-code-review | 按需 |

**Meta 层插桩：**
- [karpathy: 精准变更] 复审 diff：有没有顺路改动？有没有"顺便改个格式"？
- [QSS: 去商标化] 复审：关注的是实质功能还是工具/框架的品牌名？
- [哨兵: 质量回退] 如果本轮 diff 质量明显不如上一轮 → 暂停检查

#### 阶段5：交付
**触发：** 验证+审查全部通过后。

**门禁流程（不可跳过，逐项检查）：**
| # | 检查项 | 本项目是否需要 |
|---|--------|:---:|
| 1 | git commit + push 完成 | ✅ 必须 |
| 2 | CLAUDE.md 已更新（如有新规则/教训） | ✅ 必须 |
| 3 | 双目录同步（learning-site ⇄ docs） | ✅ 必须 |
| 4 | /save-session 保存 | ✅ 必须 |
| 5 | 学习卡生成 | ✅ 必须 |

全部通过 → 推荐 /clear。任一项未通过 → 阻止 /clear。

#### 阶段6：学习
**触发：** 阶段完成、/clear 前、或踩坑后。

**默认流程：**
- ECC continuous-learning-v2：Hook 驱动的自动行为捕获 → 生成 instincts + 置信度评分
- CLAW learned：用户/Agent 手动记录教训 → 可读 markdown 存档
- 置信度 ≥ 0.7 的 ECC instinct → 自动建议写入 CLAW learned
- 收尾：3 句话复盘（做了什么/学到什么/能教什么）→ 生成 HTML 学习卡

**Meta 层插桩：**
- [QSS: 螺旋上升] 这一轮的认知比上一轮提升了什么？
- [顾问: 学习闭环] 触发 3 句话复盘引导
