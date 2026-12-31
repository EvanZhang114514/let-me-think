# Let Me Think 设计文档

- **日期**：2026-12-31
- **仓库**：`c:\Users\Evan Zhang\Desktop\Let_Me_Think`
- **状态**：待用户最终审阅（已完成 Builder Check 修订）

> 约定：凡是标注 **（我们的默认决策）** 的条目，均由设计阶段先给出合理默认值，方便审阅时随时调整；未标注的为用户在需求沟通中明确确认的约束。

---

## 1. 背景与目标（Intent & Why）

在日常学习过程中（例如线性代数二次型在标准球面经矩阵变换后求最大特征值、微积分/概率推导、物理与算法习题等），一旦卡壳就直接询问 AI（目前主力为网页版 Gemini，同时跨用 Antigravity、Claude、ChatGPT 等），虽然题目往往能做对，但过程退化为“记住套路”，独立推理能力反而减弱。

**核心目标**：构建一套本地优先、三档可控的“防夺取思考”守护系统 **Let Me Think**，覆盖电脑端 **网页 AI（Chrome / Edge 扩展）** 与 **Antigravity（官方规范插件：Hook + Rules + Skill + MCP）**，在关键时刻守住自主思考过程，同时不误伤批改、紧急需求和长程工程任务。

---

## 2. 范围、非目标与反目标

### 2.1 目标（Goals）
1. **双端统一三档守护**：网页 AI（Gemini、ChatGPT、Claude、DeepSeek、千问网页版）与 Antigravity 插件共用同一套核心分类逻辑、提示模板与档位语义。
2. **高档“单步有限启发式提示”**：拦截直接要答案/完整推导的请求，只允许给 **1 步**有限启发式提示，将主要推理留给用户。
3. **防误拦与防漏拦兼顾**：放行批改试卷/核对已有解答与非做题日常任务；拦截带题目截图/图片附件但配文极短或含糊的求助。
4. **长程任务保护 + 防“夹带私货”**：绝不在单轮内部多步工具调用中途打断执行，但对同一条消息的混合请求、长会话新一轮消息、以及文件/附件中隐藏的习题做拆弹隔离。
5. **温和防冲动提示弹窗**：紧急放行或从“高”档往下调档时弹出轻量提醒（如“再试试可能就做出来了？”），不设惩罚性强锁。
6. **纯本地毫秒级引擎**：默认使用零费用、零网络依赖的本地规则引擎；可选接入本地 Ollama（默认关闭）做模糊场景语义兜底。
7. **基础守护统计**：记录拦截次数、改用单步启发次数、紧急放行次数等本地统计（**我们的默认决策**）。

### 2.2 非目标（Non-Goals, v1）
- **手机独立 App**：移动端千问、DeepSeek、Gemini 等独立 App 受系统沙盒限制，不在 v1 覆盖范围内。
- **云端账号与跨设备同步**：所有配置、统计与状态文件均保存在本地。
- **惩罚性锁死 / 强制倒计时**：不通过长时间禁用或硬性惩罚阻止紧急使用。
- **Chrome 商店上架**：v1 通过本地开发者模式加载扩展。

### 2.3 反目标（Anti-Goals：出现即视为失败）
1. 误拦**批改试卷 / 核对已有解答 / 找错**等用户已完成作答的场景。
2. 在**紧急情况**下阻断用户立刻获取答案的能力。
3. 打断或破坏 Antigravity 中的**长程任务 / 自动化任务**执行流（绝不在单轮内部多步工具调用中途拦截）。
4. 强制要求网页端必须启动本地后台进程才能工作（无本地桥接时扩展必须 100% 独立运行）。
5. 目标 AI 网站改版或选择器失效导致页面发送按钮彻底瘫痪（必须 fail-safe 降级放行）。

---

## 3. 三档行为定义

档位状态枚举（共 4 态）：
- `off`：暂停守护（全部放行）
- `low`：低（提醒档）
- `medium`：中（确认档）—— **默认初始档位（我们的默认决策）**
- `high`：高（强拦截 + 单步启发档）

| 档位 | 网页端行为（Chrome / Edge 扩展） | Antigravity 行为（`PreInvocation` Hook + 规则） |
| --- | --- | --- |
| **`off`（暂停）** | 直接放行，不做拦截或提醒。 | 直接返回 `{}` 放行。 |
| **`low`（低：提醒档）** | 不阻断发送；在页面右上角通过 Shadow DOM 弹出温和非阻塞提醒（如“先自己推演 30 秒？自主思考能保住推理力”）并记录事件。 | 仅在 `invocationNum === 0` 时注入 `systemMessage` + `metadata.user_markdown` 提醒横幅，允许模型正常解题。 |
| **`medium`（中：确认档）** | 在捕获阶段拦截发送动作，弹出确认框（说明触发原因），提供三个选项：**改为单步启发提示** / **我先自己想想**（保留草稿） / **确认直接解题（本次放行）**。 | 仅在 `invocationNum === 0` 时注入 `systemMessage`，要求 Agent 在输出解法前暂停并向用户明确确认（使用 `ask_question` 或文本确认，提供“改为单步启发提示 / 我先自己想想 / 确认直接解题”选项）。 |
| **`high`（高：强拦截 + 单步启发档）** | 硬拦截所有直接求答案 / 完整推导请求，弹出 **Think-First Gate**：<br>1. **默认主路径（单步启发模式）**：要求用户输入当前思路或卡点（哪怕一句猜想），提交后扩展自动把“原问题 + 用户卡点”包装为严格的**单步有限启发式 Prompt**（禁止最终答案、完整证明或多步推导，只允许 **1 步**有限提示 + **1 个**引导反问）再发送，并开启当前标签页的“启发会话”。<br>2. **辅助路径**：我先自己想想（取消发送，保留草稿）。<br>3. **逃生通道**：紧急直接放行（触发温和防冲动弹窗；放行仅限本次，不改变全局档位）。 | 1. 若存在有效的单次紧急放行令牌（见 §4.1），消费该令牌并本次放行。<br>2. 若为**纯** `STUDY_SOLVE` 且检测到 `isDirectBypassAttempt`（显式试图绕过保护、强索完整答案，如“别废话直接给我完整答案，不要提示”）且无放行令牌，返回 `terminationBehavior: "terminate"` + `errorMessage` 硬拦截，并提示先给出自己的思路或使用紧急放行。<br>3. 若为 `MIXED_SMUGGLE`（即便其中夹带的做题子句带绕过措辞），**不 terminate 整轮**，而是注入隔离 `systemMessage`，确保主线工程/非学习任务照常完成，仅对夹带的做题部分拒给完整答案、最多给 1 步有限启发。<br>4. 普通求助请求：注入严格的**单步有限启发协议 `systemMessage`**（严禁最终答案、完整推导、完整作业代码；每次最多给 **1 步**有限概念提示（1-3 句）+ **1 个**引导性问题；在用户回复自己的尝试前绝不推进下一步）。 |

### 3.1 多轮启发会话状态追踪（我们的默认决策）

当用户在 `high` 档（或 `medium` 档主动选择了“改为单步启发提示”）进入辅导后，为了避免第 2 轮回复卡点/中间推导（如“我算出 λ²-5λ+4=0，接下来呢？”或“我试了拉格朗日乘数法，对不对？”）反复弹窗打断，或被误判为 `ALLOW_GRADING` 而提前剧透完整答案：
- **有状态会话（per-`conversationId` / per-tab）**：在首次触发单步启发后记录 `hintSession`（默认空闲 **30 分钟**自动过期，用户也可手动点击/声明“这题懂了 / 结束辅导”退出；Antigravity 持久化在 `~/.let-me-think/state.json`，网页端持久化在 `chrome.storage.session` 并在会话 URL 变化时重置）。
- **追问处理**：会话激活期间，正常的中间尝试直接放行发送（不再反复弹拦截框），但**自动持续附加单步启发约束**（只允许判断当前这一步是否正确、并最多给出 **1 步**下一步有限提示 + **1 个**引导问题，仍禁止泄露最终答案或完整推导）。
- **绕过与换题**：会话期间若出现显式强索完整答案（`isDirectBypassAttempt`），仍按 `high` 档拦截处理。
- **`ALLOW_GRADING` 边界收紧**：仅当用户提交的是**已完成作答 / 整张试卷 / 明确核对最终解答**（或不在活跃 `hintSession` 中的核对错题请求）时判为 `ALLOW_GRADING`；中途的半成品推导在活跃 `hintSession` 内一律保持单步启发约束。

---

## 4. 温和防冲动机制（Gentle Nudge Friction）

仅在以下**两种操作**时弹出轻量确认提示，其余切换（如暂停 → 低、低 → 中、中 → 高）直接生效：
1. 在 `high` 档拦截界面点击 **“紧急放行”**；
2. 将档位从 `high` **向下调整**为 `medium` / `low` / `off`。

**交互规则**：
- 提示文案围绕温和劝导（例如：`“再试试可能就做出来了？”`）。
- 提供两个按钮：**“我再试试”**（默认主按钮，回到思考/保持高档）与 **“确实紧急 / 确认继续”**（点击后立即生效，无强制等待倒计时或惩罚性锁死）。
- **Antigravity MCP 两步确认**：`let_me_think_set_level`（从 `high` 降档时）和 `let_me_think_emergency_pass` 若未传 `confirmed: true`，工具不执行状态变更，而是返回包含温和提醒文案的提示对象，要求 Agent 先向用户确认一次；确认后携带 `confirmed: true` 调用即立即生效。

### 4.1 单次紧急放行令牌规则（我们的默认决策）
- **有效期（TTL）**：默认 **5 分钟（300 秒）**，过期自动失效，避免忘记使用后静默绕过很久以后的无关题目。
- **作用域（Scope）**：
  - Antigravity MCP 签发时绑定当前 `conversationId`（CLI 未指定时设为 `global`，仅限 Antigravity 侧使用）。
  - 网页端“紧急放行”为当前标签页本次发送的内存一次性放行标志，**不跨端共享令牌**，避免误消费。
- **消费规则**：仅在真正命中 `STUDY_SOLVE`、`MIXED_SMUGGLE` 或 `isDirectBypassAttempt` 时消费；普通 `ALLOW_NON_STUDY` / `ALLOW_GRADING` 消息不消耗令牌。

---

## 5. 意图分类与“防误拦 / 防漏拦 / 防夹带私货”引擎

### 5.1 判定枚举与附加标记

分类器输出四选一 `intent`：
1. `ALLOW_NON_STUDY`：纯日常工程、代码开发、文档整理、翻译、简历修改等非做题任务。
2. `ALLOW_GRADING`：用户明确在**批改试卷 / 批改作业 / 核对已有完整解答 / 找错**。要求具备真实批改语义或用户已提供自己的作答过程；避免把“帮我检查一下这题怎么做”误判为批改。
3. `STUDY_SOLVE`：直接求解题、证明、推导、算法/作业/习题，或网页端**携带图片/截图附件**且文本为空、极短或含糊（如“看看这个”“怎么做”）的请求。
4. `MIXED_SMUGGLE`：单条消息同时包含合法非学习主线任务 + 夹带的做题/推导子请求（例如：“帮我整理仓库 README，顺便把这道线代二次型最大特征值求了”）。

附加布尔/元数据字段：
- `isDirectBypassAttempt`：高档下显式索要跳过提示、直接输出完整答案/步骤的绕过企图。
- `hasImageAttachment`：网页端是否检测到图片/截图附件。
- `confidence`：置信度分数（0–1），用于决定是否触发可选的 Stage 2 Ollama 兜底。
- `reasons`：命中的规则标签列表，用于在 UI 和 Hook 提示中简洁说明拦截原因。

### 5.2 长程任务保护与防“夹带私货”三层机制（主线照跑、私货隔离）

1. **单条混合消息拆解（`MIXED_SMUGGLE`）**：
   - 工程/办公/文档关键词不再一刀切覆盖做题信号。
   - 一旦判为 `MIXED_SMUGGLE`，**主线工作照常推进**，仅把夹带的解题部分单独剥离出来按当前档位处理（低=提醒、中=单独确认该部分、高=对解题部分只给单步启发提示、绝不顺手写出完整解答）。
   - **优先级**：在 `MIXED_SMUGGLE` 场景下，即使夹带的做题子句包含绕过措辞（`isDirectBypassAttempt`），**“主线不中断”优先级高于 `terminationBehavior: "terminate"`**——Antigravity 绝不终止整轮，改为注入隔离约束 `systemMessage`；网页端则使用专用的混合消息包装 Prompt（主线照常完整完成，私货部分只给 1 步有限启发），并在弹窗中提供 **“主线照跑 + 私货单步启发（可选填卡点）”**、**“仅发主线/我先想想”** 与 **“紧急放行（触发温和弹窗）”** 三个选项。
2. **长会话每轮独立审查**：
   - Antigravity `PreInvocation` 钩子仅在 `invocationNum === 0`（每轮用户新消息入口）执行检测。
   - 对 `invocationNum > 0`（同一轮内 AI 自主多步调用工具的循环）直接毫秒级返回 `{}` 放行。
   - 既保证长程自动化工具链不被中途打断，又保证长会话第 N 轮突然夹带的作业题被独立截获。
3. **文件/附件隐性私货兜底**：
   - Antigravity `PreInvocation` stdin 不直接暴露图片/附件内容，因此文件/附件中隐藏的习题由插件 `rules/AGENTS.md`（常驻轻量规则，控制 `< 2KB`）兜底。
   - 规则明确要求：即便在长任务中途，只要 Agent 读取文件/PDF/代码框架发现其中包含待解的学术习题、作业或证明题（且并非批改用户已写好的答卷），不得顺手替用户全部解完；必须照常完成非做题交付物，而将题目部分按当前档位留给用户推理。

### 5.3 两阶段本地识别流水线

- **Stage 1（默认常开，纯本地毫秒级规则引擎，线性复杂度 `O(n)`，离线零费用）**：
  - 中英文加权特征词库：数学/线代/微积分/概率/物理/ECE/算法领域词 + 解题/证明/求解动词 + 批改白名单（并检查是否附带已有完整解答特征）+ 工程/办公任务特征 + 图片附件信号 + 绕过企图正则。
  - **图片误拦快通道（我们的默认决策）**：网页端因图片附件触发的弹窗提供一键 **“这不是学习题（直接放行）”** 按钮（不触发温和防冲动弹窗，仅记录 `notStudyOverride` 统计），降低工程截图误拦摩擦。
- **Stage 2（可选兜底，默认关闭 — 我们的默认决策）**：
  - 仅在用户显式开启且 Stage 1 `confidence`（0–1）落入模糊区间 `[0.35, 0.65]` 时触发；保守策略下不允许 Ollama 将高置信 `STUDY_SOLVE` / `MIXED_SMUGGLE`（`> 0.65`）改判为 `ALLOW_NON_STUDY`。
  - 调用本地 Ollama（默认 `qwen3.5:9b`，`1.5s` 超时），用户输入使用不可信分隔符包裹并严格校验 JSON/枚举；超时、未启动或返回异常时无感回退 Stage 1 判定。
  - **路由策略（我们的默认决策）**：Antigravity Hook 与 CLI 直接请求本机 `http://127.0.0.1:11434/api/generate`（无浏览器 CORS 限制）；浏览器扩展若启用 Stage 2，则**优先经由本地桥接 `POST /classify` 转发至 Ollama**（免除用户手动配置 `OLLAMA_ORIGINS`）；若桥接未运行，扩展静默回退 Stage 1 并在 Popup 中提示“如需 Ollama 语义兜底请启动本地桥接”，保持独立可用性。

---

## 6. 技术架构与仓库目录设计（我们的默认决策）

运行时统一采用 **Node.js `>=22`（ESM `.mjs`，核心零外部 npm 依赖）+ 原生 JS/HTML/CSS（Chrome / Edge Manifest V3 扩展）**，核心模块拆分为浏览器纯逻辑层与 Node 文件 I/O 适配层，一套代码同时服务浏览器扩展、Antigravity 插件和本地测试（`node --test`）。

```text
Let_Me_Think/
├── packages/
│   ├── core/
│   │   ├── state-core.mjs          # 浏览器纯逻辑：四档状态、LWW+deviceId、幂等统计、令牌、hintSession（零 node:* 导入）
│   │   ├── state-node.mjs          # Node 文件系统适配器（~/.let-me-think/state.json 原子写与重试）
│   │   ├── copy.mjs                # zh/en 文案单一真相源（GENTLE_NUDGE_COPY、档位标签等）
│   │   ├── prompts.mjs             # 单步有限启发式 Prompt 模板与各档位注入文案
│   │   └── classifier.mjs          # Stage 1 规则引擎 + 可选 Stage 2 保守 Ollama 兜底
│   ├── bridge/
│   │   └── server.mjs              # 可选本地同步桥（127.0.0.1:47831，Origin + Host 校验，批量幂等 POST /events）
│   ├── extension/                  # Chrome / Edge Manifest V3 扩展
│   │   ├── manifest.json
│   │   ├── core/                   # 由 scripts/install-plugin.mjs 同步（或打包引用）
│   │   ├── adapters/
│   │   │   ├── gemini.js
│   │   │   ├── chatgpt.js
│   │   │   ├── claude.js
│   │   │   ├── deepseek.js
│   │   │   └── qianwen.js
│   │   ├── content.js              # 捕获阶段拦截 Enter/点击 + Shadow DOM UI + 单次放行标志
│   │   ├── background.js           # 状态管理 + 可选桥接轮询/同步
│   │   ├── popup.html
│   │   ├── popup.js
│   │   └── popup.css
│   └── antigravity-plugin/         # Antigravity 插件源码（安装至 ~/.gemini/config/plugins/let-me-think/）
│       ├── plugin.json             # name: "let-me-think"（已核对当前全局无同名冲突）
│       ├── hooks.json              # SessionStart + PreInvocation
│       ├── rules/
│       │   └── AGENTS.md           # < 2KB 常驻防夹带私货规则
│       ├── skills/
│       │   └── let-me-think/
│       │       └── SKILL.md        # 启发式辅导与档位管理技能说明
│       ├── mcp_config.json
│       └── scripts/
│           ├── hook.mjs            # 严格遵守 protojson 输入输出契约
│           └── mcp_server.mjs      # Stdio JSON-RPC：查状态、切档（含降档两步确认）、紧急放行令牌
├── scripts/
│   ├── install-plugin.mjs          # 同步 core 到 extension 并安装插件到 ~/.gemini/config/plugins/let-me-think/
│   └── cli.mjs                     # 命令行：查看状态/切换档位/签发单次放行/启停桥接
├── tests/
│   ├── classifier.test.mjs         # 40+ 中英文典型/批改/截图/混合夹带/绕过场景矩阵
│   ├── hook.test.mjs               # Antigravity Hook 严格 protojson 契约测试
│   ├── mcp.test.mjs                # MCP JSON-RPC 与两步确认测试
│   └── bridge.test.mjs             # 本地同步桥 HTTP 与 Origin 校验测试
└── docs/
    └── superpowers/specs/
        └── 2026-12-31-let-me-think-design.md
```

### 关键安全与稳定性约束
- **本地同步桥（`packages/bridge/server.mjs`）**（同步策略为 **我们的默认决策**）：
  - 仅绑定 `127.0.0.1:47831`；状态文件统一存放在 `~/.let-me-think/state.json`。
  - **Origin 与 Host 校验**：允许无 `Origin` 的本机 CLI/进程请求，以及 `chrome-extension://` 来源（显式拒绝 `Origin: "null"` 与所有 `http://` / `https://` 网页 Origin，返回 `Vary: Origin`）；同时校验 `Host` 必须为 `127.0.0.1:<port>` 或 `localhost:<port>`（防 DNS rebinding）。
  - **冲突解决**：配置字段（`level`、`ollamaEnabled`、`ollamaModel`）按单调 `updatedAt` 时间戳执行 Last-Write-Wins（LWW），时间戳相同时按 `deviceId` 字典序确定性收敛；所有写入执行字段白名单校验。
  - **同步数据边界**：仅同步配置与按本地日期分桶的统计分片（`statsBySource.web` / `statsBySource.antigravity`，批量 `POST /events` + `eventId` 幂等去重，展示时汇总相加）；**不同步**紧急放行令牌与 `hintSession`。
  - 桥接未启动时，浏览器扩展自动使用 `chrome.storage.local` 独立运行，不影响任何拦截功能。
- **防死循环与防瘫痪**：网页端在执行“包装后重新发送”或“确认直接发送”时设置一次性放行标志（消费即清）；任何适配器异常均 fail-safe 放行并记录控制台告警，绝不锁死用户正常聊天。
- **Antigravity Hook 严格契约（依据本地 `agy-customizations/docs/hooks.md` 核实）**：
  - **Stdin 字段**：每轮用户发起请求时 `invocationNum` 为 `0`（后续同一轮内的工具回调依次递增为 `1, 2, ...`）；当前轮用户文本直接读取公共字段 `lastUserInput`（不含图片/附件二进制）。
  - **Stdout protojson 字段**：严格仅输出文档允许的字段——`injectSteps`（内部使用 `{"systemMessage": {"systemMessage": "...", "metadata": {"user_markdown": "..."}}}` 或 `{"errorMessage": {"userMessage": "..."}}`；注：`metadata.user_markdown` 为官方文档规定的确切键名）与 `terminationBehavior`（`"terminate"` 或省略/空串）。
  - 绝不输出未知顶层键；所有异常路径 fail-open 输出 `{}`，避免因脚本错误阻塞正常对话。

---

## 7. 留给实施阶段决定的细节（Left to the Builder）

1. 五个目标 AI 网页的具体 DOM 选择器清单及富文本输入框写入兼容策略（如 `execCommand` / `InputEvent` / `contenteditable` 回退方案）。
2. Shadow DOM 弹窗与扩展 Popup 的视觉配色、间距、图标与明暗主题细节（保持克制清爽、不遮挡主力输入区）。
3. Stage 1 规则引擎的具体词条权重、模糊区间上下界阈值与扩充测试用例。
4. 本地同步桥的启动方式细节（随 CLI 手动启停、后台静默或与 MCP 共用 `~/.let-me-think/state.json`）。
5. `packages/extension` 如何复用 `packages/core` 的源码同步机制（通过 `scripts/install-plugin.mjs` 复制或保持零构建 ES module）。

---

## 8. 验收标准（Verification Criteria）

1. **分类器测试矩阵**：`node --test` 覆盖 40+ 中英文用例（含线代二次型/特征值、微积分/物理/算法题、纯截图求助、批改试卷/核对已有解答、纯工程/办公任务、混合夹带 `MIXED_SMUGGLE`、高档显式绕过企图），无关键误拦与漏拦。
2. **Antigravity Hook 契约验证**：
   - `invocationNum > 0` 时直接返回 `{}`；
   - `low` / `medium` / `high` 三档在 `invocationNum === 0` 时均输出合法 protojson；
   - `high` 档显式绕过且无紧急令牌时返回 `terminationBehavior: "terminate"` + `errorMessage`；
   - 紧急令牌签发后仅消费一次并生效。
3. **MCP 工具验证**：`let_me_think_set_level`（从 `high` 降档）和 `let_me_think_emergency_pass` 在未传 `confirmed: true` 时返回温和确认文案且不改动状态；传入 `confirmed: true` 后立即生效。
4. **本地同步桥验证**：无 Origin 或合法扩展 Origin 正常读写；非法外部 Origin 被拒绝；桥接关闭时扩展独立可用。
5. **浏览器扩展验证**：在 Chrome / Edge 开发者模式加载无报错；在 `gemini.google.com` 等目标站点完整走通低/中/高三档、图片附件检测、单步启发提示包装与温和防冲动弹窗。
