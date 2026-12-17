# 操作与恢复

- 同一 workdir 的 remote_batch 支持 1 至 8 个 doctor、list、search、inspect 子操作。示例 `{"operations":[{"op":"list"},{"op":"search","queries":["train","eval"],"mode":"files"}]}`，另传外层 host 和 workdir。单项失败检查各项 ok，不能把缺失的结果当成空匹配。
- inspect 行号从 1 开始，两端都含，所有 paths 共用范围。根据 totalLines 判断片段覆盖。搜索多词匹配任一词，count 统计命中行数。需要不同关键词的独立上限时用多个 search。以当前 schema 为准，旧版只传 query、完整 paths 等已有参数。
- 补丁禁止绝对路径、..、.remote-workbench、链接、移动与二进制。预览截断时先核实完整改动。当前工具支持 previewId 时只传 host、workdir、previewId 和 dryRun:false。旧版复用原补丁与原哈希。预览 ID 限同一 MCP 进程，最多 16 份、10 分钟、一次有效。预览失效或哈希冲突时重新检查目标并重新预览。
- 超时、断线或响应不明时先检查目标文件及审计状态，写入可能部分完成。不要直接重放。工具不提供操作系统沙箱或跨文件断电事务。允许根目录下 .remote-workbench/<job-id>/ 保留暂存、审计和备份，可能含敏感原文，不自动清理。新文件默认 0600，核实必要权限、所有权与 ACL。
