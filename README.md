# Let Me Think

> 100% 本地优先、零外部运行时依赖的“防夺取思考”守护系统——覆盖网页 AI（Chrome / Edge MV3 扩展）与 Antigravity 插件，在卡壳时保住你的独立推理能力，同时绝不误伤批改、日常工程与长程自动化任务。

[English](./README.en.md) | 中文

---

## 为什么需要 Let Me Think？

做线性代数题（例如：**二次型在标准球面经矩阵变换后求最大特征值**）、微积分证明、物理或算法题时，一卡壳就把题目丢给 AI，往往能很快拿到满分答案，但思考过程不知不觉退化为“记住套路”，独立推理能力反而变弱。

Let Me Think 的目标不是“粗暴禁用 AI”，而是在你想直接索要完整答案的那一刻，提供温和、可控的阻力与**单步有限启发**：

- 帮 AI 从“代写答案机器”变回“只点拨关键一步的助教”。
- 保留**一键批改放行**、**非学习工程任务照常运行**与**紧急单次放行**逃生通道，不靠惩罚性锁死让人抓狂。

---

## 四态三档守护与温和防冲动机制

| 档位 | 网页端行为（Chrome / Edge 扩展） | Antigravity 行为（`PreInvocation` Hook） |
| --- | --- | --- |
| `off`（暂停） | 全部放行，不提醒也不拦截。 | 直接返回 `{}` 放行。 |
| `low`（低 · 提醒） | 不阻断发送；右上角 Shadow DOM 弹出非阻塞提示（“先自己推演 30 秒？自主思考能保住推理力。”）。 | 仅在每轮用户输入入口（`invocationNum === 0`）注入温和提醒横幅，正常回答。 |
| `medium`（中 · 确认，**默认**） | 捕获阶段拦截发送并弹窗，提供三个选择：**改为单步启发提示** / **我先自己想想** / **确认直接解题（本次放行）**。 | 仅在 `invocationNum === 0` 注入确认指令，要求 Agent 先向用户确认再决定给提示还是直接解答。 |
| `high`（高 · 单步启发） | 拦截直接求答案与完整推导：引导先写下自己的思路或卡点（哪怕一句猜想），再包装为**严格单步启发 Prompt**（最多 1 步概念提示 + 1 个引导反问，严禁完整解答）发送；同时提供**紧急直接放行**。 | 注入严格单步启发协议 `systemMessage`；若遇纯解题请求且带有显式绕过企图（`isDirectBypassAttempt`）又无有效紧急令牌，返回 `terminationBehavior: "terminate"` 硬拦截。 |

### 温和防冲动弹窗（Gentle Nudge Friction）

只在**两种操作**时触发轻量二次确认（文案：`“再试试可能就做出来了？”`）：

1. 在 `high` 档界面点击 **“紧急直接放行”**；
2. 将档位从 `high` **向下调整**为 `medium` / `low` / `off`（通过网页弹窗、CLI 或 Antigravity MCP）。

提供 **“我再试试”** 与 **“确实紧急 / 确认继续”** 两个选项——**无惩罚性倒计时，无强锁死**。Antigravity MCP 工具（`let_me_think_set_level`、`let_me_think_emergency_pass`）同样遵守两步确认协议：首次未传 `confirmed: true` 时仅返回提醒，不修改状态。

---

## 覆盖范围

### 1. 浏览器与网页 AI / Web AI Agent（MV3 通用扩展）

无本地桥接进程时 **100% 独立运行**，内置 5 个精调适配器 + 通用启发式适配器（`adapters/generic.js`，兼具 DOM 漂移兜底），并支持在扩展弹窗中**按网站一键开关**或**一键启用任意未内置/自托管网站**（Open WebUI、LobeChat、Dify、公司内网 AI 等）：

| 类别 | 已覆盖平台 |
| --- | --- |
| **浏览器** | Chrome、Edge、Brave、Arc、Opera（Chromium MV3）；Firefox（MV3，`npm run build:firefox`） |
| **国际 AI Chat** | ChatGPT、Gemini、Claude、Grok（`grok.com` / `x.com/i/grok`）、Perplexity、Poe、Microsoft Copilot、Meta AI、Mistral Le Chat、NotebookLM、HuggingChat、OpenRouter Chat |
| **中文 AI Chat** | DeepSeek、通义千问（`qianwen.com` / `tongyi.com`）、Kimi、豆包、腾讯元宝、智谱清言、文心一言、秘塔、扣子 / Coze、海螺 |
| **Web AI Agent** | Manus、v0、Bolt、Lovable、Replit、Devin、Cursor Agents（`cursor.com/agents`） |
| **本地 / 自托管** | `localhost` / `127.0.0.1`（Open WebUI、LobeChat、Dify、本地演练场）及弹窗一键授权任意自定义站点 |

> 中文输入法安全：扩展在捕获阶段会检查 `isComposing === true` 或 `keyCode === 229`，拼音候选词按 `Enter` 上屏绝不误拦截。

### 2. 编程与桌面 AI Agent（多平台通用）

| 平台 | 集成方式 | 一键安装命令 |
| --- | --- | --- |
| **Claude Code** | `UserPromptSubmit` Hook + Skill + MCP | `npm run install:agent -- --target claude-code --dir <项目路径>` |
| **Cursor** | `beforeSubmitPrompt` Hook + `.cursor/rules/let-me-think.mdc` + `.cursor/mcp.json` | `npm run install:agent -- --target cursor --dir <项目路径>` |
| **Windsurf** | `.windsurfrules` + MCP | `npm run install:agent -- --target windsurf --dir <项目路径>` |
| **Codex / Copilot / OpenCode** | `AGENTS.md` + `.agents/skills/let-me-think/SKILL.md` | `npm run install:agent -- --target codex --dir <项目路径>` |
| **Antigravity** | `SessionStart` / `PreInvocation` Hook + Rules + Skill + MCP | `npm run install:local`（或 `--target antigravity`） |
| **通用 MCP**（Claude Desktop / Cline / Roo Code） | `.mcp.json` / `templates/agents/mcp-configs.json` | `npm run install:agent -- --target mcp --dir <项目路径>` |

> 支持 `--dry-run` 预览写入清单，也支持 `--target all` 一次性安装全部项目级配置。

### 2. Antigravity 插件（Hook + Rules + Skill + MCP）

源码位于 `packages/antigravity-plugin/`，通过统一安装器部署至 `~/.gemini/config/plugins/let-me-think/`：

- **Hooks** (`hooks.json` + `scripts/hook.mjs`)：`SessionStart` 与 `PreInvocation`。仅在 `invocationNum === 0`（每轮新用户输入）审查，长程任务同一轮内的工具回调（`invocationNum > 0`）直接毫秒级放行 `{}`。异常时 fail-open 返回 `{}`。
- **Rules** (`rules/AGENTS.md`，`< 2KB` 轻量常驻)：当 Agent 在工程/长程任务中途读取文件、PDF、笔记本或代码骨架发现未解习题时，兜底隔离习题并守住单步启发约束。
- **Skill** (`skills/let-me-think/SKILL.md`)：单步有限启发辅导与档位管理工作流。
- **MCP Server** (`scripts/mcp_server.mjs`)：Stdio JSON-RPC 提供 `let_me_think_status`、`let_me_think_set_level`、`let_me_think_emergency_pass`、`let_me_think_stats`。

---

## 核心防误拦 / 防漏拦 / 防夹带设计

- **混合任务防夹带私货（`MIXED_SMUGGLE`）**：例如“帮我整理仓库 README，顺便把这道线代二次型最大特征值求了”。系统始终把**“主线工作不中断”置于最高优先级**——即使夹带子句包含绕过措辞，Antigravity 也**绝不** `terminate` 整轮，而是注入隔离 `systemMessage` 让主线工程任务照常完成，仅对夹带的习题部分限制为单步启发；网页端也提供专用的混合隔离弹窗与 Prompt 包装。
- **多轮启发会话（`hintSession`）**：在 `high` 档（或 `medium` 档主动切入单步启发）开启辅导后，系统按会话记录 `hintSession`（默认空闲 **30 分钟**自动过期；Antigravity 存在 `~/.let-me-think/state.json`，网页端存在 `chrome.storage.session` 且切换对话 URL 自动重置）。会话期间追问中间步骤（如“我算出特征方程到这一步对吗？”）不会反复弹窗打断，同时自动持续附带单步启发约束，防止中途剧透；仅当用户明确提交**完整解答 / 整份试卷**核对时才判为 `ALLOW_GRADING` 放行。
- **图片附件检测 + 一键误拦放行**：网页端检测到截图/图片附件且配文极短或含糊（如“看看这个”“怎么做”）时触发保护；弹窗直接提供一键 **“这不是学习题（直接放行）”** 按钮（不触发防冲动二次弹窗，仅记录本地 `notStudyOverride` 统计），大幅降低报错截图等场景的摩擦。
- **单次紧急放行令牌**：Antigravity 侧令牌保存在 `~/.let-me-think/state.json`（TTL **300 秒**，绑定 `conversationId` 或 `global`，仅在命中 `STUDY_SOLVE` / `MIXED_SMUGGLE` / 绕过企图时消费，普通工程对话不消耗）；网页端紧急放行严格限制为当前标签页本次内存一次性标志，不跨端混用。

---

## 快速开始

### 环境要求

- **Node.js `>= 22`**（仓库根目录 `.nvmrc` 固定为 `22`）
- **零外部 npm 运行时依赖**（无需 `npm install` 任何第三方包）

### 1. 安装 Antigravity 插件

```bash
# 同步浏览器纯核心模块并安装插件到 ~/.gemini/config/plugins/let-me-think/
npm run install:local
```

常用参数：

```bash
# 仅同步扩展核心与 classic bundle（packages/extension/core/*.mjs、dist/core-global.js、decision-global.js）
npm run sync

# 预览将写入的文件而不改动磁盘
node scripts/install-plugin.mjs --dry-run

# 安装到自定义目录或卸载
node scripts/install-plugin.mjs --target <custom-dir>
node scripts/install-plugin.mjs --uninstall
```

### 2. 加载 Chrome / Edge 浏览器扩展

1. 打开 `chrome://extensions`（Chrome）或 `edge://extensions`（Edge）。
2. 开启右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择 `<repo>/packages/extension`。
4. 扩展内置完整规则分类器与提示模板，**不启动本地桥接也可立即使用**。

### 3. 本地演练场调试（`tests/playground.html`）

扩展已包含 `http://localhost/*` 与 `http://127.0.0.1/*` 匹配规则。可在仓库根目录用任意静态服务器启动预览（例如 `npx serve` 或 Python `http.server`），在浏览器打开 `http://127.0.0.1:<port>/tests/playground.html` 即可离线体验三档拦截、图片附件误拦放行、IME 输入法安全与单步启发包装。

### 4. CLI 与可选本地同步桥

```bash
# 查看当前档位与本地汇总统计
npm run cli -- status
npm run cli -- stats

# 切换档位（从 high 降档需加 --confirm，否则显示温和提醒）
npm run cli -- set high
npm run cli -- set medium --confirm

# 签发 300 秒单次紧急放行令牌（需 --confirm）
npm run cli -- pass --confirm

# 可选：启动本地同步桥（仅监听 127.0.0.1:47831）
npm run bridge
```

> 本地同步桥仅校验 `Host`（防 DNS rebinding）与 `Origin`（拒绝 `Origin: "null"` 与所有 `http://` / `https://` 网页来源），并仅同步配置（LWW + `deviceId`）与按本地日期分桶的事件统计（`POST /events` 幂等去重）。

### 5. 运行测试与 `$0` 本地 Ollama 红队评测

```bash
# 运行完整自动化测试套件（核心状态、分类器、Hook、MCP、Bridge、扩展逻辑、安装器、红队、仓库卫生）
npm test

# 运行离线对抗红队语料评测（36+ 场景，零外部网络）
npm run redteam:offline

# 可选：连接本机 Ollama（默认 http://127.0.0.1:11434，模型 qwen3.5:9b）进行零费用自动生成红队测试
npm run redteam:ollama
```

---

## 已知限制（Known Limitations）

- **手机端独立 App 暂不支持**：iOS / Android 平台上的独立 AI App 受系统沙盒限制，v1 仅支持桌面端 Chrome / Edge 扩展与 Antigravity。
- **网页端 DOM 选择器依赖站点前端**：若目标网页 AI 更新界面结构导致选择器失效，扩展会安全降级放行（不会卡死发送按钮），需要更新 `packages/extension/adapters/` 下对应适配器。
- **Hook 文本边界**：Antigravity `PreInvocation` Hook 仅读取 `lastUserInput` 纯文本，不直接解析图片二进制；文件/PDF/代码骨架中的隐性习题由常驻 `rules/AGENTS.md` 约束保障。
- **本地规则引擎边界**：默认 Stage 1 为纯本地线性复杂度（`O(n)`）规则引擎，极少数高度含糊的表述可选择性启用 Stage 2 本地 Ollama（仅在置信度 `[0.35, 0.65]` 区间介入，且不允许把高置信度做题请求降级放行）。

---

## 隐私声明（100% 本地优先）

- **零云端遥测（Zero Cloud Telemetry）**：本仓库不包含任何分析埋点、上报接口或远程配置请求。
- **全部数据留在本机**：配置与统计保存在 `~/.let-me-think/state.json` 与浏览器本地 `chrome.storage`；Stage 2 可选 Ollama 兜底仅请求本机回环地址 `http://127.0.0.1:11434`。

---

## 开源许可

[MIT License](./LICENSE) · Copyright (c) 2026 Let Me Think Contributors
