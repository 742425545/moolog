<div align="center">

# MooLog 🐄

**牛马日志 · 打工人自己的工作日志**

Moo = 牛的叫声，Log = 日志 —— 把「牛马」的「牛」具象化。

本地优先 · AI 辅助 · 开源免费 · 你的数据你做主

</div>

---

给认真工作的普通人，一本真正属于自己的工作日志：平时记录**日报**（含日期类型与加班时长），需要时把日报一键汇总成**周报 / 月报 / 季报 / 半年报 / 年报**或自定主题的**专题总结**初稿，总结类随时导出 Word。数据以 SQLite 单文件存在你自己的电脑上，零安装、零运维，每日自动备份、一键还原。

> 认真记录，按时下班；牛马，也有草原。

## ✨ 功能特性

- 📝 **多类型工作记录** —— 日报 / 周报 / 月报 / 季报 / 半年报 / 年报统一管理，专题总结的区间与名称由你定；类型配置化扩展；日报模板自定义（占位符自动预填）
- ⏰ **加班留痕与统计** —— 日报区分工作日 / 休息日 / 法定节假日，周末自动识别；在设置里维护当年的**节假日与调休日历**后，法定节假日与补班日也能自动识别，并可一键修正历史日报；加班统计页按月堆叠图表 + 明细，倍率与折算口径可自定义；月加班 36h 法定红线实时提示
- 🔔 **下班写日报提醒** —— 到下班时间还没写日报时弹系统通知，下班时间按公司作息自行配置，一天最多提醒一次
- 🔍 **分页查询** —— 关键词（标题/正文）、日期类型、日期范围组合筛选；三种列表风格（经典表格 / 时间线 / 双栏主从）
- 🤖 **AI 一键生成** —— 周报 / 月报 / 季报 / 半年报 / 年报：汇总时间段内真实日报生成初稿，长周期素材自动做篇幅预算；专题总结：说明用途（述职、专项复盘、转正）按用途组织；日报：粘贴当天素材（Git 提交、会议、任务……）AI 组织成文；OpenAI 兼容 / Claude / Gemini 三种协议自由换模型，流式输出、随时停止，输出被截断会有提示；AI 初稿带标记，不直接落库
- 📄 **导出 Word** —— 总结类报表导出 .docx，列表 / 代码块 / 表格完整还原，无需安装 Office
- 🎨 **四套主题 × 两种布局** —— 草原放牛（默认）/ 清爽蓝 / 深夜码农 / 牛皮纸本；侧边菜单 / 顶部导航
- 💾 **数据自主** —— 每日自动备份（目录 / 时间 / 保留份数可配，还原前自动校验备份并留快照防呆、一键还原）+ 手动备份（自动收紧 WAL）+ 全量导出 Markdown
- 🔒 **本地优先** —— 无账号、无云端、不上传你的工作；AI 密钥经系统加密后存储，备份文件里不带明文密钥

## 📸 预览

| 日报工作台（统计条 + 表格） | 加班统计（加班费折算） |
|---|---|
| ![](docs/screenshots/daily.png) | ![](docs/screenshots/stats.png) |

| 日报编辑（出勤信息 + 正文） | 系统设置 · 关于 |
|---|---|
| ![](docs/screenshots/edit.png) | ![](docs/screenshots/about.png) |

## 🚀 快速开始

**前置要求**：Node.js ≥ 20 与 npm；Windows / macOS / Linux 均可开发（安装包目前仅构建 Windows x64）。

```bash
git clone https://github.com/742425545/moolog.git
cd moolog
npm install        # 已配置国内镜像（registry / Electron 二进制 / better-sqlite3）
npm run dev        # 启动 Electron 窗口（热更新）
```

> 国内访问慢可走 Gitee 镜像：https://gitee.com/yangyao742425545/moolog （代码同步；Release 与 Issue 以 GitHub 为准）

其他命令：

| 命令 | 说明 |
|---|---|
| `npm test` | 单元测试（vitest，纯 Node 环境） |
| `npm run typecheck` | 类型检查（主进程 + 渲染层） |
| `npm run build` | 三段构建（main / preload / renderer） |
| `npm run dist` | 打包 Windows 安装包（nsis） |

### ⚙️ 配置 AI

首次使用 AI 生成前，到「设置 → AI 助手」填写任意 OpenAI 兼容服务：

| 服务商 | Base URL | 模型示例 |
|---|---|---|
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-flash` |
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 月之暗面 Kimi | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |

智谱 **GLM Coding Plan** 套餐请选择 **Claude 协议**，Base URL 填 `https://open.bigmodel.cn/api/anthropic`，模型填 `glm-4.6` / `glm-5.3`（注意协议与端点要配套，选错会报 404）。API Key 仅保存在本机 SQLite 中，不经过任何第三方。

## 📁 目录结构

```
moolog/
├── src/
│   ├── shared/          # 跨进程共享：IPC 类型契约（api.ts / types.ts）、设置默认值、日历与加班口径纯函数
│   ├── main/            # Electron 主进程
│   │   ├── db/          #   SQLite（WAL）+ report/settings DAO
│   │   ├── services/    #   AI 流式生成（SSE）/ 密钥加密 / 备份还原 / 提醒 / 日志 / Word 导出
│   │   └── ipc.ts       #   IPC 路由注册（入参校验）
│   ├── preload/         # contextBridge 白名单桥接（window.moolog）
│   └── renderer/        # Vue 3 界面
│       └── src/
│           ├── views/       # 列表 / 编辑 / 加班统计 / 系统设置
│           ├── components/  # AI 生成对话框 / 时间线 / 双栏列表
│           ├── config/      # 报表类型与日期算法
│           └── styles/      # 主题（CSS 变量 + Element Plus 桥接）
├── tests/               # 单元测试（DAO / 纯函数 / SSE 解析）
└── docs/                # 截图
```

## 🛠️ 技术栈

Electron 45 · Vue 3 · Element Plus · TypeScript · electron-vite · better-sqlite3 · docx · marked · vitest · electron-builder

## 🗺️ 路线图

- [x] 日报 CRUD + 分页筛选 + 统计概览条（加班按倍率口径）
- [x] 日期类型智能默认（周末自动识别，节假日手动）
- [x] 周 / 月 / 季 / 半年 / 年报与专题总结 AI 流式生成 + 补充要求约束
- [x] Word 导出 + 系统设置中心（外观 / AI / 统计口径 / 数据 / 关于）
- [x] 加班统计：按月堆叠图表 + 明细 + 时薪倍率折算
- [x] 时间线 / 双栏列表风格，顶部导航布局
- [x] 半年报 / 年报 / 专题总结类型
- [x] 数据备份与 Markdown 批量导出
- [x] 下班写日报提醒 · 月加班 36h 法定红线 · 日报模板自定义
- [x] 每日自动备份（目录 / 时间 / 份数可配）与一键还原（还原前校验备份）
- [x] AI 帮写日报：粘贴当天素材，AI 组织成文
- [x] 节假日与调休日历：自动识别日期类型，一键修正历史日报
- [x] 编辑页本地草稿防丢 · AI 来源标记 · 四套主题完整适配
- [x] v0.2.0 优化轮：asar 瘦身 75% · AI 走系统代理与超时看门狗 · VACUUM INTO 一致性备份 · 按日历批量修正单事务化
- [ ] 系统托盘 + 开机自启
- [ ] 多语言（中/英）

## 🤝 参与贡献

欢迎 Issue 与 PR：提需求前请先看一眼路线图里是否已有计划。提交信息建议使用约定式格式（`feat:` / `fix:` / `docs:` / `refactor:`）。

## 🧩 开源致谢

本项目站在以下开源组件之上（向它们的作者致敬）：

- [Electron](https://www.electronjs.org/) / [Vue 3](https://vuejs.org/) / [Element Plus](https://element-plus.org/) —— 应用框架与界面（MIT）
- [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) —— 本地存储（MIT）
- [marked](https://marked.js.org/)（MIT）+ [DOMPurify](https://github.com/cure53/DOMPurify)（Apache-2.0 / MPL-2.0）—— Markdown 渲染与净化
- [docx](https://docx.js.org/) —— Word 导出（MIT）
- [electron-vite](https://electron-vite.org/) / [Vite](https://vite.dev/) / [vitest](https://vitest.dev/) —— 构建与测试（MIT）

加班折算口径依据：《劳动合同法》第四十四条、劳社部发〔2008〕3 号（月计薪天数 21.75 天）。**口径与计算结果仅供个人参考，不构成法律意见；实际加班费以劳动合同、公司制度与当地规定为准。**

## 📄 License

[MIT](./LICENSE) © 2026 yangyao

---

<div align="center">

**MooLog** —— 把每一天，过成有迹可循的成长。🐄

</div>
