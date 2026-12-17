import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { previewCache } from '../src/previews.js';
import { createTransport } from '../src/transport.js';

const input = { host: 'example', workdir: '/example', dryRun: true, patch: 'demo', expectedHashes: { a: null } };
const preview = { ok: true, status: 'previewed', jobId: 'test', files: [{ path: 'a', after: 'abc' }] };
test('preview IDs bind one request, workspace and host, consumed even on uncertain outcome', async () => {
  let now = 0;
  const apply = previewCache(() => now);
  const { previewId } = await apply(input, async () => preview);
  const commit = { host: input.host, workdir: input.workdir, dryRun: false, previewId };
  for (const override of [{ host: 'other' }, { workdir: '/other' }, { patch: 'different' }, { dryRun: true }]) {
    await assert.rejects(apply({ ...commit, ...override }, assert.fail), /preview/i);
  }
  await assert.rejects(apply(commit, async req => {
    assert.deepEqual(req, { ...input, dryRun: false, previewHashes: { a: 'abc' }, previewJobId: 'test' });
    throw new Error('timeout');
  }), /timeout/);
  await assert.rejects(apply(commit, assert.fail), /expired/);
  const next = await apply(input, async () => preview);
  now = 600001;
  await assert.rejects(apply({ ...commit, previewId: next.previewId }, assert.fail), /expired/);
  assert.equal((await apply(input, async () => ({ ...preview, diffTruncated: true }))).previewId, undefined);
  assert.deepEqual(await apply({ ...input, dryRun: false }, async req => req), { ...input, dryRun: false });
});

function fakeSSH(children, onRequest) {
  return (command, args) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      kill() { this.killed = true; },
    });
    children.push(child);
    child.stdin.on('data', chunk => onRequest(child, JSON.parse(chunk), args.at(-1)));
    return child;
  };
}
const profile = { sshAlias: 'example', pythonCommand: 'python3', timeoutMs: 5000 };
const req = { op: 'list', workdir: '/example' };

test('reuse only matching reads, handle split frames, close idle worker and isolate writes', async () => {
  const children = [];
  const transport = createTransport(fakeSSH(children, (child, request, command) => {
    if (request.op === 'apply') {
      assert.doesNotMatch(command, /--read-session/);
      child.stdout.write('{"ok":true}');
      child.emit('close', 0);
    } else {
      assert.match(command, /--read-session/);
      const data = Buffer.from(JSON.stringify({ id: request.id, result: { ok: true, name: '中文' } }) + '\n');
      child.stdout.write(data.subarray(0, data.length - 6));
      child.stdout.write(data.subarray(data.length - 6));
    }
  }), 20);
  for (let i = 0; i < 2; i++) assert.equal((await transport.call(profile, req)).name, '中文');
  assert.equal(children.length, 1);
  await transport.call(profile, { ...req, op: 'apply' });
  await transport.call(profile, { ...req, workdir: '/another' });
  assert.equal(children.length, 3);
  assert.ok(children[0].killed);
  await sleep(50);
  assert.ok(children[2].killed);
});

test('wrong IDs, malformed responses and timeouts evict a read session without replay', async () => {
  const children = [];
  const transport = createTransport(fakeSSH(children, child => {
    if (children.length === 1) child.stdout.write('{"id":2,"result":{"ok":true}}\n');
    if (children.length === 2) child.stdout.write('banner\n');
  }));
  const short = { ...profile, timeoutMs: 25 };
  for (const error of [/INVALID_RESPONSE/, /INVALID_RESPONSE/, /SSH_TIMEOUT/]) {
    await assert.rejects(transport.call(short, req), error);
  }
  assert.equal(children.length, 3);
  assert.ok(children.every(c => c.killed));
});
