# 安全策略

## 凭证处理

- 本插件只在本机读取 `$DSH_HOME/workbuddy-vault/<region>/*.json`，凭证以 `0600` 权限写入。
- 凭证**不会**被上传、打包、遥测或写入日志；`npm pack` 的 `files` 白名单不包含任何运行时数据。
- 诊断日志仅记录网络错误的原因与错误码，不包含 token、请求体或账号信息，路径为 `$HOME/.dsh/dsh-workbuddy-model.errors.log`。
- `.gitignore` 排除了 vault、设备盐文件、日志与本地临时文件。

## 报告漏洞

**请不要在公开 Issue 中粘贴凭证、token 或包含账号信息的请求内容。**

请通过 [GitHub Security Advisories](https://github.com/linker4002/dsh-workbuddy-model/security/advisories/new) 私下报告，并附上复现步骤与影响范围。维护者会尽快确认并协调修复与披露。

## 使用风险

- 本项目是非官方社区插件，依赖上游客户端使用的接口；上游变更可能导致功能失效。
- 每次调用消耗**使用者自己账户**的积分，请自行评估是否符合相关服务条款及账号风险。
- 本项目不提供、不分发任何账户凭证。

## 支持版本

| 版本 | 支持 |
| --- | --- |
| `0.1.x` | ✅ |
| `< 0.1.0` | ❌ |
