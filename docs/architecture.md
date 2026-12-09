# 架构决策 · 星港游戏工坊 V1

**状态：V1 已实现；实测范围见 [验收矩阵](acceptance.md)。** Linux Compose 已验证服务、私有对象浏览、邮箱会话及两种 Create 规则的完整路径，见 [M0](evidence/m0.md)、[M1](evidence/m1.md)、[M2](evidence/m2.md)。两天交付靠两条用户旅程共用同一个版本，不靠做更多页面。验收问题：能否用新创意造出行为不同的游戏，并在另一位玩家的浏览器里按同一版本游玩？字段见 [V1 契约](contracts.md)。

## 1. 技术选型

```mermaid
flowchart LR
  C[创作者或玩家浏览器] --> W[Web：React / Vite 静态站 + Nginx]
  W -->|同源 /api| A[API：TypeScript / Fastify]
  A -->|会话、任务、发布指针| DB[(PostgreSQL)]
  K[Worker：同一后端代码库的独立进程] -->|认领任务、写阶段事件| DB
  K --> P[Planner：创意和素材 → 玩法计划]
  P --> B[Builder：计划 → 游戏规则程序]
  B --> V[确定性校验和打包]
  V --> S[(SeaweedFS 单节点 S3 对象存储)]
  A -->|素材写入、对象核对| S
  C -->|短效 HTTP GET：manifest、规则、图片| S
  C -->|仅传校验后的数据| R[沙箱 iframe 内的通用 Canvas 解释器]
```

### V1 技术栈与取舍（提交模板第 8 项）

**选择标准：** 48 小时内能让评审在自己的机器上完成一次“新创意 → 新游戏 → 游玩”，并且能查到每一步的数据。固定版本查仓库的 `Dockerfile`、`compose.yaml` 和 `package-lock.json`；已装和实测以回执为准。

| 层 | 本版选什么 | 为什么选 / 为什么先不选替代方案 |
| --- | --- | --- |
| 前端 | React + TypeScript + Vite；Nginx 提供静态页面和同源 `/api` 代理 | Home、Auth、Create、Play 以浏览器交互为主，没有要求服务端渲染。和 API、Worker 共用 `packages/contracts`，不用在三处重新定义 Job 和游戏版本字段。本版不另上 Next.js 服务端。 |
| 后端 | Node.js + TypeScript + Fastify；遵循项目受限规则协议，手写严格运行时白名单校验 | API 负责授权、入队、预览和发布，长任务交独立 Worker。比起同时维护 Java/Python 服务和 TS 前端，这次优先共用游戏规则与校验；不是基于未经测试的性能排名。schema 属于代码库；用户和模型只能给**数据**。游戏规则拒绝未知指令/字段，不靠自动删改当作通过。 |
| 数据库与任务调度 | PostgreSQL；实现默认用 `pg`、参数化 SQL、版本化迁移，每个 Node Worker 并发 1（默认只启一个实例） | 用户、任务、阶段事件、版本与发布指针是关联数据。Worker 用短事务认领，必要时跳过已锁任务；调用模型和传文件不持 DB 锁。前端以作者专属 SSE 订阅事件，断线按序补读，状态快照提供回退入口。不额外维护 Redis/Kafka/消息队列，吞吐量成瓶颈后再评估。 |
| 对象存储 | SeaweedFS 单节点私有 S3 桶，服务端 `put/get/head/signRead` 适配器 | 本地 Compose 能提供实际对象服务，评审不必持云账号。规则、manifest、图片由浏览器通过短效 HTTP 地址读取，不能换成 `file://`。MinIO 也是备选，但不同时维护两套；换 OSS 时适配签名、endpoint 和 CORS 并重跑浏览器测试，不声称仅改地址就已兼容。 |
| Agent 框架 | 用 TypeScript 状态机编排 Planner（大纲＋美术方案）→ Builder（规则）→ Reviewer（回放）→ 私有打包；必要时一次定向返修 | 角色之间传结构化数据，各有输入、输出、耗时和失败原因。Planner/Builder 当前是受限演示逻辑，Reviewer 是同引擎可重复的验收角色，不是第三个在线模型。不为一次回退引入另一套服务；可替换已有模型适配而保留状态机和质量门。[制作顺序与分工](release-workplan.md)。 |
| 模型服务 | Worker 的 `ModelPort` 分 `demo` 与 `live`。首选一个支持 Responses 协议的服务端 HTTP 适配器；具体供应商与模型 ID **待产品调用授权后确认** | `demo` 只替代两个角色的模型判断，现场仍走真实存储、发布和 Play。`live` 若服务与模型支持结构化输出，就要求项目定义的 JSON，仍做本地校验及业务规则检查；失败不静默切模式。题方 Sol 是开发入口，个人 Astra 用作设计/评审，都不当产品的默认密钥或默认费用来源。 |
| 游戏运行时 | HTML Canvas 2D + `packages/runtime` 中的可信规则解释器 + 沙箱 iframe | 远端文件决定实体、碰撞和胜负，不按 gameId 切本地组件，也不允许模型投递任意 JS。只支持可解释的二维玩法；不为本次两类核心玩法引入通用游戏引擎。 |
| 部署 | Docker Compose，优先本地一键复现 | Web、API、Worker、DB、对象存储有确定的启动与初始化顺序；不把公网部署或 Kubernetes 当成交卷前置。 |
| 测试和证据 | 默认 `node:test` 做规则/工作流测试，Playwright（Chromium）做浏览器端到端验收 | 纯规则测试能证明胜负逻辑随创意改变；浏览器测试证明 Play **真的**请求对象存储、能操控且失败不白屏。只跑后端 HTTP 或用拦截器返回假响应，不能证明真实远端加载。 |

**构建基线：** Node 24.21.0、Nginx 1.30.2、PostgreSQL 17.9、SeaweedFS 4.56；关键依赖按锁文件：React 19.3.1、Vite 8.4.1、Fastify 5.12.8、`pg` 8.23.1、Sharp 0.35.6、`@fastify/busboy` 3.2.7、Playwright Core 1.65.2。M0 最先证实的是从浏览器读到一个私有对象，M2 再验证整套游戏产物；容器内读取不等同于浏览器验收。没有真实 `live` 调用结果。

**Compose 拓扑**：`web`（默认回环 8080）、`api`、`worker`、`db`、`objects`（默认回环 8333），以及一次性 `init`（迁移、建桶/CORS）。API 与 Worker 共用镜像；`init` 等 DB 和 S3 健康，API/Worker 等 `init` 完成。一次性 `seed` 等 API/Worker 就绪，使用保留账号的短效会话和固定幂等键，走正常 Create Job 和发布 API，始终使用 `demo`。默认空数据 demo 仅用 `seed` 安装四个完整档，历史街机和首章走隔离回归入口。Web 等 `seed` 成功退出；重建时不覆盖已有样例。当前启动命令及实测场景见 [README](../README.md)。

**四个界面只围绕演示动作设计：** Home 的首屏让玩家直接选中卡片开始，不先逼登录；Auth 登录后回到原目标 Create；Create 同屏看到「创意与素材 → 当前步骤 → 预览与发布」，生成中保留输入，失败能看原因；Play 首屏有操作提示、得分/时间和重开/返回，视觉首先服务于可玩性。两天内不用独立编辑器，也不把原题或架构图当成首页。

## 2. Create 工作流

| 阶段 | 输入 → 输出 | 失败与可见性 |
| --- | --- | --- |
| Planner | 创意、所属素材 ID/用途 → `GamePlan`（目标、控制、时间、实体、规则意图、素材槽） | 范围外给可理解的提示，不伪造成功。 |
| Art Director（适用玩法） | 策划意图 → 选用可信素材和配乐方案，让构建明确接收资源约束 | 只从已审核目录编排，不是运行时生图。 |
| Builder | `GamePlan` + 允许的指令 → `GameSpec`，不接受模型生成的代码/路径 | 校验反馈包含具体字段；最多交给 Builder 修一次，仍不合规即失败。 |
| Reviewer / Verify & Pack | 检查 schema、素材引用、胜负条件能否在基本规则下成立；生成 manifest、规则、所需图片 | 有界内存和时间。可用明确标记的测试夹具演示一次失败与修复。 |
| Store & Complete | 写版本专属对象并核对摘要；DB 事务保存版本 meta 与 `succeeded` | 上传中断不暴露半成品；孤立对象不发读取地址。只有有效认领者可提交结果。 |
| Preview → Publish | 鉴权预览草稿；创作者显式发布切换公开指针，Home 才能看到 | 发布事务失败仍是草稿；重复发布同一版本返回同一结果。 |

**开发用 Sol 和产品运行时模型分开。** `live` 是获授权的产品模型；`demo` 只模拟两个角色的模型判断，从支持的中文创意解析规则、数值和素材槽，按计划组合指令，不认识的玩法给范围提示，不能直接返回预录成品。两种模式的任务、编排、上传、预览、发布、Play 都是真实路径，UI 和事件清楚显示模式。`live` 有独立 provider、两个角色的实际调用和脱敏结果，报错不悄悄回落。只有凭据授权和费用明确后才做 live 冒烟，否则提交实际离线证据与「live 未测」。绝不自动用个人 Astra 或 HR 开发 Key 兜底。

`ModelPort` 只暴露 `plan(input, signal)` 与 `build(plan, feedback, signal)`，两个结果都验证 schema。`live` 选择经授权的服务及其支持的协议，服务端读取专用配置，关闭隐式自动重试；缺配置清楚报错，不能借用开发账号。`demo` 可以覆盖种子和断网演示，不要把默认可跑与真模型已跑混为一谈。一般用户不能经 API 任意切供应商或覆盖额度；种子专用 demo 入口只在受信引导流程内可用。提交前若有合规运行时凭据，优先用一条全新的创意做 live 取证，而不是把时间花在附加页面。

**素材必须有作用。** V1 支持单帧 PNG/JPEG，Busboy 读取单一受限文件，Sharp 解码为像素、去元数据后存最宽或最高 512px 的 PNG。Worker 查 owner、对象键、MIME、长度和摘要；预览和发布的角色使用这个版本内的副本，而不直读私人素材地址。没有视觉理解时，不宣称模型识别了画面。

## 3. Play 的信任边界

1. API 依据公开版本指针（草稿预览另行鉴权）返回短效读取描述。DB 只存对象键和摘要，不存签名 URL。
2. 浏览器父页直接从对象存储按 HTTP 拉取 manifest、规则和图片，校验版本、schema、字节限制、摘要。容器内写入 endpoint 与浏览器可达的签名 endpoint 分开；不可签完再换 host。CORS 只放行自家 Web origin 所需读操作；桶不公开列目录、原图或草稿。
3. 父页只传验证过的规则和图片字节，不传 Cookie、签名 URL、密钥。固定可信 runner 在 `sandbox="allow-scripts"` 的 iframe 中运行，不开 `allow-same-origin`、弹窗、表单或导航；CSP 禁外连，只许固定必要脚本与受限图片。通信校验窗口引用、一次性会话标志、消息类型和大小；不能用 `origin == null` 当授权。
4. UI 有 loading、ready、失败原因/重试、重开/返回首页。过期只重取一次读取描述；规则非法或摘要不符拒绝运行。证明链：浏览器的对象路径和 HTTP 状态 → DB 同一 versionId / 对象键 → 现场操控和玩法变化。截图遮掉签名串。

## 4. 安全、恢复与日志

各类故障由哪一层恢复、客户端会看到什么、以及如何串联用户操作与日志，见[七项设计核对的故障矩阵与证据链](design-review.md)。

| 风险 | V1 控制 |
| --- | --- |
| 不可信素材与提示 | 验证 PNG/JPEG 的实际格式、字节数、像素上限并重编码去元数据；不收 SVG/HTML。服务端生成键。创意/素材描述只当数据；不给模型系统文件、网络或执行权限。 |
| 任意生成代码 | 只有有限枚举与有界数值，无自由表达式/脚本/外链。限制实体、规则、产物与最大模拟时间；沙箱是第二道防线。 |
| 会话与越权 | 成熟的密码 KDF；随机会话 ID 只存摘要；Cookie HttpOnly、SameSite，HTTPS 开 Secure；变更请求校验 Origin/CSRF。素材、任务、草稿预览、发布服务端查 owner，已发布 Play 可匿名。 |
| Worker 掉线或重复请求 | 短事务认领、租约续期、认领代号作写入条件；过期有限重领，旧 Worker 不可完成任务。每次尝试写不同私有前缀。持久化调用预算，接管不无限重打模型；结果不明的 live 调用不得自动重发。 |
| 跨存储一致性 | 对象先写全并核对，再在 DB 提交可见版本；发布另开事务。失败的对象保持私有，可后续回收，不为演示删不明数据。 |
| 日志与上线差距 | requestId/jobId/versionId、阶段、耗时、模式、有限错误码；Web 有服务访问日志，浏览器记载加载/错误事件。只存脱敏摘要，不存签名串、模型内部推理等。规模化前还需内容审核、配额、举报、跨机调度及负载验证。 |

## 5. 第三方登录与不做项

邮箱注册/登录/刷新/登出及 Create 保护要真实。**Google 与 GitHub 都要设计，不强制真正接入**：一次性 `state`、PKCE、短期回调事务；Google 验证 OIDC 签名、issuer/audience/nonce，使用 `sub`；GitHub 服务端换码后从受信接口拿稳定用户 ID。不用用户名或邮箱当身份主键。`auth_identities(provider,subject)` 唯一映射本地 user。邮箱相同不自动合并，原账户重认证后才明确绑定。限制回调地址；失败不建立会话，secret 不入前端/日志，不做假登录按钮。

**先砍这些**：真实社交登录、云部署、Remix、社区互动、视频理解、任意代码构建、多 Worker 集群。多轮对话改稿、上线级内容审核、规模化限额和性能压测未实现；触屏在部分游戏以浏览器模拟验证，不宣称真实设备适配。加载指标只在浏览器本地记录，不存在上报、运营仪表板或线上 SLO。

技术核对线索：Docker Docs / Control startup and shutdown order；SeaweedFS 官方仓库 / Quick Start；PostgreSQL / SELECT 锁定子句；WHATWG HTML Standard / iframe sandbox；Amazon S3 / presigned URLs。采用这些机制不等于部署已验证。
