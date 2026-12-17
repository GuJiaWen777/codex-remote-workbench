---
name: remote-dev
description: 通过 remote_workbench MCP 查看、排查和修改 SSH 远端项目，批量搜索与读取源码，预览并应用带 SHA-256 校验的补丁。纯本地任务无需使用。
---

# Remote Dev

按用户给出的 SSH 别名、项目名和上下文确定 MCP host 与远端绝对 workdir。按需查 [本机配置](references/local-setup.md)，歧义未解时询问。以远端现状和当前工具 schema 为准，缺项时只用已有参数。只读任务不写入。

## 读取

- 新连接或工作目录先做 remote_doctor，可与独立读取合批。上下文未变时复用近期成功结果。读取适用的 AGENTS.md 和必要项目文档。连接检查不能证明补丁兼容或测试通过。
- 同一主机和目录的独立查询优先用 remote_batch，按顺序检查每项状态。旧版用 remote_inspect 合并路径，独立查询可有限并行。按依赖分轮。支持程序化调用时先在程序内筛选、去重、比对，保留必要原文、错误和截断标记。
- remote_list 列目录，remote_search 优先限定路径，多个字面词用 queries。按需选 files、count 或 lines。检查 truncated、skippedFiles、lineTruncated 及隐藏项排除。remote_inspect 每次最多 32 个路径、合计 2 MiB，大文件按需传 startLine 和 endLine，哈希始终覆盖全文件。

## 修改

- 先 inspect 全部目标。expectedHashes 逐一使用本次 SHA-256，仅确认不存在的新文件用 null。用相对路径构造标准 Codex 补丁，只支持新增、更新、删除。
- remote_apply_patch 显式 dryRun:true，检查状态、目标和完整 diff。预览会创建审计文件。仅已获授权的修改才用 dryRun:false 提交同一预览。优先只传 host、workdir、previewId 和 dryRun，旧版复用原补丁与原哈希。冲突或超时先核查目标与审计，见 [操作说明](references/operations.md)。禁止并发写入或盲目重试。
- 提交后批量 inspect，includeContent:false，逐项核对路径、存在性及预览和提交的 after 哈希。按需复读片段，执行相称测试。报告主机别名、目录、改动、验证及未验证项，保留审计与备份路径。

不绕过访问限制，不泄露凭据，不自行扩权、改全局配置、安装软件或启动付费任务。测试等命令用已授权 SSH，保持主机密钥验证。同环境独立命令可一次发送，分别检查退出码，失败时停止依赖步骤。
