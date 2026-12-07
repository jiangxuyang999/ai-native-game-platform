# S0 · RPG 首章浏览器实测（2026-12-08）

**范围：** Windows 本机隔离 PostgreSQL、SeaweedFS、生产 Web 构建、Edge。模型侧是确定性 `demo` 解析和组合；任务、对象存储、预览、沙箱、电邮注册和发布走真实本地服务。没有部署公网，没有候选人亲测结果，在 S0 未测真实 Planner/Builder、存档恢复或完整长篇。后续[本机续玩](s4-checkpoints.md)和[RPG 画面与两段组合](s5-adventure.md)已单独取证。

| 从普通创作台输入 | 界面与实机所见 |
| --- | --- |
| 暴雪中护送巡线员 | 默认推断 RPG。同一场地，带货箱独自到门口被拦；返回重开，与巡线员交互后会同行。 |
| 同一暴雪中只交货箱 | 默认推断 RPG。地形没变，独自送货可进入第二区域；第二区域交货后结算本章胜利。 |
| 陌生题「夜里会发光的菌径」 | 手动指定 RPG 和「轻松」。生成不同地形与恢复规则，实机前往补给点拿到种子灯；未在此用例声称通关。 |

三条均无上传素材；未登录的草稿预览为 `401`，发布前的公开 Play 为 `404`；由作者显式发布后，独立访客加载各自版本的 `manifest.json`、`game.json`、`cover.png`，iframe 保持 `sandbox="allow-scripts"`。浏览器回执只记录可公开的本地试验 ID 和文件名，不记录签名地址或凭据。

- [雪站护送实机截图](s0-snow-escort.png) · [林地恢复实机截图](s0-forest-restoration.png) · [脱敏回执](s0-stage-receipt.json)
- `npm run typecheck`、`npm run build`、`npm run test:unit`（40 项，新增目的对照、192 组种子与规则拒绝测试）。Windows 本地环境就绪时执行 `npm run verify:stage-native`；已有隔离 Compose 时执行 `npm run verify:stage`。原始日志保留在项目 `.local/`，自动化结果不代替候选人试玩。
- 同一轮加 `STAGE_VERIFY_LEGACY=1` 使用旧 M2 浏览器脚本：原收集／生存两条规则、角色图绘入、源对象与匿名访问回归通过；没有把新首章作为旧短局的替代。
- **美术边界：** 上述截图全是程序绘制。制作期 BBLabu `gpt-image-2` 的首张 RPG 纹理试单返回 503、没有图片、计费未知；没有自动重试或换渠道。新美术尚未进入包体，不能用该记录证明生成美术已交付。
