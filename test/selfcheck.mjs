// 自检：语法 + 归档剥离规则 + 本地归档服务（若在跑）。无依赖，node test/selfcheck.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

let failed = 0;
const ok = (name) => console.log('  ok   ' + name);
const bad = (name, detail) => { failed += 1; console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')); };
const check = (name, cond, detail) => (cond ? ok(name) : bad(name, detail));

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
// 自检会调 note()：把日志指到临时文件，别污染 ~/.dsh/memo-sync.log（v2.69.1）
process.env.DSH_MEMO_LOG = path.join(os.tmpdir(), 'memo-selfcheck.log');
process.env.DSH_MEMO_TEST = '1'; // __internals 只在测试环境有内容，必须在第一次 import index.js 之前设

// 1) 语法
for (const f of ['index.js', 'client.js']) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  // DSH 沙箱里 node 起 node 会 EPERM；不是代码问题，跳过并说明（index.js 后面会被 import 顺带校验）
  if (r.error && String(r.error.code || '').toUpperCase().includes('EPERM')) {
    console.log('  skip syntax ' + f + '（沙箱不许嵌套起进程，用 --check 单独跑）');
  } else {
    check('syntax ' + f, r.status === 0, (r.stderr || '').trim().split('\n')[0]);
  }
}

// 2) stripInjectedContext：注入剥掉、正文不丢
const src = fs.readFileSync('index.js', 'utf8');
const m = src.match(/function stripInjectedContext\(text, role\) \{[\s\S]*?\n\}/);
if (!m) bad('stripInjectedContext found');
else {
  const fn = new Function('text', 'role', 'return (' + m[0] + ')(text, role)');
  const cases = [
    ['纯注入', 'Time sampled while preparing turn 16 ... Browser time zone for this request: Asia/Shanghai', undefined, ''],
    ['正文+块', '这个插件是干嘛的\n\n<system-reminder>Time sampled while preparing turn 5</system-reminder>', undefined, '这个插件是干嘛的'],
    ['正文+尾巴', '帮我看下端口\n\nTime sampled while preparing turn 3', undefined, '帮我看下端口'],
    ['正文引用标签', '我说过要保留 <system-reminder> 标签原样', undefined, '我说过要保留 <system-reminder> 标签原样'],
    ['普通句', '普通一句话', undefined, '普通一句话'],
    // v2.76.28 借 dsh-sticky-memory：技能块/技能清单/ AGENTS 变更通知/后台任务通知/子 agent 转述都不是用户的话
    ['技能块剥掉留正文', '<skill_content>技能正文</skill_content>\n真正的用户话', undefined, '真正的用户话'],
    ['纯技能块整条丢', '<skill_content>技能正文</skill_content>', undefined, ''],
    ['技能清单', '<available_skills>清单</available_skills>\n用户说的话', undefined, '用户说的话'],
    ['AGENTS 变更通知', 'Updated instructions from: ~/.dsh/AGENTS.md\n\n# 本机环境约定', undefined, ''],
    ['后台任务通知', 'background job bash-123 finished [status: failed]', undefined, ''],
    ['子 agent 转述', 'Agent reviewer sent a message: 我看了', undefined, ''],
    // 2026-11-26 新增三类伪 user 消息
    ['审批策略通知', 'The user changed the approval policy from "ask the user for approval" to "never ask the user for approval".', 'user', ''],
    ['重复调用警告', 'Repeated tool call detected: - tool: job_output - consecutive_calls: 5', 'user', ''],
    ['重复调用警告2', 'You are repeating the exact same tool call with identical arguments. Carefully analyze', 'user', ''],
    ['压缩摘要', '## Primary Request and Intent\n\n- Original arc: deploy MOSS-Image', 'user', ''],
    ['checkpoint 壳', 'This is an automatically generated checkpoint condensing an earlier span', 'user', ''],
    ['checkpoint 残片', '</compacted-summary>', 'user', ''],
    ['状态行', '[状态] 2026-11-26 12:39 · 第 25 步', 'user', ''],
    // 助手正文里引用这些字样不能删
    ['助手引用压缩标题', '## Primary Request and Intent 这种标题是压缩摘要的，不是用户说的', 'assistant', '## Primary Request and Intent 这种标题是压缩摘要的，不是用户说的'],
    ['助手引用审批句', 'The user changed the approval policy 这行其实是系统通知', 'assistant', 'The user changed the approval policy 这行其实是系统通知'],
  ];
  for (const [name, input, role, want] of cases) {
    const got = fn(input, role);
    check('strip: ' + name, got === want, JSON.stringify(got));
  }
}

// 3) 本地归档服务（在跑才测；没跑跳过不算失败）
const base = 'http://127.0.0.1:8791';
const health = spawnSync('curl', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '3', base + '/'], { encoding: 'utf8' });
if (health.status === 0 && String(health.stdout).trim() === '200') {
  check('http root 200', true);
  const trav = spawnSync('curl', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--path-as-is', '--max-time', '3', base + '/..%2f..%2fWindows%2fwin.ini'], { encoding: 'utf8' });
  check('http traversal 400', String(trav.stdout).trim() === '400', String(trav.stdout).trim());
  const malformed = spawnSync('curl', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--path-as-is', '--max-time', '3', base + '/%ZZ'], { encoding: 'utf8' });
  check('http malformed 400', String(malformed.stdout).trim() === '400', String(malformed.stdout).trim());
  const after = spawnSync('curl', ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '3', base + '/'], { encoding: 'utf8' });
  check('http survives malformed', String(after.stdout).trim() === '200', String(after.stdout).trim());
} else {
  console.log('  skip http：8791 没在跑');
}

// 4) 写盘护栏 / 手记 / 收敛权重（v2.67）
{
  const os = await import('node:os');
  const {
    verifyAgentsWrite,
    appendPick,
    weightReport,
    syncOnce,
  } = await import('../index.js');
  const BEGIN = '<!-- MEMO:BEGIN 由 dsh-memo-sync 自动生成，勿手改 -->';
  const END = '<!-- MEMO:END -->';
  const mk = (inner) => '开头一段\n\n' + BEGIN + '\n\n' + inner + '\n\n' + END + '\n\n尾巴一段\n';

  const good = verifyAgentsWrite(mk('旧目录'), mk('新目录'));
  check('guard: 正常写入放行', good.ok === true, JSON.stringify(good));
  const outside = verifyAgentsWrite(mk('旧目录'), mk('新目录').replace('尾巴一段', '尾巴被改了'));
  check('guard: 块外被改要拦', outside.ok === false && /外面/.test(outside.why || ''), JSON.stringify(outside));
  const lostEnd = verifyAgentsWrite(mk('旧目录'), '开头\n\n' + BEGIN + '\n\n新目录\n');
  check('guard: 丢了 END 要拦', lostEnd.ok === false, JSON.stringify(lostEnd));
  const dup = verifyAgentsWrite(mk('旧目录'), mk('新目录') + '\n' + BEGIN + '\n');
  check('guard: 重复 BEGIN 要拦', dup.ok === false, JSON.stringify(dup));
  const empty = verifyAgentsWrite(mk('旧目录'), mk(''));
  check('guard: 空块要拦', empty.ok === false, JSON.stringify(empty));
  const first = verifyAgentsWrite('原本没有标记块\n', '原本没有标记块\n\n' + BEGIN + '\n\n第一次写\n\n' + END + '\n');
  check('guard: 首次插入放行', first.ok === true, JSON.stringify(first));

  // 手记：3 条上限 / 隐私拒写 / 今天没什么 / 月份分节
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-pick-'));
  const memoDir = path.join(tmp, '备忘录');
  fs.mkdirSync(memoDir, { recursive: true });
  const p1 = appendPick({ memoDir, memoPath: path.join(tmp, '备忘录.md'), date: '2026-11-26', items: ['今天把护栏写完了', '有点困'] });
  check('pick: 正常写 2 条', p1.ok && p1.written === 2, JSON.stringify(p1));
  const p2 = appendPick({ memoDir, memoPath: path.join(tmp, '备忘录.md'), date: '2026-11-26', items: ['第三条'] });
  check('pick: 同一天补到 3 条', p2.ok && p2.written === 1, JSON.stringify(p2));
  const p3 = appendPick({ memoDir, memoPath: path.join(tmp, '备忘录.md'), date: '2026-11-26', items: ['第四条'] });
  check('pick: 超过 3 条要拒', p3.ok === true && p3.skipped === true, JSON.stringify(p3));
  const p4 = appendPick({ memoDir, memoPath: path.join(tmp, '备忘录.md'), date: '2026-11-27', items: ['QQ 123456789 那人说的', '正常一条'] });
  check('pick: 号码拒写', p4.ok && p4.written === 1 && (p4.rejected || []).length === 1, JSON.stringify(p4));
  const p5 = appendPick({ memoDir, memoPath: path.join(tmp, '备忘录.md'), date: '2026-11-28', items: [] });
  check('pick: 空数组写今天没什么', p5.ok && p5.written === 1, JSON.stringify(p5));
  const body = fs.readFileSync(path.join(memoDir, '手记.md'), 'utf8');
  check('pick: 月份分节只一份', (body.match(/^## 2026-11$/gm) || []).length === 1, String((body.match(/^## .*/gm) || []).join(',')));
  check('pick: 落盘是 private + daily', /visibility: private/.test(body) && /layer: daily/.test(body), '');

  // 权重：公式 + 上限
  const w = weightReport(memoDir);
  check('weights: 手记进表', w.ok && w.total >= 1, JSON.stringify({ total: w.total }));
  const pickRow = (w.rows || []).find((r) => r.id === '手记');
  check('weights: 新条目 = 基准 + 新近度 2', pickRow && pickRow.weight === 3.5, JSON.stringify(pickRow));
  check('weights: 7 天内不淘汰', pickRow && pickRow.protected === true, JSON.stringify(pickRow?.protected));

  // 同步端到端：块写进去、块外不动、锁清掉、快照留下
  const agents = path.join(tmp, 'AGENTS.md');
  fs.writeFileSync(agents, '手写的一段\n\n不能动\n', 'utf8');
  const s1 = syncOnce({ memoDir, memoPath: path.join(tmp, '备忘录.md'), agentsPath: agents, lockFile: path.join(tmp, '.lock') });
  const after1 = fs.readFileSync(agents, 'utf8');
  check('sync: 写入成功', s1.ok === true && s1.changed === true, JSON.stringify(s1));
  check('sync: 块进去了', after1.includes(BEGIN) && after1.includes(END), '');
  check('sync: 块外原文还在', after1.startsWith('手写的一段\n\n不能动'), JSON.stringify(after1.slice(0, 40)));
  check('sync: 锁已释放', !fs.existsSync(path.join(tmp, '.lock')), '');
  check('sync: 留了快照', fs.existsSync(path.join(tmp, '.memo-bankups', 'agents')), '');
  const s2 = syncOnce({ memoDir, memoPath: path.join(tmp, '备忘录.md'), agentsPath: agents, lockFile: path.join(tmp, '.lock') });
  check('sync: 二次同步不重写', s2.ok === true && s2.changed === false, JSON.stringify(s2));
  // 独占锁：占着锁时同步要拒绝，而不是硬写
  fs.writeFileSync(path.join(tmp, '.lock'), 'x', 'utf8');
  const s3 = syncOnce({ memoDir, memoPath: path.join(tmp, '备忘录.md'), agentsPath: agents, lockFile: path.join(tmp, '.lock') });
  check('sync: 锁被占时拒绝写', s3.ok === false && /同步正在进行/.test(s3.reason || ''), JSON.stringify(s3));
  fs.rmSync(path.join(tmp, '.lock'), { force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 7) 跨会话在场：TTL、条数上限、群聊不带话题（v2.69）
{
  const fs2 = await import('node:fs');
  const os2 = await import('node:os');
  const path2 = await import('node:path');
  const { presenceLine } = await import('../index.js');
  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-presence-'));
  const now = Date.now();
  const write = (obj) => fs2.writeFileSync(path2.join(dir, '_presence.json'), JSON.stringify(obj), 'utf8');
  write({
    aaaaaaaa: { at: now - 60_000, topic: '在改向量索引' },
    bbbbbbbb: { at: now - 5 * 60_000, topic: '' },
    cccccccc: { at: now - 40 * 60_000, topic: '早就走了' },
  });
  const line = presenceLine(dir, now);
  check('presence: 只列 30 分钟内的', line.includes('aaaaaaaa') && line.includes('bbbbbbbb') && !line.includes('cccccccc'), line);
  check('presence: 带话题与相对时间', line.includes('在改向量索引') && line.includes('1 分钟前'), line);
  check('presence: 明说是别的会话', line.includes('别的会话'), '');
  write(Object.fromEntries(Array.from({ length: 6 }, (_, i) => ['s' + i + 'xxxxx', { at: now - i * 1000, topic: 't' }])));
  check('presence: 最多 4 条', (presenceLine(dir, now).match(/s\dxxxxx/g) || []).length === 4, presenceLine(dir, now));
  write({});
  check('presence: 空表不注入', presenceLine(dir, now) === '', presenceLine(dir, now));
  fs2.rmSync(dir, { recursive: true, force: true });
}

// 6) 隐私口径：host 模式下按会话判定，不听调用方声明（v2.68）
{
  const { resolveAudience } = await import('../index.js');
  const arg = { mode: 'arg', ownerSessions: [], defaultAudience: 'group' };
  check('privacy: arg 模式沿用声明（owner）', resolveAudience({ audience: 'owner' }, { sessionId: 'x' }, arg) === 'owner', '');
  check('privacy: arg 模式沿用声明（group）', resolveAudience({ audience: 'group' }, { sessionId: 'x' }, arg) === 'group', '');

  const host = { mode: 'host', ownerSessions: ['session-163983d6'], defaultAudience: 'group' };
  check('privacy: host 模式命中白名单 = owner', resolveAudience({ audience: 'group' }, { sessionId: 'session-163983d6-abc' }, host) === 'owner', '');
  check('privacy: host 模式不在白名单 = group（声明也压不住）', resolveAudience({ audience: 'owner' }, { sessionId: 'session-qq-group-1' }, host) === 'group', '');
  check('privacy: host 模式拿不到会话 id 时按默认', resolveAudience({ audience: 'owner' }, {}, host) === 'group', '');
  check('privacy: 默认值可设 owner（CLI 单机）', resolveAudience({}, {}, { ...host, defaultAudience: 'owner' }) === 'owner', '');
  check('privacy: ownerSessions 传字符串也认', resolveAudience({}, { sessionId: 'session-abc' }, { mode: 'host', ownerSessions: 'session-a, session-b', defaultAudience: 'group' }) === 'owner', '');
}

// 5) 纪要：思考型模型把预算吃光时要加倍预算重试（fake llm，不联网）
{
  const { digestText } = await import('../index.js');
  const mkCtx = (mkStream) => {
    let n = 0;
    return {
      get(name) {
        if (name === 'llm') return { stream: (opts) => mkStream(n++, opts) };
        if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) };
        return null;
      },
    };
  };
  const emptyTruncated = async function* () {
    yield { type: 'finish', reason: { kind: 'max-tokens' } };
  };
  const good = async function* () {
    yield { type: 'text-delta', text: '【重要】\n- 做完了\n【未完成】\n无\n【无关】\n略去 3 条' };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };
  const seen = [];
  const ctx = mkCtx((i, opts) => {
    seen.push(opts.maxTokens);
    return i === 0 ? emptyTruncated() : good();
  });
  const r = await digestText(ctx, '短文本');
  check('digest: 空正文+被截断 → 加倍预算重试', r.text.includes('【重要】') && seen[0] === 4000 && seen[1] === 8000, JSON.stringify(seen));
  check('digest: 重试一次就够（不多烧）', seen.length === 2, JSON.stringify(seen));

  // 一大块（15000 字）归纳不出来 → 对半切，各自 4000 就能过
  const mkLenCtx = (validFor, onCall) => ({
    get(name) {
      if (name === 'llm') return {
        stream: (opts) => {
          const len = opts.messages[0].content[0].text.length;
          const good = len <= validFor;
          if (onCall) onCall(len, good);
          return (async function* () {
            if (good) yield { type: 'text-delta', text: '【重要】\n- 一小段' };
            yield { type: 'finish', reason: { kind: good ? 'stop' : 'max-tokens' } };
          })();
        },
      };
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) };
      return null;
    },
  });
  const big = 'x'.repeat(40000);
  let longCalls = 0;
  const r3 = await digestText(mkLenCtx(9000, (len) => { if (len > 9000) longCalls += 1; }), big, { maxChars: 100, chunkChars: 15000, maxChunks: 4 });
  check('digest: 大块归纳不出来就切半', r3.text.includes('【重要】') && r3.chunks === 3, JSON.stringify({ chunks: r3.chunks, len: r3.text.length }));
  check('digest: 切半前不会在 8000 上反复撞墙', longCalls <= 3 * 2, String(longCalls));

  let calls = 0;
  const alwaysEmpty = {
    get(name) {
      if (name === 'llm') return { stream: () => { calls += 1; return emptyTruncated(); } };
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) };
      return null;
    },
  };
  let threw = false;
  try {
    await digestText(alwaysEmpty, big, { maxChars: 100, chunkChars: 15000, maxChunks: 4 });
  } catch {
    threw = true;
  }
  check('digest: 一直空就报错，不无限重试', threw && calls < 40, JSON.stringify({ threw, calls }));

  const ctx2 = mkCtx(() => emptyTruncated());
  const r2 = await digestText(ctx2, '短文本');
  check('digest: 一直空就返回空而不是死循环', r2.text === '' && r2.chunks === 1, JSON.stringify({ text: r2.text, chunks: r2.chunks }));
}

// 8) 注入预算超限时，要能说出「哪些没注入」（v2.69.1）
{
  const fs2 = await import('node:fs');
  const os2 = await import('node:os');
  const path2 = await import('node:path');
  const { buildIndex } = await import('../index.js');
  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-budget-'));
  const entries = Array.from({ length: 30 }, (_, i) => ({
    id: 'e' + String(i).padStart(2, '0'),
    name: 'e' + i + '.md',
    file: '',
    title: '条目' + i,
    tags: ['关键词甲', '关键词乙', '关键词丙'],
    order: i,
    layer: 'fact',
    visibility: 'shared',
    scope: '',
    bytes: 100,
    mtime: Date.now() - i * 1000,
  }));
  const out = buildIndex(entries, '', dir, '2026-01-01 00:00', 1200);
  const mark = '没注入的是';
  const tail = out.indexOf(mark) >= 0 ? out.slice(out.indexOf(mark)) : '';
  check('budget: 超预算时列出未注入的 id', mark && tail.length > 0, out.slice(-200));
  check('budget: 未注入那段里至少有一个真 id', /\`e\d\d\`/.test(tail), tail.slice(0, 160));
  fs2.rmSync(dir, { recursive: true, force: true });
}

// 9) 归档段索引：词元 + 跳过不命中的段（v2.70）
{
  const fs2 = await import('node:fs');
  const os2 = await import('node:os');
  const path2 = await import('node:path');
  const { segTokens, rebuildSegIndex, recallByCue } = await import('../index.js');

  const t = segTokens('Vector-memory 索引丢了 conversationKey 字段，哔哩哔哩。');
  check('segidx: 收中文单字', t.includes('索') && t.includes('哔'), JSON.stringify(t.slice(0, 8)));
  check('segidx: 收英文词并小写', t.includes('vector-memory') && t.includes('conversationkey'), JSON.stringify(t.slice(-4)));
  check('segidx: 不收标点空白', !t.includes('。') && !t.includes(' '), '');

  const root = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-segidx-'));
  const memoDir = path2.join(root, '备忘录');
  const archiveDir = path2.join(root, '.memo-archive');
  const s8 = path2.join(archiveDir, 'abc12345');
  fs2.mkdirSync(memoDir, { recursive: true });
  fs2.mkdirSync(s8, { recursive: true });
  fs2.writeFileSync(path2.join(s8, '01.md'), '## #1 用户\n\nvector-memory 索引丢了 conversationKey 字段\n', 'utf8');
  fs2.writeFileSync(path2.join(s8, '02.md'), '## #1 用户\n\n哔哩哔哩第二期分镜还没画完\n', 'utf8');

  const rb = rebuildSegIndex(memoDir, archiveDir);
  check('segidx: 重建数到 2 段', rb.segments === 2 && rb.indexFiles === 2, JSON.stringify(rb));

  const r1 = await recallByCue({ memoDir, archiveDir, cue: 'conversationKey' });
  check('segidx: 命中正确的段', r1.archive.length === 1 && /conversationKey/.test(JSON.stringify(r1.archive)), JSON.stringify(r1.archive).slice(0, 120));

  const r2 = await recallByCue({ memoDir, archiveDir, cue: 'conversationKey', includeRecent: true });
  check('segidx: 第二次跳过不相干的段', (r2.coverage?.archiveSkippedByIndex || 0) >= 1, JSON.stringify(r2.coverage));

  fs2.rmSync(root, { recursive: true, force: true });
}

// 10) 输出守卫：schema 没声明的字段被丢掉而不是让调用失败（v2.72）
{
  const { sanitizeOutput, MEMO_TOOLS, guardToolOutput } = await import('../index.js');

  const schema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      coverage: {
        type: 'object',
        additionalProperties: false,
        properties: { scanned: { type: 'number' } },
      },
      rows: {
        type: 'array',
        items: { type: 'object', additionalProperties: false, properties: { id: { type: 'string' } } },
      },
    },
  };

  const dropped = [];
  const out = sanitizeOutput({ ok: true, extra: 1, coverage: { scanned: 3, bogus: 1 }, rows: [{ id: 'a', nope: 1 }] }, schema, dropped);
  check('guard: 保留声明字段', out.ok === true && out.coverage.scanned === 3 && out.rows[0].id === 'a', JSON.stringify(out));
  check('guard: 丢掉未声明字段（含嵌套）', !('extra' in out) && !('bogus' in out.coverage) && !('nope' in out.rows[0]), JSON.stringify(dropped));
  check('guard: 记录被丢的字段路径', dropped.includes('extra') && dropped.includes('coverage.bogus') && dropped.includes('rows[0].nope'), JSON.stringify(dropped));

  const loose = sanitizeOutput({ ok: true, anything: 1 }, { type: 'object', properties: { ok: { type: 'boolean' } } }, []);
  check('guard: 没写 additionalProperties:false 就原样保留', loose.anything === 1, JSON.stringify(loose));

  let calls = 0;
  const fake = { name: 'fake', execute: async () => ({ ok: true, oops: 2 }), output: { schema } };
  const wrapped = guardToolOutput(fake);
  const v1 = await wrapped.execute({});
  const again = guardToolOutput(wrapped);
  const v2 = await again.execute({});
  calls += 1;
  check('guard: 包装后调用照常返回且已修剪', v1.ok === true && !('oops' in v1), JSON.stringify(v1));
  check('guard: 重复包装是幂等的', again === wrapped && v2.ok === true, 'calls=' + calls);

  // 加了工具就同步改这个数（v2.75 起 memo_supersede 是第 16 个）
  check('guard: 每个工具都声明了 output.schema', MEMO_TOOLS.length === 18 && MEMO_TOOLS.every((t) => t.output && t.output.schema), 'tools=' + MEMO_TOOLS.length);
}

// 11) 摘要模型解析：显式 > 配置 > 主模型（v2.73）
{
  const { resolveDigestModel } = await import('../index.js');
  const sel = { provider: 'deepseek', model: 'deepseek-chat' };

  const a = resolveDigestModel({ provider: 'ollama', model: 'qwen2.5:14b' }, sel, {});
  check('digest-model: 配置两个都填 → 用配置', a.provider === 'ollama' && a.model === 'qwen2.5:14b' && a.source === 'config', JSON.stringify(a));

  const b = resolveDigestModel({ provider: 'ollama', model: '' }, sel, {});
  check('digest-model: 只填一半 → 忽略，跟主模型', b.provider === 'deepseek' && b.source === 'default', JSON.stringify(b));

  const c = resolveDigestModel({ provider: 'ollama', model: 'qwen2.5:14b' }, sel, { provider: 'x', model: 'y' });
  check('digest-model: 显式参数优先于配置', c.provider === 'x' && c.source === 'opts', JSON.stringify(c));

  const d = resolveDigestModel({}, sel, {});
  check('digest-model: 不配 → 主模型（旧行为）', d.provider === 'deepseek' && d.model === 'deepseek-chat' && d.source === 'default', JSON.stringify(d));

  const e = resolveDigestModel({ provider: '  ', model: '  ' }, null, {});
  check('digest-model: 空白配置当没配；读不到主模型时返回空', e.provider === '' && e.model === '', JSON.stringify(e));
}

// 12) 段索引状态：数磁盘、比索引（v2.73.3）
{
  const fs2 = await import('node:fs');
  const os2 = await import('node:os');
  const path2 = await import('node:path');
  const { segIndexStatus, rebuildSegIndex } = await import('../index.js');

  const root = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-status-'));
  const memoDir = path2.join(root, '备忘录');
  const archiveDir = path2.join(root, '.memo-archive');
  const s8 = path2.join(archiveDir, 'abc12345');
  fs2.mkdirSync(memoDir, { recursive: true });
  fs2.mkdirSync(s8, { recursive: true });
  fs2.writeFileSync(path2.join(s8, '01.md'), '## #1 用户\n\n甲\n', 'utf8');
  fs2.writeFileSync(path2.join(s8, '02.md'), '## #1 用户\n\n乙\n', 'utf8');

  const before = segIndexStatus(memoDir, archiveDir);
  check('status: 没索引时磁盘 2 段、未入索引 2', before.segments === 2 && before.missing === 2 && before.indexFiles === 0, JSON.stringify(before));

  rebuildSegIndex(memoDir, archiveDir);
  const after = segIndexStatus(memoDir, archiveDir);
  check('status: 重建后对齐（missing=0 stale=0）', after.segments === 2 && after.indexFiles === 2 && after.missing === 0 && after.stale === 0, JSON.stringify(after));

  fs2.appendFileSync(path2.join(s8, '02.md'), '新增一行\n', 'utf8');
  const dirty = segIndexStatus(memoDir, archiveDir);
  check('status: 改过的段算过期', dirty.stale === 1 && dirty.missing === 0, JSON.stringify(dirty));

  fs2.rmSync(root, { recursive: true, force: true });
}

// 13) 分页窗口是 16 KB（v2.74.2 修回；曾漂到 3000 字节）
{
  const { readBodyPage } = await import('../index.js');
  const line = 'x'.repeat(99) + '\n';           // 每行 100 字节
  const small = line.repeat(150);               // 15 KB：一页装得下
  const p1 = readBodyPage(small);
  check('paging: 15 KB 不分页', p1.text.length === small.length && p1.next === null, 'len=' + p1.text.length);

  const big = line.repeat(300);                 // 30 KB：必须分两页以上
  const p2 = readBodyPage(big);
  const size = Buffer.byteLength(p2.text, 'utf8');
  check('paging: 30 KB 一页约 16 KB', size <= 16000 && size > 15000, 'bytes=' + size);
  check('paging: 有下一页游标', typeof p2.next === 'string', String(p2.next));

  const p3 = readBodyPage(big, { cursor: p2.next });
  check('paging: 翻页能接上', p3.from === p2.to && p3.text.length > 0, JSON.stringify({ from: p3.from, to: p3.to }));
}

// 14) supersede：整条覆盖 + 备份（v2.75）
{
  const fs2 = await import('node:fs');
  const os2 = await import('node:os');
  const path2 = await import('node:path');
  const { supersedeEntry } = await import('../index.js');

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-supersede-'));
  const memoPath = path2.join(dir, 'MEMO.md');
  const memoDir = path2.join(dir, 'memo');
  fs2.mkdirSync(memoDir);
  const put = (id, title, body, extra = '') =>
    fs2.writeFileSync(path2.join(memoDir, id + '.md'), `---\ntitle: ${title}\n${extra}---\n\n# ${title}\n\n${body}\n`);
  put('t1', '测试条目', '旧内容 A');
  put('p1', '私密条目', '私密 B', 'visibility: private\n');
  const opts = { memoPath, memoDir, root: dir };

  const r1 = supersedeEntry({ ...opts, query: 't1', body: '新内容 C' });
  const text = fs2.readFileSync(path2.join(memoDir, 't1.md'), 'utf8');
  check('supersede: 整条覆盖成新正文', r1.ok && text.includes('新内容 C') && !text.includes('旧内容 A'), JSON.stringify(r1));
  check('supersede: front-matter 记了 updated', /^updated: \d{4}-\d\d-\d\d$/m.test(text), text.split('\n').slice(0, 5).join('|'));
  check('supersede: 旧内容留在备份里', !!r1.backup && fs2.existsSync(path2.join(dir, r1.backup)) && fs2.readFileSync(path2.join(dir, r1.backup), 'utf8').includes('旧内容 A'), String(r1.backup));

  const r2 = supersedeEntry({ ...opts, query: 't1', body: '   ' });
  check('supersede: 空正文拒绝', !r2.ok && r2.reason === 'body-empty', JSON.stringify(r2));

  const r3 = supersedeEntry({ ...opts, query: '根本没有这条', body: 'x' });
  check('supersede: 条目不存在', !r3.ok && r3.reason === 'no-entry', JSON.stringify(r3));

  const r4 = supersedeEntry({ ...opts, query: 'p1', body: 'x', audience: 'group' });
  check('supersede: 群聊不能覆盖私密条目', !r4.ok && r4.private === true, JSON.stringify(r4));

  // 连改三次：备份名精确到秒，同一秒里也必须各留一份（曾经只到分钟，会覆盖掉上一份）
  const backups = () => fs2.readdirSync(path2.join(dir, '.memo-bankups')).filter((n) => n.endsWith('.md'));
  const before = backups().length;
  for (let i = 0; i < 3; i += 1) supersedeEntry({ ...opts, query: 't1', body: '第 ' + i + ' 次' });
  const list = backups().slice(before);
  check('supersede: 连改三次留三份备份', list.length === 3 && new Set(list).size === 3, JSON.stringify(list));
  check('supersede: 备份名带秒', list.every((n) => /T\d{6}(-\d+)?\.md$/.test(n)), JSON.stringify(list));

  // 内容与最新一份备份相同就不重复写（纯省盘，不丢信息）
  const beforeDedupe = backups().length;
  supersedeEntry({ ...opts, query: 't1', body: '内容 D' }); // 备份改前正文
  supersedeEntry({ ...opts, query: 't1', body: '内容 D' }); // 备份「内容 D」那一版
  supersedeEntry({ ...opts, query: 't1', body: '内容 D' }); // 正文没变，最新备份里已经是它 → 跳过
  const dedupeList = backups().slice(beforeDedupe);
  check('supersede: 内容没变不重复备份', dedupeList.length === 2, JSON.stringify(dedupeList));

  fs2.rmSync(dir, { recursive: true, force: true });
}

// 14b) BUILD 字符串不能和 package.json 版本脱节（v2.76.8）
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const m = src.match(/const BUILD = '([^']+)'/);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  check('BUILD: 与 package.json 版本一致', Boolean(m) && m[1].startsWith(pkg.version), m ? m[1] + ' vs ' + pkg.version : 'BUILD 未找到');
}

// 15) 模型路由决策（v2.76）
{
  const { decideRoute, sessionAudience, probeLocalModel, parseModelList } = await import('../index.js');
  const r = (o) => decideRoute(o).route;
  check('route: auto 本地可用走本地', r({ mode: 'auto', audience: 'owner', localOk: true, hasLocalModel: true }) === 'local');
  check('route: auto 本地挂了 owner 降级在线', r({ mode: 'auto', audience: 'owner', localOk: false, hasLocalModel: false }) === 'cloud');
  check('route: auto 本地挂了 group 拦截', r({ mode: 'auto', audience: 'group', localOk: false, hasLocalModel: false }) === 'blocked');
  check('route: auto 探到服务但没这个模型', r({ mode: 'auto', audience: 'owner', localOk: true, hasLocalModel: false }) === 'cloud');
  check('route: local 强制本地，挂了就拦', r({ mode: 'local', audience: 'owner', localOk: false, hasLocalModel: false }) === 'blocked');
  check('route: cloud 只给 owner', r({ mode: 'cloud', audience: 'owner', localOk: false, hasLocalModel: false }) === 'cloud' && r({ mode: 'cloud', audience: 'group', localOk: true, hasLocalModel: true }) === 'blocked');
  check('route: 没配 mode 保持旧行为', r({ mode: '', audience: 'group', localOk: true, hasLocalModel: true }) === 'cloud');

  const host = { mode: 'host', ownerSessions: ['session-abc'], defaultAudience: 'group' };
  const arg = { mode: 'arg', ownerSessions: [], defaultAudience: 'group' };
  check('audience: host 命中白名单=owner', sessionAudience('session-abc-1', host) === 'owner');
  check('audience: host 不在白名单=group', sessionAudience('session-zzz', host) === 'group');
  check('audience: arg 模式一律 owner', sessionAudience('session-zzz', arg) === 'owner');
  check('audience: 拿不到 id 按默认', sessionAudience('', host) === 'group');
  check('route: 探针函数已导出', typeof probeLocalModel === 'function');
  check('probe: ollama 解析 models[].name', JSON.stringify(parseModelList('ollama', { models: [{ name: 'qwen2.5:7b-instruct' }, { name: '' }] })) === '["qwen2.5:7b-instruct"]');
  check('probe: openai 解析 data[].id', JSON.stringify(parseModelList('openai', { data: [{ id: 'qwen2.5-7b-instruct' }, { id: '' }] })) === '["qwen2.5-7b-instruct"]');
  check('probe: 空返回不算模型', parseModelList('openai', {}).length === 0 && parseModelList('ollama', { models: [] }).length === 0);
}

// 16) 摘要看门狗（v2.76.1）
{
  const { drainStream } = await import('../index.js');
  const stuck = { stream: () => (async function* () { yield { type: 'text-delta', text: 'a' }; await new Promise(() => {}); })() };
  let msg = '';
  try { await drainStream(stuck, {}, 80); } catch (e) { msg = String(e?.message || e); }
  check('watchdog: 卡住的流按超时抛错', /model-timeout/.test(msg), msg);

  const quick = { stream: () => (async function* () { yield { type: 'text-delta', text: 'hi' }; yield { type: 'finish', reason: { kind: 'stop' } }; })() };
  const r = await drainStream(quick, {}, 1000);
  check('watchdog: 正常流不受影响', r.out === 'hi' && r.finishKind === 'stop', JSON.stringify(r));

  const errStream = { stream: () => (async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom' } } }; })() };
  let emsg = '';
  try { await drainStream(errStream, {}, 1000); } catch (e) { emsg = String(e?.message || e); }
  check('watchdog: 流内错误照旧抛出', emsg === 'boom', emsg);

  let aborted = false;
  const hang = { stream: (args) => { args.signal?.addEventListener('abort', () => { aborted = true; }); return (async function* () { await new Promise(() => {}); })(); } };
  try { await drainStream(hang, {}, 80); } catch {}
  check('watchdog: 超时会 abort 请求', aborted === true);
}

// 17) 日志轮转 + 段索引自愈（v2.76.3）
{
  const fs2 = await import('node:fs');
  const os2 = await import('node:os');
  const path2 = await import('node:path');
  const { rotateLogIfNeeded, rebuildSegIndex, segIndexStatus, healSegIndex } = await import('../index.js');

  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-log-'));
  const log = path2.join(dir, 'memo.log');
  fs2.writeFileSync(log, 'x'.repeat(2000));
  check('log: 没超上限不轮转', rotateLogIfNeeded(log, 5000) === false && fs2.existsSync(log));
  fs2.writeFileSync(log, 'y'.repeat(6000));
  const rotated = rotateLogIfNeeded(log, 5000);
  check('log: 超上限轮转到 .1', rotated === true && !fs2.existsSync(log) && fs2.statSync(log + '.1').size === 6000);
  fs2.rmSync(dir, { recursive: true, force: true });

  const idir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'memo-heal-'));
  const arch = path2.join(idir, 'arch');
  fs2.mkdirSync(path2.join(arch, 'abc12345'), { recursive: true });
  const seg = path2.join(arch, 'abc12345', '01.md');
  fs2.writeFileSync(seg, 'hello 记忆');
  rebuildSegIndex(idir, arch);
  check('索引: 重建后不脏', segIndexStatus(idir, arch).stale === 0);
  fs2.writeFileSync(seg, 'hello 记忆（改过之后变长了）');
  check('索引: 改过之后算脏', segIndexStatus(idir, arch).stale === 1);
  const healed = healSegIndex(idir, arch);
  check('索引: heal 修好脏条目', healed.fixed === 1 && segIndexStatus(idir, arch).stale === 0, JSON.stringify(healed));
  fs2.rmSync(idir, { recursive: true, force: true });
}

// 5) 真跑一次轮转：造个假摘要把 24KB 撑爆，看新文件头还带不带 private
{
  const { __internals } = await import('../index.js');
  const { appendDigest } = __internals;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-digest-'));
  const file = path.join(d, '对话摘要.md');
  const legacy = '---\nid: 对话摘要\ntitle: 对话摘要\ntags: 对话, 摘要\norder: 20\n---\n\n# 对话摘要\n\n## 旧段\n\n' + '甲'.repeat(300);
  fs.writeFileSync(file, legacy);
  appendDigest(d, '第一条假摘要', { sessionId: 'abcd1234' });
  const raw1 = fs.readFileSync(file, 'utf8');
  check('digest: 旧头被补成 private', /^visibility:\s*private/m.test(raw1.split('\n\n')[0]), raw1.split('\n\n')[0].slice(0, 80));
  const pad = '\n## 撑量\n\n' + '乙'.repeat(25000) + '\n';
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + pad);
  const before = fs.statSync(file).size;
  appendDigest(d, '第二条假摘要', { sessionId: 'abcd1234' });
  const raw2 = fs.readFileSync(file, 'utf8');
  const archDir = path.join(d, '_archive');
  const archived = fs.existsSync(archDir) ? fs.readdirSync(archDir).filter((f) => f.startsWith('对话摘要')) : [];
  check('digest: 撑到 24KB 真的触发轮转', before > 24 * 1024 && archived.length === 1, 'before=' + before + ' archived=' + archived.length);
  check('digest: 轮转后新文件头 private', /^visibility:\s*private/m.test(raw2.split('\n\n')[0]), raw2.split('\n\n')[0].slice(0, 80));
  check('digest: 轮转后新文件头 layer daily', /^layer:\s*daily/m.test(raw2.split('\n\n')[0]));
  check('digest: 轮转后没有残留旧内容', !/撑量/.test(raw2));
  fs.rmSync(d, { recursive: true, force: true });
}

// 4) 对话摘要的头必须带 private：轮转会从 DIGEST_HEADER 重建，漏了就让摘要掉成多人可读
{
  const h = src.match(/const DIGEST_HEADER = \[[\s\S]*?\]\.join/);
  check('digest: 表头 visibility private', !!h && /"visibility: private"/.test(h[0]), h ? 'header 缺 private' : 'DIGEST_HEADER 没找到');
  check('digest: 表头 layer daily', !!h && /"layer: daily"/.test(h[0]), 'header 缺 layer');
  const guard = /if \(!\/\^visibility:\\s\*private\/m\.test\(headFront\)\) head = head\.replace\(\/\^---\\n\/, "---\\nvisibility: private\\n"\);/;
  check('digest: 旧表头补 private 的守卫在', guard.test(src), '找不到守卫代码');
  const fake = '---\nid: 对话摘要\norder: 20\n---\n\n# 对话摘要\n';
  const fixed = /^visibility:\s*private/m.test(fake.split('\n\n')[0]) ? fake : fake.replace(/^---\n/, '---\nvisibility: private\n');
  check('digest: 守卫对旧头生效', /^visibility:\s*private/m.test(fixed.split('\n\n')[0]) && fixed.startsWith('---\nvisibility: private'));
}

// 6) 首次安装：目录和旧单文件都不存在时，apply 要自己把目录建起来，不然会静默降级成单文件
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-fresh-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  const md = path.join(root, '备忘录.md');
  const agents = path.join(root, 'AGENTS.md');
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: md, agentsPath: agents });
  check('fresh: 自动建明细目录', fs.existsSync(dir));
  const r = m.appendMemo({ memoDir: dir, text: '首次安装自检', topic: 'changelog' });
  // 目录模式也会往 备忘录.md 同步一份镜像，所以不能拿「md 不存在」当判据，看 mode 和明细文件
  check('fresh: 写进目录（mode=index）', r?.mode === 'index', JSON.stringify({ mode: r?.mode }));
  check('fresh: 明细文件已生成', fs.existsSync(path.join(dir, 'changelog.md')));
  check('fresh: AGENTS 有注入块', /MEMO:BEGIN/.test(fs.readFileSync(agents, 'utf8')));

  // 老用户（只有单文件、没有目录）不能被强行搬走
  const legacyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-legacy-'));
  const ld = path.join(legacyRoot, '备忘录');
  const lm = path.join(legacyRoot, '备忘录.md');
  fs.writeFileSync(lm, '# 环境备忘\n\n- 老内容\n');
  m.apply(ctx, { memoDir: ld, memoPath: lm, agentsPath: path.join(legacyRoot, 'AGENTS.md') });
  check('legacy: 已有单文件时不建目录', !fs.existsSync(ld));
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(legacyRoot, { recursive: true, force: true });
}

// 7) 关键词只做提示，不替人猜：未命中回 candidates，写操作拒绝并附候选
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-cand-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  m.appendMemo({ memoDir: dir, text: '虚拟机没开成：没有管理员权限，WSL 也没有发行版', topic: 'changelog' });
  const miss = m.readEntry({ memoDir: dir, query: 'WSL' });
  check('候选: 正文词未命中但给出 candidates', miss?.found === false && (miss?.candidates ?? []).some((c) => c.id === 'changelog'), JSON.stringify(miss?.candidates ?? null));
  const sup = m.supersedeEntry({ memoDir: dir, query: 'WSL', body: '# 覆盖测试' });
  check('候选: 写操作拒绝而不是猜', sup?.ok === false && sup?.changed === false && sup?.reason === 'no-entry');
  check('候选: 写操作也带 candidates', (sup?.candidates ?? []).some((c) => c.id === 'changelog'));
  check('候选: 准确 id 仍然可读', m.readEntry({ memoDir: dir, query: 'changelog' })?.found === true);
  fs.rmSync(root, { recursive: true, force: true });
}

// 8) 条目多了：目录要诚实说明挤掉了谁，core 不能被新条目挤掉，memo_list 要能分页
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-scale-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  // 一条很老的 core + 300 条很新的普通条目
  const core = path.join(dir, 'zz-core.md');
  fs.writeFileSync(core, '---\nid: zz-core\ntitle: 核心原则\nlayer: core\ntags: 原则\norder: 1\n---\n\n# 核心原则\n\n不要删。\n');
  const old = Date.now() - 400 * 86400000;
  fs.utimesSync(core, old / 1000, old / 1000);
  for (let i = 0; i < 300; i++) {
    fs.writeFileSync(path.join(dir, 'n' + i + '.md'), '---\nid: n' + i + '\ntitle: 普通条目 ' + i + '\ntags: 记忆\norder: ' + (i + 2) + '\n---\n\n# 普通条目 ' + i + '\n\n正文\n');
  }
  const entries = m.listEntries(dir);
  const idx = m.buildIndex(entries, { total: entries.length, enabled: entries.length, thirdParty: 0 }, dir, Date.now(), 8192);
  check('规模: 目录说明挤掉了谁', /没注入的是/.test(idx));
  check('规模: 老 core 条目没被挤掉', /\| \d+ \| (?:⏳ |🔒 )*核心原则 \|/.test(idx), 'core 行不见了');
  const list = m.MEMO_TOOLS.find((t) => t.name === 'memo_list');
  const page1 = await list.execute({ limit: 10, offset: 0 }, {});
  const page2 = await list.execute({ limit: 10, offset: 10 }, {});
  check('规模: memo_list 默认分页', page1.shown === 10 && page1.total === 301 && typeof page1.note === 'string', JSON.stringify({ shown: page1.shown, total: page1.total }));
  check('规模: offset 能翻页', page2.entries[0]?.id !== page1.entries[0]?.id && page2.offset === 10);
  fs.rmSync(root, { recursive: true, force: true });
}

// 9) memo_read 包装层：分页游标、候选提示不能被白名单丢掉
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-wrap-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  const exec = { sessionId: 'abcd1234' };
  await T.memo_append.execute({ text: '长条目 ' + '甲'.repeat(20000), topic: '长文' }, exec);
  const p1 = await T.memo_read.execute({ query: '长文' }, exec);
  check('包装层: 分页游标没被丢', p1.truncated === true && typeof p1.next === 'string', JSON.stringify({ truncated: p1.truncated, next: p1.next }));
  const p2 = await T.memo_read.execute({ query: '长文', cursor: p1.next }, exec);
  check('包装层: cursor 能翻到下一页', typeof p2.text === 'string' && p2.from === p1.to);
  await T.memo_append.execute({ text: '虚拟机没开成，WSL 没有发行版', topic: '记录' }, exec);
  const miss = await T.memo_read.execute({ query: 'WSL' }, exec);
  check('包装层: 候选提示透传到工具输出', (miss.candidates ?? []).some((c) => c.id === '记录') && typeof miss.hint === 'string');
  fs.rmSync(root, { recursive: true, force: true });
}

// 10) 改名 + 「没找到」话术统一（read/edit/supersede 同一套）
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-msg-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const names = m.MEMO_TOOLS.map((t) => t.name);
  check('改名: 段索引叫 memo_archive_index', names.includes('memo_archive_index') && !names.includes('memo_index'), names.join(','));
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  await T.memo_append.execute({ text: '虚拟机没开成，WSL 没有发行版', topic: '记录' }, { sessionId: 'abcd1234' });
  const miss = await T.memo_read.execute({ query: 'WSL' }, { sessionId: 'abcd1234' });
  const readText = T.memo_read.output.render({ query: 'WSL' }, miss).map((x) => x.text).join(' ');
  check('话术: read 未命中含 query 和候选', readText.includes('没找到这个条目') && readText.includes('记录'), readText.slice(0, 80));
  const sup = await T.memo_supersede.execute({ query: 'WSL', body: '# x' }, { sessionId: 'abcd1234' });
  const supText = T.memo_supersede.output.render({ query: 'WSL' }, sup).map((x) => x.text).join(' ');
  check('话术: supersede 与 read 同一套措辞', supText.includes('没找到这个条目') && supText.includes('记录'), supText.slice(0, 80));
  fs.rmSync(root, { recursive: true, force: true });
}

// 11) 备份可看可回滚（P1）；并发提醒进注入块（P6）
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-bak-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  const agents = path.join(root, 'AGENTS.md');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: agents });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  const exec = { sessionId: 'abcd1234' };
  await T.memo_append.execute({ text: '原始结论：服务已停止', topic: '状态' }, exec);
  await T.memo_edit.execute({ query: '状态', find: '服务已停止', replace: '服务在跑' }, exec);
  const list = await T.memo_backup.execute({ action: 'list' }, exec);
  check('备份: 列得出历史版本', (list.entries ?? []).length >= 1 && list.entries[0].id === '状态', JSON.stringify(list.entries?.[0] ?? null));
  const one = await T.memo_backup.execute({ action: 'read', file: list.entries[0].file }, exec);
  check('备份: 能读到旧内容', String(one.text).includes('服务已停止'));
  const back = await T.memo_backup.execute({ action: 'restore', file: list.entries[0].file }, exec);
  const now = m.readEntry({ memoDir: dir, query: '状态' });
  check('备份: restore 写回旧内容', back.ok === true && String(now.text).includes('服务已停止') && !String(now.text).includes('服务在跑'));
  const list2 = await T.memo_backup.execute({ action: 'list' }, exec);
  check('备份: 回滚前也备份了当前内容', (list2.entries ?? []).length >= 2);
  const grouped = await T.memo_backup.execute({ action: 'list', audience: 'group' }, { sessionId: 'abcd1234' });
  check('备份: group 模式拒绝', grouped.ok === false && grouped.reason === 'private');
  // P6：两个会话 30 分钟内碰同一文件 → 注入块里出现提醒
  const touch = { aaaa1111: { files: ['src/x.ts'], at: Date.now() }, bbbb2222: { files: ['src/x.ts'], at: Date.now() } };
  fs.writeFileSync(path.join(dir, '_touch.json'), JSON.stringify(touch));
  m.syncOnce({ memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: agents, maxBytes: 8192 });
  const injected = fs.readFileSync(agents, 'utf8');
  check('并发提醒: 进 AGENTS 注入块', injected.includes('并发提醒') && injected.includes('src/x.ts'), injected.slice(-200));
  fs.rmSync(root, { recursive: true, force: true });
}

// 12) P2 冲突提示（memo_lint）+ P4 自动归档（memo_weights apply）
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-lintw-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  const exec = { sessionId: 'abcd1234' };
  fs.writeFileSync(path.join(dir, '状态.md'), '---\nid: 状态\ntitle: 状态\ntags: 状态\nlayer: fact\norder: 1\n---\n\n# 状态\n\n- 2026-11-01 服务已停止\n- 2026-11-20 服务在跑\n');
  const lint = await T.memo_lint.execute({}, exec);
  check('冲突: 同一段互斥状态被报出来', lint.conflictCount >= 1 && (lint.conflicts ?? []).some((c) => c.id === '状态'), JSON.stringify(lint.conflicts ?? []).slice(0, 120));
  // 反向用例：不同主语的互斥词不该算冲突（真实库里「已停止但文件保留」vs 标题「还在跑的东西」就是这种）
  fs.writeFileSync(path.join(dir, '误报.md'), '---\nid: 误报\ntitle: 误报\ntags: 测试\nlayer: fact\norder: 9\n---\n\n# 误报\n\n# 还在跑的东西\n\n- SnowLuma 已停止但文件保留\n');
  const lint2 = m.conflictScan(dir);
  check('冲突: 不同主语不误报', !lint2.some((c) => c.id === '误报'), JSON.stringify(lint2.map((c) => c.id)));
  fs.rmSync(path.join(dir, '误报.md'), { force: true });
  const lintText = T.memo_lint.output.render({}, lint).map((x) => x.text).join(' ');
  check('冲突: 渲染里给出处置建议', lintText.includes('memo_supersede'), lintText.slice(0, 100));
  // P4：造超限的 daily 层（cap 12），且都超过 7 天保护期
  const old = Date.now() - 30 * 86400000;
  for (let i = 0; i < 15; i += 1) {
    const f = path.join(dir, 'd' + i + '.md');
    fs.writeFileSync(f, '---\nid: d' + i + '\ntitle: 日常 ' + i + '\ntags: 日记\nlayer: daily\norder: ' + (i + 2) + '\n---\n\n# 日常 ' + i + '\n\n流水\n');
    fs.utimesSync(f, old / 1000, old / 1000);
  }
  const dry = await T.memo_weights.execute({}, exec);
  check('归档: 默认只报告不改', dry.suggest.length > 0 && dry.applied === undefined, JSON.stringify({ suggest: dry.suggest.length, applied: dry.applied }));
  const applied = await T.memo_weights.execute({ apply: true, limit: 3 }, exec);
  const archived = fs.readdirSync(path.join(dir, '_archive')).filter((f) => f.endsWith('.md')).length;
  check('归档: apply 真的移走 3 条', applied.applied === 3 && archived === 3, JSON.stringify({ applied: applied.applied, archived }));
  fs.rmSync(root, { recursive: true, force: true });
}

// 13) P3 导入导出：整包搬走再搬回来，原文不变
{
  const rootA = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-exp-'));
  const rootB = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-imp-'));
  process.env.DSH_MEMO_LOG = path.join(rootA, 'memo.log');
  const dirA = path.join(rootA, '备忘录');
  fs.mkdirSync(path.join(dirA, '_archive'), { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dirA, memoPath: path.join(rootA, '备忘录.md'), agentsPath: path.join(rootA, 'AGENTS.md') });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  const exec = { sessionId: 'abcd1234' };
  await T.memo_append.execute({ text: '导出测试：第一条', topic: '甲' }, exec);
  await T.memo_append.execute({ text: '导出测试：第二条', topic: '乙' }, exec);
  fs.writeFileSync(path.join(dirA, '_archive', 'old.md'), '---\nid: old\ntitle: 旧条目\n---\n\n# 旧条目\n\n归档内容\n');
  const exp = await T.memo_transfer.execute({ action: 'export', path: path.join(rootA, 'bag.json') }, exec);
  check('搬运: 导出包含明细和归档', exp.ok === true && exp.total >= 3, JSON.stringify({ total: exp.total, bytes: exp.bytes }));
  const dirB = path.join(rootB, '备忘录');
  fs.mkdirSync(dirB, { recursive: true });
  m.apply(ctx, { memoDir: dirB, memoPath: path.join(rootB, '备忘录.md'), agentsPath: path.join(rootB, 'AGENTS.md') });
  const imp = await T.memo_transfer.execute({ action: 'import', path: path.join(rootA, 'bag.json') }, exec);
  check('搬运: 导入写入全部', imp.ok === true && imp.written === exp.total, JSON.stringify({ written: imp.written, skipped: imp.skipped }));
  check('搬运: 内容一致', String(m.readEntry({ memoDir: dirB, query: '甲' }).text).includes('导出测试：第一条'));
  const again = await T.memo_transfer.execute({ action: 'import', path: path.join(rootA, 'bag.json') }, exec);
  check('搬运: 再导一次默认跳过', again.written === 0 && again.skipped === exp.total);
  fs.rmSync(rootA, { recursive: true, force: true });
  fs.rmSync(rootB, { recursive: true, force: true });
}

// 14) P0 归属三档：owner / shared / group:<群号>
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-aud-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  const exec = { sessionId: 'abcd1234' };
  await T.memo_append.execute({ text: '只给主人看的事', topic: '主人事', audienceTag: 'owner' }, exec);
  await T.memo_append.execute({ text: '可以公开的事', topic: '公开事', audienceTag: 'shared' }, exec);
  await T.memo_append.execute({ text: '一群的事', topic: '一群事', audienceTag: 'room:111' }, exec);
  await T.memo_append.execute({ text: '默认的事', topic: '默认事' }, exec);
  const g = (q, room) => T.memo_read.execute({ query: q, audience: 'group', room }, exec);
  check('归属: owner 条目群聊读不到', (await g('主人事', '111')).found === false);
  check('归属: shared 条目群聊能读', (await g('公开事', '111')).found === true);
  check('归属: 本群条目本群能读', (await g('一群事', '111')).found === true);
  check('归属: 别的群读不到本群条目', (await g('一群事', '222')).found === false);
  check('归属: 不传 tag 保持旧行为（群可读）', (await g('默认事', '111')).found === true);
  check('归属: owner 场景全都能读', (await T.memo_read.execute({ query: '主人事' }, exec)).found === true);
  const listed = await T.memo_list.execute({ audience: 'group', room: '111' }, exec);
  const ids = (listed.entries ?? []).map((e) => e.id);
  // 旧写法 group:<id> 要当 room:<id> 一样能读
  fs.writeFileSync(path.join(dir, '旧写法.md'), '---\nid: 旧写法\ntitle: 旧写法\nlayer: fact\norder: 99\naudience: group:111\n---\n\n# 旧写法\n\n旧标签\n');
  check('归属: 旧 group:<id> 标签仍可读', (await g('旧写法', '111')).found === true);
  check('归属: group 列表按归属过滤', ids.includes('公开事') && ids.includes('一群事') && !ids.includes('主人事'), JSON.stringify(ids));
  const rec = await T.memo_recall.execute({ cue: '只给主人看', audience: 'group', room: '111' }, exec);
  check('归属: group 召回不泄露 owner', !(rec.entries ?? []).some((e) => e.id === '主人事'));
  fs.rmSync(root, { recursive: true, force: true });
}

// 15) 损坏的 JSON 要留证据（改名 .corrupt-*），不能静默当空
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-corrupt-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  await T.memo_append.execute({ text: '一条普通记忆', topic: '普通' }, { sessionId: 'abcd1234' });
  fs.writeFileSync(path.join(dir, '_stats.json'), '{ 这不是 JSON');
  const rec = await T.memo_recall.execute({ cue: '一条普通记忆' }, { sessionId: 'abcd1234' });
  const corrupt = fs.readdirSync(dir).filter((f) => f.startsWith('_stats.json.corrupt-'));
  check('损坏 JSON: 不抛错、照常召回', Array.isArray(rec.entries) && corrupt.length === 1, JSON.stringify({ corrupt, ok: rec.ok }));
  const log = fs.readFileSync(path.join(root, 'memo.log'), 'utf8');
  check('损坏 JSON: 日志留了 WARN', /WARN json-corrupt stats/.test(log));
  fs.writeFileSync(path.join(dir, '_touch.json'), 'oops');
  const board = await T.memo_board.execute({}, { sessionId: 'abcd1234' });
  check('损坏 JSON: 看板也不炸', board.ok === true && fs.readdirSync(dir).some((f) => f.startsWith('_touch.json.corrupt-')));
  fs.rmSync(root, { recursive: true, force: true });
}

// 16) 每轮落盘：助手说完一轮就把原话写进 .memo-archive，不等摘要
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-flush-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const { flushArchiveSoon, rememberEvent } = m.__internals;
  rememberEvent('abcd1234', 'user', '这句话必须被留住');
  rememberEvent('abcd1234', 'assistant', '我答一句');
  const wrote = flushArchiveSoon('abcd1234');
  const archDir = path.join(root, '.memo-archive', 'abcd1234');
  const files = fs.existsSync(archDir) ? fs.readdirSync(archDir).filter((f) => f.endsWith('.md')) : [];
  check('每轮落盘: 不等摘要就写出原话', wrote === true && files.length >= 1, JSON.stringify({ wrote, files }));
  const text = files.map((f) => fs.readFileSync(path.join(archDir, f), 'utf8')).join('\n');
  check('每轮落盘: 内容确实是那句话', text.includes('这句话必须被留住'));
  check('每轮落盘: 1.5s 内不重复写', flushArchiveSoon('abcd1234') === false);
  // trace：archive 事件真的写出来了（之前 s8 声明前使用 → TDZ 被 catch 吞掉，一条都没有）
  const tr1 = m.traceSummary(root, 1);
  check('trace: archive 事件已写出', (tr1.byType.archive ?? 0) >= 1, JSON.stringify(tr1.byType));
  fs.rmSync(root, { recursive: true, force: true });
}

// 17) 慢本地模型：超时先加倍重试，别把「慢」当「坏」
{
  process.env.DSH_MEMO_TEST = '1';
  const m = await import('../index.js');
  const esc = m.escalateTimeout;
  check('慢模型: 120s → 240s', esc(120_000, 600_000) === 240_000);
  check('慢模型: 480s → 600s（封顶）', esc(480_000, 600_000) === 600_000);
  check('慢模型: 到顶后返回 0（该判死了）', esc(600_000, 600_000) === 0);
  check('慢模型: 没设上限就一直翻倍', esc(120_000, 0) === 240_000);
}

// 18) 捕获边界脱敏：密钥不进原话归档（借 dsh-prime-memory 的 redact）
{
  process.env.DSH_MEMO_TEST = '1';
  const m = await import('../index.js');
  const r = m.redactSecrets;
  const key = 'sk-' + 'a'.repeat(32);
  const cases = [
    ['PEM 私钥', '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----', 'PRIVATE_KEY'],
    ['Bearer', 'Authorization: Bearer ' + 'Z'.repeat(24), 'AUTH_TOKEN'],
    ['JWT', 'token=eyJhbGciOi.eyJzdWIiOi.SflKxwRJSM', 'AUTH_TOKEN'],
    ['API key', 'key 是 ' + key, 'API_KEY'],
    ['Cookie', 'Cookie: session=abcdef1234567890', 'COOKIE'],
    ['password=', 'password=hunter2secret', 'CREDENTIAL'],
  ];
  for (const [name, input, kind] of cases) {
    const out = r(input);
    check('脱敏: ' + name, out.text.includes('[REDACTED:' + kind + ']') && !out.text.includes('hunter2secret') || (name !== 'password=' && out.text.includes('[REDACTED:' + kind + ']')), out.text.slice(0, 60));
  }
  check('脱敏: 普通文字不动', r('帮我看看这个 bug 和端口 3001').text === '帮我看看这个 bug 和端口 3001');
  check('脱敏: 示例值放行', r('api_key=your_key_here').text === 'api_key=your_key_here');
  const once = r('key ' + key).text;
  check('脱敏: 幂等', r(once).text === once);
}

// 19) 归档落盘时真的脱敏了
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-redact-'));
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  process.env.DSH_MEMO_TEST = '1';
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  const m = await import('../index.js');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const { rememberEvent, flushArchiveSoon } = m.__internals;
  rememberEvent('redact99', 'user', '我的 key 是 sk-' + 'b'.repeat(32) + ' 别外传');
  rememberEvent('redact99', 'assistant', '记下了，不会外传');
  flushArchiveSoon('redact99');
  const archDir = path.join(root, '.memo-archive', 'redact99');
  const files = fs.existsSync(archDir) ? fs.readdirSync(archDir).filter((f) => f.endsWith('.md')) : [];
  const text = files.map((f) => fs.readFileSync(path.join(archDir, f), 'utf8')).join('\n');
  check('归档脱敏: 文件里没有明文 key', files.length > 0 && !text.includes('sk-' + 'b'.repeat(32)));
  check('归档脱敏: 占位符在', text.includes('[REDACTED:API_KEY]'));
  check('归档脱敏: 上下文还在', text.includes('别外传'));
  fs.rmSync(root, { recursive: true, force: true });
}

// 20) 归一化去重 / 成本台账 / 结构化 trace（借 dsh-prime-memory 的三点）
{
  process.env.DSH_MEMO_TEST = '1';
  const m = await import('../index.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-borrow-'));
  const dir = path.join(root, '备忘录');
  fs.mkdirSync(dir, { recursive: true });
  process.env.DSH_MEMO_LOG = path.join(root, 'memo.log');
  const ctx = { inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {} };
  m.apply(ctx, { memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md') });
  const T = Object.fromEntries(m.MEMO_TOOLS.map((t) => [t.name, t]));
  const exec = { sessionId: 'borrow01' };
  // A. 归一化去重：同义换标点算重复
  await T.memo_append.execute({ text: '开机要等三十秒才起来', topic: '启动慢' }, exec);
  const dup = await T.memo_append.execute({ text: '开机要等 三十秒 才起来。', topic: '启动慢' }, exec);
  check('去重: 同义换标点被拦', dup.skipped === true && dup.reason === 'duplicate', JSON.stringify(dup).slice(0, 120));
  const other = await T.memo_append.execute({ text: '显卡驱动是 566 版本', topic: '启动慢' }, exec);
  check('去重: 不同内容照常追加', other.skipped === false || other.skipped === undefined);
  // 只是相似（不是同一句）：照样写入，但带回 similarTo 让人判断
  const near = await T.memo_append.execute({ text: '开机要等三十秒才起来，有点慢', topic: '启动慢' }, exec);
  check('去重: 相似不拦、只提醒', near.skipped === false && Boolean(near.similarTo), JSON.stringify(near).slice(0, 140));
  // B. 成本台账
  m.recordCost({ memoDir: dir, provider: 'ollama', model: 'qwen2.5:7b-instruct', inputChars: 1000, outputChars: 200, tokens: { prompt_tokens: 400, completion_tokens: 50, total_tokens: 450 }, ms: 1200 });
  m.recordCost({ memoDir: dir, provider: 'ollama', model: 'qwen2.5:7b-instruct', inputChars: 500, outputChars: 100, tokens: { total_tokens: 250 }, ms: 800 });
  const cost = m.costSummary(dir, 7);
  check('成本: 调用次数与 token 汇总', cost.calls === 2 && cost.tokens === 700, JSON.stringify(cost).slice(0, 120));
  check('成本: 按 provider/model 聚合', cost.rows.length === 1 && cost.rows[0].key === 'ollama/qwen2.5:7b-instruct');
  // C. trace 事件 + 过期清理
  const troot = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-trace-'));
  m.traceEvent(troot, { type: 'recall', hits: 2 });
  m.traceEvent(troot, { type: 'digest', ok: true });
  const tr = m.traceSummary(troot, 1);
  check('trace: 按类型计数', tr.events === 2 && tr.byType.recall === 1 && tr.byType.digest === 1, JSON.stringify(tr));
  const oldDay = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(troot, '.memo-trace', oldDay + '.jsonl'), '{"type":"old"}\n');
  m.traceEvent(troot, { type: 'recall' });
  check('trace: 过期天被清掉', !fs.existsSync(path.join(troot, '.memo-trace', oldDay + '.jsonl')));
  // D. memo_lint 能读到两份汇总
  const lint = await T.memo_lint.execute({}, exec);
  check('lint: 带 cost 与 trace', Boolean(lint.cost && lint.cost.calls === 2 && lint.trace && lint.trace.events >= 1), JSON.stringify({ cost: lint.cost?.calls, trace: lint.trace?.events }));
  // E. 成本账裁剪：明细变少，总账不变
  const calls = [];
  for (let i = 0; i < 10; i += 1) {
    calls.push({ at: Date.parse('2026-10-15T00:00:00Z') + i * 1000, provider: 'p', model: 'm', inputChars: 10, outputChars: 5, tokens: { total_tokens: 3 } });
  }
  const trimmed = m.trimCostDb({ version: 1, calls }, 4);
  const monthRows = Object.values(trimmed.months ?? {});
  const monthTotal = monthRows.reduce((n, x) => n + x.calls, 0);
  check('成本: 裁剪后明细只剩 4 条', trimmed.calls.length === 4);
  check('成本: 裁掉的按月汇总', monthTotal === 6 && monthRows[0].tokens === 18, JSON.stringify(trimmed.months));
  fs.rmSync(root, { recursive: true, force: true });
}


// 16) scope=workspace：记忆跟着会话工作区走，注入写到该工作区的 AGENTS.md
{
  const { __internals, syncOnce } = await import('../index.js');
  const { REF_SCOPE, workspaceRefs, rememberWorkspace, readWorkspaceRegistry, refsForCall } = __internals;
  const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-ws-'));
  const saved = { ...REF_SCOPE };
  try {
    REF_SCOPE.registryPath = path.join(wsRoot, 'registry.json');
    const refs = workspaceRefs(wsRoot);
    check('workspace: 路径形状', refs.memoDir === path.join(wsRoot, '备忘录')
      && refs.memoPath === path.join(wsRoot, '备忘录') + '.md'
      && refs.agentsPath === path.join(wsRoot, 'AGENTS.md'), JSON.stringify(refs));

    fs.mkdirSync(refs.memoDir, { recursive: true });
    fs.writeFileSync(path.join(refs.memoDir, 'alice.md'), '---\nid: alice\ntitle: Alice\norder: 5\n---\n\nAlice 记得这件事。\n');
    rememberWorkspace(wsRoot);
    rememberWorkspace(wsRoot); // 幂等
    const reg = readWorkspaceRegistry();
    check('workspace: 注册表记住工作区且不重复', reg.filter((x) => x === wsRoot).length === 1, JSON.stringify(reg));

    const r = syncOnce({ ...refs, maxBytes: 8192 });
    const agents = fs.existsSync(refs.agentsPath) ? fs.readFileSync(refs.agentsPath, 'utf8') : '';
    check('workspace: 注入写进该工作区的 AGENTS.md', r.ok && agents.includes('Alice'), String(agents).slice(0, 160));
    check('workspace: 该工作区的 AGENTS.md 带标记块', /MEMO:BEGIN/.test(agents) && /MEMO:END/.test(agents));

    REF_SCOPE.mode = 'workspace';
    check('workspace: 没有会话上下文时回落全局', refsForCall({}) === null);
    check('workspace: fixed 模式下不做工作区解析', (REF_SCOPE.mode = 'fixed', refsForCall({ agent: 'x' }) === null));
  } finally {
    Object.assign(REF_SCOPE, saved);
    fs.rmSync(wsRoot, { recursive: true, force: true });
  }
}

console.log(failed === 0 ? '\nALL PASS' : '\nFAILED ' + failed);
process.exit(failed === 0 ? 0 : 1);
