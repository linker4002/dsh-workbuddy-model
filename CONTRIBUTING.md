# 贡献指南

欢迎提交 Issue 与 Pull Request。

## 开发环境

- Node.js >= 20（DSH 自带运行时也可）。
- 安装依赖：`npm install`（运行时依赖仅 `undici`；`@deepseek-ai/dsh-llm` 由宿主 DSH 提供）。
- 本地以 `link:` 方式装入 DSH 后，改完源码重启 DSH 即可生效：
  ```sh
  dsh plugin --profile desktop add /absolute/path/to/dsh-workbuddy-model
  ```

## 验证

```sh
node scripts/check.mjs
```

- 离线断言（模型表、消息转换、上下文压缩、图片转换）不联网、不计费，提交前必须通过。
- 真实调用会消耗账户积分并受上游限流影响，失败时请区分是代码回归还是网关状态。
- 改动 JS 文件后先跑 `node --check <file>`。

## 提交规范

- 提交信息用简短的祈使句描述改动，例如 `fix: avoid stale keep-alive socket`。
- 新增行为请同步更新 `README.md` / `CHANGELOG.md`，新增环境变量要写进配置表。
- **绝不提交凭证文件、设备盐、token、日志或本机绝对路径**。提交前请复扫：
  ```sh
  git diff --cached
  ```
  `.gitignore` 已排除 vault、`.workbuddy-device.json`、`*.log`、`*.tgz` 与 `node_modules/`。

## 行为准则

- 本项目是非官方社区插件，请避免提交依赖上游未公开实现细节的破坏性改动。
- 讨论问题时请不要粘贴包含账号信息的请求/响应内容。
