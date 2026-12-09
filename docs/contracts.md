# V1 契约：API、持久化状态、远端游戏产物

**V1 设计约束。** Auth、Home 与公开 Play 见 [M1 证据](evidence/m1.md)；Create、素材、任务与版本发布见 [M2 证据](evidence/m2.md)。 路由、状态、字段语义和安全边界用于交接；内部文件组织、SQL 库、样式和测试工具由 Sol 决定。时间用 UTC，ID 对外作不透明字符串。通用错误 `{error:{code,message,requestId}}`，不回传栈、SQL、凭据或签名串。

## 1. API 与权限

| 方法 / 路径 | 输入与成功输出 | 权限 / 约束 |
| --- | --- | --- |
| `POST /api/auth/register`、`POST /api/auth/login` | `{email,password}` → 用户摘要与会话 Cookie；分别 201、200 | 邮箱规范化；错误可读，登录不泄露某邮箱的存在性。 |
| `GET /api/auth/me`、`POST /api/auth/logout` | 当前用户或 401；退出撤销服务端会话并返回 204 | 刷新应保留有效会话，退出后 Create 受保护。 |
| `POST /api/assets` | multipart `file` → 201 `{assetId,kind,width,height}` | 已登录、单帧 PNG/JPEG、≤2 MiB、宽高各 ≤4096；不信扩展名。解码为像素后重编码至最长边 512 的 PNG；回执宽高为存储尺寸。出错 413/415/422。 |
| `POST /api/jobs` | `{prompt,assets:[{id,slot:"player"}]}` → 202 `{jobId,status:"pending"}` | 已登录，最多 1 张角色图，没图用可信内置基础图形；不得引用他人素材。必送 `Idempotency-Key`，同用户同键同请求返回已有任务，正文冲突 409。 |
| `GET /api/jobs/:jobId` | `{jobId,status,stage,mode,events,gameId?,versionId?,error?}` | 仅 owner；事件含 `seq,stage,outcome,summary,elapsedMs`，递增补读，既有失败也有成功。 |
| `GET /api/jobs/:jobId/events?after=…` | `text/event-stream`，`id` 为已持久化的高水位；`event: job` 数据为状态、阶段及增量事件 | 仅作者；同时提供 `Last-Event-ID` 时取较大游标。不公开跨账号任务，越界游标 409、连接达到上限 429；终态或会话失效关闭。 |
| `GET /api/versions/:versionId/preview` | 200 `PlayDescriptor` | 仅 owner 能对成功任务的已登记版本取短链；对象临时不可用时，浏览器拒载并显示错误。 |
| `POST /api/versions/:versionId/publish` | 200 `{gameId,versionId,publishedAt}` | owner；仅已校验且产物就绪版本；DB 指针原子切换。发布前对象不就绪返回 409 `ARTIFACT_NOT_READY`，不更改指针；重复提交已公开版本不新增或改时间。 |
| `GET /api/games` | `{items:[{gameId,publishedVersionId,title,summary,author,tags,coverUrl,publishedAt}]}` | 公开；从数据库查最新发布的至多 60 款，草稿/失败任务不混入。若封面 URL 过期则重取；大目录分页不在这版。 |
| `GET /api/games/:gameId/play` | 200 `PlayDescriptor` | 公开但只签发当前已发布版本的对象；无公开版本 404。禁止传任意存储 key 让 API 代签。 |
| `GET /api/health` | 简短 liveness/readiness，不含敏感配置 | Compose 用；Worker 独立报告认领循环就绪。 |

读私有资源可统一 404 避免枚举；未登录的受保护入口 401。所有写路由还做来源/CSRF 校验。临时下载地址是持有即可读的能力，不声称撤销会话可撤销已发的短链。

## 2. 数据最小集

| 表 / 关系 | 必留字段或不变量 |
| --- | --- |
| `users`、`sessions` | `users(id,email_normalized UNIQUE,password_hash,display_name)`；`sessions(token_hash,user_id,expires_at,revoked_at)`；密码、明文 session 不进日志。 |
| `auth_identities` | `user_id,provider,subject`，唯一 `(provider,subject)`；为 Google/GitHub 接入留边界，不要求伪造真实绑定数据。 |
| `assets` | `id,owner_id,object_key,mime,bytes,width,height,sha256`，只可引用本用户已校验素材。 |
| `jobs`、`job_events` | `id,owner_id,prompt,input_asset_ids,mode,status,stage,idempotency_key,input_hash,run_token,lease_until,attempts,call_budget,error_code`；唯一 `(owner_id,idempotency_key)`；事件 `(job_id,seq)` 唯一，保存角色、输入/输出摘要、耗时、错误类别。 |
| `games` | `id,owner_id,published_version_id NULL,published_at`；NULL 表示只存在草稿，不在首页。版本与游戏、owner 相符才能更新指针。 |
| `game_versions` | `id,game_id,source_job_id,source_kind,mode,title,summary,tags,instructions,manifest_key,manifest_sha256,cover_key,object_index,created_at`；成功 Job 唯一对应版本。`object_index` 保存各逻辑文件 ID 的 key、sha256、mime、大小，供签名。两份初始样例标 `curated` 且 `source_job_id` 可空；经工作流生成标 `create` 且有真实 Job。 |

**关系图（设计，不代表已完成数据库迁移）**：

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : has
    USERS ||--o{ AUTH_IDENTITIES : links
    USERS ||--o{ ASSETS : owns
    USERS ||--o{ JOBS : requests
    ASSETS |o..o{ JOBS : referencedBy
    JOBS ||--o{ JOB_EVENTS : emits
    USERS ||--o{ GAMES : owns
    GAMES ||--o{ GAME_VERSIONS : contains
    JOBS |o..o| GAME_VERSIONS : generates
```

任务对素材的引用可为空；只有成功 Create 任务产生版本，curated 版本没有来源任务。`games.published_version_id` 从**本游戏**的版本中选一个公开；新草稿不能影响已公开版本。

**Job 状态与阶段是两维**：`pending → running → succeeded|failed`；阶段为 `plan → build → validate → (repair → validate)? → store → done`。事件序号和状态入库；修复不另造假任务。Job 成功只表示已产生草稿，绝不隐式发布。数据库和对象写入成功后才 `succeeded`。用户重试已经终态失败的任务用新幂等键创建新 Job，不改写失败历史。未取得提交回执则在原页面用原键和原输入确认。每个 Create 任务目前只产生该游戏的第一版，不提供覆盖另一版本的编辑器。

## 3. 稳定的产物边界

每个版本对应私有的不可变对象集合，示例键 `games/<gameId>/<versionId>/<artifactAttemptId>/manifest.json`、同前缀 `game.json`、`cover.png` 及可选 `assets/player.png`。`artifactAttemptId` 是可见的产物尝试编号，不是 Worker/DB 内部认领标记 `run_token`。外部只认 `versionId`；对象存储目录不能装可执行脚本。DB 仅在完整写入、核对摘要后登记这一组对象。

- `manifest.json`：`{format:"arcade.manifest/1",versionId,runtime:"arcade.canvas/1",entry:"spec",files:[{id,path,kind,mime,bytes,sha256}]}`；`kind` 限 `rules|image`，路径为当前集合内相对路径，拒绝其他 scheme/绝对地址/回退目录，多余字段或未知版本拒载。`files` 含 `spec` 与 `cover`，引用角色图时含 `player`。图片已重编码为 PNG。
- `PlayDescriptor`：`{gameId,versionId,manifest:{url,bytes,sha256},downloads:{[fileId]:{url,bytes,sha256}},expiresAt}`；API 根据授权范围内的 DB index 签发，短效 GET（5 分钟），主页面核对 manifest 与 index、实际字节与 hash。不可拼任意 URL，也不可把 descriptor 直接交给 iframe。发布后生成新签名不影响版本或摘要。
- `GamePlan`：`{title,goal,controls,entities,ruleIntents,instructions,assetSlots}`，Planner 负责把创意变成结构化意图并标明实际素材引用。Builder 再转成规则程序；打包器负责对输入中的 assetId 解析成 manifest 的逻辑文件 ID，模型不选存储路径。

**`game.json` / `GameSpec` 示例（合约样本，不是内置游戏或现成模板）：**

```json
{
  "schema": "arcade.game/1", "title": "星港拾光", "instructions": "方向键移动，30 秒内取 5 颗星，避开碎片。",
  "durationSec": 30, "player": {"move":"arrows", "speed":4, "hp":2, "imageRef":"player"},
  "entities": [{"id":"star","kind":"pickup","motion":"fall","everyMs":800}, {"id":"shard","kind":"hazard","motion":"fall","everyMs":1100}],
  "onTouch": [{"entity":"star","op":"score","amount":1,"consume":true}, {"entity":"shard","op":"damage","amount":1,"consume":true}],
  "win": {"when":"scoreAtLeast","value":5}, "lose": ["hpZero","timeout"]
}
```

V1 的可组合空间：有界场地；角色采用方向键（可选触摸，不是验收前置）；实体类型 `pickup|hazard`、运动 `fall|drift`；碰撞 `score|damage`；胜利 `scoreAtLeast|surviveUntilEnd`，失败 `hpZero|timeout`。生存模式允许只有危险实体，`surviveUntilEnd` 与 `lose: timeout` 不可并存。收集模式必须能加分，目标不超过理想情况下可生成积分。每个规则/素材引用必须存在；同一帧先结算致命伤害，再胜利，再超时失败。提示「坚持 30 秒」必须改变胜利谓词，而不仅改文本。范围以外透明拒绝，不吹成通用游戏引擎。

安全预算建议作为 V1 默认：创意 ≤1200 字；JSON 对象 ≤64 KiB、规则 ≤16、实体种类 ≤8、活跃实体 ≤64、游戏时长 10–90 秒、spawn 间隔 250–5000ms；每个版本全部读取字节 ≤8 MiB。`imageRef` 可缺省使用基础图形；数值须在 schema 限定范围内，拒绝未知 op/字段/外链。每个 `live` Job 最多 2 次常规语义调用 + 1 次仅在输出已知不合规时的修复；预算持久化，响应不明时不自动重发。

## 4. 兼容首章增量（S0–S5）

普通 Create 可附可选的 `preferences`（类型、画风、挑战），旧请求可省略；权限、任务状态、显式发布、私有对象、签名及 V1 规则含义不变。`arcade.manifest/1` 的 `runtime` 另接受 `arcade.stage/1`，入口仍是已签名、独立校验的 `spec`。`starport.stage/1` 的已开放同类房间可做探索、双轨塔防或物证调查，绝不执行用户代码。RPG 的房间目标可以不同；每一房间的输入、规则和碰撞仍由同一运行时解释。当前首章只在 `demo` 走受限 Planner/Builder，真实模型适配仍为 V1 街机。

续玩是宿主内部功能，不增加 API 或 iframe 权限。只有在合法重新取到精确版本并通过 hash/规则校验后才读对应的本机档；以作品、版本、manifest 摘要、私有/公开和身份分区。带会话 nonce 的专线只传小型允许列表状态；新档不含 Cookie、对象 URL、图片、文本或可执行内容。旧街机不写档，坏档回退重新开始。详见[检查点实测](evidence/s4-checkpoints.md)。

## 5. 五个不能偷换的验收点

1. **异步真状态**：两个角色的输入/输出摘要、耗时和错误都来自真实执行的阶段，`mode` 标明 demo 或 live。
2. **存储真读写**：Web Network 有对象服务响应；对象不可读就显示可理解的错误，不把本地默认资源作为游戏兜底。
3. **隔离真有效**：生成的数据不进 HTML 或 JS 动态执行；父页只传受限数据，runner 无应用权限/外网能力。
4. **发布真原子**：发布前另一个账号/匿名看不到草稿或预览；同版本重复发布仍只一条公开记录。
5. **种子可追溯**：冷启动自动准备两份标明来源的 curated 游戏；第三份必须从实际 Create 入口走 Worker、产物校验、存储，再调用发布服务，保留 `jobId ↔ versionId`。可使用本地 bootstrap 用户短期合法会话与固定幂等键。重复启动不重复生成/发布、不消耗外部模型额度；种子调用用明确 `demo` 模式而非静默切换用户任务。

## S6 · 完整战役运行时

`POST /api/jobs` 可选 `preferences.length: "chapter" | "campaign"`，或只在 `prompt` 中写「完整战役」「完整推理游戏」。新版创作台对有完整档的非街机玩法自动补 `length: "campaign"` 后提交；旧 API 客户端不传长度仍兼容首章，明确短局或首章不被升级。已有状态、任务防重复语义不变。Reviewer 用原 `validate` 阶段记录结构、规则与构建摘要；仅已知且可修的局部平衡缺陷可回到 `repair` 一次。不降低用户指定的胜负约束，不静默退回首章。

原 manifest 新增 `runtime: "arcade.campaign/1"`，只接受 `starport.campaign/1` 的 JSON；必须与清单 runtime 匹配。`game.json` 和 manifest 各 ≤64 KiB、总包 ≤8 MiB；签名下载、校验、无网络的受信 iframe 不变。游戏包包含全篇、固定数量的跨章选择和两种终局；运行时解释声明式数据而非执行模型代码。每次章末、选择后、终局保存 `kind: "campaign", part, tick, phase, choices`，tick 是阶段序号，不是实际游玩时长。宿主在每次消息检查可达的下一进度、nonce、版本和次序。进度只在相同浏览器、身份、私有/公开视图、游戏、版本和清单摘要下恢复。
