// Push and Pull between this device and the private data repo.
//
// How changes are detected:
//   base     = what the repo looked like the last time this device pulled or pushed
//   remote   = what the repo looks like right now
//   pending  = what changed on this device since then
// Anything where remote differs from base was changed by another device ("incoming").
// If an incoming item is also pending here, it changed in both places ("overlap").
//
// Speed optimizations (v0.16.0):
// - JSON records are embedded directly inside createTree (0 blob uploads per record, 1 request total).
// - Binary files (PNGs/images) and Pull downloads run in a parallel worker pool (6-8 at once).
// - Local Git SHA-1 hashing skips unchanged files before uploading anything.

import { store, isManagedPath, serializeRecord, parseRepoPath } from './store.js';
import { createClient, GitHubError } from './github.js';
import { utf8ToBase64, blobToBase64, plural } from './util.js';

const PULL_CONCURRENCY = 8;
const PUSH_BLOB_CONCURRENCY = 6;
const MAX_INLINE_ITEM_BYTES = 500_000;
const MAX_INLINE_TOTAL_BYTES = 2_000_000;

/* ---------- Helpers: local Git SHA-1 & parallel worker pool ---------- */

/** Compute the exact Git blob SHA-1 ("blob <len>\0<bytes>") locally in the browser. */
async function gitBlobSha(bytes) {
  if (!globalThis.crypto?.subtle) return null;
  const head = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const buf = new Uint8Array(head.byteLength + bytes.byteLength);
  buf.set(head, 0);
  buf.set(bytes, head.byteLength);
  const digest = await crypto.subtle.digest('SHA-1', buf);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Run `fn(item)` over `items` with up to `limit` tasks in flight at once. Stops launching on first error. */
async function runPool(items, limit, fn) {
  if (!items.length) return;
  let next = 0;
  let failed = null;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed) {
      const i = next++;
      if (i >= items.length) return;
      try {
        await fn(items[i], i);
      } catch (err) {
        if (!failed) failed = err;
        return;
      }
    }
  });
  await Promise.all(workers);
  if (failed) throw failed;
}

/* ---------- Connection settings (stored on this device only) ---------- */

export async function loadConnection() {
  const c = await store.getMeta('connection');
  return c && c.owner && c.repo && c.token ? c : null;
}

export async function saveConnection(c) {
  await store.setMeta('connection', c);
  store.emit({ type: 'connection' });
}

export async function forgetToken() {
  const c = await store.getMeta('connection');
  if (c) await store.setMeta('connection', { ...c, token: '' });
  store.emit({ type: 'connection' });
}

export async function clientFromSettings() {
  const c = await loadConnection();
  return c ? { gh: createClient(c), connection: c } : null;
}

/* ---------- Planning ---------- */

async function remoteState(gh) {
  const head = await gh.getHead();
  const commit = await gh.getCommit(head);
  const tree = await gh.getTree(commit.tree.sha);
  if (tree.truncated) {
    throw new GitHubError('toolarge', 'The data repo has too many files for GitHub to list at once.');
  }
  const files = new Map();
  for (const e of tree.tree) {
    if (e.type === 'blob' && isManagedPath(e.path)) files.set(e.path, e.sha);
  }
  return { head, treeSha: commit.tree.sha, files };
}

function diffRemote(base, files) {
  const out = [];
  for (const [path, sha] of files) {
    if (base.get(path) !== sha) out.push({ path, sha, action: base.has(path) ? 'update' : 'add' });
  }
  for (const path of base.keys()) {
    if (!files.has(path)) out.push({ path, action: 'remove' });
  }
  return out;
}

/** Look at GitHub and this device, and work out what a Push or Pull would do. */
export async function planSync(gh) {
  const [remote, base, pending] = await Promise.all([remoteState(gh), store.getBase(), store.pending()]);
  const pendingByPath = new Map(pending.map(p => [p.repoPath, p]));
  const incoming = diffRemote(base, remote.files).map(c => {
    const mine = pendingByPath.get(c.path);
    // Removed in both places is not a conflict.
    const overlap = !!mine && !(c.action === 'remove' && mine.deleted);
    return { ...c, overlap, label: labelForPath(c.path, mine) };
  });
  return { remote, pending, incoming, overlaps: incoming.filter(c => c.overlap) };
}

function labelForPath(path, pendingItem) {
  if (pendingItem) return pendingItem.label;
  const t = parseRepoPath(path);
  if (!t) return path;
  return t.kind === 'record' ? `${t.collection}/${t.id}` : t.path;
}

/* ---------- Pull ---------- */

/**
 * Download incoming changes in parallel.
 * keepMine: for items changed in both places, keep this device's version (it will be pushed next).
 */
export async function applyIncoming(gh, plan, { keepMine = false, onProgress } = {}) {
  const todo = plan.incoming.filter(c => !(c.overlap && keepMine));
  const removals = todo.filter(c => c.action === 'remove');
  const downloads = todo.filter(c => c.action !== 'remove');
  let done = 0;
  const total = todo.length;

  for (const c of removals) {
    onProgress?.(`Updating ${++done} of ${total}`);
    await store.deleteLocal(c.path);
  }
  if (downloads.length) {
    onProgress?.(`Downloading ${done} of ${total}`);
    await runPool(downloads, PULL_CONCURRENCY, async c => {
      const blob = await gh.getBlob(c.sha);
      await store.applyRemote(c.path, blob.content);
      onProgress?.(`Downloading ${++done} of ${total}`);
    });
  }

  await store.setBase(plan.remote.files);
  await store.setMeta('lastCommit', plan.remote.head);
  await store.setMeta('lastPull', new Date().toISOString());
  store.emit({ type: 'sync' });
  return { downloaded: todo.length, keptMine: keepMine ? plan.overlaps.length : 0 };
}

/* ---------- Push ---------- */

/** Upload everything pending as one commit. Call only when plan.incoming is empty. */
export async function pushPending(gh, plan, { device = 'This device', onProgress } = {}) {
  if (plan.incoming.length) throw new Error('Pull before pushing.');
  const entries = [];
  const baseUpdates = new Map();
  const blobQueue = [];
  const encoder = new TextEncoder();
  let changed = 0, removed = 0, inlineBytes = 0;

  onProgress?.(`Preparing ${plural(plan.pending.length, 'item')}`);

  for (const item of plan.pending) {
    const inRepo = plan.remote.files.get(item.repoPath);
    if (item.deleted) {
      if (inRepo) {
        entries.push({ path: item.repoPath, mode: '100644', type: 'blob', sha: null });
        baseUpdates.set(item.repoPath, null);
        removed++;
      }
      continue;
    }
    if (item.kind === 'record') {
      const text = serializeRecord(item.row);
      const bytes = encoder.encode(text);
      const sha = await gitBlobSha(bytes);
      if (sha && sha === inRepo) continue; // identical to what's already on GitHub
      if (sha && bytes.byteLength <= MAX_INLINE_ITEM_BYTES && inlineBytes + bytes.byteLength <= MAX_INLINE_TOTAL_BYTES) {
        entries.push({ path: item.repoPath, mode: '100644', type: 'blob', content: text });
        baseUpdates.set(item.repoPath, sha);
        inlineBytes += bytes.byteLength;
        changed++;
      } else {
        blobQueue.push({ item, inRepo, base64: utf8ToBase64(text) });
      }
    } else {
      const bytes = new Uint8Array(await item.row.blob.arrayBuffer());
      const sha = await gitBlobSha(bytes);
      if (sha && sha === inRepo) continue; // identical binary already on GitHub
      blobQueue.push({ item, inRepo, blob: item.row.blob });
    }
  }

  if (blobQueue.length) {
    let done = 0;
    onProgress?.(`Uploading pictures (0 of ${blobQueue.length})`);
    await runPool(blobQueue, PUSH_BLOB_CONCURRENCY, async q => {
      const base64 = q.base64 ?? await blobToBase64(q.blob);
      const { sha } = await gh.createBlob(base64);
      onProgress?.(`Uploading pictures (${++done} of ${blobQueue.length})`);
      if (sha === q.inRepo) return;
      entries.push({ path: q.item.repoPath, mode: '100644', type: 'blob', sha });
      baseUpdates.set(q.item.repoPath, sha);
      changed++;
    });
  }

  if (entries.length) {
    onProgress?.('Saving to GitHub');
    const parts = [changed && `${plural(changed, 'change')}`, removed && `${removed} removed`].filter(Boolean);
    const tree = await gh.createTree(plan.remote.treeSha, entries);
    const commit = await gh.createCommit(`${device}: ${parts.join(', ')}`, tree.sha, [plan.remote.head]);
    try {
      await gh.updateRef(commit.sha);
    } catch (e) {
      if (e.status === 422 || e.status === 409) {
        throw new GitHubError('race',
          'Another device pushed at the same moment, so nothing was saved. Tap Pull, then Push again.', e.status);
      }
      throw e;
    }
    const newBase = new Map(plan.remote.files);
    for (const [path, sha] of baseUpdates) sha === null ? newBase.delete(path) : newBase.set(path, sha);
    await store.setBase(newBase);
    await store.setMeta('lastCommit', commit.sha);
  } else {
    await store.setBase(plan.remote.files);
    await store.setMeta('lastCommit', plan.remote.head);
  }

  await store.markPushed(plan.pending);
  await store.setMeta('lastPush', new Date().toISOString());
  store.emit({ type: 'sync' });
  return { changed, removed };
}
