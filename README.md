# 废土余晖 · Afterglow of the Wasteland

废土题材文字放置游戏。玩家从一个捡钢管的独行者，长成一座聚落的领袖，最后带队走进外星人留下的旧世核心。

1 现实小时 = 1 游戏日。离开时营地自己过日子：设施继续产水粮，幸存者继续拾荒，回来后结算离线收益（8 小时内全额，8–24 小时衰减，超过 24 小时不计）。

> 仓库：https://github.com/lnazzhz/Afterglow-of-the-Wasteland
> 分支：`feature/full-game`（完整版开发线）

---

## 直接玩（不用装任何东西）

发布产物是**单个文件** `docs/index.html`（约 320 KB，全部数据与代码内联，无网络依赖）：

- **电脑**：双击 `docs/index.html`，浏览器直接打开可玩；
- **手机**：把文件传到手机（或部署到 GitHub Pages 后用手机浏览器打开），存档存在浏览器本地；
- **GitHub Pages**：仓库设置里把 Pages 来源设为 `main` 分支 `/docs` 目录即可（需要仓库主人自己开启）。

存档可以导出成文本 / 从文本导入，换设备接着玩。

## 开发

```bash
npm install        # 安装依赖
npm run dev        # 开发服务器
npm run test       # Vitest（20 条跨模块回归）
npm run selftest   # Node 自检（111 条断言，无依赖可跑）
npm run validate   # 数据表校验（0 问题才算过）
npm run release    # 构建单文件 docs/index.html
npm run sim -- --days 300 --seed 1234   # 数值模拟
npm run calibrate  # 反推三轴阈值（改 axisProgress 参数后必须重跑）
```

数值基线（seed 1234 / standard / 1440 天 / 每天 24 次主动行动）：
主线第 1160 天打穿；三轴到第 5 段同期差 4.1%；倒下 7/2379 场；离线损失率 10%；电力停摆 0 小时。

---

## 设计与数值文档

| 文档 | 内容 |
|---|---|
| [00-立项定案](design/gdd/00-立项定案.md) | 世界观、三条轴、离线机制、四档难度、门 1 范围与 11 条验收 |
| [01-系统清单与依赖](design/gdd/01-系统清单与依赖.md) | 系统分组、依赖顺序、各系统验收标准、术语对齐 |
| [02-技术架构](design/gdd/02-技术架构.md) | 分层规则 6 条、目录结构、存档方案、测试三层 |
| [数值骨架 v0.2](design/balance/数值骨架-v0.md) | 曲线、公式、五项模拟指标、TBD 清单 |
| [门1a 周计划](production/sprints/门1a-周计划.md) | W1–W7 逐周任务与验收 |
| [验收记录](production/制作总纲.md) | §15 · 实测数值与验收结论 |

UI 为 **C 分页结构**（5 页：总览/角色/基地/探索/电台），CRT 复古终端主题，桌面顶部标签页、窄屏底部导航（触控目标 ≥44px），支持系统级「减少动态效果」。

---

## 目录结构

```
├── assets/data/      # ★ 所有数值与内容表（JSON，18 张），代码禁止硬编码
├── docs/             # 发布产物（index.html，单文件）
├── design/           # 设计文档
├── production/       # 总纲、周计划与阶段报告
├── prototypes/       # UI 原型（静态 HTML）
├── sim/              # 数值模拟器 + 机器人通关 + 自检（纯 Node，零前端依赖）
├── src/
│   ├── core/         # ★ 纯逻辑：经济/生存/装备/变异/战斗/探索/任务/存档，零 Vue 依赖
│   ├── ui/           # Pinia store、CRT 主题、存储与音效适配器、五个页面
│   └── App.vue       # 外壳：标题/难度/开场广播/五页/战报/离线报告/结局
└── tests/            # Vitest 跨模块回归
```

---

## 三条硬规则

1. **`src/core/**` 不许 import Vue / Pinia / DOM** —— 必须能被 Node 直接跑（模拟器与测试都这么跑）。
2. **数值不得硬编码** —— 一律进 `assets/data/*.json`，启动时校验，缺失或非数值直接报错。
3. **改数值必跑模拟回归** —— `npm run sim`，与基线对比；改了行动节奏或轴进度参数后 `npm run calibrate` 重推阈值。

---

## 素材策略

美术全部重做（H3 定案），因此本仓库**不收录素材二进制**：音效全部由 WebAudio 现场合成，无音频文件。只有 `assets/data/` 的表格与 `docs/index.html` 的发布产物入库。
