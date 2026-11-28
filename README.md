<div align="center">

<img src="build/icon.png" width="96" alt="Vido 图标">

# Vido

**给程序员的 Todo：全 vim 键位，手不离键盘。**

[![Release](https://img.shields.io/github/v/release/windery/vido)](https://github.com/windery/vido/releases/latest)
[![CI](https://github.com/windery/vido/actions/workflows/ci.yml/badge.svg)](https://github.com/windery/vido/actions/workflows/ci.yml)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Electron 29](https://img.shields.io/badge/Electron-29-47848F?logo=electron&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[下载安装](#下载安装) · [使用](#使用) · [工作原理](#工作原理) · [从源码构建](#从源码构建) · [参与贡献](#参与贡献)

[English](README.en.md) | 中文

<br>

<img src="docs/screenshot.png" width="860" alt="Vido 运行截图：任务列表、展开的 Markdown 内容和底部的 NORMAL 模式状态行">

</div>

## 为什么做这个

写代码时手一直在键盘上，切到 Todo 应用却要去够鼠标：点输入框、点日期、点勾选框。

Vido 把任务列表当成一个 vim buffer 来编辑：`o` 新建、`dd` 删除、`yy` / `p` 复制粘贴、`u` 撤销，数字前缀和键序列都照 vim 的习惯来。视觉上是单色 CRT 磷光绿、等宽字体和块状光标，和你的终端放在一起不突兀。

## 特性

- **全键盘操作**：vim 模态（NORMAL / INSERT / VISUAL 块模式），每个功能都有键位
- **任务级 vim 编辑**：`j` / `k` 移动、`dd` 删除、`yy` / `p` 复制粘贴任务、`u` / `Ctrl-R` 撤销重做、`{n}G` 跳转
- **内容区也是 vim**：任务内容支持 `dw` / `cw` / `y$` / `r` / `~` / `J` 等文本操作，以及 `Ctrl+V` 矩形选区
- **Markdown 内容**：标题、代码块、列表、引用会渲染，编辑时回到纯文本
- **日程与重复**：今天 / 明天 / 下周快捷日程、自定义日期时间、每天 / 每周 / 每月 / 每年重复、过期标红
- **日历视图**：月 / 周 / 日三种粒度，`hjkl` 在日期间移动，`Enter` 进入当天任务
- **优先级、旗标、标签、子任务**：`!!!` / `!!` / `!` 三级优先级、`⚑` 旗标、`#tag`、缩进成子任务
- **系统剪贴板互通**：`p` 直接粘贴从别处复制的内容，`yy` 复制的内容也写回系统剪贴板
- **本地优先**：数据存成本地 JSON 并自动保存，没有账号、没有云、没有遥测
- **明暗两套主题**：`T` 切换，偏好落盘保存

## 下载安装

在 [Releases](https://github.com/windery/vido/releases/latest) 页面下载对应平台的安装包：

| 平台 | 文件 | 系统要求 |
| --- | --- | --- |
| macOS（Apple 芯片） | `Vido-Mac-arm64-<版本>.dmg` | macOS 10.15+ |
| macOS（Intel） | `Vido-Mac-x64-<版本>.dmg` | macOS 10.15+ |
| macOS（两种芯片通用） | `Vido-Mac-universal-<版本>.dmg` | macOS 10.15+ |
| Windows x64 / arm64 | `Vido-Windows-<架构>-<版本>.exe`（安装版）或 `.zip`（免安装） | Windows 10+ |
| Linux x64 / arm64 | `.AppImage` / `.deb` | — |

每个 macOS 包也有同名的 `.zip` 版本，解压即用。

> [!IMPORTANT]
> 安装包没有 Apple 开发者签名（只做了 ad-hoc 签名），macOS 首次打开会提示「无法验证开发者」，放行一次即可。Windows 包同样没有代码签名，处理见下面各平台小节。

### macOS

打开 `.dmg`，把 Vido 拖进「应用程序」。首次打开会提示无法验证开发者，放行一次即可：

- **macOS 15 及以上**：先双击打开一次并关掉提示，再进「系统设置 → 隐私与安全性」，在底部点**「仍要打开」**，输入密码确认
- **macOS 14 及以下**：在「应用程序」里**右键 →「打开」**，再点「打开」

如果提示「已损坏，无法打开」，在终端执行：

```bash
xattr -cr /Applications/Vido.app
```

### Windows

双击 `.exe` 安装，安装时可以选择安装目录。SmartScreen 提示时，点**「更多信息」→「仍要运行」**。

不想安装可以下载 `.zip`，解压后直接运行 `Vido.exe`。

### Linux

```bash
# AppImage：加执行权限后直接运行
chmod +x Vido-Linux-*.AppImage && ./Vido-Linux-*.AppImage

# Debian / Ubuntu
sudo dpkg -i Vido-Linux-*.deb
```

### 平台支持状态

三个平台都由 CI 出包，但「能构建」和「实机跑过」是两回事：

| 平台 | 构建 | 实机验证 |
| --- | --- | --- |
| macOS（arm64 / x64 / universal） | ✅ | ✅ 主要开发平台，日常使用 |
| Windows（x64 / arm64） | ✅ | ⚠️ 只验证过构建 |
| Linux（x64 / arm64） | ✅ | ⚠️ 只验证过构建 |

在 Windows 或 Linux 上遇到问题，欢迎[提 issue](https://github.com/windery/vido/issues)。

## 使用

### 快速上手

1. 启动 Vido → 按 `o` → 输入任务标题 → `Enter`
2. `j` / `k` 上下选择任务，`Space` 标记完成，`f` 打旗标，`dd` 删除
3. 选中任务按 `i` 进入内容编辑，像 vim 一样写 Markdown 笔记；`Esc` 返回
4. 按 `cc` 打开配置面板，给任务加日程 / 优先级 / 标签；`T` 切换明暗主题
5. 卡住时随时按 `?`，看当前场景的完整键位表

### 常用键位

| 键 | 作用 |
| --- | --- |
| `j` / `k` | 下 / 上移动 |
| `o` / `O` | 下方 / 上方新建任务 |
| `Enter` / `i` | 编辑标题 / 编辑内容 |
| `Space` | 切换完成 |
| `dd` / `yy` / `p` | 删除 / 复制 / 粘贴任务 |
| `u` / `Ctrl-R` | 撤销 / 重做 |
| `Tab` / `Shift+Tab` | 缩进为子任务 / 取消缩进 |
| `/` | 搜索（`n` / `N` 下一个 / 上一个） |
| `cc` | 配置面板（日程 / 优先级 / 标签） |
| `g c` | 日历视图 |
| `:` | 命令行（`:sort`、`:schedule`、`:theme` 等） |
| `?` | 当前场景的键位帮助 |

内容编辑、配置面板、日历和命令行的完整键位见 **[键位手册](docs/keybindings.md)**。

### 管理任务

任务列表就是一个 vim buffer。`o` 在光标下方新建任务并直接输入标题，`Space` 完成后标题加删除线并变暗，`f` 打旗标标记要关注的任务，`Tab` 把任务缩进成上一个任务的子任务。误操作了就按 `u`。标题记不全时，选中一个相近的任务按 `*`，用它的标题搜索。

### 日程与重复

选中任务按 `cs`，直接打开配置面板的日程一栏：`1` / `2` / `3` 是今天 / 明天 / 下周；`Enter` 输入任意日期时间，`2026-03-06`、`202603061530`、`15:33` 都行，`Tab` 补全。`ed` / `ew` / `em` / `ey` 加每天 / 每周 / 每月 / 每年重复。日程以 `◷` 显示在任务下方，过期自动标红。重复任务按 `Space` 只完成这一次，日程排到下一次。

### 日历视图

`g c` 打开日历，默认月视图，停在选中任务的日程日期或今天。`hjkl` 在日期间移动，`Enter` 打开当天的任务，再按 `Enter` 打开任务本身。`H` / `L` 在日 / 周 / 月之间切换，周视图是一张 7 列的日计划表。`Esc` 逐层返回。

### 内容与 Markdown

任务内容是一段 Markdown，`# 标题`、`- 列表`、代码块、`>` 引用都会渲染。编辑时是纯文本，可用 vim 的全套文本操作；`Ctrl+V` 进入块模式，用矩形选区批量删除或复制对齐的文本。

### 复制粘贴

`p` / `P` 优先粘贴**系统剪贴板**：从浏览器或编辑器复制的内容直接可用，多行内容自动按行拆开。`yy`、`yw`、块复制等操作也会写回系统剪贴板。

## 隐私与数据

- 所有数据只存在本机，没有账号、没有网络请求、没有遥测
- 任务数据在 `~/.vido/data/tasks.json`，偏好（主题等）在 `~/.vido/data/prefs.json`，都是可读可改的 JSON
- 每次改动 800ms 后自动保存；状态行出现 `[+]` 表示还有没保存的改动，`:w` 立即保存
- 运行日志在 `~/.vido/log/`，只留在本机
- 任务内容的 Markdown 经过净化：不加载图片，链接只保留 `http` / `https` / `mailto`

**备份或迁移**：复制 `~/.vido/data/` 整个目录到新机器的同一位置。

**重置**：先退出 Vido，再删掉数据目录：

```bash
# macOS / Linux
rm -rf ~/.vido
```

```powershell
# Windows（PowerShell）
Remove-Item -Recurse -Force "$env:USERPROFILE\.vido"
```

## 工作原理

```mermaid
flowchart LR
    subgraph renderer["渲染进程（Vue 3）"]
        direction TB
        keys["键盘事件"] --> store["Store<br/>编辑模式与界面状态"]
        store --> manager["TaskListManager<br/>纯函数操作任务列表"]
    end
    preload["preload<br/>白名单 IPC 通道"]
    main["主进程（Electron）<br/>文件读写 · 发送者校验 · 日志"]
    disk[("~/.vido/data<br/>tasks.json · prefs.json")]
    renderer -- "读写任务与偏好" --> preload --> main --> disk
```

- **按键驱动一切**：所有按键经过同一个入口，按当前编辑模式（NORMAL / INSERT / VISUAL / 命令行）分发；状态变化后 Vue 重新渲染
- **领域逻辑是纯函数**：任务的增删改、排序、日程计算都是「旧数据 → 新数据」的纯函数，不原地修改对象
- **渲染进程碰不到文件系统**：只能通过 preload 暴露的白名单通道读写 `tasks.json` 和 `prefs.json` 两个固定文件；主进程校验每个请求来自应用自己的主窗口
- **开发与生产数据隔离**：`pnpm dev` 读写 `~/.vido-dev/`，安装版读写 `~/.vido/`，互不影响

## 从源码构建

### 环境要求

- Node.js 22（版本见 `.node-version`；Node 26 下 Electron 29 的安装脚本会静默失败），建议用 [fnm](https://github.com/Schniz/fnm) 之类的版本管理器安装
- pnpm 10（`corepack enable` 后自动使用）

> [!TIP]
> 国内网络下载 Electron 慢，安装依赖前设置镜像：`export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`

### 构建与运行

```bash
git clone https://github.com/windery/vido.git
cd vido
pnpm install
pnpm dev
```

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动 Vite + Electron，改代码热更新；数据在 `~/.vido-dev/` |
| `pnpm test` | 全部测试（Vitest） |
| `pnpm typecheck` | 类型检查（vue-tsc） |
| `pnpm lint` | ESLint 检查 |
| `pnpm build:mac` / `build:win` / `build:linux` | 打当前架构的安装包，产物在 `release/<版本>/`；指定架构用 `build:mac:arm64` 等 |

### 项目结构

```text
.
├── src/
│   ├── main/              # 主进程：建窗、文件读写、IPC 校验、日志、测试接口
│   ├── preload/           # 暴露给渲染进程的白名单 IPC 通道
│   └── renderer/
│       ├── domain/        # 领域逻辑：实体、纯函数操作、Store、按键分发
│       ├── components/    # Vue 组件
│       ├── composables/   # 组件与领域状态之间的响应式绑定
│       └── i18n/          # 界面文案
├── build/                 # 应用图标
├── scripts/               # 打包后签名、生成图标、清理测试实例
├── docs/                  # 键位手册、性能记录等
└── .github/workflows/     # ci（PR 与 main）、release（v* 标签触发）
```

### 发布与签名

推送 `v*` 标签（如 `v0.2.8`）会触发 GitHub Actions，自动构建 macOS、Windows、Linux 全部架构的安装包，并以仓库根目录的 `RELEASE_NOTES.md` 作为发布说明创建 Release。也可以在 Actions 页面手动触发。

默认出未签名包。macOS 打包后自动做 ad-hoc 签名，避免 Gatekeeper 直接判定「已损坏」；配置了正式的 Developer ID 证书后会跳过 ad-hoc 签名。

## 参与贡献

欢迎提 issue 和 PR。开发规范（架构分层、日志规范、自动化测试流程）写在 [CLAUDE.md](CLAUDE.md)，动手之前请先读。几条硬约束：

- 提交前 `pnpm typecheck`、`pnpm lint`、`pnpm test` 都要通过，CI 也检查这三项
- 所有交互都要能用键盘完成，不依赖鼠标
- 领域操作返回新对象，不原地修改数据
- 新增 IPC 通道要同时加进 preload 白名单，并在主进程校验发送者

## 常见问题

**macOS 提示「无法验证开发者」或「已损坏」？**

见 [macOS 安装](#macos)：放行一次，或执行 `xattr -cr /Applications/Vido.app`。

**能换主题吗？**

能。按 `T` 或输入 `:theme dark` / `:theme light` 即时切换，偏好会保存。

**键位太多记不住？**

任何场景按 `?`，只显示**当前场景**的键位表；状态行也常驻一行最常用的提示。完整清单见[键位手册](docs/keybindings.md)。

**任务数据能迁移吗？**

能，见[隐私与数据](#隐私与数据)。

## 许可证

[MIT](LICENSE) © windery
