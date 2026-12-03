# 记忆 · dsh-memo-sync

**Directory-style long-term memory for DeepSeek Harness** — one markdown file per topic, only an auto-generated index injected into `AGENTS.md`, layered entries (core / fact / skill / daily / emotion) with recall counters, a verbatim conversation archive, a 3D star map, and cue-based recall.

> **默认不调用任何模型、不联网、无遥测**，也不需要在本机装本地模型或额外 API Key。
> 唯一的模型调用是「自动归纳成纪要」，**默认关闭**（`autoDigest: false`）；要用时默认复用你已有的主模型，也可以单独指定本地小模型（见下文「摘要单独用哪个模型」）。
>
> 近版新增：**多会话在场**（v2.69，AGENTS 里一行「谁刚在动」）、**段索引**（v2.70，召回先筛后读，跳过 30~50% 的归档段）、**工具输出守卫**（v2.72，schema 缺字段降级为日志而不是工具坏掉）、**摘要可单独指定模型**（v2.73，支持本地/离线）、**索引状态自检**（v2.73.3）、**整条覆盖**（v2.75，`memo_supersede`，旧内容只留在备份里）、**摘要模型自动切换**（v2.76，本地可用走本地；本地挂了只有 owner 内容降级在线，非本人来源的内容永不出本机）、**看门狗与熔断**（v2.76.1/2，超时先 abort 请求再冷却本地）、**日志轮转与索引自愈**（v2.76.3/4）。

把**目录式记忆**自动变成每次新会话都能读到的全局指令：

- **明细**：`<memoDir>/<id>.md`，一条主题一个文件，front matter 有 `id / title / tags / order / layer / visibility`
- **目录**：`<memoPath>`，由明细**自动生成**，只有标题、关键词、大小 —— 不再手写，也不会越写越挤
- **注入**：`~/.dsh/AGENTS.md` 里只放这份目录（约 1~2 KB），正文按需用 `memo_read` 取

## 安装

```sh
dsh plugin --profile web add dsh-memo-sync
```

也可以用 git 源装（不经过 npm，按 tag 锁版本）：

```sh
dsh plugin --profile web add github:10110011-ling/dsh-memo-sync#v2.74.9
```

> `dsh plugin` 本质是把参数转发给 profile 里的 pnpm，所以 npm 包名、git 地址、本地 tarball 都能装。

默认把记忆放在 `~/.dsh/memory/`，不依赖任何人的工作区。想让它读写某个工作区的 `备忘录/`，在 profile 的 `cordis.patch.yml` 里用同 `id` + `name` 覆盖：

```yaml
- id: memo-sync
  name: dsh-memo-sync
  config:
    memoPath: 'C:\路径\备忘录.md'
    memoDir: 'C:\路径\备忘录'
    autoDigest: true   # 自动归纳（会调用模型、按你的用量计费），默认 false
```

**隐私**：不联网、无遥测。只写这四处 —— `备忘录/`、`.memo-archive/`、`~/.dsh/AGENTS.md`、`~/.dsh/memo-digest-seen.json`（外加运行日志 `~/.dsh/memo-sync.log`）。

**多人场景边界（v2.16）**：`visibility: private` 的条目与 `原文/` 归档，在 `memo_read({audience: "group"})`、`memo_recall({audience: "group"})`、以及侧栏/web 只读接口上都读不到——私密靠读取边界，不靠"我答应不说"。

**目录注入有预算（v2.17+，v2.23 改为新条目优先）**：人格 / 状态 / 近况先占固定额度，表格用剩下的；放不下时**整条跳过**（不在行中间截断），且**优先保留最新的条目**（按 mtime，输出仍按目录原顺序、原编号），末尾**列出没注入的 id（最多 8 个，v2.69.1 起）**——「还有 N 条」没法用，列 id 才能直接 `memo_read <id>` 取；全量用 `memo_list`。

**长条目分页（v2.24）**：`memo_read` 一次最多 16 KB。超过时返回一页 + 游标：

```
memo_read changelog                 → daily 条目给最新一页（普通条目给开头）
memo_read changelog cursor="6181:21712" → 上一页
memo_read changelog cursor="21712:37507" → 下一页
```

游标是**窗口**（`起点字节:终点字节`），原样传回 `prev`/`next` 即可；页尾对齐到整行，往前翻时页首可能是半行——按字节连续，不重叠也不丢。返回值里的 `from/to/total` 说明这一页在哪。

**变更记录轮转（v2.24）**：`备忘录/changelog.md` 超过 16 KB 时，`syncOnce`（每次 append / 手动 sync / 定时同步）会把**最旧的整条**移到 `_archive/changelog-<YYYY-MM>.md`，直到正文回到一页以内；头部留一行入口：

```
_更早的变更记录已按月归档：`memo_read changelog-2026-10`_
```

归档按时间顺序追加，`memo_read changelog-2026-10` 能按 id 读（超长同样可用 cursor 分页）。只轮转 `changelog`，其它 daily 条目不切；`对话摘要` 不再整份轮转：超过 24 KB（`DIGEST_CAP`）时把最旧的段折进 `_tiers/`（见下），**保留最近 4 段**原文纪要（`TIER_KEEP`）。

**作用域与文件触点（v2.18）**：明细 front matter 加一行 `scope:` 就生效（写 `memo_append(scope: ...)` 也行，仅新建条目时生效）：

| scope | 什么时候被召回 |
| --- | --- |
| 不写 / `world` | 永远 |
| `file:路径` | 会话碰过这个文件时优先；没碰过就不返回（相对路径，跨机器可用） |
| `session:会话id` | 永远（属于本会话）；`audience: "group"` 时只返回当前会话的 |
| `topic:名` | 会话绑定了这个 topic（预留，暂不自动绑定） |

"碰过"是自动记的：`read / write / edit / glob / grep` 这类带路径的工具一调用，路径就绑到当前会话（`_touch.json`，每会话最多 40 个相对路径）。`memo_recall(cue, file: "src/a.js")` 可强制只看某个文件的作用域。注意：`bash` 里的文件操作抓不到（没有路径参数）。


## 工具

| 工具 | 用途 |
| --- | --- |
| `memo_list(query?, audience?)` | 列条目（id / 标题 / 大小 / 关键词），不读正文；`audience: "group"` 时私密条目整条不列出 |
| `memo_read(query, cursor?)` | 读一条正文，query 可以是 id、目录序号（1 起）或关键词；超过 16 KB 时分页，`cursor` 原样传回返回的 `prev`/`next` 即可翻页 |
| `memo_append(text, topic?, importance?)` | 往某条明细追加带时间戳的要点；topic 不存在就新建一条，随后自动重建目录并同步。`importance: "high"` = 重要事件（行首 ★），默认 normal |
| `memo_edit(query, find, replace?)` | 改一条明细里的一段：find 必须唯一命中（0 次=没动、多次=拒绝），改前备份到 `.memo-bankups/`（30 天自动清理） |
| `memo_archive(id, restore?)` | 把条目移进 `_archive/`（不进目录、不进 AGENTS.md，但 `memo_read` 仍能取到）；`restore: true` 移回 |
| `memo_star()` | 生成星图 `备忘录/_星图.svg`（见下） |
| `memo_diary(date?, rebuild?)` | 按天看日记：不传 date 列所有天，传 `YYYY-MM-DD` 读当天；`rebuild: true` 先从对话摘要重建；只读、不调模型 |
| `memo_sync()` | 手改明细后强制重建目录 + 同步（`memo_append` 已自动做） |
| `memo_lint()` | 扫明细正文里的绝对路径，报告已经不存在的（死链 / 过期结论）；只读 |
| `memo_board(limit?, minutes?)` | 多会话看板：最近活跃的会话各碰过哪些文件，以及窗口内被 ≥2 个会话碰过的文件（撞车提示）；只读 |
| `memo_pick(items, date?)` | 写「手记」：她每天自己挑的 1~3 件（第一人称、口语、每条 ≤80 字）。一天最多 3 条、号码/邮箱拒写都由代码把关；`items: []` = 今天没什么 |
| `memo_weights()` | 只看不改：按「类别基准 + 新近度 + 稳定性」给每条打分，列各层条数/上限与超限层的建议退役名单；退役仍走 `memo_archive` |

**事件分重要/不重要（v2.21）**：`memo_append(..., importance: "high")` 在行首加 `★`，普通事件不加；同文不同重要度算两条（补标不会被去重吞掉）。`daily` 层（变更记录 / 对话摘要）超过 16 KB 时读**最近**的部分，新事件不会被截掉。

## 陪伴要素（v2.6）

三件东西，都是「省 token 但不失忆」的折中：

**0. 人格（L0）**：`备忘录/_soul.md` **原样保留段落**注入目录页，位置在「当前状态」上面——不压行、不摘要、不进条目表，只有用户明确要求才改。写「她是谁 / 怎么说话 / 相处方式」，不写清单和步骤。

**1. 近况**：`备忘录/_persona.md` 会被压成**一行**（≤700 字）注入目录页，位置在「当前状态」下面。只写「最近在忙什么 / 没聊完的事」，不写清单和步骤。改完 `memo_sync` 生效。

**2. 按线索召回**：`memo_recall(cue)` —— 给"人 / 时间 / 地点 / 那件事"这类线索，

- 先在明细里按标题、关键词、正文打分，取前 3 条，每条带一段上下文
- 再去 `.memo-archive/` 的原文里找，取前 2 段，标出 `会话/段`
- 只返回候选，**不整段倒出**；`includeArchive: false` 可只查明细
- **两段式（v2.9）**：全部关键词命中记 `exact`，只对上几个记 `fallback`，返回值里带 `fallback: true` 并提示"先确认是不是同一件事"——不假装命中
- **已推送去重（v2.9）**：`mark: true` 把这次返回的候选记成"提过"（`_stats.json` 里 `pushedAt`），7 天内再查会被压进 `suppressed`，只在结尾提一句"另有 N 条 7 天内推过"；`includeRecent: true` 可强制带出来
- **三因子排序（v2.25）**：候选按 `相关度 × 新鲜度（30 天指数衰减）× 重要度（读次数）` 再乘层权重（core 1.1 / fact 1.05 / daily 0.95）和作用域加成（1.35）排序；exact / fallback 照旧如实标注
- **内容指纹去重（v2.25）**：`mark: true` 时连同内容 sha256 一起记（`_stats.json` 的 `hash`）；7 天内推过**且内容没变**才压掉——改过的条目会重新出现（旧记录没有 hash 的仍按旧行为压制）
- **按说话人召回（v2.11）**：`speaker: "user" | "assistant"`，只在原文里按 `## #N 用户/助手` 分块搜索——"你上次说的那个命令"用 `assistant`，问用户自己说过什么用 `user`

**3. 情绪层**：`memo_append(text, topic, layer: "emotion", tags: "陪伴,节奏")` 写"她自己的感受、关系、没解决的事"，与 `fact` 分开存；星图里是粉色，目录里单独一层。

配套在 `~/.dsh/AGENTS.md` 第 7 条写死了行为：**用户提到具体的人/时间/地点、或说累/烦/还记得吗，先 `memo_recall` 再答；一次最多提 0~1 件旧事，别把清单倒出来，也别把"想起"演成台词。**

依据是那期冷热记忆评测：冷热方案 356/714 输给直接检索 596/714，输在"细节被摘要掉"。所以我们**不做自动注入摘要**，只做「候选 + 出处」，让模型自己决定读哪一段。

## 多人场景的边界（v2.10）

> 这节讲的是**机制**：任何把"第二个人说的话"送进来的场景（多人会话、协作场景、多用户频道）都能用。
> 具体怎么把某个平台接进来，属于平台适配工具的事，不在这里。

**机制先于承诺**：

- 明细 front matter 加 `visibility: private` → 目录页标题前带 🔒；`memo_append(..., visibility: "private")` 新建时生效
- `memo_recall(cue, audience: "group")`：**跳过 private 条目，且完全不搜 `.memo-archive/` 原话**（群里只给提炼过的共享记忆）
- 候选带尺寸（v2.28）：明细给 `bytes` / `lines`，原文段给 `bytes` / `messages`，折叠块给 `bytes`——先按大小决定值不值得读全文，而不是先 `memo_read` 再发现太长
- 返回值带 `filteredPrivate` / `archiveSkipped`，工具末尾会明说"已跳过 N 条私密条目""多人场景范围：没翻原话归档"——不静默过滤
- 目前 `对话摘要`、`陪伴节奏` 标了 private

**v2.68 起：口径可以由宿主强制，不再只听调用方声明。**

旧的 `audience` 是入参——模型自己传 `owner` 就能读私密条目，等于"私密靠承诺"。现在可以改成按会话判定：

```yaml
privacyMode: host          # arg（默认，旧行为）| host（按会话强制）
ownerSessions:             # 会话 id 前缀白名单，命中才算主人；空 = 全部按 group
  - session-163983d6
  - session-abadcafe
defaultAudience: group     # 拿不到会话 id 时按这个（CLI 单机可设 owner）
```

规则一句话：**host 模式下 `audience` 入参被忽略**，命中白名单 → owner，其余 → group（私密条目整条不出现、原文不搜）。生效时日志会记一行 `privacy host-mode owners=…`，配错了能立刻看出来。

> 为什么默认还是 `arg`：本机单用户时按参数走更省事；只有"会有第二个人说话"的场合（多人场景）才需要真强制。

已知未做（等真接多人频道再补）：稳定的 chat key（会话重建后记忆不散）、成员身份映射与 α 门控、外发前的二次确认闸门。

## 召回计数与星图（v2.5）

插件在「设置 → 插件」里显示为 **记忆**（`locale/zh.json` 的 `meta.title`；包名与工具名没改，避免动 profile 依赖）。

- 每次 `memo_read` 命中一条就记一次（`备忘录/_stats.json`：`{n, last}`），**不衰减、不自动删**
- 目录页多一列「读」：`★3` = 常读（≥3 次）· 数字 = 读过几次 · `·` = 30 天没人读 · `—` = 新条目
- 读计数在下一次 `memo_append` / `memo_sync` / `memo_star` 时进目录页（读本身不触发 AGENTS.md 重写）

`memo_star` 生成 **动态版** `备忘录/_星图.svg`（v2.7）：

- 条目 = 星，**共享关键词 = 连线**（权重 = 共同的 tag 数）
- 颜色按层（core 黄 / fact 蓝 / skill 紫 / daily 绿 / emotion 粉），半径按体积 + 读次数，虚线环 = 该层过期未更新
- **动画**：星点按各自相位呼吸、光晕缩放、连线虚线流动、背景星尘闪烁、层环极缓慢旋转；悬停单颗星会亮，`<title>` 里带层 / 体积 / 读次数 / 是否过期
- **孤星**：没有共享关键词的条目加「点状外环」，提示该补 tags
- **自动重绘**：`memo_append` / `memo_archive` / `memo_sync` / `memo_digest` 之后顺手重画，不用手动跑 `memo_star`
- 布局确定性（同样的备忘录出同样的图），右上角写「热星」（读得最多）与「枢纽」（连线最多）
- **3D 版（v2.8）**：`备忘录/_星图.html`，自包含 canvas、零依赖。层 = 球壳（core 内圈 → emotion 外圈），Fibonacci 球面分布 + 哈希抖动；透视投影、按深度排序、远的暗且小；拖拽旋转 / 滚轮缩放 / 双击或空格暂停自转 / 悬停出详情（层、体积、读次数、连线数、是否过期、tags）。SVG 同时生成，作静态备用图。
- 现况：21 颗星 / 41 条连线 / 0 孤星（给 4 条孤星补过 tags 之后），枢纽 视频总表(11) · running(6) · hcem设计(6)


## 会话暂停后的 CPU 自动维护（v2.20）

**不调模型、不走网络**，对话停下来 15 秒后由宿主进程自己跑一遍：

- 重建目录 + 同步 AGENTS.md（内容没变不写盘）
- 重画 `_星图.svg` / `_星图.html`（指纹没变不重写）
- 清理 7 天前的 `.memo-touch` 触点

改 `idleSyncMs` 调间隔（最小 5 秒），`autoMaintain: false` 关掉。日志里能看到 `maintain idle sync=… star=… touch-pruned=…`。

## 改动约定（借 Ponytail，2026-11-18）

- 动手前列触点：改共享函数前先 grep 调用方，列出必须到达的测试 / 配置
- 加功能先问「需要存在吗」，不需要的写一句话跳过
- 非平凡的新逻辑留一处小自检（分支 / 循环 / 解析 / 权限）
- 已知限制写成注释 `shortcut: <限制>, <何时升级>`

## 会话视图：星图（3D）/ 日记 / 概览 / 记忆（v2.42）

插件带一个 Client 半：会话视图多一个 **星图** tab（`conversation.view` 槽位），内部三档：

- **星图（3D）**：球面星图，中心是一颗代表 **DSH** 的**恒星**（整张图的锚点，带光晕和呼吸），主题是主星、片段是绕主星成环的**卫星**（卫星之间不连线）。**全景只显示恒星与主星**，卫星默认隐藏；**单击主星才看到它和它的卫星**：轨道面有约 54° 倾角，卫星是带高光/阴影的 3D 小球，沿椭圆轨道绕主星转（带拖尾、机身和太阳能板），相邻卫星之间显示 **Starlink 式星间链路**（细青虚线 + 流动光点），镜头精确对准该主星并拉近到 5×、暂停自转并**锁定视角**（期间拖拽不会把主星转走）；滚轮最大 8×；再单击返回全景（卫星重新隐藏、恒星回来）并恢复原来视角；双击主星或卫星打开条目（卫星会定位到行）。
- **日记**：按天列出 `对话摘要` 的汇总（来自 `_日记/`），点一天看正文；只读，不调模型。
- **概览**：条目 / 片段 / 字节 / 归档 / 过期 / 断链（memo_lint）/ 活跃会话 / 撞车（memo_board）八张卡片 + 分层表（条数、分档、归档期、最后更新）。
- **记忆**：按修改时间倒序的条目列表，可搜 id / 标签，点一行打开正文。

v2.31 移除了原来的 2D 分簇图，星图 tab 直接就是 3D。

数据仍来自只读路由 `GET /api/memo-star/data`（只算结构，不调模型），v2.26 起额外返回 `fragments` / `fragmentEdges` / `stats`；`GET /api/memo-star/entry?id=<id>&line=<n>` 会带上行号，侧栏正文自动滚到那一行。标题栏 `↻` 手动重拉，每 60 秒自动刷新；主题切换跟着变。

## 分层与退役（v2.4）

明细 front matter 加一行 `layer:` 就生效（不写也能跑）：

```yaml
layer: core   # core | fact | skill | daily | emotion
```

| 层 | 放什么 | staleDays（超期标 ⏳） |
| --- | --- | --- |
| core | 身份 / 路径 / 不常变的约定 | 180 |
| fact | 稳定事实、版本号、状态 | 120 |
| skill | 方法、坑、怎么修 | 365 |
| daily | 当天做了什么、变更记录 | 90 |
| emotion | 情绪、关系温度 | 14 |

目录页按层排序（core → fact → skill → daily → emotion，未标层的排在 fact 后），多一列「层」；超过 `staleDays` 没改动就在层名后标 `⏳`——**只标，不删**。

原则借自「软软鱼的记忆系统」：越像"这是谁"衰减越慢，越像"今天发生了什么"衰减越快；**遗忘不等于删除**。退役条目用 `memo_archive` 移进 `_archive/`，`memo_read` 仍按 id 取得到（标题会显示「已归档」）。

## 手记、收敛与写盘护栏（v2.67）

三件东西，照着 [bailu974/deepseek-dsh-persona-memory](https://github.com/bailu974/deepseek-dsh-persona-memory) 的做法改的——它的价值不在「装个插件就有人格」，在三个机制。

### 手记：日记夹在中间（`memo_pick`）

不直接拿聊天记录蒸馏人格，那容易被一次情绪或一场争吵带偏。先让她自己挑几件写进 `备忘录/手记.md`（`layer: daily`、`visibility: private`），长期结论以后从手记往上收。

硬规则写在代码里，不靠自觉：一天最多 3 条、每条 80 字、命中长数字串/邮箱直接拒写并回话。`items: []` 写一句「今天没什么。」——空着也是记录。

**怎么写**（照抄 [dsh-persona-memory](https://github.com/bailu974/deepseek-dsh-persona-memory) 的 `journal.js` 规则 + 它 `prompts/style-examples.md` 的「参照不是台词本」）在 [prompts/pick.md](prompts/pick.md)，三处要一致：那份文档、`MEMO_PICK` 的工具描述、`手记.md` 的头。

一句话版的判据：**把这条换个日子还成立吗？** 还成立，说明写的是结论不是今天，改掉。

另一条来自它的「周自检」：每 7 天读一遍这 7 天的手记，先写构成（几条在干活、几条关于人、几条情绪），再写偏在哪；没偏就说没偏。自检不落进手记（那会变成日记+周报），要留档就 `memo_append(topic: "认识/手记偏了")`。

> 跟 `memo_diary` 不是一回事：那是「对话摘要按天汇总」（派生、只读、不调模型），手记是「她自己挑的几件」（主观、能攒、以后当人格原料）。

### 收敛权重（`memo_weights`）

只算不动手：

| 项 | 加减 |
| --- | --- |
| 类别基准 | core / insight / skill +3；fact / daily +1.5；emotion +1 |
| 新近度 | 7 天内 +2；30 天内 +1 |
| 稳定性 | 被 `memo_read` 读过 3 次以上 +0.5 |

每层有上限（core 12 / insight 20 / skill 24 / fact 24 / daily 12 / emotion 12），只有超了才给建议退役名单，**7 天内动过的永不建议**。真要退役调 `memo_archive`（归档不删除，`memo_read` 还能取回来）。

### 写盘护栏（`syncOnce` 内置）

AGENTS.md 每个会话都注入，写坏了代价最高，所以同步不再「写完就算」：

- **写前快照**：`.memo-bankups/agents/pre-<时间戳>.md`，只留最近 20 份
- **写后校验**：两个标记各出现一次、块不是空的、**块外一个字没动**
- **失败回滚**：校验不过就写回快照，返回 `ok: false`，日志记 `agents-guard-rejected`
- **同步锁**：`.memo-sync.lock`（`wx` 独占建），桌面版和 CLI 同时挂着也只有一个人在写；超过 30 秒的锁当残留清掉

`shortcut: 只校验结构不校验语义——目录里写错字照样能过，那得人看。`


## 为什么改成目录

旧版把整份备忘录塞进 AGENTS.md，8 KB 封顶、超了从开头截断。改成目录后：

- 注入部分只随**条目数**增长（每条一行），不随正文长度增长
- 单条明细没有大小上限
- 需要的才读，省上下文：新会话自动拿到目录，问到哪条再 `memo_read`

## 配置

**完整键与默认值见 `cordis.patch.yml`**（每个键都有注释；默认值就是「不写」时的行为）。最常用的几个：

| 键 | 默认 | 作用 |
| --- | --- | --- |
| `memoPath` / `memoDir` | `~/.dsh/memory/` | 目录页 / 明细目录；`memoDir` 省略时由 `memoPath` 推导 |
| `maxBytes` | `8192` | 只限制注入的目录页（字节） |
| `autoDigest` | `false` | 自动归纳（唯一会调模型的开关） |
| `autoDigestMode` | `archive` | `archive`=会话归档时；`idle`=闲置兜底 |
| `digestProvider` / `digestModel` | 空 | 摘要单独用哪个模型（两个都填才生效，v2.73） |
| `modelRoute` | 空 | 本地/在线自动切换：`auto` / `local` / `cloud`；空=旧行为（v2.76） |
| `localProbeMode` | `ollama` | 探活协议：`ollama`（`/api/tags`）或 `openai`（`/v1/models`，非 ollama 本地服务用） |
| `localProbeUrl` | `http://127.0.0.1:11434` | 本地模型探活地址；`openai` 模式填服务根地址（不带 `/v1`） |
| `localProvider` / `localModel` | 空 | 本地模型；默认沿用 `digestProvider` / `digestModel` |
| `digestTimeoutMs` | `120000` | 单次模型调用的看门狗；**代码里有 5 秒下限**（填 800 会被抬到 5000），超时见下一条 |
| `digestTimeoutMaxMs` | `600000` | 本地模型超时后「先加时再判死」的上限：120s → 240s → 480s → 600s，到顶才冷却/降级（v2.76.32） |
| `logMaxBytes` | `2000000` | 运行日志超过上限就轮转到 `memo-sync.log.1`（只留一代，v2.76.3） |
| `digestCooldownMs` | `300000` | 本地卡死后暂停本地路由的时长（5 分钟） |
| `privacyMode` | `arg` | `host` 才按会话强制私密（接多人场景前必看） |
| `presenceTopics` | `true` | 在场表是否写「在干什么」 |
| `backup` | `false` | 归档后原样冷备份会话日志 |

`memoDir` 不存在时退回旧行为（整份 `memoPath` 直接注入），兼容老用法。

## 保留文件

`memoDir` 下以 `_` 开头的文件不算条目：

- `_soul.md`：L0 人格，原样保留段落注入目录页（只读、不压缩、不进条目表）
- `_status.md`：第一段正文会作为目录页的「当前状态」一行
- `_index.json`：结构指纹 + 「索引重建于」时间戳，只在条目增删、改标题/关键词/排序时刷新
- `_archive/`：退役条目（`memo_archive` 移进来），不参与目录；`memo_read` 仍能按 id 取到。变更记录按月轮转出的 `changelog-YYYY-MM.md` 也放这里

## 生效方式

改完代码后**不用重启 DSH**：设置 → 插件里把本插件停用再启用即可热重载（会重新执行 `apply`，可在 `~/.dsh/memo-sync.log` 看到 `apply build=...` 记录）。

## 原文归档：只留真正说过的话（v2.66）

`备忘录/../.memo-archive/<会话前8位>/` 下每条会话 30 条消息一段（`01.md`…）+ `_note.md` 段索引；只读网页 **http://127.0.0.1:8791/** 直接翻。

导出时按角色剥掉 harness 注入的伪 user 消息，**只对 user 生效**（助手正文里引用这些字样不会被删）：

| 注入 | 例子 |
| --- | --- |
| 运行时元数据 | `Time sampled while preparing…` / `Browser time zone…` / `<system-reminder>` |
| 审批策略变更 | `The user changed the approval policy…` |
| 重复调用警告 | `Repeated tool call detected…` / `You are repeating the exact same tool call…` |
| 上下文压缩 | `## Primary Request and Intent…`、`This is an automatically generated checkpoint…`、`</compacted-summary>` |
| 自己的状态行 | `[状态] 2026-11-26 12:39 · 第 25 步`（ctxline） |

整条都是注入的轮次**不写块、不占编号**——页面上不会再出现「（本轮没有正文…）」这种空条；`_note.md` 的「开头」列也用剥过的文本。
摘要输入（`transcriptFromLog` / `buildTranscript`）走同一套剥离，注入内容不会被当对话事件写进纪要。

规则变了要洗存量：`memo_digest({ refreshArchive: true, sessionId })` 逐会话重导（覆盖写，先备份 `.memo-archive`）。

## 对话纪要（v2.1+）

`memo_digest(summary?, sessionId?)` —— 把对话压成「【重要】/【未完成】/【无关】」三段的纪要，写进 `备忘录/对话摘要.md`：

- 不给 `summary`：读会话日志（`sessions.get(id).log`）+ 模型总结
- 给 `summary`：直接写，不调模型
- 传 `sessionId` 可**补记/重跑**：缓冲区没有的消息会从会话日志还原（归档、历史会话都能重跑），模式记为 `auto · 补记`

归纳的几条硬约束（v2.2.1~2.2.3 修的坑，改代码时别退回去）：

- 输出上限 `maxTokens` 默认 4000（原 700 会把 6 条中文要点截在半句；v2.67.5 起 4000，因为思考型模型的 reasoning 会先吃掉一部分）；真被截断时条目末尾会带「已截断」标注
- 短会话按 `autoDigestMaxChars`（默认 20000）一次归纳；**超过这个长度就分段**（v2.37）：每块 `autoDigestChunkChars`（默认 18000）先出一份段摘要，再合并成总纪要，块数上限 `autoDigestMaxChunks`（默认 8）。这样 207k 的会话也不会只取头尾、漏掉中间；代价是长会话会多花几次模型调用
- 模型返回空、或者输出不像纪要（没有「【重要】」、或被记录里的工具调用标记带跑）→ 自动重试最多 3 次并记 `digest-invalid`；全失败记 `archive-skip-empty`，不再静默丢弃
- **空正文 + `max-tokens` 不是格式问题**（v2.67.2 起）：思考型模型会先把 `maxTokens` 花在 reasoning 上、正文一个字都不出。这种自动**加倍预算重试**（封顶 8000），记 `digest-budget-retry`；分段预算 900 → 2000 → 4000（实测：一段 18000 字要 ~4000 才稳定，2000 每次都空）。`maxTokens` 是上限不是计费量，给宽几乎不花钱；真烧的是失败重试那一整次调用
- **预算到顶还空就切半**（v2.67.6）：同一段在 8000 上再换格式重试，撞的是同一堵墙——直接返回空、不再白烧两次调用；分段入口把它对半切，各自归纳再拼（只降一级）。实测 15000 字一块对思考型模型太肥，切到 7500 就稳
- 同一会话再次归档时，旧条目会被标注「已被后来的归档纪要取代」

### 折叠层（v2.28）

对话摘要超过 16 KB 时，**最旧的段落**折成一份 T2 子摘要：只留每段的【重要】行，原段替换成一行指针；原话始终在 `.memo-archive/`。

```
备忘录/对话摘要.md      最近 6 段原文纪要 + 指针
备忘录/_tiers/t2.md     T2：被折段的要点（每块覆盖 N 段）
备忘录/_tiers/t3.md     T3：T2 超 24 KB 后再折一层（只留每块首条）
```

- 读法：`memo_read 折叠` 看索引，`memo_read 折叠/t2`、`memo_read 折叠/t3` 读子摘要
- 折叠是**确定的**（不调模型）、可重复执行；指针段带「已折叠」，不会被二次折
- **折叠前备份**：整份重写 `对话摘要` 前，会先把当前版本存到 `.memo-bankups/对话摘要-时间戳.md`（30 天自动清理），折错了还能翻回去
- 折叠只发生在写纪要之后；没有新增就什么都不做
- 注入 AGENTS 的目录**不再带读次数**（★）：读一条不会改写 AGENTS，prompt 前缀缓存不被读操作打断

### 按天日记（v2.37）

写纪要时顺手把「对话摘要」按天汇总成日记，**不调模型、不新增条目**：

```
备忘录/_日记/2026-11-24.md   # 一天一个文件，按时间列出当天的纪要段
```

- 生成时机：每次写纪要 / 折叠后自动重建；插件启动时也会补建（老摘要立刻可见）
- 只读派生：文件在 `_日记/`，不进目录、不进 AGENTS、不参与召回；原话仍在 `.memo-archive/`
- 折叠/轮转不会删旧日记（按天文件只写不删），所以历史日记保留原文纪要，不跟着折叠层一起缩水
- 查看：客户端「星图」页签旁多了 **日记**（按天列表 + 正文）；AI 用 `memo_diary(date)` 读

## 自动归纳（v2.2）

**触发方式：会话归档**（不是定时）。

- 每 `autoDigestPollMs`（默认 30s）轮询 `workspaceRegistry.archivedSessionIds`
- 发现**新归档**的会话 → 用 `sessions.get(id).log` 还原整段对话（含插件加载前的历史）→ 归纳一次 → 记入 `~/.dsh/memo-digest-seen.json`，永不重复
- 首次运行只建立基线，不回溯历史归档；删掉 seen 文件即可重置
- 新消息少于 `autoDigestMinMessages`（默认 4）则跳过
- **增量闸门（v2.28）**：闲置只是去抖。新增 ≥ `autoDigestMinGrowth`（默认 6000 字）或 ≥ `autoDigestHardMessages`（默认 40 条）才真的折；小增量攒着，不产碎摘要（对齐 billion-context 的增速门）
- **失败重试（v2.21）**：只有「成功」和「明确跳过」才写进 seen；模型失败/返回空时**不写 seen**，按 1→2→4…封顶 15 分钟退避重试（日志 `archive-retry`）。原文导出排在调模型之前，模型挂了原话也已经落盘
- 想改回「闲置兜底」：配置 `autoDigestMode: idle`（`autoDigestIdleMs` 默认 3 分钟）
- **取消归档后会重新摘要（v2.30）**：每次轮询把 seen 里已不在归档集合的会话清掉；取消归档 → 继续聊 → 再归档，会重新走一次摘要。插件停机期间发生的取消/再归档无法感知（只在轮询时核对）

配置见 `cordis.patch.yml`；运行日志在 `~/.dsh/memo-sync.log`（关键词 `archive-baseline` / `archive-digest` / `archive-skip`）。

### 摘要单独用哪个模型（v2.73）

归纳默认跟着「设置 → 模型」里的主模型走。想让它花更少钱（或完全离线），可以给它单独指定一个模型：

```yaml
digestProvider: ollama        # 两个都填才生效
digestModel: qwen2.5:14b      # 例如本地 14B
```

- **只影响纪要**：`memo_digest` / 自动归纳走这个模型，主对话、其它 agent 调用不受影响
- **不填 = 旧行为**（跟主模型），所以默认升级不改任何东西；只写一半会被忽略，避免半吊子配置
- 启动日志会打一行 `digest-model provider=… model=…`，确认它真的生效了
- **不需要本地模型**：不配这两项就跟主模型走；没装 ollama 的人也能正常用，只是享受不到"零成本"
- 代价：本地小模型出纪要质量弱于云端，长会话（十几万字符）在 CPU 上要几十秒到几分钟；**原话导出排在调模型之前**，模型慢/挂了也不丢原文

> 判断依据：摘要是后台批处理，天然适合便宜/本地模型；主对话需要质量，维持云端。

### 本地 / 在线自动切换（v2.76）

摘要模型可以按环境自动切，不必手工改配置：

```yaml
modelRoute: auto                 # 留空=不启用（旧行为）；auto | local | cloud
localProbeMode: ollama           # ollama=探 /api/tags（默认）| openai=探 /v1/models
localProbeUrl: 'http://127.0.0.1:11434'   # 1.5s 超时；openai 模式填服务根地址（不带 /v1）
localProvider: ollama            # 默认沿用 digestProvider
localModel: qwen2.5:7b-instruct  # 默认沿用 digestModel
```

| 情况 | `auto` | `local` | `cloud` |
| --- | --- | --- | --- |
| 本地可用 | 走本地 | 走本地 | 走在线 |
| 本地挂了 · `audience=owner` | 降级在线 | 拦截（不降级） | 走在线 |
| 本地挂了 · `audience=group`（非本人来源） | 拦截 | 拦截 | 拦截 |

- **非本人来源的内容永远不出本机**：`audience=group` 或不带 owner 声明的会话只走本地，本地不可用就跳过，不回退在线；这条硬规则不受 `modelRoute` 影响。
- 本地调用中途失败（连接错误/超时/空返回）时，**owner 内容**会降级在线一次并记 `route-fallback`；group 内容不降级。
- **不是 ollama 也能用**：LM Studio / vLLM / llama.cpp server / ollama 的 OpenAI 兼容口，把 `localProbeMode` 设成 `openai`（探 `/v1/models`）、`localProbeUrl` 填服务根地址即可；provider 仍需在 DSH 的 `llm-pi-ai` 里以 OpenAI 兼容方式注册。
- 探活只读模型列表（`/api/tags` 或 `/v1/models`），不跑真实生成；每次决策打一行 `route route=… audience=… provider=… model=…`，拦截时打 `route-blocked reason=…`。
- 改 `modelRoute` 不用重启：设置 → 插件里停用再启用即可（会重新执行 `apply`）。

### 卡死与备份顺序（v2.76.1）

- **看门狗**：每次模型调用最多 `digestTimeoutMs`（默认 120s，**下限 5 秒**）。超时先 `AbortController.abort()`（DSH 的 pi-ai provider 认 `options.signal`，会真的断开 HTTP → ollama 停止生成），再 `iterator.return()` 兜底。
- **慢模型先加时再判死（v2.76.32）**：本地路由超时不会立刻冷却，而是把超时翻倍重试（120→240→480→600s，上限 `digestTimeoutMaxMs`），到顶才按失败处理（owner 切在线、group 记失败并退避）。日志里看 `digest-timeout-escalate to=…`；加时状态跨重试轮保留，否则每轮重置回 120s 永远等不到。实测：6 秒才出首 token 的模型，5s 超时 → 自动升到 10s → 成功、不冷却。
- **熔断**：本地卡死/报错后，本地路由冷却 `digestCooldownMs`（默认 5 分钟）——冷却期内 `auto` 直接把本地当不可用（owner 走在线、group 跳过），免得下一个块又撞进去。
- **备份不受卡死影响**：每一轮归档先把**所有**待摘要会话的原话导出（`.memo-archive/`，幂等），再逐个调模型。所以模型卡死时，丢的只是「纪要」这一层，原话和冷备份（`~/.dsh/memo-backups`，独立定时器）都照常落盘。

## 原文归档（v2.3）

摘要再长也是单向变换。所以每次归纳时，把那段对话的**原话**一起落到工作区，纪要里只留入口：

```
<workspace>/.memo-archive/<会话前8位>/
  01.md      一段 30 条消息（约 15 轮问答），#序号 + 角色 + 原话
  02.md      …（顺序即写入顺序）
  _note.md   段索引：每段消息范围 + 开头，定位时先看它
```

- 纪要条目的出处行变成：`_session <id> · N 条 · 原文 .memo-archive/xxxx/（M 段，先看 _note.md 再按段读）_`
- 谁去读：模型自己。AGENTS.md 里只加一条硬规则（数字/路径/命令以原文为准），不注入原文
- 消息过滤：只收 `user/message` 与 `assistant/message`；`system/message`（含大段系统提示）与 DSH 注入的 `<system-reminder>` 全部剔除，否则摘要会被系统提示带偏
- 内存里没有该会话时（DSH 重启、会话已卸载），自动读磁盘 `~/.dsh/sessions/*/session-*/session.v4.jsonl.zstd`
- **多帧 zstd**：DSH 会往同一个 `.zstd` 里追加 frame，而 Electron 那份 zlib 的 `zstdDecompressSync` 只解第一帧 → `decompressZstd()` 按帧魔数 `28 B5 2F FD` 切开逐帧解再拼
- 单条消息落盘上限 `ARCHIVE_MESSAGE_CAP`（8000 字），超出会在 `_note.md` 里注明
- **图片不再静默丢（v2.11）**：归档时把 image part 写成 `（图片）` 占位（原先整类跳过，原文里只剩缺口）；老原文用 `memo_digest({sessionId, refreshArchive:true})` 重导

已知取舍：`.memo-archive/` 会随对话量增长，是**明文**，删除即清空；不参与 `备忘录/` 目录索引。

**只收真正的对话文本**：`assistant/message` 的 content 里混着 `type: "reasoning"` 的思考链、工具调用、附件，全部按类型跳过（`SKIP_PART_TYPES`）。不跳的话原文一半是英文内心戏，摘要也会被带偏——实测同一个 637 条消息的会话，过滤后真实对话只有 310 条，摘要多出了「本地视觉链路」「取色结论」这些原来完全没进纪要的内容。

**读取用 memo_read**（不用记路径，也不用碰文件工具）：

```
memo_read 原文              → 所有归档会话（消息数 / 段数 / session id）
memo_read 原文/9048bcfb     → 该会话的 _note.md 段索引
memo_read 原文/9048bcfb/02  → 第 2 段正文
memo_read 折叠              → 折叠层索引（T2/T3 各几块、多大）
memo_read 折叠/t2           → T2 子摘要正文（T3 同理）
```

**刷新旧原文**（换了抽取规则后，不调模型、不写纪要）：

```
memo_digest({ sessionId: "session-…", refreshArchive: true })
```

## 会话冷备份（v2.29）

归档之后，把整段会话的原始日志**原样复制**到本地备份目录——不摘要、不注入、不提供召回，只用来备份。

- 触发：监听宿主事件 `workspace/session-archived`（只入队，I/O 放到事件循环），外加 `backupPollMs`（默认 60s）轮询兜底；启动 5 秒后对已归档会话补一次
- 复制：`~/.dsh/sessions/<工作区>/<session-id>/session*.jsonl(.zstd)` → `~/.dsh/memo-backups/<日期>/<session-id>/`
- 索引：`index.jsonl` 一行一个备份（session/sha256/大小/mtime/目录）；同会话同日志只存一份，日志变了才另存 `<session-id>-<sha8>`
- 快路径：归档日志冻结后 `size + mtime` 不变就直接跳过，不再重算 sha256
- **不注册任何工具、不写 AGENTS.md、不被 `memo_recall` 读取**；备份目录在工作区之外

配置：

```yaml
- id: memo-sync
  name: dsh-memo-sync
  config:
    backup: true
    backupDir: '~/memo-backups'
    backupPollMs: 60000
    backupKeepDays: 90     # >0 时按日期目录清理旧备份；0 = 永久
    backupOnStart: true
    # backupMinAgeMs: 0     # >0 时跳过最近还在写的日志
```

恢复：把备份目录里的 `session*.jsonl.zstd` 复制回对应会话目录；只想看内容就用 zstd 解开，一行一个 JSON 事件。
备份是**明文压缩**（zstd 不是加密），私密会话请自行保管磁盘。
