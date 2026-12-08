# 星港游戏工坊 · AI Native 互动游戏平台

**当前 · S6：三类完整战役已在本地实测。** 《雾海八夜》8 航、《借道的雷》6 次远征、《查无此街》6 案。普通账号只输一句话即可生成；试玩后显式发布，匿名浏览器取相同版本文件，并可以玩到终局。当前战役的策划/构建为受限 `demo`，其余链路实际执行。真人试玩、录屏和对外提交仍待做。[流程与角色分工](docs/campaign-flow.md) · [实机回执和截图](docs/evidence/s6-campaign.md)。

**历史基线 · M0–M3。** Linux Compose + Chromium 从空数据启动三款样例并逐款操作；两种新创意走通生成、私有预览、发布和匿名 Play，上传角色图实际绘入画布。[M3 最终回归](docs/evidence/m3.md)另实测存储不可用、发布事务回滚和响应丢失后的恢复。本机 Windows 到 QEMU 客机的直连接入未通过。

**S0 · RPG 首章增量（本地实测）。** 在原有街机之外，创作台默认「帮我选」，也可指定「俯视探索 RPG」。输入雪站背景和护送或独自送货，远端规则包决定实际能不能过门；零上传也可生成。见[实机画面和复验命令](docs/evidence/s0-stage.md)。也可选择「布塔守线」：双轨布置、启动波次、转接支援；只换优先保护哪条轨，可改变同一布阵的结算。见[塔防实机和触屏证据](docs/evidence/s1-defense.md)。也可选择「找线索破案」：翻查原件、调整拨盘、按批号对齐登记簿，错误结论会被证据反驳。见[调查实机](docs/evidence/s2-mystery.md)。这组历史样例仍是二维首章，与完整战役分区。

**S4 · 三类章包已支持本机续玩。** RPG 会保存下一区域入口，塔防保存布阵与波次边界，调查保存已确认的证据。私有档与公开档分开，同一浏览器换账号也不串档；没有跨设备同步。[实测、限制与复验命令](docs/evidence/s4-checkpoints.md)。

**S5 · RPG 两段任务可以组合。** 例如写「先把货箱送到前哨，再护送测绘员」；改成「再恢复供电」，同一座遗迹的第二段就不再等同行者。新增岩壁／水道／栈桥材质、触屏按钮和失败原因，打包前用实机规则回放一次可赢路径。[新画面、A/B 复验与边界](docs/evidence/s5-adventure.md)。

**想先试玩：** 除原本三款街机短局外，可把「雾海潮门」「废电轨」「末班夜邮」加入本地广场。[三款短提示、实机截图和同规则对照](docs/evidence/s3-showcase.md)。

## 启动和复验

**只想在这台 Windows 先玩（不用 Docker）：** 本项目原生工具齐全时执行 `npm run build`，再 `npm run play:native`；浏览器打开终端打印的回环地址。保持终端打开，输入 `q` 回车结束。三款街机、三款首段、三款完整战役会自动装好。此方式每次启动用独立临时数据，不跨启动保留站点进度；[S6 试玩步骤与实机](docs/evidence/s6-campaign.md#replay)。

**标准运行：Linux Compose。**

在仓库根目录使用 Node.js 24.x（最低 24.19）及可用的 Linux 容器引擎 / Docker Compose。先确认 `docker version` 有 **Server** 一栏；只有 Docker CLI 不够。首次构建要能拉取固定镜像和 npm 依赖。

```sh
node scripts/setup.mjs && docker compose up --build -d
docker compose ps -a
```

浏览器入口 `http://127.0.0.1:8080`。在运行 Compose 的同一环境打开；`docker version` 必须有 Server 输出。五个长期服务应为 `healthy`，一次性 `init`（迁移、私有桶、策划样例）和 `seed`（经过真实工作流生成并发布的样例）应退出 `0`。无需手工建库或上传样例。对象端口 `127.0.0.1:8333` 也是浏览器的实际下载来源，不要只打开 Web 端口或改写已签名地址。

**可选：在本地 `demo` 安装三款首章**（基础服务就绪后）：`docker compose run --rm --no-deps seed node apps/server/src/seed-create.ts --chapters`。重复执行不创建第二份同版本；默认启动样例仍不变。

**在本地 `demo` 安装三款完整战役**（Compose 基础服务就绪后）：`docker compose run --rm --no-deps seed node apps/server/src/seed-create.ts --campaigns`。不改变默认三款街机；完整档通过与普通创作者相同的 Create / 发布接口生成。

**一句话生成完整战役：** 注册进创作台，直接输入「做一部雨水邮局完整推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟快四分钟。」不选偏好也能生成。展开步骤摘要可核对时刻与关卡数。换成慢两分钟，校正值从 02:13 变成 02:19，实际可成立的结论不同；后五案不变。[流程验收](docs/evidence/s6-campaign.md)。

**短局也可独立复验：**「创作台」注册并登录 → 写下「30 秒内收集 5 颗星，撞到碎片扣 1 点生命」，可选上传 PNG/JPEG 角色图（至多 2 MiB）→ 生成游戏草稿 → 展开时间线的角色摘要 → 私有试玩 → 返回并发布。再用未登录窗口从广场打开这个版本。换成「躲开碎片，坚持 30 秒即胜」可比较两种规则。点击画布并按方向键开始。

| 从空数据启动时准备的样例 | 玩法 | 来源 |
| --- | --- | --- |
| 星港拾光 | 躲开掉落碎片，30 秒内集 5 颗星 | 策划样例 `curated-starlight-v1` |
| 磁暴回廊 | 避开斜漂残骸和直落陨石，坚持 30 秒 | 策划样例 `curated-magnetic-corridor-v1` |
| 星环快递 | 25 秒内集 7 颗星，撞击扣 1 点生命 | Compose 的 `seed` 经正常 Create API/Worker 生成并发布，DB 中有来源任务；本机复验的 ID 每套新数据独立生成 |

**默认 `demo`，启动不需要模型 Key。** 只有 Planner/Builder 的模型响应由受限解析器模拟，其他链路用实际数据库、私有对象存储和浏览器。原街机支持收集／生存、碰撞、生命和角色图引用；新增首章引擎支持动作探索、布塔转接与物证互证。范围外给错误提示，不声称能生成任意玩法或理解图片。Worker 的真实模型适配见[环境变量示例](.env.example)，目前只接原街机契约；首章和完整战役是 `demo`。本项目未用真实模型验收，不用开发密钥兜底。创作台是单轮自然语言输入与阶段回复，不提供多轮聊天改稿；规则外玩法及复杂美术风格不是本版承诺。

M0 存储诊断在 `/diagnostics`；点击探针后，浏览器直接从 `127.0.0.1:8333` 读取标记 JSON（带签名 `200`，无签名同路径 `403`）。做网络截图时，只保留对象路径，遮盖查询参数。

```sh
npm ci
npm run typecheck
npm run build
npm run test:unit
npm run verify:m0
npm run verify:auth
npm run verify:play
npm run verify:play-fixtures
npm run verify:create         # 会新建两款测试游戏并在本地发布；仅对测试数据运行
npm run verify:create-fixture # 独立浏览器夹具，不代替真实 Compose
npm run verify:cold           # 自建隔离测试栈和数据，验证后停栈，保留本地证据
npm run verify:cold -- --release # 仅在新隔离栈增加停存储、发布事务失败和丢回执演练
```

Windows 浏览器复验默认用已安装的 Edge；可设 `BROWSER_CHANNEL=chrome` 或 `BROWSER_EXECUTABLE`。在 Linux 上可将 `BROWSER_EXECUTABLE` 设为实际安装的 Chromium 可执行文件路径；低速虚拟机复验可设 `TEST_BROWSER_TIMEOUT_MS=90000`，只影响测试等待，不增加签名有效期。端口冲突时在 `.env` 中改 `WEB_PORT` / `OBJECT_PORT`，同时给脚本设置 `TEST_WEB_ORIGIN` / `TEST_OBJECT_ORIGIN`。初始化不会覆盖 `.env`，若目标 PostgreSQL 已初始化但 `.env` 丢失，脚本会拒绝生成一套不匹配的凭据；数据与 npm 缓存分别放 `.local/data/`、`.local/npm-cache/`，两个公开端口仅监听回环地址。`docker compose down` 停服务，不删除项目数据。`verify:auth` 会在选定的本地测试站点创建随机测试账号；`verify:play` 使用真实 Compose 服务；`verify:play-fixtures` 使用独立回环 HTTP 夹具验证坏产物拒载，不能代替真实对象服务。`verify:cold` 用唯一 Compose 项目和新 `.env`，默认隔离端口 18085 / 18335（可设 `VERIFY_COLD_WEB_PORT` / `VERIFY_COLD_OBJECT_PORT`）；不清已有数据，固定 `demo`，保留 `.local/verify-cold-*/` 内的证据。`--release` 只影响这次新建的隔离栈，不对已有演示栈注入故障；额外保留恢复场景的截图和脱敏回执。

## 项目导航

项目的演示目标：一个人上传飞船图片，描述「30 秒内收集 5 颗星，碰到碎片损失生命」。工作流生成一款能玩的游戏，创作者预览并发布，另一位玩家从首页点进去，浏览器从对象存储加载这个版本。把创意改成「躲避碎片，坚持 30 秒」，应当改变**胜负逻辑**，而不只是改标题或配色。

| 想做什么 | 从这里开始 |
| --- | --- |
| 按面试官的七个设计问题检查覆盖与证据 | [七项系统设计核对](docs/design-review.md) |
| 看每层技术栈、选型理由和架构图 | [技术选型与架构决策](docs/architecture.md) |
| 实现 API、任务状态和游戏产物 | [V1 接口与产物契约](docs/contracts.md) |
| 选游戏类型、看长篇剧情与下一轮制作顺序（未上线） | [三款 2–3 小时战役设计](docs/longplay.md) · [三段可点的规则桌测](docs/longplay-table.html) · [上一轮短切片](docs/night-shift.md) |
| 普通玩家只写几行（同流程同规则已测，体验盲测待做） | [玩家创作流程](docs/longplay.md#creation) · [各类型可操作的画面](docs/longplay.md#perform) · [陌生创意同档验收](docs/longplay.md#parity) · [普通账号与首页的规则对照](docs/evidence/s3-showcase.md) |
| 把工作交给 Sol，有序推进两天 | [工作单、里程碑、可复制的首条指令](docs/sol-handoff.md) |
| 对照必做、加分和扣分；验收、录视频、提交 | [评分对照、验收矩阵与提交清单](docs/acceptance.md) |
| 看实际运行证据，而不是设计稿 | [M0 私有存储](docs/evidence/m0.md) · [M1 邮箱与 Play](docs/evidence/m1.md) · [M2 创作发布](docs/evidence/m2.md) · [M3 最终回归](docs/evidence/m3.md) · [首章续玩复验](docs/evidence/s4-checkpoints.md) · [RPG 新画面与两段任务](docs/evidence/s5-adventure.md) |
| 记录 AI 与候选人各自实际做了什么 | [AI 协作记录](docs/ai-log.md) |

旧版 M3 的冷启动自动化走本机 Linux 客机；Windows 直连该客机的 Web/对象端口没有通过。S0–S6 在 Windows 用一次性原生 PostgreSQL、SeaweedFS 和 Edge 复验（不依赖 Docker），见各关证据；S6 未复跑 Linux Compose 冷启动。请在有本地 Linux 容器引擎且浏览器能到两个回环端口的环境复验；未修改 Windows 启动设置。

[验收与交付清单](docs/acceptance.md)区分已跑的自动验证与待本人试玩、录屏和提交的步骤。原始面试题、私有浏览器采样、临时模型凭据、带鉴权参数的网络日志不是发布材料。
