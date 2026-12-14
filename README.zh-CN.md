# Codex Usage Monitor

<p align="left">
  <a href="https://github.com/linqopsx/codex-usage-monitor/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/linqopsx/codex-usage-monitor/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://github.com/linqopsx/codex-usage-monitor/releases"><img alt="Release" src="https://img.shields.io/github/v/release/linqopsx/codex-usage-monitor?style=flat-square&color=10B981" /></a>
  <img alt="Node.js 22.12+" src="https://img.shields.io/badge/Node.js-22.12%2B-339933?style=flat-square&logo=node.js&logoColor=white" />
  <a href="./LICENSE"><img alt="License GPL-3.0" src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" /></a>
</p>

<p align="left">
  <a href="./README.md">English</a> &nbsp;·&nbsp; <strong>简体中文</strong>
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
- **52 周编码活跃热力图（Activity Heatmap）**：GitHub 风格每日 Token 活跃热力图（含活跃天数、连续天数与峰值日，自动适配深浅主题与品牌强调色）。
- **一键导出高颜值分享卡片（SVG）与账单**：支持一键生成可发社区/社交媒体的 SVG 统计卡片，以及带 CSV 公式注入防护的 **CSV / JSON** 账单导出。
- 支持 **当前 5h / 当前周 / 今天 / 7天 / 14天 / 30天 / 全部 / 自定义日期区间** 及 **来源（全部 / Desktop / CLI / 子代理）** 组合筛选，内置趋势图、模型占比图、工作区/会话排行与 **Guardian 后台安全审查** 独立去重统计。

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
- **Node.js >= 22.12**（支持 Node 22 LTS 与 24+）
- **pnpm**（用于安装依赖与打包前端）
- 本机已使用过 OpenAI Codex（默认读取 `CODEX_HOME` 或 `~/.codex/sessions` 下的本地 `.jsonl` 日志）

### 零克隆秒开体验（内置预打包产物，零运行时依赖）

只要本机有 Node.js 22.12+，无需克隆仓库或安装依赖，直接用 `npx` 运行 GitHub Release 预构建包：

```bash
# 内置多账号合成数据 Demo，无需本地 Codex 日志即刻体验
npx https://github.com/linqopsx/codex-usage-monitor/releases/download/v1.4.0/codex-usage-monitor-1.4.0.tgz --demo

# 或直接读取你本机的真实 Codex 会话日志
npx https://github.com/linqopsx/codex-usage-monitor/releases/download/v1.4.0/codex-usage-monitor-1.4.0.tgz
```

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

安装器会在缺少 `app.js` 或 `app.css` 时自动构建，将运行文件复制到 `${CODEX_HOME}/plugins/codex-usage-monitor`（默认 `~/.codex/plugins/codex-usage-monitor`），再原子更新 `~/.agents/plugins/marketplace.json`，保留其他插件。前端已打包，运行时只需 Node.js 22.12+，无需 `node_modules`。源码目录里的本地设置和日志不会随插件复制。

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

### 插件 CLI

在插件目录或源码目录运行（也可使用已加入 PATH 的 `codex-usage-monitor` 命令）：

```bash
node bin/codex-usage-monitor.js --demo
node bin/codex-usage-monitor.js statusline [--demo] [--plain] [--json] [--lang zh-CN|en]
node bin/codex-usage-monitor.js ensure
node bin/codex-usage-monitor.js status --json
node bin/codex-usage-monitor.js summary --range 7d --source terminal --json
node bin/codex-usage-monitor.js open --compact
node bin/codex-usage-monitor.js open --dock-right --top-most
node bin/codex-usage-monitor.js stop
node bin/codex-usage-monitor.js --help
```

> 终端状态栏（tmux / Starship / Waybar / SketchyBar / PowerShell）即拷即用配置见 [docs/statusline-integrations.md](docs/statusline-integrations.md)。

## 独立启动运行

#### 方式 A：Windows 独立应用窗启动器（推荐）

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

# 仅启动后台服务 / 重启 / 停止
.\Start.ps1 -ServiceOnly
.\Start.ps1 -Restart
.\Start.ps1 -Stop
```

#### 方式 B：跨平台直接启动（macOS / Linux / Windows）

```bash
node server.js
# 或
pnpm start
```

启动后访问 <http://127.0.0.1:48731/>。

---

## 测试

```bash
pnpm run build
pnpm test
pnpm run verify:pack
# 运行单元测试 + 零依赖 npm 打包冒烟测试
```

---

## 安全与隐私说明

- **默认不联网。** 监控器从本机 `CODEX_HOME`（默认 `~/.codex`）日志检测额度提前重置。演示模式始终使用模拟数据。
- **可选联网验证。** 在 **控制中心 → 常规与外观 → Tibo 重置雷达** 开启联网验证后，本地服务通过 GET 请求读取指定的公开 JSON，与本地记录核对。账号信息、会话日志和用量数据均保留在本机。
- **仅监听回环地址**：服务绑定在 `127.0.0.1`，并对 `/api/*` 校验 `Host`、`Origin` 与 `Sec-Fetch-Site`，防止跨站访问。
- **最小化元数据暴露**：账号 ID 经哈希截断为 8 位匿名标签；完整对话正文与工具参数不进入内存缓存或 API 响应。

---

## 致谢与开源协议

- 额度时间刻度与速率预测思路改编自 [yuhuan-dev/antigravity-usage-monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor) 的 `QuotaPoolsWidget.js`（GPL-3.0），现由 `backend/quota-pace.js` 独立实现 Codex 周期计算与预测。
- UI 组件与图标由 [`@lec-space/ui`](https://github.com/lec-org/lec-ui) 与 [`@lec-space/icons`](https://github.com/lec-org/lec-icons) 驱动。
- 本项目基于 **GNU General Public License v3.0** 开源，详见 [LICENSE](./LICENSE)。
