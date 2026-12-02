// 回归基线：自检 + 18 工具冒烟 + 真实库只读巡检 + 副本写演练
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
const t0 = Date.now();
const out = [];
const log = (s) => { out.push(s); console.log(s); };
const cwd = process.cwd();
// 1) 自检
const sc = spawnSync(process.execPath, ['test/selfcheck.mjs'], { encoding: 'utf8' });
log('selfcheck: ' + (sc.status === 0 ? 'PASS' : 'FAIL') + ' (' + ((sc.stdout || '').match(/ALL PASS/)?.[0] || 'no-marker') + ')');
// 2) 工具冒烟（临时库）
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'));
process.env.DSH_MEMO_LOG = path.join(root, 'm.log');
process.env.DSH_MEMO_TEST = '1';
const dir = path.join(root, '备忘录');
fs.mkdirSync(dir, { recursive: true });
const m = await import('../index.js');
const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
const exec = { sessionId: 'abcd1234' };
await T.memo_append.execute({ text: '回归冒烟', topic: '回归', importance: 'high' }, exec);
fs.mkdirSync(path.join(dir, '_archive'), { recursive: true });
fs.writeFileSync(path.join(dir, '_archive', 'gone.md'), '---\nid: gone\ntitle: 已归档\n---\n\n# 已归档\n\n旧内容\n');
fs.mkdirSync(path.join(root, '.memo-archive', 'abcd1234'), { recursive: true });
fs.writeFileSync(path.join(root, '.memo-archive', 'abcd1234', '01.md'), '## 1\n\n用户：回归原话\n');
const calls = [
  ['memo_append', { text: '第二条', topic: '回归2' }],
  ['memo_read', { query: '回归' }],
  ['memo_list', { limit: 5 }],
  ['memo_edit', { query: '回归', find: '回归冒烟', replace: '回归冒烟改' }],
  ['memo_supersede', { query: '回归2', body: '# 回归2\n\n覆盖' }],
  ['memo_archive', { id: '回归2' }],
  ['memo_backup', { action: 'list' }],
  ['memo_transfer', { action: 'export', path: path.join(root, 'bag.json') }],
  ['memo_recall', { cue: '回归 原话' }],
  ['memo_digest', { summary: '【重要】回归摘要' }],
  ['memo_diary', {}],
  ['memo_pick', { items: ['回归里的一件小事'] }],
  ['memo_weights', {}],
  ['memo_sync', {}],
  ['memo_star', {}],
  ['memo_lint', {}],
  ['memo_board', {}],
  ['memo_archive_index', { action: 'status' }],
];
const extra = (o, s) => (Array.isArray(o) ? [] : Object.keys(o || {}).filter((k) => !(s?.properties && k in s.properties)));
let thrown = 0, leaked = 0;
for (const [name, args] of calls) {
  const tool = T[name];
  if (!tool) { log('smoke: MISSING ' + name); thrown += 1; continue; }
  try {
    const r = await tool.execute(args, exec);
    const bad = extra(r, tool.output?.schema);
    if (bad.length) { leaked += 1; log('smoke: ' + name + ' 丢字段 ' + bad.join(',')); }
  } catch (e) {
    thrown += 1;
    if (!(name === 'memo_digest' && /没有可导出的消息/.test(String(e.message)))) log('smoke: ' + name + ' THROW ' + String(e.message).slice(0, 60));
  }
}
log('smoke: ' + calls.length + ' 次调用，抛错 ' + thrown + '，schema 外字段 ' + leaked);
// 3) 真实库只读巡检
const real = path.join(cwd, '..', '备忘录');
let realInfo = 'skip';
if (fs.existsSync(real)) {
  const r2 = m.apply && true;
  const realEntries = m.listEntries(real);
  const lint = m.lintMemo(real);
  const conflicts = m.conflictScan(real);
  const w = m.weightReport(real, { maxRows: 5 });
  const longOne = realEntries.slice().sort((a, b) => b.bytes - a.bytes)[0];
  const rd = m.readEntry({ memoDir: real, query: longOne.id });
  const rc = m.recallByCue({ memoDir: real, archiveDir: path.join(cwd, '..', '.memo-archive'), cue: '记忆 插件' });
  realInfo = '条目 ' + realEntries.length + '，路径缺失 ' + lint.missingCount + '，冲突提示 ' + conflicts.length + '，权重超限层 ' + w.over.length + '，最长条目 ' + longOne.id + '(' + longOne.bytes + 'B) 可分页=' + (rd.truncated === true) + '，召回候选 ' + ((rc.entries || []).length + (rc.archive || []).length);
}
log('real: ' + realInfo);
// 4) 真实库副本写演练
let copyInfo = 'skip';
if (fs.existsSync(real)) {
  const cdir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-copy-'));
  fs.cpSync(real, path.join(cdir, '备忘录'), { recursive: true });
  process.env.DSH_MEMO_LOG = path.join(cdir, 'm.log');
  const r2 = await import('../index.js');
  const ctx2 = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  r2.apply(ctx2, { memoDir: path.join(cdir, '备忘录'), memoPath: path.join(cdir, '备忘录.md'), agentsPath: path.join(cdir, 'AGENTS.md') });
  const T2 = Object.fromEntries(r2.MEMO_TOOLS.map((t) => [t.name, t]));
  const target = r2.listEntries(path.join(cdir, '备忘录')).filter((e) => e.layer === 'fact')[0] || r2.listEntries(path.join(cdir, '备忘录'))[0];
  const ed = await T2.memo_edit.execute({ query: target.id, find: target.title, replace: target.title }, { sessionId: 'abcd1234' });
  const bl = await T2.memo_backup.execute({ action: 'list', id: target.id }, { sessionId: 'abcd1234' });
  const rest = bl.entries?.length ? await T2.memo_backup.execute({ action: 'restore', file: bl.entries[0].file }, { sessionId: 'abcd1234' }) : { ok: false };
  const ex = await T2.memo_transfer.execute({ action: 'export', path: path.join(cdir, 'bag.json') }, { sessionId: 'abcd1234' });
  const wa = await T2.memo_weights.execute({ apply: true, limit: 1 }, { sessionId: 'abcd1234' });
  copyInfo = 'edit=' + (ed.ok ? 'ok' : ed.reason) + '，backup列表=' + (bl.entries?.length ?? 0) + '，restore=' + (rest.ok ? 'ok' : 'fail') + '，export=' + ex.total + '，weights.apply=' + (wa.applied ?? 'n/a');
  fs.rmSync(cdir, { recursive: true, force: true });
}
log('copy: ' + copyInfo);
log('总耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's  build=' + (JSON.parse(fs.readFileSync('./package.json', 'utf8')).version));
fs.mkdirSync(path.join(cwd, '_audit'), { recursive: true });
fs.writeFileSync(path.join(cwd, '_audit', 'regression-' + JSON.parse(fs.readFileSync('./package.json','utf8')).version + '.txt'), out.join('\n') + '\n');
fs.rmSync(root, { recursive: true, force: true });