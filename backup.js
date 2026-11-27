import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

/**
 * 会话冷备份（memo-sync 组件）：归档后把整段会话原始日志原样复制到本地。
 *  - 不解析/不摘要/不注入/不召回；只复制 session*.jsonl(.zstd)
 *  - 幂等：同会话同日志只存一份；日志变了才另存快照
 *  - 目录默认 ~/.dsh/memo-backups（工作区之外）
 */
export const DEFAULT_BACKUP_DIR = path.join(os.homedir(), '.dsh', 'memo-backups');
const INDEX = 'index.jsonl';

function readIndex(backupDir) {
  const map = new Map();
  let raw = '';
  try { raw = fs.readFileSync(path.join(backupDir, INDEX), 'utf8'); } catch { return map; }
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row && row.session && row.sha256) map.set(String(row.session), row);
    } catch {}
  }
  return map;
}

function appendIndex(backupDir, row) {
  fs.mkdirSync(backupDir, { recursive: true });
  fs.appendFileSync(path.join(backupDir, INDEX), JSON.stringify(row) + '\n');
}

export function sessionRoot() {
  return path.join(os.homedir(), '.dsh', 'sessions');
}

export function findSessionDir(sessionId, root = sessionRoot()) {
  try {
    for (const d of fs.readdirSync(root)) {
      const candidate = path.join(root, d, sessionId);
      try { if (fs.statSync(candidate).isDirectory()) return candidate; } catch {}
    }
  } catch {}
  return null;
}

export function listSessionDirs(root = sessionRoot()) {
  const out = [];
  try {
    for (const d of fs.readdirSync(root)) {
      let names = [];
      try { names = fs.readdirSync(path.join(root, d)); } catch { continue; }
      for (const name of names) {
        if (!/^session-[0-9a-f-]{16,}$/i.test(name)) continue;
        const dir = path.join(root, d, name);
        try { if (fs.statSync(dir).isDirectory()) out.push({ session: name, dir, workspace: d }); } catch {}
      }
    }
  } catch {}
  return out;
}

function logFilesOf(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((f) => /^session.*\.(jsonl|jsonl\.zstd)$/i.test(f)).sort().map((f) => path.join(dir, f));
}

function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function pruneOld(backupDir, keepDays) {
  if (!Number.isFinite(keepDays) || keepDays <= 0) return 0;
  const cutoff = Date.now() - keepDays * 86400000;
  let removed = 0;
  let entries = [];
  try { entries = fs.readdirSync(backupDir); } catch { return 0; }
  for (const name of entries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) continue;
    const dir = path.join(backupDir, name);
    let st;
    try { st = fs.statSync(dir); } catch { continue; }
    if (st.mtimeMs >= cutoff) continue;
    try { fs.rmSync(dir, { recursive: true, force: true }); removed += 1; } catch {}
  }
  return removed;
}

function backupOne({ sessionId, dir, workspace, backupDir, index, minAgeMs, log }) {
  const files = logFilesOf(dir);
  if (!files.length) return { status: 'skip', reason: 'no-log' };
  const primary = files[0];
  let st;
  try { st = fs.statSync(primary); } catch { return { status: 'skip', reason: 'stat-failed' }; }
  if (minAgeMs > 0 && Date.now() - st.mtimeMs < minAgeMs) return { status: 'skip', reason: 'too-new' };
  const prev = index.get(sessionId);
  const prevDir = prev && prev.dir ? path.join(backupDir, prev.dir) : null;
  // 快路径：归档日志冻结后 size/mtime 不变，不必每轮重算 sha256
  if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs && prevDir && fs.existsSync(prevDir)) {
    return { status: 'same' };
  }
  const sha = sha256File(primary);
  if (prev && prev.sha256 === sha && prevDir && fs.existsSync(prevDir)) {
    // 老 index 没有 size/mtime：补一行元数据，下一轮就能走快路径
    if (prev.size !== st.size || prev.mtimeMs !== st.mtimeMs) {
      appendIndex(backupDir, { ...prev, size: st.size, mtimeMs: st.mtimeMs });
      index.set(sessionId, { ...prev, size: st.size, mtimeMs: st.mtimeMs });
    }
    return { status: 'same' };
  }
  const day = stamp();
  const folder = prev ? sessionId + '-' + sha.slice(0, 8) : sessionId;
  const relDir = path.join(day, folder);
  const destDir = path.join(backupDir, relDir);
  fs.mkdirSync(destDir, { recursive: true });
  const copied = [];
  for (const file of files) {
    const target = path.join(destDir, path.basename(file));
    fs.copyFileSync(file, target);
    copied.push({ name: path.basename(file), bytes: fs.statSync(target).size, sha256: sha256File(target) });
  }
  const meta = {
    session: sessionId,
    workspace: workspace || path.basename(path.dirname(dir)),
    copiedAt: new Date().toISOString(),
    source: primary,
    files: copied,
  };
  fs.writeFileSync(path.join(destDir, 'backup.json'), JSON.stringify(meta, null, 2) + '\n');
  const row = {
    session: sessionId,
    sha256: sha,
    at: meta.copiedAt,
    dir: relDir.replace(/\\/g, '/'),
    bytes: copied.reduce((n, f) => n + f.bytes, 0),
    files: copied.map((f) => f.name),
    size: st.size,
    mtimeMs: st.mtimeMs,
  };
  appendIndex(backupDir, row);
  index.set(sessionId, row);
  log('backup-copied session=' + sessionId + ' dir=' + row.dir + ' bytes=' + row.bytes);
  return { status: 'copied', dir: row.dir, bytes: row.bytes };
}

/**
 * 备份给定会话（ids 为空数组则什么都不做；ids=null 扫全部，用于回填）。
 * 返回 {scanned,copied,same,skipped,missed,failed,bytes,pruned,backupDir}。
 */
export function backupSessions({ backupDir = DEFAULT_BACKUP_DIR, ids = [], minAgeMs = 0, keepDays = 0, root = sessionRoot(), log = () => {} } = {}) {
  fs.mkdirSync(backupDir, { recursive: true });
  const index = readIndex(backupDir);
  const targets = [];
  let missed = 0;
  if (Array.isArray(ids)) {
    for (const id of ids) {
      const dir = findSessionDir(String(id), root);
      if (dir) targets.push({ session: String(id), dir, workspace: path.basename(path.dirname(dir)) });
      else missed += 1;
    }
  } else {
    targets.push(...listSessionDirs(root));
  }
  const result = { scanned: targets.length + missed, copied: 0, same: 0, skipped: 0, missed, failed: 0, bytes: 0, pruned: 0, backupDir };
  for (const t of targets) {
    try {
      const r = backupOne({ sessionId: t.session, dir: t.dir, workspace: t.workspace, backupDir, index, minAgeMs, log });
      if (r.status === 'copied') { result.copied += 1; result.bytes += r.bytes || 0; }
      else if (r.status === 'same') result.same += 1;
      else result.skipped += 1;
    } catch (error) {
      result.failed += 1;
      log('backup-failed session=' + t.session + ' ' + String(error?.message ?? error).slice(0, 160));
    }
  }
  result.pruned = pruneOld(backupDir, keepDays);
  if (result.copied || result.failed) {
    log('backup-run copied=' + result.copied + ' same=' + result.same + ' missed=' + result.missed + ' failed=' + result.failed + ' bytes=' + result.bytes);
  }
  return result;
}
