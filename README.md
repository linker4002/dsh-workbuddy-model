# dsh-workbuddy-model

把 **WorkBuddy 账户中的模型**接入 DeepSeek Harness（`dsh`），在 DSH 自己的会话窗口里流式对话，并跑完整的 Agent 工具循环（读文件、执行命令、编辑代码、搜索等）。

> **非官方项目**：本插件由社区维护，与 WorkBuddy、DeepSeek 官方无关。它通过 WorkBuddy 客户端使用的接口访问**你自己的账户**，每次调用消耗**你自己账户**的积分。上游接口可能随时调整，使用前请确认符合相关服务条款并自行评估账号风险；追求稳定性请优先使用官方客户端。详见 [安全与隐私](#安全与隐私)。

---

## 特性

- **流式对话**：逐字输出，支持多轮上下文与思考模型。
- **Agent 工具循环**：使用 DSH 自带的工具，工具调用、参数、结果和最终回答都显示在 DSH 会话窗口里。
- **图片输入**：按模型能力放行，DSH 附件自动转成标准 `image_url` data URL。
- **上下文自动压缩**：长会话按体积折叠旧工具输出、生成摘要，网关超长时自动压缩重试。
- **模型清单自动同步**：启动或打开模型菜单时拉取官方清单，新模型无需升级插件即可出现。
- **积分倍率显示**：每个模型旁显示当前 `x` 倍率（含限时免费活动），一眼看清消耗速度。
- **不可用模型灰显不可选**：当前账号无权限的模型（如 Pro Only）仍列出但整行变暗、带灰色标签（如 `Pro Only · x4.34`），并且不可选择——鼠标点击、键盘导航、搜索回车均被拦截；发送层同样拒绝并提示升级，不会产生调用。
- **国内版 + 国际版双账号**：两个账号作为独立厂商并排显示（`WorkBuddy` | `WorkBuddy AI`），模型在各自列内纵向排列；选中即走对应账号与网关，互不串号。
- **凭证本地保管**：明文凭证只以 `0600` 权限存于本机，不上传、不遥测、不写进分发包。

## 工作原理

```
DSH 会话窗口
   │  选中模型 → 发送消息
   ▼
llm-workbuddy-model（本插件，LlmAdapter）
   │  DSH messages / ToolSchema[] → OpenAI messages / tools
   ▼
POST {baseUrl}/v2/chat/completions   (stream: true)
   │  Authorization: Bearer <账户 token>
   │  SSE：delta.content / delta.tool_calls / usage
   ▼
text-delta / tool-call-delta → block-end 回写 DSH
   │  finish: { kind: 'tool-calls' }
   ▼
DSH 执行工具 → 结果作为 role:'tool' 再次调用 → 最终回答
```

`/v2/chat/completions` 是无状态接口，每轮都要发送完整消息列表；因此上下文压缩由插件在本地完成（见下文）。凭证从本机 vault 读取，token 临近过期时自动续期并写回同一文件。

## 前置条件

| 项目 | 要求 |
| --- | --- |
| DeepSeek Harness | `>= 0.1.7-rc.1`，`< 0.5.0-0`（宿主会逐条校验 `dsh-*` peer 范围，写死单一版本可能被静默跳过） |
| WorkBuddy | 一个可正常使用的账户 |
| 系统 | macOS / Windows / Linux；Node 由 DSH 自带，无需另装 |
| 网络 | 能访问网关地址（默认 `https://www.workbuddy.cn`） |

## 安装

```sh
# 方式 A：从本仓库安装
dsh plugin --profile desktop add github:linker4002/dsh-workbuddy-model

# 方式 B：从源码目录安装（必须用绝对路径）
dsh plugin --profile desktop add /absolute/path/to/dsh-workbuddy-model

# 方式 C：从分发包安装
dsh plugin --profile desktop add ./dsh-workbuddy-model-0.1.2.tgz
```

`desktop` 换成你实际使用的 profile。`dsh` 不在 `PATH` 时，macOS 可用完整路径 `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`。

**安装或升级后必须完全退出并重启 DSH**（插件在启动时加载）。重启后模型菜单会出现 `WorkBuddy` 分组。

完整的安装、凭证准备与排障步骤见 [INSTALL.md](./INSTALL.md)。

## 准备凭证（三选一）

插件读取 `$DSH_HOME/workbuddy-vault/<region>/*.json`（默认 `~/.dsh/workbuddy-vault/cn/`）：

1. `node scripts/login.mjs` —— 浏览器登录一次，自动写出凭证。**推荐，不依赖其他插件**。
2. 已安装并登录 [dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy) —— 它写出的 vault 与本插件逐字段兼容，无需额外操作。
3. `node scripts/import-vault.mjs <文件>` —— 导入已有的明文凭证文件。

> 桌面端较新版本的登录态文件中 token 为 `$wbEncrypted` 加密字段，本插件不实现解密；遇到它请用第 1 或第 2 种方式。

**凭证文件等同于账户登录态，请勿分享、打包或提交到仓库。**

### 国内版 + 国际版双账号

插件会读取 `workbuddy-vault/` 下所有区域的账号，在 DSH 模型菜单里作为两个独立厂商并排展示：左列 `WorkBuddy`（国内版），右列 `WorkBuddy AI`（国际版）；厂商标题横向排列，模型 id 在各自列内纵向排列并独立滚动（仅布局，不影响原生模型菜单的行为）：

| 区域 | 凭证目录 | 网关 | 菜单厂商 | 模型 id |
| --- | --- | --- | --- | --- |
| 国内版（CN） | `workbuddy-vault/cn/` | `www.workbuddy.cn` | `WorkBuddy` | 原始 id，如 `hy4std` |
| 国际版（WorkBuddy AI） | `workbuddy-vault/intl/` | `www.workbuddy.ai` | `WorkBuddy AI` | 原始 id，如 `gpt-6-astra` |

两边都有的模型由厂商区分，选中即走对应账号和网关；旧版 `@intl` 后缀的会话选择仍然兼容。登录国际版：

```bash
node scripts/login.mjs --base https://www.workbuddy.ai --region intl --platform workbuddy-ai
```

登录完成后重启 DSH，模型菜单会显示 `WorkBuddy AI` 列。

## 配置

所有配置均为可选环境变量，需在启动 DSH 之前设置。

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `WORKBUDDY_DSH_VAULT` | 直接指定一个凭证 JSON 文件 | 自动选取最近续期的 vault |
| `WORKBUDDY_DSH_VAULT_DIR` | 凭证库根目录 | `$DSH_HOME/workbuddy-vault` |
| `DSH_HOME` | DSH 配置根目录 | `~/.dsh` |
| `WORKBUDDY_DSH_BASE_URL` | 网关地址 | `https://www.workbuddy.cn` |
| `WORKBUDDY_DSH_STATIC_MODELS` | `1` = 只用内置模型快照，不联网同步 | 自动同步（30 分钟缓存） |
| `WORKBUDDY_DSH_CONTEXT_WINDOW` | 向 DSH 声明的上下文窗口（token） | `983040`（960K） |
| `WORKBUDDY_DSH_MAX_PROMPT_BYTES` | 上下文压缩字节预算，`0` 关闭本地压缩 | `2097152`（2 MiB） |
| `WORKBUDDY_DSH_NO_SUMMARY` | `1` = 关闭语义摘要，仅用规则摘要 | 启用语义摘要（免费模型） |
| `WORKBUDDY_DSH_SUMMARY_MODEL` | 语义摘要使用的模型 | `hy4.1-flash` |
| `WORKBUDDY_DSH_CHAT_CONTEXT` | 自定义软提示，拼在本轮提问前 | 空（不注入任何提示词） |
| `WORKBUDDY_DSH_KEEP_SYSTEM` | `1` = 把 DSH 完整 system 提示词并入 user 消息 | 关闭（可能被网关拒绝） |
| `WORKBUDDY_DSH_TOOL_CHOICE` | 覆盖 `tool_choice`（`auto` / `required` / `none`） | `auto` |
| `WORKBUDDY_DSH_IMAGE_MODELS` | 强制开启图片的模型 id，逗号分隔或 `*` | 按官方能力判定 |
| `WORKBUDDY_DSH_NO_IMAGE_MODELS` | 强制关闭图片的模型 id（优先级更高） | 无 |
| `WORKBUDDY_DSH_MAX_IMAGE_BYTES` | 单张图片原始字节上限 | `4194304`（4 MiB） |
| `WORKBUDDY_DSH_NO_DEVICE_HEADERS` | `1` = 关闭设备标识头 | 有本地盐文件时启用 |
| `WORKBUDDY_DSH_CHECK_IMAGE_CALL` | `1` = 自检时额外做一次真实图片识别（消耗少量积分） | 关闭 |

默认请求**不注入任何提示词**，用户的输入原样转发，保持请求结构最小、与原生客户端一致。

## 模型

**菜单与倍率完全跟随官方客户端**：启动或打开模型菜单时拉取官方清单，以 `data.agents[name='cli'].models` 白名单作为**唯一菜单来源**，按官方顺序显示；倍率取 `data.models[].credits` 并叠加当前生效的 `modelPromotions`（限时免费/折扣），按 `modelTiers` 标注不可用模型（灰显不可选，仍显示倍率）。30 分钟缓存，失败静默回退内置快照。官方下架的模型会同步从菜单移除，不再出现「菜单里没有、倍率为 0」的残留项；已下线 id 仍留在内部索引供旧会话解析。生图 / 视频 / 内部兜底模型不会进入菜单。设 `WORKBUDDY_DSH_STATIC_MODELS=1` 可完全关闭联网同步。

内置快照（21 个模型，对应国内版官方 `cli` 白名单）：

| 模型 ID | 显示名 | 积分倍率 |
| --- | --- | --- |
| `auto` | Auto | 浮动 |
| `hy4std` | Hy4 | x0.29 |
| `hy4.1-flash` / `hy4.1-flash-paid` | Hy4.1 flash（限时免费 / 付费） | x0.00 / x0.03 |
| `minimax-m4` / `minimax-m4-highspeed` / `minimax-m3.1-flash` | MiniMax 系列 | x0.35 / x0.70 / x0.08 |
| `qwen4-max` | Qwen4-Max | x0.53 |
| `deepseek-v4.1-flash` / `deepseek-v4-pro` | DeepSeek 系列 | x0.11 / x0.51 |
| `kimi-k3.2-flash` / `kimi-k3.1-pro` / `kimi-k3-1` / `kimi-k2.8-preview` | Kimi 系列 | x0.10 / x0.97 / x1.62 / x0.77 |
| `glm-5.4` / `glm-5.3` / `glm-5.3-flash` / `glm-5.2` | GLM 系列 | x0.69 / x0.69 / x0.08 / x0.79 |
| `space-bunny` / `step-5` / `mimo-v2.6-pro` | 其他 | x0.08 / x0.33 / x0.13 |

图片能力直接采用官方清单的 `supportsImages` / `disabledMultimodal` 字段，新增模型无需手工维护能力表；需要人工覆盖时用上面两个图片开关。

## 工具调用（Agent 模式）

**接入的是 DSH 自带的工具**（`read` / `write` / `edit` / `bash` / `glob` / `grep` / `web_search` / `web_fetch` 等，数量随 DSH 配置变化）。模型决定调哪个工具、传什么参数，**工具由 DSH 执行**，结果回填后模型继续回答。

| 项 | 说明 |
| --- | --- |
| `X-Agent-Intent` | 有 `tools` 时用 `agent`；纯对话用 `craft` |
| 工具定义 | DSH `ToolSchema {name, description, parameters}` → OpenAI `{type:'function', function:{...}}` |
| `tool_choice` | 网关只接受字符串 `auto` / `required` / `none`（对象形式返回 `code 11101`） |
| 工具历史 | assistant 的 `tool_calls` 消息 `content` 必须是 **`''` 空字符串**，用 `null` 会破坏循环闭合 |
| 工具结果 | DSH `role:'tool'` → OpenAI `{role:'tool', tool_call_id, content}` |

> 边界：这里接入的是 DSH 的工具，不是 WorkBuddy 桌面端的 MCP 连接器、专家或技能库。

## 上下文自动压缩

`/v2/chat/completions` 无状态，网关不记录也不压缩历史；桥接层必须自己补上这一步。

| 层级 | 触发条件 | 做法 | 代价 |
| --- | --- | --- | --- |
| A · 工具输出折叠 | 任一旧工具结果过大 | 最近 8 条保留完整，更早的折成「头部 + 省略标记 + 尾部」；相同内容去重。**不删除任何消息**，`tool_call_id` 全部保留 | 零请求 |
| B · 历史摘要 | 折叠后仍超字节预算 | 从最旧开始丢弃完整的「assistant 工具调用 + 工具结果」组（保证配对），再用免费模型压成 ≤400 字中文摘要插到历史最前；失败则退回规则摘要 | 1 次免费模型调用 |
| C · 超长重试 | 网关返回 `code 11115` | 预算减半再压一次并重发一次。该错误在 prefill 前拒绝、不计费 | 1 次额外请求 |

`resolveModel()` 向 DSH 声明 960K 上下文窗口，用于 DSH 的上下文占用显示。压缩只在超预算时介入，普通短对话完全不触发。

## 兼容性说明

| 场景 | 处理方式 |
| --- | --- |
| `system` 角色 | 网关会拒绝部分 agent 风格的 system 提示词（HTTP 400 `code 11128`），同样的文本放进 `user` 消息则正常。因此 `toChatMessages()` 不产生 `system` 角色，默认也不注入替代文本 |
| 上下文超长 | `code 11115`（约 10 万 token 上限）自动压缩并重试一次 |
| 图片格式 | 仅 `image_url: { url: 'data:image/...;base64,...' }` 可用；字符串与 camelCase 变体会被拒绝 |
| 思考模型 | `reasoning_content` 只用于内部判断，不写回 DSH，避免刷屏；若某轮既无正文又无工具调用，会给一条提示文字 |
| 重试策略 | `maxRetries: 0`，失败不自动重试，避免重复计费 |

## 自检

```sh
node scripts/check.mjs                 # 用免费模型验证链路
node scripts/check.mjs deep-model      # 验证付费模型
```

自检包含离线断言（模型表、system 角色转换、零注入、压缩配对、图片转换）和可选的真实调用（对话、工具调用、结果回填、超长重试）。真实调用会消耗账户积分，且受上游限流影响；离线断言不联网、不计费。

## 打包与分发

```sh
npm pack --dry-run   # 确认文件清单
npm pack             # 生成 dsh-workbuddy-model-<version>.tgz
```

`package.json` 的 `files` 必须包含 `messages.js`（早期版本曾漏掉，导致安装后 `MODULE_NOT_FOUND`）。打包前确认目录里没有任何凭证 JSON —— `.gitignore` 已排除 vault 与设备盐文件。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 模型菜单里没有 WorkBuddy | 重启 DSH；`dsh plugin --profile desktop why dsh-workbuddy-model` 确认已安装；`dsh --profile <p> --dump-config` 看是否有 `llm-workbuddy-model` 节点（peer 范围不满足会被静默跳过） |
| 上游上新/下架模型，插件里没同步 | 重启 DSH 触发同步；日志应出现 `[workbuddy] ... 模型清单已按官方菜单同步：...`。同步失败会自动回退内置快照 |
| 「找不到凭证库」/「没有可用的会话」 | 运行 `node scripts/login.mjs` 或 `import-vault.mjs` |
| `code 11128` / 「请求被拦截」 | 插件版本过旧仍在发送 `system` 角色，升级并重启 DSH |
| `code 11115` / 内容过长 | 插件会自动再压一次重试；仍失败说明历史确实过长，请新开会话 |
| 模型不调用工具 | 确认该会话工具已启用；可临时设 `WORKBUDDY_DSH_TOOL_CHOICE=required` 验证 |
| 工具执行后反复再调同一工具 | assistant `tool_calls` 历史的 `content` 应为 `''`，升级插件即可 |
| 「登录态已失效」 | 运行 `node scripts/login.mjs` 重新登录 |
| 积分不足 / 限流 | 换 `hy4.1-flash` 限时免费模型，或在账户页确认余额 |
| `MODULE_NOT_FOUND: messages.js` | 装到了缺文件的旧包，重新 `npm pack` 后安装 |
| 回复空白 | 思考模型把 token 用在了推理上，重试或换非思考模型 |

## 卸载

```sh
dsh plugin --profile desktop remove dsh-workbuddy-model
```

重启 DSH 生效。凭证不会被自动删除，如需彻底清理请手动移除 `$DSH_HOME/workbuddy-vault/`。

## 安全与隐私

- 凭证只在本机以 `0600` 权限保存；插件不上传凭证、不做遥测、不写入日志。
- 每次调用消耗**你自己账户**的积分，按上游倍率计费；`maxRetries: 0` 避免失败重试重复扣费。
- 本插件依赖上游客户端接口，接口变更可能导致功能失效；请自行评估是否符合服务条款及账号风险。
- 发现安全问题请通过 [GitHub Security Advisories](https://github.com/linker4002/dsh-workbuddy-model/security/advisories/new) 私下报告，详见 [SECURITY.md](./SECURITY.md)。

## 致谢

凭证约定参考了社区项目 [dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)，因此两者产出的 vault 可以互通。本插件是独立的轻量实现，未包含该项目的代码。

## 许可证

[MIT](./LICENSE) © 2026 linker4002
