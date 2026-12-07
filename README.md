# 废土余晖 · Afterglow of the Wasteland

废土题材文字放置游戏。玩家从一个捡钢管的独行者，长成一座聚落的领袖，最后带队走进外星人留下的旧世核心。

> 当前阶段：**门 1a · W1 已完成（骨架与模拟器），W2 进行中（底座）**
> 仓库：https://github.com/lnazzhz/Afterglow-of-the-Wasteland

---

## 设计与数值文档（先读这里）

| 文档 | 内容 |
|---|---|
| [00-立项定案](design/gdd/00-立项定案.md) | 世界观、三条轴、离线机制、四档难度、门 1 范围与 11 条验收 |
| [01-系统清单与依赖](design/gdd/01-系统清单与依赖.md) | 系统分组、依赖顺序、各系统验收标准、术语对齐 |
| [02-技术架构](design/gdd/02-技术架构.md) | 分层规则 6 条、目录结构、存档方案、测试三层 |
| [数值骨架 v0.2](design/balance/数值骨架-v0.md) | 曲线、公式、五项模拟指标、TBD 清单 |
| [门1a 周计划](production/sprints/门1a-周计划.md) | W1–W7 逐周任务与验收 |
| [W1 报告](production/session-logs/W1-报告.md) | 已完成内容、模拟器抓到的问题、遗留项 |

UI 布局原型在 `prototypes/ui-layout/`，已定 **C 分页结构**（5 页：总览/角色/基地/探索/电台）。

---

## 目录结构

```
game/
├── assets/data/      # ★ 所有数值与内容表（JSON），代码禁止硬编码
├── design/           # 设计文档
├── production/       # 周计划与阶段报告
├── prototypes/       # UI 原型（静态 HTML）
├── sim/              # 数值模拟器（纯 Node，零前端依赖）
├── src/
│   ├── core/         # ★ 纯逻辑，零 Vue 依赖，全部配测试
│   ├── data/         # 数据表类型与访问器
│   ├── stores/       # Pinia（W3 起）
│   ├── views/        # 五个页面
│   ├── components/   # 通用组件
│   └── ui/           # CRT 主题设计系统
└── tests/            # 跨模块测试（W2 起）
```

---

## 常用命令

> 本机 Node 未加入 PATH 时，用完整路径 `C:\Users\PC\.dsh\...\node.exe`。

```bash
# 自检（当前替代 Vitest，34 项断言）
node sim/selftest.ts

# 数值模拟：五项核心指标
node sim/runner.ts --days 300 --seed 1234 --mode standard

# 反推三轴阈值（改动 axisProgress 参数后必须重跑）
node sim/runner.ts --days 1440 --seed 1234 --calibrate

# 前端（依赖安装后可用）
pnpm install
pnpm dev
pnpm build
```

---

## 三条硬规则

1. **`src/core/**` 不许 import Vue / Pinia / DOM** —— 必须能被 Node 直接跑。
2. **数值不得硬编码** —— 一律进 `assets/data/*.json`，启动时校验。
3. **改数值必跑模拟回归** —— 与基线对比，超阈值即不算通过。

---

## 素材策略

美术全部重做（H3 定案），因此本仓库**不收录素材二进制**：`assets/audio/`、`assets/art/`、`*.wav`、`*.mp4` 等已在 `.gitignore` 中排除。只有 `assets/data/` 的表格入库。
