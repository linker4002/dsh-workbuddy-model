# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/)。

## 0.3.6 (2026-12-29)

- **同显示名模型去重**：官方 `cli` 白名单会同时包含免费与付费/区域路由（如 `hy4.1-flash` x0.00 与 `hy4.1-flash-paid` x0.03，均名为 `Hy4.1 flash`；国际版 `deepseek-v4.1-flash` 与 `deepseek-v4.1-flash-sg` 同理）。菜单按显示名只保留一项，优先生效促销/免费路由；其他路由 ID 仍可解析，不影响旧会话。
- 自检新增用例 0d 覆盖重名去重与付费路由兼容。

## 0.3.5 (2026-12-28)

- 修复 0.3.4 引入的 `regionForProvider is not defined`：补回 `index.js` 中遗漏的导入，解决 WorkBuddy / WorkBuddy AI 两个 provider 加载失败。

## 0.3.4 (2026-12-28)

- **模型菜单与消费倍率完全同步官方**：同步时以官方 `data.agents[name='cli'].models` 白名单作为唯一菜单来源，按官方顺序替换区域目录，不再把内置快照里的旧模型合并保留；官方下架的模型（如 `hy4flash` / `hy4flash-free`）会立即从菜单移除，已下线 id 仅在内部索引保留供旧会话解析。
- **倍率严格按官方数据**：名称、积分倍率、图片能力直接采用官方 `data.models[]`，促销折扣只在 `modelPromotions` 的生效时段内应用，兼容 `0x` / `x0.00` 写法；过期促销不再把倍率刷成 0。
- 内置 CN 快照更新为 2026-12-28 官方 `cli` 白名单（21 个模型），语义摘要默认模型改为当前免费模型 `hy4.1-flash`；自检新增用例 0c 验证白名单下架、会话兼容与促销时段。

## 0.3.3 (2026-12-28)

- **DeepSeek Harness 0.4 兼容**：放宽 `engines.dsh` 与 `@deepseek-ai/dsh-llm` peer 范围至 `<0.5.0-0`，插件不再被 0.4.0 宿主按版本范围静默跳过。
- 在 0.4.0-rc.1 下验证加载、双账号模型清单同步和流式对话；`LlmAdapter`、badge 及模型菜单 DOM 钩子与 0.3 保持一致，无需改动运行时代码。

## 0.3.2 (2026-12-24)

- **冷启动解析修复**：`resolveModel()` 与 `stream()` 在解析模型前等待官方清单同步完成。之前应用启动时，已保存会话若指向仅存在于实时清单中的国际版模型，会因同步尚未完成而报 `UNKNOWN_MODEL`。

## 0.3.1 (2026-12-19)

- **不可用模型不可选**：`client.js` 把带 quiet 灰色标签的模型行标为 `disabled`/`aria-disabled`，整行改为灰色文字并降低透明度，与可用模型明显区分；同时拦截鼠标点击、键盘激活以及搜索模式下 Enter/Tab 结算，方向键导航也会跳过这些行。
- 宿主侧 `stream()` 的拒绝逻辑保持不变，作为绕过界面时的兜底。

## 0.3.0 (2026-12-19)

- **厂商分列布局**：国内版与国际版改为两个独立 provider（`workbuddy-account` → `WorkBuddy`、`workbuddy-ai` → `WorkBuddy AI`），模型 id 改为裸 id；新增 `client.js` 仅注入布局样式，把模型菜单的厂商分组排成左右并列的列，每列模型纵向排列、独立滚动。
- **旧会话兼容**：v0.2.x 保存的 `provider=workbuddy-account, model=id@intl` 选择仍可解析并路由到国际版账号。
- **不可用模型标注**：灰色 badge 同时显示门槛标签与实际倍率（如 `Pro Only · x4.34`），模型名不再拼接「国际版」或不可用后缀。门槛判断只在实际发送时拒绝，`resolveModel()` 仍对所有已列出模型返回元数据，避免 DSH 构建目录时丢失整个厂商分组。
- **同步修正**：国际版在线清单只复用本区域的离线名称，不再沿用国内版名称；`package.json` 增加 `exports`/`dsh.client` 声明。

## 0.2.1 (2026-12-19)

- **积分倍率 badge**：模型菜单里直接显示当前消耗倍率（`x` 值），限时免费等 promotions 会覆盖为实际生效值。
- **不可用模型灰显**：`modelTiers` 中 paywall / Pro Only 的模型仍保留在菜单中，但以灰色 badge 标注「当前账号不可用」；`resolveModel` 与 `stream` 会拒绝这些模型并给出升级提示。

## 0.2.0 (2026-12-19)

- **国内版 + 国际版双账号**：同时读取 `workbuddy-vault/cn/` 与 `workbuddy-vault/intl/`，两账号模型在 DSH 菜单里一起显示；国际版模型 id 加 `@intl` 后缀，选中后自动走对应账号与网关。
- **国际版适配**：模型清单接口 `/v3/config`；国际版网关要求首条 `system` 消息（CN 相反），按账号自动适配；使用国际版客户端的独立 device id 与版本号。
- **登录脚本**：新增 `--platform` 参数，国际版用 `platform=workbuddy-ai`；`--region intl` 自动推导。
- 自检新增国际版模型清单用例；11115 重试用例对 token 过期场景更稳健。

## 0.1.3 (2026-12-14)

- **DeepSeek Harness 0.3.0 兼容**：放宽 `engines.dsh` 与 `@deepseek-ai/dsh-llm` peer 范围至 `<0.4.0-0`，插件不再被 0.3.0 宿主按版本范围静默跳过。
- 在 0.3.0-rc.1 运行时下验证加载、流式对话、工具循环、上下文压缩、11115 重试与图片输入全部通过；`LlmAdapter` 接口无需改动。
- Node 最低版本提升至 22.19.0，与 0.3.0 宿主一致。

## 0.1.2 (2026-12-05)

- **模型清单自动同步**：启动时与打开模型菜单时拉取官方模型清单，合并名称、积分倍率、图片能力与输出上限；30 分钟缓存、失败静默回退内置快照，可用 `WORKBUDDY_DSH_STATIC_MODELS=1` 关闭。
- **内置快照更新**：补齐至 33 个聊天模型，移除已下线的重复项；下线 id 保留为别名，旧会话不失效。生图 / 视频 / 内部兜底模型不再进入菜单。
- **图片能力按官方字段判定**：采用 `supportsImages` / `disabledMultimodal`，无需手工维护能力表；保留 `WORKBUDDY_DSH_IMAGE_MODELS` / `WORKBUDDY_DSH_NO_IMAGE_MODELS` 覆盖开关。
- **纯净请求**：默认不注入任何提示词，用户输入原样转发；软提示与完整 system 提示词改为显式 opt-in。上下文摘要统一使用中文自然语言。
- **连接稳定性**：改用插件自带 `undici` 的私有 HTTP/1.1 Agent 直连，避免宿主全局 `fetch` / H2 长连接复用导致的 `UND_ERR_SOCKET`；诊断日志写入 `$HOME/.dsh/`。
- **上下文窗口**：`resolveModel()` 声明 960K 窗口，可用 `WORKBUDDY_DSH_CONTEXT_WINDOW` 覆盖。
- **设备标识头**：在存在本地盐文件时派生稳定的账号级设备标识，可用 `WORKBUDDY_DSH_NO_DEVICE_HEADERS=1` 关闭。
- **自检增强**：新增模型表 / 动态同步 / 零注入断言；真实调用改为可选降级，避免受上游限流影响而误报。

## 0.1.1

- 移除 512 KiB 本地硬限制，改为三层上下文自动压缩（工具输出折叠、历史摘要、超长重试）。
- `code 11115` 自动压缩并重试一次。
- 增加图片输入支持与 DSH 附件读取。

## 0.1.0

- 首个版本：流式对话、Agent 工具循环、凭证自动续期、浏览器登录脚本。
