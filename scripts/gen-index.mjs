import fs from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const index = {
  format: 1,
  title: { en: '10110011-ling plugins', zh: '10110011-ling 的插件' },
  plugins: [
    {
      name: pkg.name,
      title: '记忆（memo-sync）',
      description: '目录式长期记忆：一条记忆一个 markdown 文件，只把分层目录注入 AGENTS.md；原话归档、按线索召回、跨会话在场、3D 星图。摘要模型可在本地模型与在线 API 间自动切换，非本人来源（audience=group）的内容永不外发；默认不调用模型。',
      icon: 'https://raw.githubusercontent.com/10110011-ling/dsh-memo-sync/main/icon.png',
      author: pkg.author,
      homepage: 'https://github.com/10110011-ling/dsh-memo-sync#readme',
      repository: { url: 'https://github.com/10110011-ling/dsh-memo-sync' },
      keywords: ['memory', 'memo', 'context', 'archive', 'local-model', 'privacy'],
      versions: [
        { version: pkg.version, publishTimestamp: Math.floor(Date.now() / 1000), source: { type: 'npm' } },
      ],
    },
  ],
};
fs.writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n');
console.log('index.json → ' + pkg.name + '@' + pkg.version);
