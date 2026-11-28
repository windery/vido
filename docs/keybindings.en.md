# Vido keymap

[中文](keybindings.md) | English · [← Back to README](../README.en.md)

Every feature in Vido has a key binding. Press `?` anywhere to see the bindings for the **current context**; this page is the full list across all contexts.

- [Task list (NORMAL mode)](#task-list-normal-mode)
- [Content editing (vim text mode)](#content-editing-vim-text-mode)
- [Config panel](#config-panel-opened-with-cc)
- [Calendar view](#calendar-view-g-c-default-month)
- [Commands & search](#commands--search-opened-with-)

## Task list (NORMAL mode)

| Key | Action |
|---|---|
| `j` / `k` | Move down / up |
| `gg` / `G` | First / last task |
| `{n}G` / `{n}gg` | Jump to the n-th task |
| `zz` / `zt` / `zb` | Scroll: selected to center / top / bottom |
| `Ctrl-D` / `Ctrl-U` | Half page down / up |
| `o` / `O` | New task below / above |
| `Enter` | Edit title |
| `i` | Edit content (vim text mode) |
| `Space` | Toggle completion (repeating task: done for now, moves to its next occurrence) |
| `f` | Toggle flag `⚑` |
| `dd` | Delete task |
| `yy` / `p` | Copy / paste task |
| `u` / `Ctrl-R` | Undo / redo |
| `Tab` / `Shift+Tab` | Indent as subtask / unindent |
| `/` | Search (`n` / `N` next / previous) |
| `*` / `#` | Search by selected title, next / previous |
| `g c` | Calendar view |
| `cc` | Config panel (press again to close; open/clear never share a key) |
| `cs` / `cp` / `ct` | Jump straight to schedule / priority / tags |
| `T` | Dark / light theme |
| `?` | Context-scoped help (press again to close) |

## Content editing (vim text mode)

| Key | Action |
|---|---|
| `h` `j` `k` `l` | Move cursor |
| `w` / `b` / `e` | Word start / back / end |
| `0` / `$` | Line start / end |
| `gg` / `G` | First / last line |
| `i` / `a` / `A` / `I` | Insert: at cursor / after cursor / line end / line start |
| `o` / `O` | New line below / above |
| `x` / `X` | Delete char under / before cursor |
| `d` + motion | Delete: `dw db de d$ d0 dd dgg dG` |
| `c` + motion | Change (delete then insert): `cw cb ce c$ cc` |
| `y` + motion | Copy: `yw y$ yy` |
| `p` / `P` | Paste (**system clipboard first**, yank buffer as fallback) |
| `v` / `V` | Visual (char) / visual line mode (move to extend) |
| `Ctrl+V` | Visual block: move to extend the rectangle |
| In visual `x`/`d`/`y`/`c` | Delete selection / copy / delete then insert; `p`/`P` replace the selection with pasted text; `Esc` exits |
| `r{char}` | Replace char under cursor |
| `~` | Swap case |
| `J` | Join line below |
| `u` / `Ctrl-R` | Undo / redo |
| `Esc` | Back to task list |

## Config panel (opened with `cc`)

| Key | Action |
|---|---|
| `J` / `K` | Next / previous section: schedule → priority → tags (wraps) |
| `cs` / `cp` / `ct` | Jump straight to a section |
| `j` / `k` / `0` / `$` | Highlight candidates (`j/0` first, `k/$` last), `Enter` selects |
| Schedule `1` / `2` / `3` | Today / tomorrow / next week |
| Schedule `Enter` | Custom input: `2026-03-06`, `2026-03-06 14:30`, `202603061530`, `15:33` (Tab completes) |
| Priority `1` / `2` / `3` | `!!!` / `!!` / `!` |
| Tags `Enter` | Add a tag |
| Tags `1-9` | Jump to the N-th tag (multi-digit: `12` → 12th; invalid cancels the highlight) |
| `x` | Clear current item (tags: delete highlighted only; schedule/priority: clear) |
| `X` | Clear all tags |
| `ed` / `ew` / `em` / `ey` | Repeat: daily / weekly / monthly / yearly |
| `cd` / `cw` / `cm` / `cy` | Clear the matching repeat |
| `Esc` | Exit navigation / collapse panel |

## Calendar view (`g c`, default month)

| Key | Action |
|---|---|
| `h` / `l` | Left / right ±1 day |
| `j` / `k` | Up / down ±7 days (week view: previous / next week) |
| `1-31` | Number jump: month → day of month (multi-digit); week → `1-7` weekday column; invalid cancels focus |
| `Enter` | Grid: open the day's task detail; detail: open the task |
| `Esc` | Detail back to grid / exit calendar |
| `H` / `L` | Granularity: day / week / month |
| `[` / `]` | Previous / next page |

> The month grid renders only the actual days of the month (the 1st aligned to its weekday column, no prev/next-month cells); `[`/`]` changes the display only — the highlight stays on the date you picked. The week view is a **7-column day planner** (Sun–Sat, one column per day; a week crossing months labels each date with its month: 8/30, 31, 9/1…).

## Commands & search (opened with `:`)

| Command | Action |
|---|---|
| `:w` / `:wq` | Save / save & quit |
| `:q` | Quit |
| `:help` | Help |
| `:sort <title\|priority\|created\|updated\|completed>` | Sort |
| `:new [title]` | Create task |
| `:delete` | Delete current task |
| `:p <1\|2\|3\|clear>` | Set / clear priority |
| `:t <tag>` | Add tag |
| `:schedule <…>` | Set schedule (today / tomorrow / weekday names / `2026-03-06 14:30` / every monday…) |
| `:time` | Show current schedule |
| `:theme <dark\|light>` | Switch theme |
| `:clear` | Clear search |
| `:undo` / `:redo` | Undo / redo |
| `↑` / `↓` | Command history; `Tab` completes |

