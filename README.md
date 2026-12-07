# 星港游戏工坊 · AI Native 互动游戏平台

**当前：M0、M1 已通过，M2 开始做创作与发布。** Linux Compose + Chromium 已验证邮箱会话、首款游戏「星港拾光」的匿名 Play，以及 M1 隔离空数据启动、重复初始化不重复入库。本机 Windows 到 QEMU 客机的直连接入未通过。见 [M0 证据](docs/evidence/m0.md) 与 [M1 证据](docs/evidence/m1.md)。

## 启动和复验

在仓库根目录使用 Node.js 24 和可用的 Linux 容器引擎 / Docker Compose：

```sh
node scripts/setup.mjs
docker version
docker compose up --build -d
docker compose ps -a
```

浏览器入口 `http://127.0.0.1:8080`。M0 存储诊断在 `/diagnostics`，打开后点击「运行对象存储探针」。浏览器应直接从 `127.0.0.1:8333` 读取标记 JSON：签名请求 `200`，同路径无签名直读 `403`。如页面因 CORS 不显示失败请求的状态，用下方脚本核对，不要截下地址的查询参数。

```sh
npm ci
npm run typecheck
npm run build
npm run test:unit
npm run verify:m0
npm run verify:auth
npm run verify:play
npm run verify:play-fixtures
```

Windows 浏览器复验默认用已安装的 Edge；可设 `BROWSER_CHANNEL=chrome` 或 `BROWSER_EXECUTABLE`。在 Linux 上可将 `BROWSER_EXECUTABLE` 设为实际安装的 Chromium 可执行文件路径；低速虚拟机复验可设 `TEST_BROWSER_TIMEOUT_MS=90000`，只影响测试等待，不增加签名有效期。端口冲突时在 `.env` 中改 `WEB_PORT` / `OBJECT_PORT`，同时给脚本设置 `TEST_WEB_ORIGIN` / `TEST_OBJECT_ORIGIN`。初始化不会覆盖 `.env`，若目标 PostgreSQL 已初始化但 `.env` 丢失，脚本会拒绝生成一套不匹配的凭据；数据与 npm 缓存分别放 `.local/data/`、`.local/npm-cache/`，两个公开端口仅监听回环地址。`docker compose down` 停服务，不删除项目数据。`verify:auth` 会在选定的本地测试站点创建随机测试账号；`verify:play` 使用真实 Compose 服务；`verify:play-fixtures` 使用独立回环 HTTP 夹具验证坏产物拒载，不能代替真实对象服务。

## 项目导航

项目的演示目标：一个人上传飞船图片，描述「30 秒内收集 5 颗星，碰到碎片损失生命」。工作流生成一款能玩的游戏，创作者预览并发布，另一位玩家从首页点进去，浏览器从对象存储加载这个版本。把创意改成「躲避碎片，坚持 30 秒」，应当改变**胜负逻辑**，而不只是改标题或配色。

| 想做什么 | 从这里开始 |
| --- | --- |
| 按面试官的七个设计问题检查覆盖与证据 | [七项系统设计核对](docs/design-review.md) |
| 看每层技术栈、选型理由和架构图 | [技术选型与架构决策](docs/architecture.md) |
| 实现 API、任务状态和游戏产物 | [V1 接口与产物契约](docs/contracts.md) |
| 把工作交给 Sol，有序推进两天 | [工作单、里程碑、可复制的首条指令](docs/sol-handoff.md) |
| 对照必做、加分和扣分；验收、录视频、提交 | [评分对照、验收矩阵与提交清单](docs/acceptance.md) |
| 记录 AI 与候选人各自实际做了什么 | [AI 协作记录](docs/ai-log.md) |

提交前用实际结果替换本阶段说明。原始面试题、浏览器采样、临时模型凭据、带鉴权参数的网络日志不是发布材料。
