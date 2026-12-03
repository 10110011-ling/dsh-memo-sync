import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-'));
const log = path.join(root, 'memo.log');
process.env.DSH_MEMO_LOG = log;
process.env.DSH_MEMO_TEST = '1';
const dir = path.join(root, '备忘录');
fs.mkdirSync(dir, { recursive: true });
const m = await import('../index.js');
// 假 llm：2 秒后才出第一个 chunk，模拟慢本地模型
const slowLlm = {
  stream(args) {
    const delay = 2000;
    return {
      async *[Symbol.asyncIterator]() {
        await new Promise((r) => setTimeout(r, delay));
        yield { type: 'text-delta', text: '【重要】\n- 慢模型也能出摘要\n\n【未完成】\n- 无\n\n【无关】\n- 无' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
  },
};
const ctx = {
  inject() {}, on() {}, tool() {}, effect() {}, logger: { info() {}, warn() {} }, setInterval() {}, onDispose() {},
  get(name) {
    if (name === 'llm') return slowLlm;
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'local', model: 'qwen2.5:7b-instruct' }) };
    return undefined;
  },
};
m.apply(ctx, {
  memoDir: dir, memoPath: path.join(root, '备忘录.md'), agentsPath: path.join(root, 'AGENTS.md'),
  modelRoute: 'local', localProbeMode: 'ollama', localProbeUrl: 'http://127.0.0.1:11434',
  localProvider: 'local', localModel: 'qwen2.5:7b-instruct',
  digestTimeoutMs: 800, digestTimeoutMaxMs: 4000,
});
const t0 = Date.now();
const r = await m.digestText(ctx, '用户：测试慢模型能不能出摘要。', { audience: 'owner' });
const ms = Date.now() - t0;
const text = fs.readFileSync(log, 'utf8');
const esc = [...text.matchAll(/digest-timeout-escalate to=(\d+)ms/g)].map((x) => x[1]);
console.log('耗时', ms + 'ms', '| 摘要长度', (r.text || '').length, '| 含【重要】', (r.text || '').includes('【重要】'));
console.log('升级次数', esc.length, esc);
console.log('冷却了吗', /route-cooling/.test(text), '| 成功日志', /digest-finish/.test(text));