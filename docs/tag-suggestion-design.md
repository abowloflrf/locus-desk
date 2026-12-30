# Locus Desk 标签推荐设计方案（检索式中间方案）

> 状态：设计草案，未实现
> 日期：2026-12-29
> 范围：编辑笔记时推荐已有标签和新标签；离线标签词表、CPU 本地向量检索、排序与反馈
> 语言场景：中文为主，中英混合（技术名词、专有名词、英文摘录）

## 1. 目标与核心思路

把"生成新标签"换成**从离线通用词表里检索**，用接近纯检索的算力覆盖大多数新标签需求，避免在 CPU 上默认运行生成式 LLM（0.5B 级 LLM 延迟高约 100 倍、内存高一个数量级）。

所有推荐来自三个**候选池**，统一排序输出：

1. **个人标签池**：当前 workspace 已用过的标签（`note_tags` / `object_tags`）。
2. **通用词表池**：离线构建的 2–5 万条双语标签词表（v0 起步 1 万条），补正文里没出现的抽象标签。
3. **抽取池**：正文关键短语，补词表外的专有名词。

最终产物不是端到端模型，而是一个轻量系统：只有向量模型是神经网络，其余都是数据、规则和少量权重。

- **静态部分（Tag Pack）**：向量模型 + 词表与预计算向量 + 别名自动机 + 分词词典，随版本整体发布。
- **动态部分（个人索引）**：笔记向量、标签质心、共现关系，随写笔记实时增量更新。**个性化来自用户数据，不靠重训模型**。
- **训练成本**：v0 无需训练权重（Model2Vec 蒸馏只是用老师模型编码一遍词表再做 PCA，不跑梯度）；排序权重通过历史回放手调或用逻辑回归拟合（秒级）；向量模型对比学习微调为可选项。
- **中英混合要求**：向量模型需支持跨语言对齐；词表中文为主并维护中英对照；新标签语言跟随用户习惯；英文匹配需检查词边界。

对外抽象：`suggest(content, selected_tags) -> { existing[], new[] }`。LLM 只作为可选兜底（见第 11 节）。

---

## 2. 总体架构

```
                       ┌──────────────────── 离线（开发机 / CI，Python） ────────────────────┐
 公开标签源 ──┐         │  采集 → 规范化 → 过滤 → 别名合并 → 中英对齐 → 写描述 → 向量化 → 打包 │
 LLM 批量扩充 ┼────────▶│  产物：Tag Pack（模型 + 词表向量 + 元数据 + 自动机 + 分词词典）     │
 老师模型   ──┘         └──────────────────────────────┬──────────────────────────────────────┘
                                                       │ 版本号 + sha256，下载至 APP_DATA_DIR/models/
                       ┌──────────────────── 在线（Locus Desk 进程内，Rust） ─────────────────┐
  编辑器正文 ─防抖────▶ │  预处理 → 查询向量 ─┬─▶ 个人池：kNN / 标签质心 / 先验 / 共现        │
  已选标签 ──────────▶ │                     ├─▶ 词表池：向量 TopK + 别名字面命中            │
                       │                     └─▶ 抽取池：分词 / TextRank → 向量重排          │
                       │                                 │                                    │
                       │          新→旧合并 + 输出语言选择 → 打分校准 → 配额 → MMR → 返回      │
  笔记保存 ──────────▶ │  同步计算向量 → note_embeddings + 内存索引 + 标签画像增量更新        │
  采纳 / 忽略 ───────▶ │  tag_suggestion_events（供后续训练排序器）                           │
                       └──────────────────────────────────────────────────────────────────────┘
```

**关键约束**：词表向量和笔记向量必须来自同一向量模型的同一版本。模型与词表打包进同一个 Tag Pack，整体升级后由后台任务重算笔记向量。

---

## 3. 离线词表与 Tag Pack

### 3.1 数据来源

| 来源 | 用途 | 备注 |
|---|---|---|
| **LLM 批量扩充（主体）** | 按约 200 个领域生成**中文**常用标签、英文对照、别名和一句话描述 | 一次性成本，贴合日常笔记 |
| CSL 中文论文关键词 | 补充中文学术和技术词 | 过滤过于专业的长尾词 |
| Wikidata / 维基百科 | 补齐中英 `twin` 对照与描述 | 仅按热度保留头部 |
| GitHub topics / StackExchange tags | 补充英文技术短标签和描述 | StackExchange 需遵守 CC BY-SA 署名 |
| 用户自己的 Library 文章 | 用 `ai_settings` 模型打标签并入词表 | 让词表贴合个人阅读领域 |

### 3.2 词条结构

```json
{
  "id": 10342,
  "canonical": "机器学习",
  "lang": "zh",
  "aliases": ["机器学习算法", "ml"],
  "twin": 20871,
  "prefer_en": false,
  "description": "让计算机从数据中学习规律的人工智能分支",
  "category": "tech/ai",
  "popularity": 0.82
}
```

- `twin` 指向另一种语言里的同义词条（`machine-learning`）。
- `prefer_en` 标记中文语境通常保留英文原词的概念（如 `docker`、`git`、`llm`、`rust`），可由语料频次或 LLM 判定并人工抽查。
- `description` 用于消歧（如 `rust`）：**向量化输入使用"中英文名 + 别名 + 描述"**。

### 3.3 规范化与合并

对齐 `src/notes/mod.rs` 的 `normalize_tag` 与 `is_tag_character`：全小写，仅允许字母、数字、`_`、`-`、`/`，最长 64 字符，`/` 表示层级。

- 英文空格转 `-` 并小写；全角转半角，去其余标点；可选用 OpenCC 繁转简。
- 长度：中文 2–8 字，英文 1–3 词；过泛词进黑名单（`文章`、`笔记`、`想法`、`其他`、`misc` 等）；剔除完整书名与句子。
- 去重：同语言内向量余弦 > 0.92 的聚类合并，保留高频或最短词为 `canonical`，其余入 `aliases`。
- 对齐：优先 Wikidata 跨语言链接和 LLM 对照，其余按跨语言相似度配对后抽查；人工修正写入覆盖文件供后续构建复用。
- 目标规模：**2–5 万条**（中文约占六成）。

### 3.4 目录结构

```
models/tagpack-v1/
├── manifest.json     # 版本号、模型 ID、维度、词条数、sha256
├── embedder/         # Model2Vec 权重 + tokenizer.json（或 ONNX 模型）
├── vocab.vec         # N × D int8 + 每行 f32 缩放系数（mmap 加载）
├── vocab.meta.bin    # canonical / aliases / twin / prefer_en / category / popularity
├── jieba.dict        # 词表词条 + 常用词（jieba 自定义词典）
└── alias.ac          # canonical + alias 的 Aho-Corasick 自动机（也可启动时构建）
```

---

## 4. 向量模型选型

结论：**在线主路径用静态向量（Model2Vec），Transformer 只作离线老师模型、评估上限参照，或可选的后台二次排序**。Transformer 的 CPU 耗时由主干参数量决定（约 `2 × 主干参数 × token 数`），词表嵌入查表几乎不耗算力。

### 4.1 Transformer 候选模型

耗时按 Ryzen 7 5700U、int8、4–8 线程、128 tokens 估算（误差约 2 倍；512 tokens 约 4 倍以上）：

| 模型 | 总参数 / 主干 | 维度 / 上下文 | 中英能力 | 5700U 估算 | 定位 |
|---|---|---|---|---|---|
| `multilingual-e5-small` | 118M / ~21M | 384 / 512 | 中英与跨语言稳定 | 10–20ms | 纯 Transformer 延迟首选 |
| `bge-small-zh-v1.5` | 24M / ~13M | 512 / 512 | 中文强，英文弱 | 5–15ms | 不适合单独使用 |
| `gte-multilingual-base` | 305M / ~86M | 768（可截断）/ 8K | 中文很强 | 40–80ms | 综合质量较高 |
| EmbeddingGemma（1 代） | 308M / ~100M | 768（MRL）/ 2K | 多语言好 | 50–90ms | 上一代参照 |
| **EmbeddingGemma 2（文本）** | 270M / ~130M | 768（MRL: 128–512）/ 8K | 100+ 语言 | 60–120ms | 老师 / 二次排序候选 |
| `bge-m3` | 568M / ~300M | 1024 / 8K | 中英与跨语言强 | 150–300ms | 老师候选（默认） |
| `Qwen3-Embedding-0.6B` | ~600M（Decoder） | 1024 / 32K | 中文顶尖 | 250–500ms | 老师候选 |

> [!NOTE]
> **EmbeddingGemma 2** 规格来自网络搜索（2026-12），实施前需对照[模型卡](https://huggingface.co/google/embeddinggemma-2)核实参数拆分、许可（据报 Apache 2.0）、中文评测、提示前缀格式及纯文本 ONNX/GGUF 产物。其文本部分 270M（约 130M 主干 + 140M 嵌入矩阵）支持任务前缀与 MRL 截断到 256 维，适配"笔记找标签"的不对称匹配；但 int8 体积约 270MB（裁剪词表后约 150MB）、内存 300–400MB，8K 上下文在 CPU 上需数秒，因此只适合做**老师模型或后台二次排序**，不宜放进实时主路径。

### 4.2 三种使用方案

| 方案 | 做法 | 运行时成本 | 选择条件 |
|---|---|---|---|
| **A（默认）** | 老师模型（`bge-m3` / EmbeddingGemma 2 / `Qwen3-Embedding-0.6B` 对比选优）蒸馏 Model2Vec | 约 15MB，< 1ms | 质量达 Transformer 上限约 90% |
| **B（折中）** | 输入时用 Model2Vec 秒出结果；停顿 ~1.5s 或保存时用 Transformer（双套向量）重排 Top 50 | 主路径不变，后台可走 llama.cpp Vulkan 或 `ort` | 方案 A 质量明显不足时 |
| **C（备选）** | 全量切换 Transformer（如 `e5-small` int8，截断 512 tokens，MRL 256 维） | 内存增 5–10 倍，长文 ≥ 0.3s | A 与 B 均不满足时 |

### 4.3 Model2Vec 首选配置

- 老师模型默认 `bge-m3`；只在离线蒸馏运行一次。
- **自定义中英词表**：加入约 3 万个常用中文**词**（jieba 词典 + 标签词表）、约 2 万个英文词及老师模型高频子词，总计约 6 万词元，避免中文退化为逐字均值。
- PCA 降维到 256 维，int8 量化；Rust 端用 `model2vec-rs` + `tokenizers`。
- 须先通过第 11 节第 1 步验证中文整词词元的跨语言效果；所有方案实现同一 `Embedder` trait，可配置切换。

---

## 5. 查询预处理与三个候选池

### 5.1 预处理与长度分档

- 剥离已有 `#tag`（通过 `selected_tags` 传入，防止标签泄漏）、代码块、URL 与 Markdown 语法；计算 `content_hash` 命中缓存则直接返回。
- 字面匹配用全角转半角 + 英文小写；向量化保留原始大小写。
- 按**信息量单位** `L = 汉字数 + 2 × 英文词数` 分档：

| 长度 | 策略 |
|---|---|
| `L < 15` | 仅做字面匹配、个人标签前缀、最近使用与共现；不走向量，新标签配额为 0 |
| `15 ≤ L ≤ 3000` | 整段向量化（1 个查询向量） |
| `L > 3000`（长文） | 按段落切块（每块 300–400 单位），加权平均（标题和首块权重更高）得到主向量，另取块向量 k-means 的最多 3 个中心作为主题向量 |

多查询向量时，候选相似度取各向量与该候选的 `max`。

### 5.2 三个候选池

**个人标签池**（增量维护 `note_embeddings`、`tag_profiles`、内存共现 `HashMap<(tag, tag), u32>`）：

| 特征 | 计算方式 |
|---|---|
| `knn` | 最相似 k = 20 条笔记：`Σ sim^2 · 1[t ∈ tags(n)]`，按最大值归一化 |
| `centroid` | `cos(q, 质心)`，质心 = `0.3 × 标签名向量 + 0.7 × 该标签下笔记向量均值` |
| `literal` | 标签名、别名或 `twin` 在正文出现（0/1） |
| `prior` | `log(1 + count)` 归一化 × 最近使用衰减（半衰期 60 天） |
| `cooc` | 与 `selected_tags` 的 PMI 最大值 |

**通用词表池**：
- 向量召回：`q · vocab.vec` 取 Top 50（跨语言对齐，中文正文可召回英文词条）。
- 字面召回：Aho-Corasick 扫描 canonical 与别名。中文直接命中无需分词；**英文须检查词边界**（防 `go` 命中 `google`），超短英文词（`go`/`c`/`r`/`ai`）还必须有向量相似度支撑。
- 消歧：仅字面命中但向量相似度极低的词条降权。

**抽取池**（仅在 `L > 200` 或词表最高分低于阈值时启用）：
1. 中文用 `jieba-rs`（加载 `jieba.dict`）取名词、专名及 2–4 字 n-gram；英文保持整词，特例保留 `c++`、`node.js`、`tokio-runtime`，取 1–3 词短语。
2. TextRank 或词频初筛 Top 30 → KeyBERT 式按 `cos(短语向量, q)` 重排并做 MMR。
3. 过滤黑名单、纯数字及已出现在前两池的词，按 3.3 规则规范化。

### 5.3 新→旧合并与输出语言

对每个新候选 `c`：

```
if c 或其 twin 命中已有标签 canonical / alias  → 合并为该已有标签（source=existing, reason="alias"）
elif max cos(c, 已有标签向量) ≥ 0.85           → 合并为最相近已有标签（reason="similar"）
elif 已有标签存在 c 的层级父/子（如 dev/rust）  → 改写为用户的层级风格
else                                          → 保留为新标签，选择输出语言
```

输出语言优先级：① 已合并的沿用已有写法；② `prefer_en = true` 输出英文；③ 参考同 `category`（回退全局）已有标签中英比例，**默认中文**；④ 抽取池保持原文语言。

---

## 6. 打分与排序

- **v0 手调权重**（已有与新标签分开打分、分开设阈值）：
  ```
  S_existing = 0.40·knn + 0.25·centroid + 0.15·literal + 0.10·prior + 0.10·cooc
  S_new      = 0.55·cal(vocab_sim) + 0.20·literal + 0.15·popularity + 0.10·keyphrase − 0.3·generic
  ```
  `cal(·)` 先用经验分位数映射到 `[0, 1]`。过滤已选标签和黑名单，两组内部各做 MMR 去重（防 `rust`/`rust-lang`/`rustc` 并存），默认上限 5 个已有 + 3 个新标签。
- **v1 学习排序器**：将候选特征加上 `is_existing`、`pool_id`、`lang_match`，用逻辑回归或小 GBDT 预测采纳率。数据来自历史笔记时间回放 + `tag_suggestion_events` 线上反馈。

---

## 7. API 与限制

```http
POST /api/notes/tag-suggestions
{ "content": "今天把 tokio 的 runtime 换成了 current_thread ...", "selected_tags": ["rust"], "note_id": "01J...", "limit_existing": 5, "limit_new": 3 }

200 OK
{
  "request_id": "01J...",
  "existing": [{ "tag": "async", "score": 0.81, "source": "existing", "reason": "similar_notes" }],
  "new": [
    { "tag": "tokio", "score": 0.77, "source": "vocab", "reason": "literal" },
    { "tag": "current-thread", "score": 0.41, "source": "keyphrase", "reason": "keyphrase" }
  ]
}

POST /api/notes/tag-suggestions/feedback
{ "request_id": "...", "tag": "tokio", "action": "accepted" }
```

- **限制**：`content` 不超笔记上限，处理时封顶约 2 万信息量单位 / 最多 16 块（超出按段落抽样）；`selected_tags` 沿用最多 64 个 × 64 字符；`limit_existing` / `limit_new` 默认 5/3、上限 10/5；`note_id` 用于编辑时排除自身。已有标签由服务端直接读取。
- **输出**：`score` 仅用于同次排序比较，不达阈值可少于上限甚至为空；所有标签满足 3.3 规则；`source` 为 `existing | vocab | keyphrase`。
- **能力边界**：新标签只能来自词表或正文原词，两者都没有的抽象新词需靠可选 LLM 兜底。

---

## 8. 工程落地与资源估算

### 8.1 数据库迁移

```sql
CREATE TABLE note_embeddings (
  note_id       INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  model_version TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  vec           BLOB NOT NULL            -- f16 or int8
);

CREATE TABLE tag_profiles (
  workspace_id  INTEGER NOT NULL,
  tag           TEXT NOT NULL,
  model_version TEXT NOT NULL,
  vec_sum       BLOB NOT NULL,           -- f32 sum, centroid = vec_sum / note_count
  note_count    INTEGER NOT NULL,
  last_used_at  INTEGER NOT NULL,
  vocab_id      INTEGER,
  PRIMARY KEY (workspace_id, tag)
);

CREATE TABLE tag_suggestion_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  INTEGER NOT NULL,
  note_id       INTEGER,
  request_id    TEXT NOT NULL,
  tag           TEXT NOT NULL,
  source        TEXT NOT NULL,           -- existing | vocab | keyphrase
  rank          INTEGER NOT NULL,
  features      TEXT NOT NULL,           -- JSON
  action        TEXT NOT NULL,           -- shown | accepted | dismissed | blocked
  created_at    INTEGER NOT NULL
);

CREATE TABLE tag_suggestion_blocklist (
  workspace_id  INTEGER NOT NULL,
  tag           TEXT NOT NULL,
  PRIMARY KEY (workspace_id, tag)
);
```

Library 条目的 `object_tags` 可按同样方式接入个人池（另建 `object_embeddings` 或扩展表结构）。

### 8.2 Rust 模块与交互

```
src/tagging/
├── mod.rs          # TagSuggester 入口（Cargo feature "tagging"）
├── pack.rs         # Tag Pack 校验、mmap 加载、Aho-Corasick 自动机
├── embed.rs        # Embedder trait（Model2Vec 默认 / OnnxEmbedder 可选 feature）
├── preprocess.rs   # 清洗、信息量长度分档、分块
├── personal.rs     # workspace 级内存索引（笔记向量、标签画像、共现）
├── vocab.rs        # 词表向量 TopK + 带词边界的字面命中
├── keyphrase.rs    # jieba-rs + 英文整词 + TextRank + KeyBERT 重排
├── merge.rs        # 新→旧合并、输出语言选择
├── rank.rs         # 特征组装、打分、配额、MMR
└── events.rs       # 反馈记录
```

- **生命周期**：`AppState` 存 `RwLock<HashMap<workspace_id, PersonalIndex>>`，按需加载、空闲释放。Model2Vec 下保存笔记事务提交后**同步**算向量并增量更新（ONNX 模式下改投 `jobs` 异步处理）；版本变更时后台批量回填。Tag Pack 缺失时静默禁用，模型不嵌进二进制。
- **前端**：编辑器下方分两行 chip（已有实心 / 新标签虚线带 `+`）；防抖 400–600ms，变更过小跳过，用 `AbortController` 取消过期请求；点击在正文末尾插入 `#tag` 并报 `accepted`，右键/长按加入 blocklist，保存时批量上报未采纳项为 `dismissed`。

### 8.3 资源与延迟估算（未实测，误差约 2 倍）

基准配置：Model2Vec（6 万词元 × 256 维 int8）、5 万条词表、5000 条个人笔记、现代 x86 单核（AVX2）。

| 指标 | 估算值 | 说明 |
|---|---|---|
| **Tag Pack 体积** | **35–40MB**（压缩下载 ~25MB） | 模型 ~15MB + tokenizer 2–4MB + 词表向量 ~13MB + 元数据 3–5MB + 词典 ~1MB；起步 1–2 万条约 25–30MB |
| **常驻内存** | **40–80MB** | 模型 mmap ≤ 15MB + 词表 ~13MB + 自动机 5–15MB + jieba（精简 5–10MB / 默认 20–40MB）+ 个人索引 ~5MB（每增 1 万笔记 +10MB） |
| **短文本耗时（~100 字）** | **1.5–3ms** | 词表 13MB 线性扫描占 1–2ms（带宽受限） |
| **长文耗时（~1 万字）** | **8–15ms** | 含最多 3 个查询向量检索与关键短语抽取（3–8ms） |
| **冷启动 / 保存 / 重算** | 0.2–0.6s / < 1ms / 几秒（1 万条） | 启动时可预热；日常平均 CPU 占用 < 1% |

> 若切到方案 C（`multilingual-e5-small` int8）：另增 ~15–20MB ONNX Runtime，内存 100–150MB，短文本 20–50ms，长文单线程 1–3s（4 线程 0.3–0.8s）。低功耗 NAS 或树莓派上耗时约放大 3–4 倍。

---

## 9. 可选优化与 GPU 结论

仅在实测成为瓶颈时按收益依次启用：

- **压缩与缓存友好**：裁剪词表 / 降到 128 维（或 Matryoshka 截断）/ **1-bit 二值向量粗筛**（5 万 × 256 bit = 1.6MB，可放进 8MB L3 缓存）+ int8 精排；精简或移除 jieba 词典。
- **检索剪枝**：按约 200 个类目中心做两级检索（只扫 Top 5 类目）；词表检索用 2–4 线程 SIMD 分片吃满带宽。
- **增量计算**：Model2Vec 按段落 hash 缓存向量，编辑长文时只重算改动段落。
- **端侧卸载**：可选将模型和精简词表编译为 WASM 在浏览器计算。
- **GPU / 核显结论**：以 5700U + Vega 8 为例，核显与 CPU **共享内存带宽**，而 Model2Vec 主路径受带宽和串行分支限制，**手写 Vulkan 算子收益极小甚至更慢**，不推荐。核显仅适合算力密集的可选环节（方案 B 的 Transformer 向量化或 LLM prefill），直接复用 `llama.cpp` Vulkan 后端或 `burn` wgpu 即可，避免手写与容器透传 `/dev/dri` 的维护成本。

---

## 10. 评估与风险

离线回放按时间切分历史笔记（只用此前数据建索引），基线为"按频率推荐"：

| 指标 | 含义 |
|---|---|
| 已有标签 P@5 / R@5 / MRR | 已有标签推荐准确率 |
| **首次使用覆盖率** | 标签**首次出现**时新标签池能否命中，衡量替代 LLM 生成的核心指标 |
| **分语言切片** | 拆开统计中→中、中→英、英→中、混排、纯英文摘录 |
| 输出语言符合率 / 合并正确率 / 空推荐率 | 语言是否符合习惯、新→旧合并是否合理、阈值是否过严 |

线上跟踪采纳率、平均排名及新标签采纳后的复用率。

| 风险 | 对策 |
|---|---|
| 词表过泛或领域不匹配 | 黑名单 + `generic` 惩罚 + 热度封顶；用 Library 文章与个人笔记扩充 |
| 静态向量跨语言或中文效果不足 | 先做实验验证；经 `Embedder` 切换方案 B 或 C |
| EmbeddingGemma 2 规格/许可不符预期 | 实施前核对模型卡；保留 `bge-m3` 和 `Qwen3-Embedding-0.6B` 备选 |
| 英文短词误命中（`go`/`ai`） | 检查词边界 + 要求向量相似度达标 |
| 同概念中英文标签分裂 / 版本错位 | `twin` + 跨语言合并 + 语言规则；Tag Pack 原子发布并全量回填 |
| 数据源许可 | 主用 LLM 生成与 CC 数据；About 页署名 |

---

## 11. 实施顺序

1. **模型验证实验**：测 EmbeddingGemma 2、`bge-m3`、`Qwen3-Embedding-0.6B`、`gte-multilingual-base` 的质量上限；再对比三者蒸馏的 Model2Vec 与 `multilingual-e5-small` 在分语言切片上的表现，按 4.2 敲定方案 A/B/C。
2. **离线脚本**（`tools/tagpack/`）：采集 → 清洗 → LLM 扩充（中文为主，附英文对照与 `prefer_en`）→ 合并 → 向量化 → 打包 v0 词表（约 1 万条）。
3. **Rust 基础设施**：`Embedder`、Tag Pack 加载、`note_embeddings` 迁移、同步向量化与回填任务。
4. **候选池、合并/语言规则、v0 排序与 HTTP API**。
5. **前端 chip 与反馈上报**。
6. **离线回放 CLI**（`locus-desk tagging eval`），调权重与阈值。
7. 扩充词表至 2–5 万条，训练 v1 排序器。
8. （可选）按需接入 4.2 方案 B 后台二次排序，或在新标签分低于阈值且正文较长时调用 `ai_settings` 里的 LLM 兜底。
