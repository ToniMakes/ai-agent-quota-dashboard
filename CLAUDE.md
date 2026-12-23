# AIQD 协作规则

AIQD 是本地优先的 Windows 额度仪表盘：TypeScript 后端、原生 JS 前端、Electron 外壳。

## 先读什么

| 改动 | 必读 |
|---|---|
| 功能、流程、数据来源 | [PRD.md](PRD.md) |
| 界面、样式、文案、动效 | [DESIGN.md](DESIGN.md) |
| 模块、数据、状态、存储 | [docs/architecture.md](docs/architecture.md) |
| 解析器 | [CONTRIBUTING.md](CONTRIBUTING.md) |
| 当前任务和已知差距 | [TODO.md](TODO.md) |

规范与代码冲突时，不要默认代码是对的。先查 TODO.md 是否已记录；没有记录就向用户确认，不要擅自改规范迁就代码。

## 命令

需要 Node.js 24+。PowerShell 拦截 `npm` 时用 `npm.cmd`。

- `npm run typecheck`：类型检查
- `npm test`：构建并运行全部测试
- `npm run dev`：用演示数据打开 `http://127.0.0.1:4317`
- `npm run desktop:demo`：用演示数据打开桌面版
- `npm run desktop:smoke`：桌面冒烟检查

## 硬规则

### 产品与数据

- 不猜数据。没有可靠值就显示未知或过期，不推算重置时间。
- 本地优先，但不是硬约束。联网或调用官方工具须遵守 PRD 的获取顺序，并在同一次改动中更新隐私说明和数据来源文档。
- 不收集密码或 Cookie，不上传提示词、回复、代码或聊天内容，不保存或输出访问令牌。
- 测试样本必须脱敏。

### 界面

- 只用 DESIGN.md 的 Token，不新增写死的颜色、字号或圆角。
- 颜色只表示状态，并始终配文字。
- 修改已有规则本身，不在文件末尾追加覆盖样式。
- 新文案同时提供中英文，使用 DESIGN.md 的术语。
- 共用的展示逻辑放 `web/shared.js`；检查主面板、小面板和小组件。

### 代码

- 新功能不要继续堆进 `web/app.js`，按架构文档的目标边界放到独立模块。
- 状态和新鲜度规则属于 `src/core/` 与 `src/config/policy.ts`，前端不要另写一套。
- 不放宽安全策略。动态样式用 `element.style.setProperty()`；写入 `innerHTML` 的动态文本必须转义。
- 不为小功能引入框架或运行时依赖。
- 不顺手重构无关代码；发现的问题记入 TODO.md。

## 完成标准

1. 相关测试通过；修 bug 要补回归测试。
2. 界面改动用演示数据实际查看，不能只看代码。
3. 用户可感知的变化写入 CHANGELOG.md 的 `Unreleased`。
4. 行为或结构变化同步对应文档，并更新 TODO.md。
5. 说明没有验证的部分。

## 协作

- 工作区可能有其他人未提交的改动，不要还原或覆盖。
- 未经用户要求，不提交、不推送、不发布。
- 未发布的功能不能写成已发布。
- 不把内部调研稿的内容或参考对象写进本仓库。
