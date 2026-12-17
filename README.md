# MooLog 🐄 牛马日志

> **Moo** = 牛叫声，**Log** = 日志 —— 把「牛马」的「牛」具象化，打工人的日报本。

MooLog 是一个单机桌面应用（Electron）：平时记录日报，周报 / 月度总结 / 季度总结一键 AI 生成，导出 Word。数据本地 SQLite 单文件存储，零安装、零运维，复制一个文件即完成备份。

## 功能规划

| 功能 | 说明 | 状态 |
|---|---|---|
| 日报记录 | 标题 / 日期 / Markdown 正文 | 🚧 开发中 |
| 日期类型与加班 | 工作日 / 周末 / 法定节假日（周末智能默认）+ 加班时长，对齐劳动合同 1.5 / 2 / 3 倍加班工资口径 | 🚧 开发中 |
| 分页查询 | 按类型 / 关键词 / 日期范围 / 日期类型筛选分页 | 🚧 开发中 |
| AI 一键生成 | 汇总时间段内日报生成周/月/季报初稿，支持「领导要求」约束输入（字数限制、结构等），流式输出 | 🚧 开发中 |
| 导出 Word | 单篇或按筛选批量导出 .docx | 🚧 开发中 |
| 统计面板 | 加班时长按日期类型聚合、倍率折算 | 📋 二期 |
| 更多类型 | 半年 / 年度总结（类型配置化扩展，零迁移） | 📋 二期 |

## 技术栈

- **桌面框架**：Electron + electron-vite（TypeScript）
- **前端**：Vue 3 + Element Plus
- **存储**：SQLite（better-sqlite3，嵌入式单文件，存于用户数据目录）
- **AI**：OpenAI 兼容协议（可配 baseURL / API Key / 模型名，兼容 GLM、DeepSeek、Qwen、Kimi 等）
- **导出**：docx（纯 JS 生成 .docx，无需安装 Office）

## 快速开始

```bash
# 依赖安装（已配置国内镜像：registry / Electron 二进制 / better-sqlite3）
npm install

# 开发模式（启动 Electron 窗口 + 热更新）
npm run dev

# 单元测试（DAO 层，纯 Node 环境）
npm test

# 打包 Windows 安装包
npm dist
```

> 首次使用 AI 生成前，请到「设置 → AI 助手」填写 OpenAI 兼容服务的 Base URL / API Key / 模型名。

### 交互原型

设计阶段的单文件零依赖原型保留在 [prototype/index.html](prototype/index.html)，可用浏览器直接打开体验：列表分页、日报编辑（含日期类型智能默认与加班时长）、AI 生成对话框（流式输出模拟）与设置页布局。原型右下角悬浮按钮可实时切换 2 布局 × 3 列表风格 × 4 色调（正式版当前实现侧边菜单 + 表格 + 四主题切换，其余二期开放）。

## 目录结构（规划）

```
moolog/
├── prototype/        # HTML 交互原型（布局与交互确认用）
├── src/
│   ├── main/         # Electron 主进程：数据库 DAO、AI 调用、Word 导出、IPC
│   ├── preload/      # contextBridge 类型化桥接（window.moolog.*）
│   └── renderer/     # Vue 3 界面
└── docs/             # 设计文档
```

## License

TBD
