# 发行复验｜完整档、素材与工作流

下图来自实机，不是原画或 HTML 概念稿。曾用相同题材的陌生创意验证玩法规则变化；画面、完成路径与真人体验要分别判断。

![四类游戏实际运行画面](release-gallery.webp)

## 实机与规则证据

| 证据 | 验证了什么 | 没有验证什么 |
| --- | --- | --- |
| [Linux Compose 冷启动与浏览器回执](release-compose-core.json) | Alpine 客机 Docker Engine + Compose + Chromium，空 PG/S3 数据、五服务健康、两个任务退出 0；7 卡各加载并操作过，检索/筛选和复播正常，两条新街机实际 Create/Play，角色图上屏，DB 与对象摘要对得上 | 本机客机内成功；无需改变 Windows 虚拟化启动设置。不代表云部署或真人通关 |
| 同一份 Compose `--release` [故障回执](release-compose-core.json) | 实停对象服务，发布 409；人为触发数据库事务回滚 500；恢复后丢一次浏览器提交回执，再重试 200。API 只有一次提交记录，恢复后能实际 Play | 测试只作用新隔离栈，不代表线上容灾等级 |
| [Windows 目录回执](release-native-catalog.json) | 实际 PostgreSQL / SeaweedFS / API / Worker；初始化两次，四款完整档各一个版本，另有三街机与三个可选历史首章 | 不是 Linux Compose 回执，也不是网页截图 |
| [三款广场样例通关](release-showcase-campaigns.json) · [月背样例通关](release-showcase-rogue.json) | 从真实 Home 卡片进入各自发布版本。三战役进各自终局，余烬回收班用两种核心都打完 12 波 | 自动化用规则回放及快进；不声称真人完成或测得游戏时长 |
| [战役发行回执](release-campaign.json) | 六条陌生 Create，无长度选项、不写「完整」，分别完成 8 航、6 次远征、6 案；三个 A/B 都实际改了判定。私有/匿名边界、规则摘要一致、终局刷新续读 | 客户端识别范围外玩法不保证生成；不是人类试玩 |
| [肉鸽发行回执](release-rogue-full.json) | 两条陌生温室创意匿名通关，风险回路、拒绝和触屏一并复跑通过 | 不读同一场景的跨设备进度 |
| [肉鸽预发行回执](release-rogue-preflight.json) | 同温室、同走位两秒连射/横扫击破 1/0；两种波间核心都能打完 12 波。难例第 16 波失衡触发一次有界修复；二次失败不存草稿；390px 模拟触屏拖动 | 自动化、快进时钟；没有真实手机和真人用时证据 |
| [肉鸽参数矩阵](release-rogue-matrix.json) | 1,944 组离线规则组合：1,936 首审通过，3 返修通过，5 拒绝。禁维修/首领不删 | 不是 1,944 次 Web 请求或真实模型调用 |
| [返修画面](release-repair.png) · [胜利画面](release-rogue-ending.png) | Worker 还原真实规则失败，援兵间隔 37→39；只改这一字段，终波仍需击败监察机 | 没有把预先注入的错误或商业游戏素材冒充实战 |

## 普通 Create A/B：只改一句，按同样办法玩

- **RPG**：同一条船、同一条路线、都把潮尺设为 4。到搁浅艇旁按同一按钮，[先救援](campaign-sail-rescue-first-opening.png)立刻完成首目标，[先探灯](campaign-sail-scan-first-opening.png)版要先去灯号交互点。两版都能走完 8 航。
- **塔防**：相同塔位和电力都漏掉一个上轨敌人。[保护上轨](campaign-grid-protect-upper-opening.png)当场失守，[保护下轨](campaign-grid-protect-lower-opening.png)推进到第二波。重置后两版都打完 6 次远征。
- **推理**：灯塔字题的机戳 03:26、夜船 03:25 不变，时钟快 4 分校正 03:22，慢 2 分校正 03:28。[同一结论受反证驳回](campaign-archive-contradiction.png)。两版都归档到末案。
- **肉鸽**：同一温室、12 波、禁维修，连射/横扫同操作两秒击破 **1 / 0**；分别装不同核心，最终都击破监察机。月背正式样例也从真实广场打通两构筑。

## 录制（历史版本）

当前交付用 [R3 视频及回执](r3.md)，下面仅保留旧版实测。

本地 `submission-demo.mp4` 时长 **111.50 秒**。内容是一次真实 Windows 原生栈的自动录制：注册/退出/登录 → 一句话新推理游戏 → 策划、素材与验收（[同流程另一次截图](campaign-creation.png)） → 私有预览 → 发布 → 匿名完成首案（影片为流程演示，完整六案由上方自动回执证明）。片尾三页是同一次运行的 PostgreSQL、前端 Console、API/Worker 日志脱敏摘录，不是模拟控制台。画面尺寸、对象摘要、身份隔离、数据库发布前后行与段落时间见[视频回执](release-demo.json)。视频文件随本地交付物，不随 Git 跟踪，不存在外部视频链接。

有本项目的 Windows 原生工具及 FFmpeg 时，以隔离数据重录：PowerShell ` $env:STAGE_VERIFY_SUITE='submission'; node scripts/verify-stage-native.mjs `。本地 MP4 和回执在本次隔离证据目录，不在源码根目录。

## 素材来源

制作期经授权调用 BBLabu `gpt-image-2.6` 生成六张原创底图／精灵表／道具表，裁切、去底、对齐枢轴，形成五张运行时 WebP。月背肉鸽有底图，废料场和温室是程序地面；三种战役用可信图集加程序格线/仪器。新建和样例加载同类素材。上传头像由服务端重编码并绑定逻辑 `player` 槽，不允许从游戏帧抓外链；终局与碰撞条件不写进图片。六张源图与请求回执仅保留本地，项目内不含调用凭据。

## 复验入口

- `npm run typecheck`、`npm run build` 通过。`npm run test:unit`：99 通过、2 个需显式启动夹具的浏览器测试默认跳过；完整浏览器回归依下两条命令。另跑 `npm run verify:create-fixture` 和 `npm run verify:play-fixtures` 通过。
- Windows 无 Docker：`node scripts/verify-stage-native.mjs`；设 `STAGE_VERIFY_SUITE` 可单跑 `campaign`、`rogue` 或 `campaign-showcase`。
- Linux Compose：`npm run verify:cold -- --release` 新起隔离栈，验证后仅停止该栈；本轮 Docker Engine 29.5.2、Compose 2.40.3、Chromium 149（客机内），命令实际退出 0。浏览器路径见 README。
- 证据包只展示作业、版本、规则对象摘要和公开行为；私有来源、签名查询串、凭据及原始日志不打包。所有试玩及演示录制均注明自动化，不代替候选人亲测。
