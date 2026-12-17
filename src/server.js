#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { previewCache } from './previews.js';
import { createTransport } from './transport.js';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--config') {
  console.error('Usage: node src/server.js --config /absolute/path/to/private-config.json');
  process.exit(2);
}
const config = await loadConfig(args[1]);
const server = new McpServer({ name: 'codex-remote-workbench', version: '0.1.0' });
const transport = createTransport();
process.stdin.once('end', () => transport.close());
const apply = previewCache();
const common = { host: z.enum(Object.keys(config.hosts)), workdir: z.string().min(1) };
const relativePath = z.string().min(1).max(1024);
const hashes = z.record(relativePath, z.union([z.string().regex(/^[a-f0-9]{64}$/), z.null()]));
function register(name, description, inputSchema, op, writes = false) {
  server.registerTool(name, {
    description, inputSchema,
    annotations: { readOnlyHint: !writes, destructiveHint: writes, idempotentHint: !writes, openWorldHint: false },
  }, async input => {
    try {
      const call = args => transport.call(config.hosts[input.host], { ...args, op });
      const result = writes ? await apply(input, call) : await call(input);
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !result.ok };
    } catch (error) {
      return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: error.message }) }], isError: true };
    }
  });
}
const term = z.string().min(1).max(256).regex(/^[^\r\n]+$/);
const directory = z.string().max(1024).default('.');
const line = z.number().int().positive().optional();
const reads = {
  doctor: {},
  inspect: { paths: z.array(relativePath).min(1).max(32), includeContent: z.boolean().default(true),
    startLine: line, endLine: line },
  list: { path: directory, limit: z.number().int().min(1).max(500).default(200) },
  search: { query: term.optional(), queries: z.array(term).min(1).max(16).optional(),
    mode: z.enum(['lines', 'files', 'count']).default('lines'), path: directory,
    limit: z.number().int().min(1).max(200).default(50) },
};
const operation = z.discriminatedUnion('op', Object.entries(reads).map(([op, fields]) =>
  z.strictObject({ op: z.literal(op), ...fields })));
register('remote_doctor', 'Check workspace, Python and Codex executable presence.', common, 'doctor');
register('remote_inspect', 'Read UTF-8 files and full SHA-256 (null if missing). Optional inclusive 1-based line range for all paths. Inspect all patch targets.',
  { ...common, ...reads.inspect }, 'inspect');
register('remote_list', 'List one directory, excluding hidden entries and links. Check truncated.',
  { ...common, ...reads.list }, 'list');
register('remote_search', 'Literal query or queries (match any). Return lines, unique files or count of matching lines. Check truncated and skippedFiles.',
  { ...common, ...reads.search }, 'search');
register('remote_batch', 'Run independent reads in one SSH request. Results in input order. Check each ok and truncation.',
  { ...common, operations: z.array(operation).min(1).max(8) }, 'batch');
register('remote_apply_patch', 'Preview a Codex patch with inspected hashes (null for new files). Creates audit artifacts. Commit with dryRun:false and either previewId alone (single use, 10 min) or the same patch and hashes. Inspect before retrying uncertain writes.',
  { ...common, patch: z.string().min(1).max(60000).optional(), expectedHashes: hashes.optional(),
    previewId: z.string().uuid().optional(), dryRun: z.boolean().default(true) }, 'apply', true);
await server.connect(new StdioServerTransport());
