# 星港游戏工坊 · AI Native 互动游戏平台

一句话生成一款二维游戏。创作者登录后先看策划、素材方案、构建和验收，再私有试玩、显式发布。玩家不用登录，广场会从数据库查发布版本，浏览器再从私有对象存储读取该版本的规则和素材。

| 完整样例 | 从开局到终局 |
| --- | --- |
| **雾海八夜** · 二维航海 RPG | 8 航：调潮、避礁、拖带救援、追线索、躲潮核反击，最后守住双灯。 |
| **借道的雷** · 双轨塔防 | 6 次远征：建塔/升塔分配电荷，调整配电，拦敌或放行友军，恢复末站中继。 |
| **查无此街** · 物证推理 | 6 案：对时、叠图、称重、溯源、验印、转运入卷；用证据作结。 |
| **余烬回收班** · 实时波次肉鸽 | 样例 12 波：走位和自动武器、收废料、两条核心构筑、终波监察机和通关结算。 |

**评审入口：** [本人贡献与多款游戏人工试玩](docs/contributions.md) · [交付清单与限制](docs/submission.md) · [大纲、素材与制作工作流](docs/release-workplan.md) · [架构、接口与安全取舍](docs/architecture.md)。[S6 的三战役基线](docs/evidence/s6-campaign.md)和[当前 R3 复验](docs/evidence/r3.md)区分真实系统、合成输入与自动化试玩。

## 启动和复验

**只想在这台 Windows 先玩（不用 Docker）：** 本项目原生工具齐全时执行 `npm run build`，再 `npm run play:native`；浏览器打开终端打印的回环地址。保持终端打开，输入 `q` 回车结束。只自动安装上表四款完整作品。此方式每次启动用独立临时数据，不跨启动保留站点进度；[S6 试玩步骤与实机](docs/evidence/s6-campaign.md#replay)。

**标准运行：Linux Compose。**

在仓库根目录使用 Node.js 24.x（最低 24.19）及可用的 Linux 容器引擎 / Docker Compose。先确认 `docker version` 有 **Server** 一栏；只有 Docker CLI 不够。首次构建要能拉取固定镜像和 npm 依赖。

```sh
node scripts/setup.mjs && docker compose up --build -d
docker compose ps -a
```

浏览器入口 `http://127.0.0.1:8080`。在运行 Compose 的同一环境打开；`docker version` 必须有 Server 输出。五个长期服务应为 `healthy`，一次性 `init`（迁移、私有桶）和 `seed`（经过真实工作流生成并发布的样例）应退出 `0`。空数据的默认 `demo` 只安装四款完整作品，无需手工建库或上传样例。`live` 不自动安装演示作品。对象端口 `127.0.0.1:8333` 也是浏览器的实际下载来源，不要只打开 Web 端口或改写已签名地址。

**历史回归（不要在交付试玩库执行）：** Windows 上设置 `STAGE_VERIFY_SUITE=showcase` 并运行 `npm run verify:stage-native`，在独立库装入三款街机和三款历史首章。想在单独的 `demo` Compose 测试库安装旧样例，可用 `docker compose run --rm --no-deps init node apps/server/src/bootstrap.ts --legacy-samples`，再用 `docker compose run --rm --no-deps seed node apps/server/src/seed-create.ts --chapters`；重复执行不会新增重复样例。更改默认种子不会删除已有库的发布或存档。

**不用特意写「完整战役」：** 进创作台直接写「做一部雨水邮局的推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟快四分钟。」不选类型或长度也走完整档。把「快四分钟」换成「慢两分钟」，校正值从 02:13 变 02:19，同一判断会被新证据驳回。探索、塔防、推理也可手选首章；明确的街机挑战保持短局。更换题材不代表玩法无限扩展。

**短局也可独立复验：**「创作台」注册并登录 → 写下「30 秒内收集 5 颗星，撞到碎片扣 1 点生命」，可选上传 PNG/JPEG 角色图（至多 2 MiB）→ 生成游戏草稿 → 展开时间线的角色摘要 → 私有试玩 → 返回并发布。再用未登录窗口从广场打开这个版本。换成「躲开碎片，坚持 30 秒即胜」可比较两种规则。点击画布并按方向键开始。

| 从空数据启动时准备的样例 | 玩法 | 来源 |
| --- | --- | --- |
| 雾海八夜、借道的雷、查无此街、余烬回收班 | 上表四款完整作品 | 均通过同一个 Create → 质量门 → 发布链路。每份空数据有独立 ID；重复初始化不新增版本 |

**默认 `demo`，启动不需要模型 Key。** 只有 Planner/Builder 的模型响应由受限解析器模拟，其他链路用实际数据库、私有对象存储和浏览器。原街机支持收集／生存、碰撞、生命和角色图引用；新增首章引擎支持动作探索、布塔转接与物证互证。范围外给错误提示，不声称能生成任意玩法或理解图片。Worker 的真实模型适配见[环境变量示例](.env.example)，目前只接原街机契约；首章和完整战役是 `demo`。未运行真实文本模型验收，不用开发密钥兜底。制作期实际生成的图集已压缩入游戏；创作台运行时复用受信素材库，不为每个新游戏调用生图服务。创作台是单轮自然语言输入与阶段回复，不提供多轮聊天改稿；规则外玩法及复杂美术风格不是本版承诺。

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

Windows 浏览器复验默认用已安装的 Edge；可设 `BROWSER_CHANNEL=chrome` 或 `BROWSER_EXECUTABLE`。在 Linux 上可将 `BROWSER_EXECUTABLE` 设为实际安装的 Chromium 可执行文件路径；低速虚拟机复验可设 `TEST_BROWSER_TIMEOUT_MS=90000`，只影响测试等待，不增加签名有效期。端口冲突时在 `.env` 中改 `WEB_PORT` / `OBJECT_PORT`，同时给脚本设置 `TEST_WEB_ORIGIN` / `TEST_OBJECT_ORIGIN`。初始化不会覆盖 `.env`，若目标 PostgreSQL 已初始化但 `.env` 丢失，脚本会拒绝生成一套不匹配的凭据；数据与 npm 缓存分别放 `.local/data/`、`.local/npm-cache/`，两个公开端口仅监听回环地址。`docker compose down` 停服务，不删除项目数据。`verify:auth` 会在选定的本地测试站点创建随机测试账号；`verify:play` 是历史街机键盘回归，需要在独立测试栈装入历史样例或指定已发布的街机 ID；默认精选广场用 `verify:cold`，或 Windows 原生 `STAGE_VERIFY_SUITE=featured-catalog`；`verify:play-fixtures` 使用独立回环 HTTP 夹具验证坏产物拒载，不能代替真实对象服务。`verify:cold` 用唯一 Compose 项目和新 `.env`，默认隔离端口 18085 / 18335（可设 `VERIFY_COLD_WEB_PORT` / `VERIFY_COLD_OBJECT_PORT`）；不清已有数据，固定 `demo`，保留 `.local/verify-cold-*/` 内的证据。`--release` 只影响这次新建的隔离栈，不对已有演示栈注入故障；额外保留恢复场景的截图和脱敏回执。

## 项目导航

项目的演示目标：一个人上传飞船图片，描述「30 秒内收集 5 颗星，碰到碎片损失生命」。工作流生成一款能玩的游戏，创作者预览并发布，另一位玩家从首页点进去，浏览器从对象存储加载这个版本。把创意改成「躲避碎片，坚持 30 秒」，应当改变**胜负逻辑**，而不只是改标题或配色。

| 想做什么 | 从这里开始 |
| --- | --- |
| 按面试官的七个设计问题检查覆盖与证据 | [七项系统设计核对](docs/design-review.md) |
| 看每层技术栈、选型理由和架构图 | [技术选型与架构决策](docs/architecture.md) |
| 实现 API、任务状态和游戏产物 | [V1 接口与产物契约](docs/contracts.md) |
| 选游戏类型、看长篇剧情与下一轮制作顺序（未上线） | [三款 2–3 小时战役设计](docs/longplay.md) · [三段可点的规则桌测](docs/longplay-table.html) · [上一轮短切片](docs/night-shift.md) |
| 普通玩家只写几行（同流程同规则已测，体验盲测待做） | [创作工作流](docs/release-workplan.md) · [四类实机与陌生创意 A/B](docs/evidence/release.md#普通-create-ab只改一句按同样办法玩) |
| 把工作交给 Sol，有序推进两天 | [工作单、里程碑、可复制的首条指令](docs/sol-handoff.md) |
| 对照必做、加分和扣分；验收、录视频、提交 | [评分对照、验收矩阵与提交清单](docs/acceptance.md) |
| 看实际运行证据，而不是设计稿 | [M0 私有存储](docs/evidence/m0.md) · [M1 邮箱与 Play](docs/evidence/m1.md) · [M2 创作发布](docs/evidence/m2.md) · [M3 最终回归](docs/evidence/m3.md) · [首章续玩复验](docs/evidence/s4-checkpoints.md) · [RPG 新画面与两段任务](docs/evidence/s5-adventure.md) |
| 记录 AI 与候选人各自实际做了什么 | [本人贡献、流程设计与人工试玩](docs/contributions.md) · [AI 协作记录](docs/ai-log.md) |

发行版已在本机专用 Linux 客机里完成 Compose 冷启动和客机内 Chromium 检查；另用 Windows 原生套件实际跑完四款样例与陌生创意。两环境共用协议和生产 Web 构建；本机并未修改 Windows 启动设置。证据和未覆盖项见[发行复验](docs/evidence/release.md)。

[验收与交付清单](docs/acceptance.md)区分已完成的自动验证与录屏、候选人亲测及需授权的对外提交。原始面试题、私有浏览器采样、临时模型凭据、带鉴权参数的网络日志不是发布材料。
