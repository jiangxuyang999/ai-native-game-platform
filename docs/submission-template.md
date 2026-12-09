# 星港游戏工坊（Starport Game Workshop）｜项目交付模板

## 1. 源码仓库
- **GitHub 地址**：https://github.com/jiangxuyang999/ai-native-game-platform
- **分支与提交记录**：`main` 分支保留完整分阶段提交历史（覆盖基础存储与鉴权、创作与沙箱执行、四类完整玩法与质量门、视觉/文案/开场翻新及文档整理，超过 3 次实质提交）。

## 2. Demo 地址与运行方式
- **完整本地复现（Docker Compose，推荐）**：访问地址 `http://127.0.0.1:8080`（默认 `demo` 模式，无需外部 API Key，空库自动迁移并生成预置作品）。
- **Windows 本地快速试玩（无需 Docker）**：`npm run build && npm run play:native`，打开终端打印的本地地址即可体验。
- （当前未部署公网云服务，以本地一键容器复现为准。）

## 3. 一键启动命令
前提：Node.js `24.x`（最低 `24.19`）与可用的 Docker Engine / Docker Compose。

```sh
git clone https://github.com/jiangxuyang999/ai-native-game-platform.git
cd ai-native-game-platform
node scripts/setup.mjs && docker compose up --build -d
```

启动完成后打开 `http://127.0.0.1:8080` 即可浏览广场、游玩四款内置作品或注册账号进入创作台。

## 4. 预置测试数据
空库冷启动时，`seed` 服务会自动通过与普通用户相同的 **Create → 质量校验 → 发布** 流程，生成并发布四款玩法互补的完整作品：
1. **《余烬回收班》**（实时波次肉鸽）：12 波自动武器战斗、废料拾取、波后三选一强化与独立装备货架、终波监察机。
2. **《雾海八夜》**（2D 航海探索 RPG）：8 夜航程、探照灯破雾、拖带救援小艇、校准潮尺、迎战潮核。
3. **《借道的雷》**（双轨配电塔防）：6 座电站、双轨建塔升级与实时跨轨拨电、拦截赤红雷涌并验码放行友军紫环。
4. **《查无此街》**（物证互动推理）：6 宗连环案卷、翻查原件、操作双钟校时/叠图/称重/验印等实体仪器并提交可证伪结论。

同时支持在创作台直接输入新创意（如修改校钟偏差或切换收集/生存规则）现场生成、私有预览并发布。

## 5. 环境变量与自定义 API Key 配置
- **模板文件**：[.env.example](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/.env.example)（仅含占位符，不提交任何真实密钥）。
- **默认运行**：`node scripts/setup.mjs` 自动生成本地随机数据库密码与对象存储凭据，默认 `GENERATION_MODE=demo` 开箱即用。
- **接入自定义在线模型 API Key（可选 `live` 模式）**：评审如需使用自己的 Responses 兼容模型 Key 测试创作台（目前覆盖街机短局模板），在 `.env` 中配置以下四项后执行 `docker compose up -d api worker` 即可：
  ```env
  GENERATION_MODE=live
  MODEL_ENDPOINT=https://api.openai.com/v1/responses
  MODEL_ID=gpt-4o-mini
  MODEL_API_KEY=<填入你自己的 API Key>
  ```
  出于安全边界考虑，API Key 仅通过 `.env` 注入服务端 `worker` 容器，不经过浏览器前端，也不会写入数据库或日志。

## 6. 系统设计文档
- **总体架构、数据模型与技术选型**：[docs/architecture.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/architecture.md)
- **V1 接口、任务状态机与远端产物契约**：[docs/contracts.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/contracts.md)
- **七项系统设计核对（权限、沙箱隔离、五类故障恢复、可观测性）**：[docs/design-review.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/design-review.md)
- **创作工作流、多 Agent 交接与质量门**：[docs/release-workplan.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/release-workplan.md)

## 7. 演示视频（≤ 5 分钟）
- **视频链接**：https://github.com/jiangxuyang999/ai-native-game-platform/releases/tag/submission-r3
- **附件文件**：`submission-r3.mp4`（时长 **1 分 50 秒**，`1440×900`，`5.35 MB`，含游戏原声）。
- **演示内容**：注册/退出/登录 → 创作台输入新创意并实时展示多阶段事件流 → 私有预览与未发布隔离 → 显式发布 → 匿名广场游玩新作品与内置四款完整作品 → 同一次操作的 PostgreSQL 数据库记录、前端请求与 API/Worker 服务日志。

## 8. 技术栈与选型理由
- **前端与隔离运行时**：React + Vite + TypeScript；游戏通过 `sandbox="allow-scripts"` 无同源权限 iframe + 严格 CSP + 受限 Canvas/DOM 解释器运行，不执行模型生成的任意 JS。
- **后端与异步任务**：Node.js 24 + Fastify（API 服务与独立 Worker 进程），采用 PostgreSQL 持久化任务队列与事件流（SSE 实时推送）。
- **数据库与私有对象存储**：PostgreSQL 17（用户、游戏、版本指针、素材归属、任务事件）+ SeaweedFS S3（私有桶 + 短时签名 URL 浏览器直读，SHA-256 完整性校验，协议兼容阿里云 OSS / S3）。
- **Agent 编排**：自研确定性多阶段状态机（Planner → Builder → Reviewer 同引擎自动回放验收 → 最多一次定向返修），相比通用工作流框架更易控制输入输出边界、失败回退与可观测性。
- **部署**：Docker Compose 7 服务编排（`db`、`objects`、`init`、`api`、`worker`、`seed`、`web`）。

## 9. 测试与验证证据
- **构建与单测**：最新代码通过 `npm run typecheck`、`npm run build`、`npm run test:unit`（110 通过 / 0 失败 / 2 需外部浏览器的用例跳过）。
- **实机与端到端验证**：Edge 隔离 CSP 沙箱实机验证新版四款游戏与全流程录屏（源码指纹与最新提交一致）；损坏产物拒载、权限隔离、规则 A/B 反转与 Reviewer 失败自动返修均有独立测试与记录。
- **文档入口**：[docs/dev-and-testing.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/dev-and-testing.md) · [docs/evidence/r3.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/evidence/r3.md) · [docs/evidence/release.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/evidence/release.md)。

## 10. 完成度、局部 Mock 边界与后续一周计划
- **已完成**：
  - Auth：邮箱注册/登录/刷新保持会话/退出保护；Google 与 GitHub OAuth 数据模型与接入设计。
  - Home：数据库查询已发布作品、关键词搜索与标签筛选。
  - Play：签名直读私有对象存储、manifest 与规则/图片 SHA-256 校验、iframe 沙箱隔离运行、加载/成功/失败/结束状态完备、坏产物拒载。
  - Create：自然语言 + PNG/JPEG 角色图上传与重编码、多阶段编排与 SSE 实时步骤流、Reviewer 自动回放与一次定向返修、私有预览与显式发布分离。
- **局部 Mock 范围**：
  - 默认 `demo` 模式下，数据库、鉴权、私有对象存储、任务流与浏览器运行均为真实完整链路，仅 Planner/Builder 的规则决策由受限本地解析器驱动；
  - 游戏画面复用内置与制作期生成的受信素材库，不为每次新创作实时调用外部文生图接口；
  - `live` 在线模型适配器目前仅覆盖街机短局模板，完整战役与首章运行在 `demo` 模式下。
- **再给一周的迭代计划**：
  1. 将真实在线文本模型扩展至完整战役模板，并继续沿用现有 Reviewer 质量门拦截不合格生成；
  2. 支持多轮对话式连续改稿、版本切换与 Remix；
  3. 接入真实 Google / GitHub OAuth 回调，补充平台级内容审核、单用户调用限额与成本统计看板；
  4. 完成公网云部署与真实玩家盲测调优。

## 11. AI 协作与个人贡献
- **个人负责**：产品定位与体验底线、普通创作者交互与多 Agent 流程编排思路、玩法多样性与类型化奖励标准、游戏试玩与问题诊断（推动补齐入场引导、肉鸽三选一强化与独立货架、补齐三款场景底图与全站去绿重制、重写游戏/标题页文案及开场序幕体验）、广场少而精选品及版本发布决策。
- **AI 协作**：细化技术架构与接口契约、前后端及游戏引擎编码、场景与图集素材生成处理、编写与执行自动化测试及视频压制校验。
- **详细记录**：[docs/contributions.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/contributions.md) · [docs/ai-log.md](https://github.com/jiangxuyang999/ai-native-game-platform/blob/main/docs/ai-log.md)。
