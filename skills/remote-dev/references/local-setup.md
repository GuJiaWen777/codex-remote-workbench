# 主机与项目发现

按需从用户 Codex 配置的 mcp_servers.remote_workbench 的 --config 定位私人 JSON。匹配 hosts 的 key、sshAlias 和 roots 末级项目名。只有唯一匹配且上下文一致才选用。与用户沟通采用 SSH 别名，工具使用对应 key。使用已配置的 roots 定位项目，遵守当前服务的读取限制和路径过滤，预览和写入限 roots 内。不要整份打印配置或读取凭据。

当前工具缺失或配置不一致时检查 MCP 启动状态和加载路径，配置修改后需要重连。普通本地目录不代表远端项目。
