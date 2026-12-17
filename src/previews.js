import { randomUUID } from 'node:crypto';

// Keep only the original request and hashes in this MCP process. Never trust a
// remote staged file as commit input, even when the audit area is group-shared.
export function previewCache(now = Date.now) {
  const cache = new Map();
  const ttl = 10 * 60 * 1000;
  function forget(id) {
    clearTimeout(cache.get(id)?.timer);
    cache.delete(id);
  }
  return async function apply(input, call) {
    if (input.previewId !== undefined) {
      const { previewId, host, workdir, dryRun } = input;
      if (dryRun !== false || input.patch !== undefined || input.expectedHashes !== undefined)
        throw new Error('Use previewId alone with dryRun:false, host and workdir');
      const saved = cache.get(previewId);
      if (!saved || saved.host !== host || saved.workdir !== workdir || saved.expires <= now())
        throw new Error('Unknown, mismatched or expired preview. Inspect and preview again.');
      forget(previewId);
      return call({ host, workdir, dryRun, patch: saved.patch, expectedHashes: saved.expectedHashes,
        previewHashes: saved.previewHashes, previewJobId: saved.jobId });
    }
    if (!input.patch || !input.expectedHashes) throw new Error('Patch and inspected hashes required');
    const result = await call(input);
    if (!input.dryRun || !result.ok || result.status !== 'previewed' || result.diffTruncated) return result;
    const previewHashes = Object.fromEntries(result.files.map(file => [file.path, file.after]));
    const previewId = randomUUID();
    if (cache.size >= 16) forget(cache.keys().next().value);
    const timer = setTimeout(() => forget(previewId), ttl).unref();
    cache.set(previewId, { ...input, previewHashes, jobId: result.jobId, expires: now() + ttl, timer });
    return { ...result, previewId };
  };
}
