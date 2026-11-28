<div align="center">

<img src="build/icon.png" width="96" alt="Vido icon">

# Vido

**A todo app for programmers: fully vim-keybound, hands stay on the keyboard.**

[![Release](https://img.shields.io/github/v/release/windery/vido)](https://github.com/windery/vido/releases/latest)
[![CI](https://github.com/windery/vido/actions/workflows/ci.yml/badge.svg)](https://github.com/windery/vido/actions/workflows/ci.yml)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Electron 29](https://img.shields.io/badge/Electron-29-47848F?logo=electron&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Install](#install) · [Usage](#usage) · [How it works](#how-it-works) · [Build from source](#build-from-source) · [Contributing](#contributing)

[中文](README.md) | English

<br>

<img src="docs/screenshot.png" width="860" alt="Vido screenshot: the task list, an expanded Markdown note and the NORMAL-mode statusline">

</div>

## Why

When you write code your hands live on the keyboard, yet a todo app makes you reach for the mouse: click the input, click the date, click the checkbox.

Vido edits the task list like a vim buffer: `o` creates, `dd` deletes, `yy` / `p` copy and paste, `u` undoes, and count prefixes and key sequences work the way vim taught you. It looks like your terminal too: monochrome CRT phosphor green, monospace type and a block cursor.

## Features

- **Fully keyboard-driven**: vim modes (NORMAL / INSERT / VISUAL block); every feature has a binding
- **Task-level vim editing**: `j` / `k` move, `dd` deletes, `yy` / `p` copy and paste tasks, `u` / `Ctrl-R` undo and redo, `{n}G` jumps
- **Content is vim too**: task notes support text operations like `dw` / `cw` / `y$` / `r` / `~` / `J`, plus `Ctrl+V` rectangular selection
- **Markdown notes**: headings, code blocks, lists and quotes render; editing goes back to plain text
- **Schedules & repeats**: today / tomorrow / next week shortcuts, any date and time, daily / weekly / monthly / yearly repeats, overdue in red
- **Calendar view**: month / week / day, `hjkl` moves between dates, `Enter` opens the day's tasks
- **Priority, flags, tags, subtasks**: `!!!` / `!!` / `!` priorities, `⚑` flags, `#tag`, indented subtasks
- **System clipboard both ways**: `p` pastes what you copied elsewhere, and `yy` writes back to the system clipboard
- **Local-first**: data is local JSON that saves automatically; no account, no cloud, no telemetry
- **Dark and light themes**: `T` switches, and the choice is saved

## Install

Download the package for your platform from [Releases](https://github.com/windery/vido/releases/latest):

| Platform | File | Requirements |
| --- | --- | --- |
| macOS (Apple silicon) | `Vido-Mac-arm64-<version>.dmg` | macOS 10.15+ |
| macOS (Intel) | `Vido-Mac-x64-<version>.dmg` | macOS 10.15+ |
| macOS (universal) | `Vido-Mac-universal-<version>.dmg` | macOS 10.15+ |
| Windows x64 / arm64 | `Vido-Windows-<arch>-<version>.exe` (installer) or `.zip` (portable) | Windows 10+ |
| Linux x64 / arm64 | `.AppImage` / `.deb` | — |

Every macOS package also comes as a `.zip` with the same name; unzip and run.

> [!IMPORTANT]
> The packages carry no Apple Developer signature (only an ad-hoc signature), so macOS warns about an unidentified developer on first launch; allow it once. The Windows packages are not code-signed either. See each platform below.

### macOS

Open the `.dmg` and drag Vido into Applications. On first launch macOS warns about an unidentified developer; allow it once:

- **macOS 15 and later**: open it once and dismiss the warning, then go to System Settings → Privacy & Security, click **Open Anyway** at the bottom and confirm with your password
- **macOS 14 and earlier**: in Applications, **right-click → Open**, then click Open

If it says the app is "damaged and can't be opened", run this in Terminal:

```bash
xattr -cr /Applications/Vido.app
```

### Windows

Double-click the `.exe` to install; you can choose the install folder. If SmartScreen appears, click **More info → Run anyway**.

To skip installing, download the `.zip`, unzip it and run `Vido.exe`.

### Linux

```bash
# AppImage: make it executable, then run
chmod +x Vido-Linux-*.AppImage && ./Vido-Linux-*.AppImage

# Debian / Ubuntu
sudo dpkg -i Vido-Linux-*.deb
```

### Platform support

CI builds all three platforms, but "it builds" and "it has run on real hardware" are different things:

| Platform | Build | Tested on real hardware |
| --- | --- | --- |
| macOS (arm64 / x64 / universal) | ✅ | ✅ main development platform, used daily |
| Windows (x64 / arm64) | ✅ | ⚠️ build only |
| Linux (x64 / arm64) | ✅ | ⚠️ build only |

Hit a problem on Windows or Linux? Please [open an issue](https://github.com/windery/vido/issues).

## Usage

### Quick start

1. Launch Vido → press `o` → type a task title → `Enter`
2. `j` / `k` select tasks, `Space` toggles completion, `f` flags, `dd` deletes
3. With a task selected, press `i` to edit its note in vim style; `Esc` goes back
4. Press `cc` to open the config panel for schedule / priority / tags; `T` switches dark and light themes
5. Stuck? Press `?` anytime for the full keymap of the current context

### Common keys

| Key | Action |
| --- | --- |
| `j` / `k` | Move down / up |
| `o` / `O` | New task below / above |
| `Enter` / `i` | Edit title / edit note |
| `Space` | Toggle done |
| `dd` / `yy` / `p` | Delete / copy / paste task |
| `u` / `Ctrl-R` | Undo / redo |
| `Tab` / `Shift+Tab` | Indent as subtask / outdent |
| `/` | Search (`n` / `N` next / previous) |
| `cc` | Config panel (schedule / priority / tags) |
| `g c` | Calendar view |
| `:` | Command line (`:sort`, `:schedule`, `:theme`, …) |
| `?` | Keymap help for the current context |

For the full keymap of content editing, the config panel, the calendar and the command line, see the **[keymap](docs/keybindings.en.md)**.

### Managing tasks

The task list is a vim buffer. `o` creates a task below the cursor and drops you into its title; `Space` marks it done with a strikethrough; `f` flags tasks you want to keep an eye on; `Tab` indents a task under the one above it. Made a mistake? Press `u`. Can't remember a title? Select a similar task and press `*` to search by its title.

### Schedules & repeats

Select a task and press `cs` to open the schedule section of the config panel: `1` / `2` / `3` mean today / tomorrow / next week; `Enter` takes any date and time, such as `2026-03-06`, `202603061530` or `15:33`, with `Tab` completion. `ed` / `ew` / `em` / `ey` add a daily / weekly / monthly / yearly repeat. Schedules show as `◷` under the task and turn red when overdue. For a repeating task, `Space` completes this occurrence and moves the schedule to the next one.

### Calendar view

`g c` opens the calendar in month view, on the selected task's schedule date or today. `hjkl` moves between dates, `Enter` opens that day's tasks, and another `Enter` opens the task itself. `H` / `L` switch between day, week and month; the week view is a 7-column day planner. `Esc` walks back out one layer at a time.

### Content & Markdown

A task note is Markdown: `# heading`, `- list`, code blocks and `>` quotes all render. While editing it is plain text with the full vim toolkit; `Ctrl+V` enters block mode to delete or copy aligned text with a rectangular selection.

### Copy & paste

`p` / `P` prefer the **system clipboard**: anything copied from a browser or editor pastes directly, and multi-line text is split by line. Yanks such as `yy`, `yw` and block copies are written back to the system clipboard.

## Privacy & data

- All data stays on your machine: no account, no network requests, no telemetry
- Tasks live in `~/.vido/data/tasks.json` and preferences (theme and so on) in `~/.vido/data/prefs.json`, both readable, editable JSON
- Every change saves automatically after 800ms; `[+]` in the statusline means unsaved changes, and `:w` saves right away
- Logs are written to `~/.vido/log/` and stay on your machine
- Markdown in notes is sanitized: images are not loaded, and only `http` / `https` / `mailto` links are kept

**Back up or migrate**: copy the whole `~/.vido/data/` folder to the same place on the new machine.

**Reset**: quit Vido, then delete the data folder:

```bash
# macOS / Linux
rm -rf ~/.vido
```

```powershell
# Windows (PowerShell)
Remove-Item -Recurse -Force "$env:USERPROFILE\.vido"
```

## How it works

```mermaid
flowchart LR
    subgraph renderer["Renderer (Vue 3)"]
        direction TB
        keys["Key events"] --> store["Store<br/>editor mode & UI state"]
        store --> manager["TaskListManager<br/>pure functions on the task list"]
    end
    preload["preload<br/>allow-listed IPC channels"]
    main["Main process (Electron)<br/>file I/O · sender checks · logging"]
    disk[("~/.vido/data<br/>tasks.json · prefs.json")]
    renderer -- "read/write tasks & prefs" --> preload --> main --> disk
```

- **Keys drive everything**: every key goes through one entry point and is dispatched by the current editor mode (NORMAL / INSERT / VISUAL / command line); Vue re-renders when state changes
- **Domain logic is pure functions**: adding, editing, sorting tasks and computing schedules are all "old data → new data" functions that never mutate in place
- **The renderer can't touch the file system**: it can only read and write the two fixed files `tasks.json` and `prefs.json` through allow-listed preload channels, and the main process checks that every request comes from the app's own main window
- **Development and production data are separate**: `pnpm dev` uses `~/.vido-dev/`, the installed app uses `~/.vido/`

## Build from source

### Requirements

- Node.js 22 (see `.node-version`; under Node 26 the Electron 29 install script fails silently). A version manager such as [fnm](https://github.com/Schniz/fnm) is recommended
- pnpm 10 (used automatically after `corepack enable`)

> [!TIP]
> If Electron downloads slowly (e.g. on networks in China), set a mirror before installing: `export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`

### Build and run

```bash
git clone https://github.com/windery/vido.git
cd vido
pnpm install
pnpm dev
```

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start Vite + Electron with hot reload; data goes to `~/.vido-dev/` |
| `pnpm test` | All tests (Vitest) |
| `pnpm typecheck` | Type check (vue-tsc) |
| `pnpm lint` | ESLint |
| `pnpm build:mac` / `build:win` / `build:linux` | Package for the current architecture into `release/<version>/`; use `build:mac:arm64` etc. for a specific one |

### Project layout

```text
.
├── src/
│   ├── main/              # main process: window, file I/O, IPC checks, logging, test API
│   ├── preload/           # allow-listed IPC channels exposed to the renderer
│   └── renderer/
│       ├── domain/        # domain logic: entities, pure operations, Store, key dispatch
│       ├── components/    # Vue components
│       ├── composables/   # reactive bindings between components and domain state
│       └── i18n/          # UI strings
├── build/                 # app icons
├── scripts/               # post-pack signing, icon generation, test-instance cleanup
├── docs/                  # keymap, performance notes and more
└── .github/workflows/     # ci (PRs and main), release (on v* tags)
```

### Releasing & signing

Pushing a `v*` tag (e.g. `v0.2.8`) triggers GitHub Actions, which builds every macOS, Windows and Linux architecture and creates a Release using `RELEASE_NOTES.md` from the repo root as the notes. You can also trigger it by hand from the Actions page.

Packages are unsigned by default. macOS builds are ad-hoc signed after packaging so Gatekeeper doesn't flag them as "damaged"; with a real Developer ID certificate configured, the ad-hoc step is skipped.

## Contributing

Issues and PRs are welcome. The development conventions (architecture layers, logging, automated testing) are in [CLAUDE.md](CLAUDE.md); please read it first. A few hard rules:

- `pnpm typecheck`, `pnpm lint` and `pnpm test` must pass before you commit; CI checks the same three
- Every interaction must work from the keyboard, without a mouse
- Domain operations return new objects and never mutate data in place
- A new IPC channel must be added to the preload allow-list, and the main process must check its sender

## FAQ

**macOS says "unidentified developer" or "damaged"?**

See [macOS install](#macos): allow it once, or run `xattr -cr /Applications/Vido.app`.

**Can I switch themes?**

Yes. Press `T` or type `:theme dark` / `:theme light`; the choice is saved.

**Too many keys to remember?**

Press `?` anywhere to see only the **current context's** keymap; the statusline also keeps a one-line hint of the most common keys. The full list is in the [keymap](docs/keybindings.en.md).

**Can I migrate my data?**

Yes, see [Privacy & data](#privacy--data).

## License

[MIT](LICENSE) © windery
