import fs from 'node:fs';
const m = await import('../index.js');
const llm = {
  stream() {
    return {
      async *[Symbol.asyncIterator]() {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'qwen2.5:7b-instruct', stream: true, options: { num_predict: 800, num_thread: 1 },
            messages: [{ role: 'user', content: '请写 600 字中文说明：记忆插件的看门狗为什么要给慢模型加时。' }],
          }),
        });
        const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
        while (true) {
          const { value, done } = await reader.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line) continue;
            const j = JSON.parse(line);
            if (j.message?.content) yield { type: 'text-delta', text: j.message.content };
            if (j.done) { yield { type: 'finish', reason: { kind: 'stop' } }; return; }
          }
        }
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
  },
};
const args = { provider: 'local', model: 'qwen2.5:7b-instruct', messages: [{ role: 'user', content: [{ type: 'text', text: '长一点' }] }], maxTokens: 800 };
let fired = '';
try { await m.drainStream(llm, args, 1000); } catch (e) { fired = String(e.message); }
const t0 = Date.now();
const ok = await m.drainStream(llm, args, 90000);
console.log('1s 看门狗:', fired || '（没触发）');
console.log('90s 放行: 输出', ok.out.length, '字，耗时', Date.now() - t0, 'ms');