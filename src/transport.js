import { deflateSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../remote/worker.py', import.meta.url), 'utf8');
const encodedWorker = deflateSync(worker).toString('base64');

export function sshInvocation(profile) {
  // Only trusted configuration reaches the remote command. Tool input travels on stdin.
  const program = `import base64,zlib;exec(compile(zlib.decompress(base64.b64decode('${encodedWorker}')),'<remote-workbench>','exec'))`;
  const quoted = "'" + program.replaceAll("'", "'\\''") + "'";
  return {
    command: 'ssh',
    args: ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
      '-o', 'ConnectTimeout=10', '--', profile.sshAlias, `${profile.pythonCommand} -c ${quoted}`],
  };
}

export function remoteCall(profile, input, spawnProcess = spawn) {
  const { command, args } = sshInvocation(profile);
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let settled = false;
    let stdout = [];
    let stderr = [];
    let size = 0;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error('SSH_TIMEOUT: remote outcome may be unknown; inspect files and audit before retrying'));
    }, profile.timeoutMs);
    for (const [stream, chunks] of [[child.stdout, stdout], [child.stderr, stderr]]) {
      stream.on('data', chunk => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          child.kill();
          finish(new Error('OUTPUT_LIMIT: inspect remote audit; do not retry blindly'));
        } else chunks.push(chunk);
      });
    }
    child.on('error', error => finish(error));
    child.stdin.on('error', error => finish(error));
    child.on('close', code => {
      if (settled) return;
      if (code !== 0) return finish(new Error(`SSH_EXIT_${code}: ${Buffer.concat(stderr).toString('utf8').slice(0, 4096)}`));
      try { finish(null, JSON.parse(Buffer.concat(stdout).toString('utf8'))); }
      catch { finish(new Error('INVALID_RESPONSE: remote worker did not return JSON; inspect SSH startup output')); }
    });
    child.stdin.end(JSON.stringify({ ...input, policy: profile }));
  });
}

// One warm, read-only SSH worker per profile. Concurrent reads use the
// one-shot path so replies never need to be multiplexed. Writes always exit.
export function createTransport(spawnProcess = spawn, idleMs = 30_000) {
  const sessions = new Map();
  function open(profile, workdir) {
    const { command, args } = sshInvocation(profile);
    args[args.length - 1] += ' --read-session';
    const child = spawnProcess(command, args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let pending, timer, sequence = 0, size = 0;
    const chunks = [];
    const session = { workdir, close, send, busy: false };
    sessions.set(profile, session);

    function close(error = new Error('SSH read session closed')) {
      if (sessions.get(profile) !== session) return;
      sessions.delete(profile);
      clearTimeout(timer);
      child.kill();
      pending?.reject(error);
      pending = undefined;
    }
    function send(input) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const body = JSON.stringify({ ...input, policy: profile, id }) + '\n';
        if (Buffer.byteLength(body) > 256 * 1024) {
          close();
          return reject(new Error('Request too large'));
        }
        session.busy = true;
        pending = { id, resolve, reject };
        clearTimeout(timer);
        timer = setTimeout(() => close(new Error('SSH_TIMEOUT: read session timed out')), profile.timeoutMs);
        child.stdin.write(body);
      });
    }
    child.on('error', close);
    child.stdin.on('error', close);
    let stderr = '';
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk.toString()).slice(0, 4096);
      if ((size += chunk.length) > 8 * 1024 * 1024) close(new Error('OUTPUT_LIMIT'));
    });
    child.on('close', code => close(new Error('SSH_EXIT_' + code + ': ' + stderr)));
    child.stdout.on('data', chunk => {
      if (!pending || (size += chunk.length) > 8 * 1024 * 1024) return close(new Error('OUTPUT_LIMIT or unsolicited response'));
      chunks.push(chunk);
      if (!chunk.includes(10)) return;
      try {
        const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (reply.id !== pending.id || typeof reply.result?.ok !== 'boolean') throw new Error();
        clearTimeout(timer);
        pending.resolve(reply.result);
        pending = undefined;
        session.busy = false;
        size = chunks.length = 0;
        stderr = '';
        timer = setTimeout(close, idleMs).unref();
      } catch {
        close(new Error('INVALID_RESPONSE: mismatched or malformed SSH read reply'));
      }
    });
    return session;
  }
  return {
    async call(profile, input) {
      const existing = sessions.get(profile);
      if (input.op === 'apply' || existing?.busy) return remoteCall(profile, input, spawnProcess);
      if (existing && existing.workdir !== input.workdir) existing.close();
      return (sessions.get(profile) ?? open(profile, input.workdir)).send(input);
    },
    close() { for (const session of sessions.values()) session.close(); },
  };
}
