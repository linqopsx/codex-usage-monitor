# Codex Usage Monitor

<p align="left">
  <img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" />
  <img alt="UI" src="https://img.shields.io/badge/UI-%40lec--space%2Fui-0071E3" />
  <img alt="License GPL-3.0" src="https://img.shields.io/badge/License-GPL--3.0-blue" />
</p>

一个**本地优先（Local-First）**、轻量零重壳的 **OpenAI Codex（Desktop & CLI）实时用量、速度、上下文构成与配额速率监控看板**。

界面专为 **Codex Desktop 右侧内置浏览器窄栏（360–420px）** 与 **宽屏桌面独立窗口（1140px+）** 双向自适应优化，基于 [`@lec-space/ui`](https://github.com/lec-org/lec-ui) 双层材质设计规范（顶栏液态玻璃导航 + 内容区零 WebGL 原语）和 [`@lec-space/icons`](https://github.com/lec-org/lec-icons) 构建。

---

## 界面预览

<table>
  <tr>
    <td width="68%" valign="top">
      <p align="center"><b>宽屏桌面模式（深色主题 · 1140×780）</b></p>
      <img src="docs/preview-desktop-dark.png" alt="Desktop Dark Dashboard" />
    </td>
    <td width="32%" valign="top">
      <p align="center"><b>右侧边栏紧凑模式（浅色主题 · 400×800）</b></p>
      <img src="docs/preview-sidepanel-light.png" alt="Side Panel Light Dashboard" />
    </td>
  </tr>
</table>

---

## 核心特性

### 1. 实时监控（Overview）
- **4 列紧凑实时指标条**：输出速度（TPS 及有效轮次均值）、首字延迟（TTFT 及均值）、缓存命中率（含缓存节省金额）、本轮与会话累计费用（支持 `CNY ¥` / `USD $` 切换）。
- **上下文窗口 5 分段构成**：实时估算当前上下文中「工具调用与结果 / 推理 / 系统及其他 / 用户输入 / 助手回复」的占比分布，展示模型名、推理档位（`low`/`medium`/`high`）、项目目录与剩余可用余量。
- **5h / 每周双池配额速率预测**：支持「剩余 / 已用」双视图一键切换，进度条内嵌同轴周期时间刻度，按当前消耗速率实时预测周期末余量或提前耗尽倒计时。
- **可搜索会话选择器 + 来源过滤**：支持关键词搜索（会话名 / 项目目录 / 模型 / 来源），内置 **`全部` / `Desktop` / `CLI`** 来源过滤；对于未写入 `session_index.jsonl` 的 `codex exec` / CLI 任务，自动跳过注入的系统提示词，从首条真实用户消息提取简洁任务标题。
- **会话累计与最近会话**：4 分段 Token 堆叠条、工具调用统计、最近轮次 Token 柱图与活跃会话一键切换。

### 2. 用量统计（Consumption）
- 支持 **当前 5h / 当前周 / 今天 / 7天 / 14天 / 30天 / 全部 / 自定义日期区间** 及 **来源（全部 / Desktop / CLI / 子代理）** 组合筛选。
- 交互式消耗趋势图（支持 Token / 费用切换）、模型占比环形图、模型汇总表、项目工作区（`cwd`）排行与会话用量排行。
- **后台安全审查（Guardian / `codex-auto-review`）独立观测卡片**：基于 `response_id` 精确去重，单独统计后台安全审查调用次数、Token 与估算费用，不污染正常对话账本。
- 一键导出所选范围与来源的 **CSV / JSON** 账单（内置 CSV 公式注入防护）。

### 3. 调用明细（Details）
- 支持「按轮查看」与「模型总汇总」双子视图，支持按模型筛选。
- 多指标会话走势折线图（可切换总 Token / 输入 / TPS / TTFT / 缓存率 / 费用）。
- 可排序轮次表格，**点击任意一轮即可展开查看该轮工具调用聚合统计与逐次底层 API 请求（`steps`）明细**。

### 4. 控制中心（Settings）
- **常规与外观**：深色 / 浅色 / 跟随系统、品牌强调色自定义、字号缩放、默认额度视图、自动刷新间隔（隐藏页面自动暂停轮询）。
- **费用与单价**：结算币种与 USD→CNY 汇率配置、内置全系列 OpenAI/Codex 模型（含 `gpt-6.3-astra` 及长上下文分档）单价表，支持按模型自定义覆盖单价。
- **日志与服务**：本地扫描性能诊断（基于 `(mtimeMs, size)` 增量缓存，热扫 `< 10ms`）、一键强制全量重扫与安全停服。

---

## 快速开始

### 环境要求
- **Node.js >= 24**
- **pnpm**（用于安装依赖与打包前端）
- 本机已使用过 OpenAI Codex（默认读取 `CODEX_HOME` 或 `~/.codex/sessions` 下的本地 `.jsonl` 日志）

### 安装与构建

```bash
git clone https://github.com/linqopsx/codex-usage-monitor.git
cd codex-usage-monitor
pnpm install --frozen-lockfile
pnpm run build
```

## 作为 Codex 插件安装（自动保活 + Skill）

### 一键安装

在已安装依赖的源码目录运行：

```bash
pnpm run install:plugin
```

安装器会在缺少 `app.js` 或 `app.css` 时自动构建，将运行文件复制到 `${CODEX_HOME}/plugins/codex-usage-monitor`（默认 `~/.codex/plugins/codex-usage-monitor`），再原子更新 `~/.agents/plugins/marketplace.json`，保留其他插件。前端已打包，运行时只需 Node.js 24+，无需 `node_modules`。源码目录里的本地设置和日志不会随插件复制。

在 Codex Desktop 的插件面板或 CLI 的 `/plugins` 中找到 **Codex Usage Monitor**，安装并启用；若客户端提示，请在 `/hooks` 中审阅并信任该钩子，然后新建会话。`SessionStart` 在启动、恢复、清空或压缩会话时检查 <http://127.0.0.1:48731/> 的服务，按需启动后台进程，失败也会放行会话。它不轮询工具调用；手动停服后，下次触发会再次启动。

### 默认推荐用法：在 Codex 内置右侧浏览器使用（最融合、零额外窗口）

由于 Codex Desktop 目前未向第三方插件开放顶栏按钮或原生侧边栏 UI 注入 API，最自然的体验是直接在 Codex 自带的**右侧应用内浏览器**中查看：

1. 启用插件后，`SessionStart` 钩子会在后台自动静默保活 `http://127.0.0.1:48731/`（不会弹出外部窗口）；
2. 在 Codex 对话里直接发一句 **「打开监控」** 或 **「打开用量监控面板」**，内置 Skill 会自动确保服务在线并唤起右侧应用内浏览器（也可点击 Codex 右上角侧栏图标直接访问 `http://127.0.0.1:48731/`）；
3. 想快速文字查询时，直接问「每周配额还够用多久？」或「最近 7 天花了多少钱？」，Skill 会直接调用本地 CLI 在对话中汇总回答。

### 可选方案：Windows 跨会话右侧独立贴边窗

Codex Desktop 的内置浏览器按会话隔离，新开聊天时预览标签可能重置。如果你希望在切换多个聊天时持续常驻可见，可使用可选的独立贴边小窗模式：

```powershell
.\Start.ps1 -DockRight -TopMost
# 或通过 CLI 打开同一个窗口
node bin/codex-usage-monitor.js open --dock-right --top-most
```

`-DockRight` 让 Chrome / Edge 独立窗紧贴 Codex Desktop 右侧，按可见边框对齐顶部和高度，随 Codex 移动、缩放、最小化和还原（切回 Codex 时不抢键盘焦点）。默认宽 420 逻辑像素（DPI 自适应）；右侧空间不足或 Codex 未运行时自动贴当前屏幕工作区右侧。使用 `-DockRight -NoFollow` 只定位一次，或用 `-DockRight -ScreenEdge` 固定在主屏右侧；在「控制中心 → 常规与外观」里也提供可选的「首次保活自动弹侧栏窗」开关（默认关闭）。

### 手动安装

1. 在源码目录执行 `node scripts/install-codex-plugin.mjs --no-build`，仅将已构建的运行包复制到 `~/.codex/plugins/codex-usage-monitor/`。也可手工复制 `.codex-plugin/`、`assets/`、`hooks/`、`skills/`、`bin/`、`backend/` 和 `server.js`、`index.html`、`app.js`、`app.css`、`Start.ps1`、`scripts/dock-follower.ps1`、`LICENSE`、`README.md`、`package.json`。
2. 创建 `~/.agents/plugins/marketplace.json`，已有文件时仅合并 `plugins` 中的条目。`source.path` 相对于市场根目录（此处为用户主目录），以 `./` 开头。使用自定义路径时请相应调整。

```json
{
  "name": "local",
  "plugins": [{
    "name": "codex-usage-monitor",
    "source": { "source": "local", "path": "./.codex/plugins/codex-usage-monitor" },
    "category": "Developer Tools",
    "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" }
  }]
}
```

3. 同上，在 Codex 中安装并启用插件，开启新会话。更新时重新打包、安装并重启服务。

安装器支持 `--dir <插件目标目录>`、`--name <插件名>`、`--register`、`--marketplace <JSON 路径>` 和 `--dry-run`（只预览，不构建或写入）。注册时目标目录应位于市场根目录内。

### 插件 CLI

在插件目录或源码目录运行（也可使用已加入 PATH 的 `codex-usage-monitor` 命令）：

```bash
node bin/codex-usage-monitor.js ensure
node bin/codex-usage-monitor.js status --json
node bin/codex-usage-monitor.js summary --range 7d --source terminal --json
node bin/codex-usage-monitor.js open --compact
node bin/codex-usage-monitor.js open --dock-right --top-most
node bin/codex-usage-monitor.js stop
node bin/codex-usage-monitor.js --help
```

`status` 和 `summary` 直接读取本地日志，去掉 `--json` 可看简报。范围支持 `today|cycle5h|cycle7d|7d|14d|30d|all`，来源支持 `all|vscode|cli|exec|terminal|subagent`（`terminal` 合并 CLI 和 exec；Guardian 按同一时间段的全部来源单列）。服务端口可用 `USAGE_PORT` 或 `--port` 指定。Windows 下 `open --compact` 使用紧凑应用窗，`--browser` 改用默认浏览器。

## 独立启动运行

#### 方式 A：Windows 独立应用窗启动器（推荐）
`Start.ps1` 会自动在后台拉起本地服务，并优先调用本机 Edge / Chrome 以**无地址栏独立小窗（`--app`）**打开：

```powershell
# 标准独立桌面窗（1140×780）
.\Start.ps1

# 紧凑侧边栏小窗（420×860，适合贴屏常驻）
.\Start.ps1 -Compact

# 自定义贴边宽度并置顶；单独取消置顶时保留位置和大小
.\Start.ps1 -DockRight -Width 460 -TopMost
.\Start.ps1 -NoTopMost

# 创建开始菜单快捷方式，之后按 Ctrl+Alt+U 打开或聚焦右侧窗
.\Start.ps1 -CreateShortcut

# 仅启动后台服务（推荐：随后可在 Codex Desktop 右侧内置浏览器打开 http://127.0.0.1:48731/）
.\Start.ps1 -ServiceOnly

# 重启 / 停止服务
.\Start.ps1 -Restart
.\Start.ps1 -Stop
```

| 参数 | 说明 |
| --- | --- |
| `-Compact` | 以 `420×860` 侧边栏尺寸打开独立应用窗 |
| `-DockRight` | 吸附到 Codex Desktop 右侧并实时跟随；未检测到 Codex 时贴主屏右侧 |
| `-NoFollow` | 配合 `-DockRight` 使用，只定位一次并结束已有跟随 |
| `-ScreenEdge` | 固定在主屏工作区右侧，不跟随 Codex，可与 `-NoFollow` 组合 |
| `-Width <整数>` | 逻辑像素宽度，范围 `340–1600`；贴边或紧凑模式默认 `420`，其他默认 `1140` |
| `-TopMost` / `-NoTopMost` | 置顶 / 取消置顶，可单独用于已打开的窗口 |
| `-CreateShortcut` | 在当前用户的开始菜单创建或更新 `Codex Usage Monitor.lnk`，快捷键 `Ctrl+Alt+U`，启动参数为 `-DockRight` |
| `-Desktop` / `-ShortcutDir <路径>` | 与 `-CreateShortcut` 配合：额外写入桌面，或仅写入指定目录（适合测试） |
| `-Browser` | 使用系统默认浏览器普通标签页打开 |
| `-ServiceOnly` | 仅启动后台 Node 服务，不弹出窗口 |
| `-Stop` | 结束窗口跟随并调用回环 `/api/shutdown` 安全停止服务 |
| `-Restart` | 重启已运行的服务以加载最新代码 |
| `-Port 48731` | 指定监听端口（默认 `48731`） |

#### 方式 B：跨平台直接启动（macOS / Linux / Windows）

```bash
node server.js
# 或
pnpm start
```

启动后访问 <http://127.0.0.1:48731/>。

---

## 目录结构

```text
codex-usage-monitor/
├── .codex-plugin/plugin.json  # Codex 插件清单
├── assets/                    # 插件图标与网站图标
├── hooks/                     # SessionStart 钩子配置
├── skills/                    # Codex 用量监控 Skill
├── bin/                       # 保活脚本与跨平台 CLI
├── scripts/                   # 本地插件安装器
├── server.js                  # 零框架 Node.js 回环 HTTP 服务与安全中间件
├── Start.ps1                  # Windows 独立应用窗与后台服务生命周期启动器
├── index.html                 # 前端宿主入口
├── backend/
│   ├── session-parser.js      # 增量 .jsonl 日志扫描、CLI 标题提取、上下文估算与安全审查去重
│   ├── pricing.js             # 模型单价表、长上下文分档、缓存节省与用户覆盖计算
│   ├── quota-pace.js          # 5h / 周限配额消耗速率与耗尽预测引擎
│   ├── consumption.mjs        # 面板与 CLI 共用的统计逻辑
│   ├── format.mjs             # 格式化与时间区间
│   └── settings-store.js      # 原子持久化配置存储（data/settings.json）
├── src/
│   ├── main.jsx               # React 19 根入口与主题/字号同步
│   ├── hooks/useMonitorData.js# 轮询调度、页面可见性暂停与会话明细加载
│   ├── components/            # 两行紧凑顶栏、可搜索来源过滤选择器与通用组件
│   ├── views/                 # 四大视图（Overview / Consumption / Details / Settings）
│   ├── utils/                 # 前端格式化工具入口
│   └── styles/app.css         # 响应式布局与 --lg-* Token 主题样式
└── tests/
    ├── backend.test.mjs       # 单元与本地回环 HTTP 集成测试
    └── plugin.test.mjs        # 临时目录内验证插件安装、保活和 CLI
```

---

## 测试

```bash
pnpm test
# 等价于 node --test tests/*.test.mjs
```

---

## 安全与隐私说明

- **100% 本地运行**：仅读取本机 `CODEX_HOME`（默认 `~/.codex`）会话日志，不向任何外部服务器发送请求或遥测数据。
- **仅监听回环地址**：服务绑定在 `127.0.0.1`，并对 `/api/*` 校验 `Host`、`Origin` 与 `Sec-Fetch-Site`，防止跨站访问。
- **最小化元数据暴露**：账号 ID 经哈希截断为 8 位匿名标签；完整对话正文与工具参数不进入内存缓存或 API 响应（仅在未索引会话缺少标题时提取首条用户消息清理后的前 36 字符用于识别）。

---

## 致谢与开源协议

- 额度时间刻度与速率预测思路改编自 [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor) 的 `QuotaPoolsWidget.js`（GPL-3.0），现由 `backend/quota-pace.js` 独立实现 Codex 周期计算与预测。
- UI 组件与图标由 [`@lec-space/ui`](https://github.com/lec-org/lec-ui) 与 [`@lec-space/icons`](https://github.com/lec-org/lec-icons) 驱动。
- 本项目基于 **GNU General Public License v3.0** 开源，详见 [LICENSE](./LICENSE)。
