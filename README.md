# 记忆 · dsh-memo-sync

给 DeepSeek Harness 的**目录式长期记忆**：一个主题一个 markdown 文件，注入 `AGENTS.md` 的只有自动生成的目录页，正文按需读；原话永久留在 `.memo-archive/`，任何一条结论都能回溯到原句。

默认**不调用模型、不联网、无遥测**。唯一会调模型的是「自动归纳成纪要」，默认关闭。

## 三条设计原则

1. **目录进上下文，正文用工具取** —— 注入的是约 1~2 KB 的目录（标题/关键词/大小），不是几千行记忆正文。
2. **遗忘不等于删除** —— 超期只标 ⏳；条目退役进 `_archive/`，原话永不自动删。
3. **边界靠机制不靠自觉** —— 私密靠读取过滤，密钥靠写入脱敏，群聊拿不到 owner 条目和原话。

## 它长什么样

| 角色 | 位置 | 说明 |
| --- | --- | --- |
| 明细 | `备忘录/<id>.md` | 一条主题一个文件，front matter：`id / title / tags / order / layer / visibility / audience / source / scope` |
| 目录 | `备忘录.md` | 自动生成，注入 `AGENTS.md` 的只有它 |
| 原话 | `.memo-archive/<会话8位>/` | 每 30 条消息一段 + `_note.md` 段索引，**永不自动删** |
| 改前备份 | `.memo-bankups/` | `memo_edit` / `memo_supersede` 改之前存一份，默认留 30 天 |
| 事件流 | `.memo-trace/<日期>.jsonl` | recall / digest / archive / append 的元数据，留 14 天 |
| 成本账 | `备忘录/_cost.json` | 每次蒸馏的 provider/model/字符/token；明细留 2000 条，更早的按月汇总 |
| 其它状态 | `_touch.json` `_segidx.json` `_stats.json` `_status.md` `_persona.md` `_soul.md` | 触点、段索引、召回统计、状态、近况、人格 |

默认位置 `~/.dsh/memory/`，与任何人的工作区无关；想让某个工作区的 `备忘录/` 生效就配 `memoDir` / `memoPath`。

要多个人格各记各的，配 `scope: workspace`：记忆跟着**会话所在工作区**走——明细在 `<工作区>/备忘录/`，目录注入写进 `<工作区>/AGENTS.md`（项目级指令链，只对该工作区的会话生效，不碰全局那份）。

## 分层

| 层 | 用途 | 超期标记 |
| --- | --- | --- |
| `core` | 不常变的事实（身份、长期约定） | 180 天 |
| `insight` | 对人对事的理解（子目录 `认识/`） | 365 天 |
| `fact` | 可核对的事实 | 120 天 |
| `skill` | 方法、步骤、窍门 | 365 天 |
| `daily` | 当天 / 阶段性（changelog、对话摘要、手记） | 90 天 |
| `emotion` | 她自己的感受与没解决的事 | 14 天 |

超期只是打 ⏳ 标记，不删、不降权；目录注入时 `core` 优先，其次 `insight/fact`，再次 `skill`，最后按修改时间。

## 安装

```sh
dsh plugin --profile desktop add dsh-memo-sync
```

也可以用 git 源（按 tag 锁版本）：

```sh
dsh plugin --profile desktop add github:10110011-ling/dsh-memo-sync#v2.77.0
```

## 配置

在 profile 的 `cordis.patch.yml` 里用同一个 `id` 覆盖（键按行整体替换，不做深合并）：

```yaml
- id: memo-sync
  name: dsh-memo-sync
  config:
    memoPath: 'C:\路径\备忘录.md'
    memoDir: 'C:\路径\备忘录'
    autoDigest: true
```

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `memoPath` / `memoDir` | `~/.dsh/memory/备忘录.md` 与目录 | 目录页与明细目录；`memoDir` 不填就从 `memoPath` 推 |
| `agentsPath` | `~/.dsh/AGENTS.md` | 目录注入到哪个全局指令文件；`scope: workspace` 时改用 `<工作区>/AGENTS.md` |
| `scope` | `fixed` | `fixed`=整机一份（旧行为）；`workspace`=记忆跟着会话工作区走，人格与工作区一一对应就天然隔离 |
| `memoFolder` | `备忘录` | `scope: workspace` 时，工作区内放明细的目录名 |
| `maxBytes` | 目录注入的字节预算 | 超出时整条跳过并列出没进去的 id |
| `autoDigest` | `false` | 自动归纳（唯一会调模型的开关） |
| `autoDigestMode` | `archive` | `archive`=会话归档时归纳；`idle`=闲置兜底 |
| `autoDigestIdleMs` / `autoDigestMinGrowth` / `autoDigestMinMessages` | 见代码 | 闲置模式的三道闸门 |
| `autoDigestChunkChars` / `autoDigestMaxChunks` | 18000 / 8 | 长会话分块归纳的块大小与块数上限 |
| `digestProvider` / `digestModel` | 空 | 摘要单独用哪个模型（两个都填才生效，否则跟随主模型） |
| `modelRoute` | 空 | 空=旧行为；`auto` 本地可用走本地 / `local` 只本地 / `cloud` 只在线 |
| `localProbeMode` / `localProbeUrl` | `ollama` / `http://127.0.0.1:11434` | 探活协议（`ollama` 探 `/api/tags`，`openai` 探 `/v1/models`）与地址 |
| `localProvider` / `localModel` | 空 | 本地模型；不填沿用 `digestProvider/digestModel` |
| `digestTimeoutMs` | `120000` | 单次模型调用看门狗，**下限 5 秒** |
| `digestTimeoutMaxMs` | `600000` | 慢本地模型的加时上限：120→240→480→600s，到顶才冷却/降级 |
| `digestCooldownMs` | `300000` | 本地判定失败后暂停本地路由的时长 |
| `privacyMode` / `ownerSessions` / `defaultAudience` | `arg` / 空 / `group` | 谁算「主人」；`host` 模式按会话强制判定 |
| `archivePort` | `8791` | 只读网页（翻原话）监听的回环端口，`0` 关闭 |
| `idleSyncMs` | `15000` | 空闲同步间隔 |
| `backup` / `backupDir` / `backupKeepDays` | `false` / `~/.dsh/memo-backups` / 30 | 会话日志的冷备份 |
| `logMaxBytes` | `2000000` | `memo-sync.log` 超过就轮转到 `.1`，只留一代 |
| `presenceTopics` | `true` | 在场表是否写「在干什么」 |

## 18 个工具

**写**

| 工具 | 作用 |
| --- | --- |
| `memo_append(text, topic?, layer?, tags?, importance?, audienceTag?, scope?)` | 追加带时间戳的要点；`importance: high` 行首加 ★；只差空白/标点的重复会被拦，只是相似会照写并在 `similarTo` 指出像哪句 |
| `memo_edit(query, find, replace?)` | 改一段；`find` 必须唯一命中，改前备份 |
| `memo_supersede(query, body, title?)` | 整条覆盖（状态变了用它，别继续追加）；旧内容只留备份 |
| `memo_pick(items[])` | 写当天手记（第一人称、一天最多 3 条、不写号码邮箱） |

**读**

| 工具 | 作用 |
| --- | --- |
| `memo_read(query, cursor?, audience?, room?)` | 读正文；支持 id / 序号 / 关键词 / `原文/…`；超 16 KB 分页，游标原样传回 |
| `memo_list(query?, limit?, offset?, audience?, room?)` | 列条目（不读正文），可翻页 |
| `memo_recall(cue, limit?, mark?, audience?, room?, speaker?, file?)` | 按线索召回：先明细后原话；`mark: true` 表示「这次真的说了」，7 天内不再重复推 |
| `memo_diary(date?)` | 按天看日记（从对话摘要汇总，只读、不调模型） |

**维护**

| 工具 | 作用 |
| --- | --- |
| `memo_sync()` | 手改明细后强制重建目录并同步 |
| `memo_archive(id, restore?)` | 条目退役进 `_archive/`（不删，可恢复） |
| `memo_weights(apply?, limit?)` | 按基准+新近度+稳定性打分，列建议退役名单；`apply` 才真动 |
| `memo_backup(action, id?, file?)` | 看 / 读 / 恢复 `.memo-bankups/` 里的编辑备份 |
| `memo_transfer(action, path, overwrite?)` | 整包导出为 JSON / 从 JSON 导入（含 `_archive/`，不含原话） |
| `memo_archive_index(action?)` | 重建 / 查看原话段索引（召回靠它跳过读不到的段） |
| `memo_digest(summary?, sessionId?, refreshArchive?)` | 手动归纳当前/指定会话；`refreshArchive` 只重导原话、不调模型 |

**观测**

| 工具 | 作用 |
| --- | --- |
| `memo_lint()` | 体检：正文里引用的绝对路径是否存在、同段互斥状态词（已停止/在跑）、**成本与 trace 汇总** |
| `memo_board(limit?, minutes?)` | 多会话看板：谁在动哪块、哪些文件被 ≥2 个会话碰过 |
| `memo_star()` | 把备忘录画成 3D 星图（自包含 HTML，可拖拽） |

## 记忆是怎么进去的

- **手动**：`memo_append` 是最常用的入口；同一句话（归一化后完全相同）只留一条。
- **自动归纳**：`autoDigest: true` 时，会话归档（或闲置）后把对话压成三段式纪要（【重要】【未完成】【无关】），写进 `对话摘要`；超过 24 KB 把旧段折进 `_tiers/` 折叠层，保留最近 4 段原文纪要。
- **手记**：`memo_pick` 让她每天自己挑 1~3 件，第一人称，不总结、不升华。
- **原话**：每轮落盘到 `.memo-archive/`，按 30 条一段切分；写之前先做注入清洗与**密钥脱敏**（PEM/Bearer/JWT/API key/Cookie/password 等 → `[REDACTED:类别]`）。

## 召回怎么用

```
memo_recall("陪聊 语气")        # 线索用空格分词，比连写更容易命中
memo_recall("西安 擀面皮", mark: true)
memo_read("原文/9048bcfb/02")   # 读某会话第 2 段原话
```

命中多条时它只给候选（1~3 条）让人挑；`fallback: true` 表示只命中部分关键词——先确认是不是同一件事，别硬答。

## 隐私与边界

- **归属三档**：条目 `audience` 可写 `owner`（只有主人场景能读）/ `shared`（任何场景）/ `room:<id>`（只属于某个房间）。插件不认识 QQ、Discord——房间 id 由接入层传入。
- **群场景**：`audience: "group"` 时 owner 条目读不到、原文归档一律不读、召回不翻原话。
- **密钥脱敏**：原话落盘前替换成占位符，幂等、示例值放行；失败放行原文（不因脱敏丢记忆）。
- **只写本机**：`备忘录/`、`.memo-archive/`、`AGENTS.md`、`.memo-trace/`、日志与备份，没有网络请求、没有遥测。

## 模型路由与看门狗

- `audience=group` 的内容**永远不出本机**：本地不可用就跳过，不降级在线。这条硬规则不受 `modelRoute` 影响。
- 本地超时**先加时再判死**：120 → 240 → 480 → 600s（上限 `digestTimeoutMaxMs`），到顶才冷却 / 降级；日志里看 `digest-timeout-escalate`。
- 超时先 `AbortController.abort()` 断开 HTTP，再 `iterator.return()` 兜底——真能停掉 ollama 的生成（实测 800ms 到点即断）。

## 恢复与容错

- **原话永不自动删**：结论错了能查回原句；代价是它只在本机，**没有异地副本**。
- **改前备份**：`memo_edit` / `memo_supersede` 写前存一份到 `.memo-bankups/`，可用 `memo_backup` 读回或恢复。
- **坏文件隔离**：`_stats/_touch/_segidx/_presence` 解析失败会改名 `.corrupt-<时间戳>` 并记 `WARN json-corrupt`，不再静默当空。

## 观测

```
memo_lint   → 路径缺失 / 冲突提示 / cost(7 天) / trace(24 小时)
```

`.memo-trace/` 记 `recall` / `digest` / `archive` / `append-skip` / `append-similar`，一天一个文件，留 14 天；`_cost.json` 记每次蒸馏的 provider/model/字符/token，明细 2000 条、更早按月汇总（总账不丢）。

## 已知限制

- 自动归纳只在 `autoDigest` 打开时发生；`archive` 模式只认「会话归档」，一直开着的会话不会自动出纪要。
- 本地小模型跑长输出容易撞预算墙（`digest-budget-wall`），长会话会分块。
- `scope: file:…` 只认工具调用里的路径参数，`bash` 里的文件操作抓不到。
- 去重只作用在 `memo_append`（`edit` / `supersede` 是覆盖语义，不查重）。
- trace 不存原文，只有元数据（字符数 / 命中数）。

## 数据与许可

全部数据在本机，路径见上表；没有云同步。MIT License。
