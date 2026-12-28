# dsh-workbuddy-model · 安装与分发指南

把 WorkBuddy 账户中的模型接入 **DeepSeek Harness（DSH）**，在 DSH 自己的会话窗口里逐字流式对话，并支持 DSH 的工具调用（Agent 循环）。

> 本文面向**使用插件的人**。项目概览与配置说明见 [README.md](./README.md)。
>
> **非官方社区项目**：与 WorkBuddy、DeepSeek 官方无关，通过上游客户端接口访问你自己的账户并消耗账户积分。请自行确认符合相关服务条款并评估账号风险。

---

## 1. 前置条件

| 项目 | 要求 |
| --- | --- |
| DeepSeek Harness | `>= 0.1.7-rc.1`，`< 0.3.0-0` |
| WorkBuddy | 一个可正常使用的账户 |
| 系统 | macOS / Windows / Linux；Node 由 DSH 自带，无需另装 |
| 网络 | 能访问 `https://www.workbuddy.cn` |

DSH 的 CLI 在部分机器上没有加入 `PATH`。下文用 `dsh` 代指它，若提示 command not found，macOS 上可用：

```sh
DSH="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
"$DSH" --version
```

把下文所有命令里的 `dsh` 替换成 `"$DSH"` 即可。

---

## 2. 安装插件（任选一种）

### 方式 A：从分发包安装（离线可分发）

```sh
dsh plugin --profile desktop add ./dsh-workbuddy-model-0.1.2.tgz
```

`desktop` 换成你实际使用的 profile（Web 用 `web`，TUI 用 `dsh-tui`）。

### 方式 B：从源码目录安装

```sh
dsh plugin --profile desktop add /absolute/path/to/dsh-workbuddy-model
```

### 方式 C：从 Git 仓库安装

```sh
dsh plugin --profile desktop add github:linker4002/dsh-workbuddy-model
# 或
dsh plugin --profile desktop add git+https://github.com/linker4002/dsh-workbuddy-model.git
```

### 方式 D：发布到 npm 后按包名安装

维护者执行 `npm publish` 后，使用者可以：

```sh
dsh plugin --profile desktop add dsh-workbuddy-model
```

安装成功后，`~/.dsh/profiles/<profile>/package.json` 的 `dependencies` 会出现该包，`dsh.profile.bundles` 会追加 `dsh-workbuddy-model`。

---

## 3. 准备凭证（必做，三选一）

插件读取 `$DSH_HOME/workbuddy-vault/<region>/*.json`（默认 `~/.dsh/workbuddy-vault/cn/`，与 [dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy) 的目录和格式兼容）。**凭证是个人登录态，绝不要打包分享、不要提交到仓库。**

先定位插件的 `scripts` 目录：

```sh
# 方式 B/C/D 安装时，也可以直接在解压出来的源码目录里执行
PLUGIN_DIR="$HOME/.dsh/profiles/desktop/node_modules/dsh-workbuddy-model"
```

### 路径 1：浏览器登录一次（推荐）

```sh
node "$PLUGIN_DIR/scripts/login.mjs"
```

脚本打印授权链接并尝试自动打开浏览器。登录完成后自动轮询、取回 token、写入凭证文件（权限 `0600`）。最长等待 10 分钟。

可选参数：`--no-open`（不自动开浏览器）、`--base https://www.workbuddy.cn`、`--region cn`。

### 路径 2：复用 dsh-connect-workbuddy 的登录态

如果已安装并登录该插件，它写出的 vault 与本插件**逐字段兼容**（`auth.expiresAt` 为秒、`domain`、`account.uid`），**无需额外操作**，直接跳到第 4 步。也可以确认一下：

```sh
node "$PLUGIN_DIR/scripts/import-vault.mjs"
```

### 路径 3：导入已有的明文凭证文件

```sh
node "$PLUGIN_DIR/scripts/import-vault.mjs /path/to/vault.json"
```

> 桌面端较新版本的 `workbuddy-desktop.info` 中 token 为 `$wbEncrypted` 加密字段，本插件**不实现解密**（需要调用客户端原生模块）。遇到这种情况脚本会明确提示，请改用路径 1 或路径 2。

常用环境变量（需在启动 DSH 之前设置）：

| 变量 | 作用 |
| --- | --- |
| `WORKBUDDY_DSH_VAULT` | 直接指定一个凭证 JSON 文件 |
| `WORKBUDDY_DSH_VAULT_DIR` | 指定 vault 根目录（其下按 `cn/` 等 region 分目录） |
| `DSH_HOME` | 指定 DSH 配置根目录 |
| `WORKBUDDY_DSH_BASE_URL` | 覆盖网关地址（默认 `https://www.workbuddy.cn`） |
| `WORKBUDDY_DSH_MAX_PROMPT_BYTES` | 上下文压缩字节预算，默认 2 MiB；`0` = 关闭本地压缩 |
| `WORKBUDDY_DSH_NO_SUMMARY` | 设 `1` 关闭语义摘要，只用规则摘要 |
| `WORKBUDDY_DSH_SUMMARY_MODEL` | 语义摘要模型，默认限时免费的 `hy4.1-flash` |

完整列表见 [README.md](./README.md#配置)。

---

## 4. 重启 DSH

插件在 DSH **启动时**加载，安装或升级后必须完全退出再打开（`Cmd+Q` / 退出托盘图标），不是关窗口。

重启后模型菜单会出现 **WorkBuddy** 分组（内置 21 个模型，并会自动按官方 `cli` 白名单同步上下架与消费倍率，例如「Hy4」「Hy4.1 flash」）。建议先用限时免费模型 `hy4.1-flash` 试通，再换付费模型。

---

## 5. 验证

```sh
node "$PLUGIN_DIR/scripts/check.mjs"          # 免费模型
node "$PLUGIN_DIR/scripts/check.mjs hy4std    # 付费模型，会实际消耗少量积分
```

自检覆盖：模型表、system 角色转换、零注入、上下文压缩、图片转换等离线断言，以及对话、工具调用、结果回填闭环等真实调用。看到 `[OK] ... 全部通过` 即正常。真实调用受上游限流影响，离线断言不联网、不计费。

在 DSH 里发一句需要工具的消息，例如：

> 读一下 `package.json`，告诉我 name 字段

工具调用、参数、结果和最终回答都会显示在 DSH 自己的窗口里。

---

## 6. 升级 / 卸载

```sh
# 升级：重新安装同包名的包即可（link: 安装时直接改源码，重启生效）
dsh plugin --profile desktop add ./dsh-workbuddy-model-<version>.tgz

# 卸载
dsh plugin --profile desktop remove dsh-workbuddy-model
```

卸载后同样需要重启 DSH。凭证文件不会被自动删除，想彻底清理请手动移除 `$DSH_HOME/workbuddy-vault/`。

---

## 7. 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| 模型菜单里没有 WorkBuddy | ① 装完没重启 DSH；② DSH 版本不在 `>=0.1.7-rc.1 <0.5.0-0`，宿主门禁会**静默跳过**整个 bundle；③ 检查 `dsh --profile <name> --dump-config` 里是否有 `llm-workbuddy-model` 节点 |
| 报「找不到凭证库」 | 没做第 3 步，运行 `node scripts/login.mjs` |
| 报「请求被拦截」/ `code 11128` | 网关拒绝部分 `role:'system'` 的 agent 提示词。本插件不发送 `system` 角色，出现这个说明装的是旧版，升级并重启 |
| 报「登录态已失效」 | token 过期且刷新失败，重新运行 `login.mjs` |
| 报积分不足 / 限流 | 换限时免费模型 `hy4.1-flash`，或在账户页确认余额 |
| 工具调用不触发 | 确认模型支持工具；自检脚本用 `required` 强制触发做回归。可用 `WORKBUDDY_DSH_TOOL_CHOICE=required` 调试 |
| 报 `code 11115` / 内容过长 | 已触及模型约 10 万 token 上限；插件会自动再压一次重试，仍失败请新开会话 |
| 长会话感觉「忘了」早期细节 | 插件折叠了较早的工具输出；这是体积压缩的正常行为，需要细节时让模型重新调用工具读取 |
| `MODULE_NOT_FOUND: messages.js` | 装到了早期打的包（漏文件），重新打包安装 |
| `UND_ERR_SOCKET` / 无法连接 | 检查网络；插件使用自带的私有 HTTP/1.1 连接，诊断日志写在 `$HOME/.dsh/dsh-workbuddy-model.errors.log` |

---

## 8. 安全与免责

- 凭证文件等价于你的账户登录态，**只在本机 `0600` 保存**，插件不会上传、不会写进分享包。
- 每次调用消耗**你自己账号**的积分，按上游倍率真实计费。`maxRetries: 0`，失败不会重试重复扣费。
- 本插件依赖上游客户端接口，上游调整时可能失效；使用官方客户端始终最稳妥。请自行评估账号风险。
- 安全问题请通过 [GitHub Security Advisories](https://github.com/linker4002/dsh-workbuddy-model/security/advisories/new) 私下报告，详见 [SECURITY.md](./SECURITY.md)。

---

## 维护者备注

在项目根目录生成分发包：

```sh
npm pack --dry-run   # 先确认文件清单
npm pack             # 生成 dsh-workbuddy-model-<version>.tgz
```

- `package.json` 的 `files` 必须包含 `messages.js`（早期版本漏过，会导致安装后模块加载失败）。
- **打包前确认目录里没有任何凭证 JSON** —— `.gitignore` 已排除 vault、设备盐文件与日志。
- 提交到 Git 仓库前运行 `node scripts/check.mjs` 的语法/离线断言部分，并复扫一遍是否含本机绝对路径或个人信息。
