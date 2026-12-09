# 开发、运行排障与测试指南

本文汇总「星港游戏工坊」的进阶运行配置、自动化测试命令、存储诊断与历史样例回归方式。初次体验和基础启动请直接看根目录 [README.md](../README.md)。

## 目录

- [运行环境与端口配置](#运行环境与端口配置)
- [存储诊断与对象读取检查](#存储诊断与对象读取检查)
- [手动功能验证场景](#手动功能验证场景)
- [自动化测试与回归命令](#自动化测试与回归命令)
- [历史样例回归](#历史样例回归)
- [配置与模型模式说明](#配置与模型模式说明)

## 运行环境与端口配置

### Docker Compose（推荐）

- **前提条件**：Node.js `24.x`（最低 `24.19`）与可用的 Linux 容器引擎 / Docker Compose。运行前可用 `docker version` 确认存在 **Server** 输出。
- **启动与状态检查**：

```sh
node scripts/setup.mjs && docker compose up --build -d
docker compose ps -a
```

正常启动后：
- 5 个常驻服务应为 `healthy`；
- 一次性任务 `init`（数据库迁移、创建私有桶）与 `seed`（通过标准 Create 工作流生成并发布四款内置作品）应以退出码 `0` 结束。

- **服务端口与数据目录**：
  - Web 入口：`http://127.0.0.1:8080`
  - 私有对象存储：`http://127.0.0.1:8333`（浏览器直接通过签名 URL 从该端口加载游戏规则与素材，不要仅暴露 Web 端口或改写已签名 URL）
  - 两个端口默认仅监听回环地址；数据与 npm 缓存分别存放在 `.local/data/` 与 `.local/npm-cache/`
  - `docker compose down` 仅停止容器，不会删除本地持久化数据
  - 如遇到端口冲突，可在 `.env` 中修改 `WEB_PORT` / `OBJECT_PORT`，并在运行测试脚本时同步指定 `TEST_WEB_ORIGIN` / `TEST_OBJECT_ORIGIN`
  - `scripts/setup.mjs` 不会覆盖已有 `.env`；若 PostgreSQL 数据卷已初始化但 `.env` 缺失，脚本会直接报错以防止生成不匹配的凭据

### Windows 原生本地试玩（无需 Docker）

本地原生工具齐全时，可在仓库根目录运行：

```sh
npm run build
npm run play:native
```

打开终端输出的地址即可试玩四款内置完整作品；保持终端运行，输入 `q` 回车退出。该模式每次启动使用独立临时数据目录，退出后不跨启动保留站点进度。详细试玩步骤见 [S6 试玩步骤与实机](evidence/s6-campaign.md#replay)。

## 存储诊断与对象读取检查

访问 `/diagnostics` 可打开私有对象存储诊断页。点击探针后，浏览器会直接向 `http://127.0.0.1:8333` 发起对象读取请求：
- 带有效签名 URL 返回 `200`；
- 无签名直接访问同一对象路径返回 `403`。

> 如需截取网络请求面板用于排查或分享，请遮盖签名 URL 中的查询参数，仅保留对象路径。

## 手动功能验证场景

### 1. 完整战役创作与规则反转（A/B 对照）

进入「创作台」登录，无需手选游戏类型或篇幅，直接输入：

> 做一部雨水邮局的推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟快四分钟。

系统会自动走完整战役流程生成游戏。若将提示中的「快四分钟」改为「慢两分钟」，校正时间会从 `02:13` 变为 `02:19`，同一推理判断会被新证据反转，可直观验证输入修改的是规则逻辑而非单纯改文案。探索、塔防、推理也可在创作台手动选择首章模式；明确的街机挑战会自动匹配短局模板。

### 2. 短局街机创作、自定义角色图与匿名游玩

1. 在「创作台」注册并登录；
2. 输入「30 秒内收集 5 颗星，撞到碎片扣 1 点生命」，可选上传一张 PNG/JPEG 角色图（最大 2 MiB）；
3. 生成草稿后，在时间线展开各阶段摘要，先进入「私有试玩」，确认后返回点击「发布」；
4. 用未登录的隐私窗口打开广场，进入刚发布的版本并点击画布、按方向键试玩；
5. 再用「躲开碎片，坚持 30 秒即胜」新建一版，对比两种不同的胜负判定规则。

## 自动化测试与回归命令

```sh
npm ci
npm run typecheck
npm run build
npm run test:unit
npm run verify:m0
npm run verify:auth
npm run verify:play
npm run verify:play-fixtures
npm run verify:create           # 会新建两款测试游戏并本地发布，仅对测试数据运行
npm run verify:create-fixture   # 独立浏览器夹具，不代替完整 Compose 栈
npm run verify:cold             # 自建隔离测试栈与数据，跑完自动停栈并保留证据
npm run verify:cold -- --release # 在新建隔离栈中额外执行停存储、发布事务失败与丢回执恢复演练
```

### 常用测试环境变量与脚本说明

- **浏览器选择**：Windows 默认使用已安装的 Edge，可通过 `BROWSER_CHANNEL=chrome` 或 `BROWSER_EXECUTABLE` 指定浏览器；Linux 可通过 `BROWSER_EXECUTABLE` 指定 Chromium 可执行文件路径。
- **低速环境超时**：在较慢的虚拟机中运行浏览器回归时，可设置 `TEST_BROWSER_TIMEOUT_MS=90000`（仅延长测试等待时间，不改变签名 URL 有效期）。
- **各脚本范围**：
  - `verify:auth`：在目标本地站点创建随机测试账号验证登录与权限边界。
  - `verify:play`：历史街机键盘回归，需在独立测试栈装入历史样例或指定已发布的街机 ID；校验默认精选广场请使用 `verify:cold`，或在 Windows 原生模式下设置 `STAGE_VERIFY_SUITE=featured-catalog`。
  - `verify:play-fixtures`：使用独立回环 HTTP 夹具验证损坏产物拒载行为，不代替真实对象存储检查。
  - `verify:cold`：使用唯一 Compose 项目名和独立 `.env`（默认端口 `18085` / `18335`，可通过 `VERIFY_COLD_WEB_PORT` / `VERIFY_COLD_OBJECT_PORT` 覆盖），固定 `demo` 模式运行，不影响已有演示数据，运行证据保存在 `.local/verify-cold-*/`。加上 `--release` 会在同一隔离栈中补充故障恢复演练与脱敏回执。

## 历史样例回归

默认空库初始化仅安装四款完整作品（《雾海八夜》《借道的雷》《查无此街》《余烬回收班》）。如需在**独立测试库**中回归早期的三款街机和三款首章样例：

- **Windows 原生隔离栈**：设置 `STAGE_VERIFY_SUITE=showcase` 后运行 `npm run verify:stage-native`。
- **独立 `demo` Compose 测试库**：

```sh
docker compose run --rm --no-deps init node apps/server/src/bootstrap.ts --legacy-samples
docker compose run --rm --no-deps seed node apps/server/src/seed-create.ts --chapters
```

重复执行不会生成重复版本，也不会删除已有库中的发布或玩家存档。

## 配置与模型模式说明

- **默认 `demo` 模式**：开箱无需配置模型 API Key，数据库、私有对象存储、鉴权与浏览器加载全部走真实链路，仅 Planner / Builder 的规则生成由内置解析器驱动；空库启动自动安装四款内置完整作品。
- **`live` 模式**：不会自动安装演示作品；Worker 接入外部模型的相关环境变量见 [.env.example](../.env.example)，目前真实模型适配仅覆盖原街机模板，首章与完整战役运行在 `demo` 模式下。
- **相关设计文档**：
  - [系统架构与技术选型](architecture.md)
  - [V1 接口与产物契约](contracts.md)
  - [创作工作流与质量门](release-workplan.md)
  - [设计核对与边界审查](design-review.md)
  - [阶段验证记录（R3）](evidence/r3.md) · [发行复验记录](evidence/release.md)
