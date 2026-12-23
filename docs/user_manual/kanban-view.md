# Kanban View

An alternative to the default tiling layout that groups sessions into columns by status.

**Toggle:** Click **Board** or **Tiles** in the title bar's view switch, press `Cmd+Shift+L`, or use the Command Palette ("Toggle Layout Mode"). Your view mode preference is persisted across restarts.

## Projects

Use the **Project** menu above the board to focus on one project or return to **All Sessions**. Under **Settings → Kanban → Project switcher**, choose **Tabs** to switch projects in one click. The setting is saved and the board starts in All Sessions each time you open mcode.

In tab view, use **Ctrl+Tab** and **Ctrl+Shift+Tab** to cycle forward and backward on the board. With a tab focused, use the **Left** and **Right** arrow keys to switch projects, **Home** to select All Sessions, and **End** to select the last tab. Scroll the tab strip horizontally to reach projects that do not fit.

The attention button counts sessions that need attention across all projects. Click it to return to All Sessions and jump to **Needs Attention**.

Sessions are grouped using their starting folder. Git subdirectories and linked worktrees share the main repository's project. Other folders get their own project, and sessions whose starting folders could not be found appear under **Unassigned**. Use the **Change project** button on a card to pick a different project, browse to a project folder, move the session to Unassigned, or return to automatic grouping.

## Columns

Each column header shows the column's status glyph, its name, and how many sessions it holds.

| Column | Glyph | Sessions shown |
|---|---|---|
| Needs Attention | Amber ring with a filled centre | Action-level attention, or waiting for input |
| Working | Spinning blue arc | Starting or actively running |
| Ready | Green check | Idle (waiting for a prompt) |
| Scheduled | Purple clock | Parked until a time. Shown only while something is scheduled |
| Completed | Grey hollow circle | Ended |

Sessions with raised attention are placed in "Needs Attention" regardless of their run status. Within each column, sessions are sorted by attention level first, then by recency. **Scheduled** is sorted by time, soonest first.

**Needs Attention** is slightly wider than the other columns when it has cards. When nothing needs you it shrinks to a narrow strip that says **Nothing needs you**, leaving the space to the other columns.

### Scheduled column

Some sessions wait for a time, not for you: a quota that resets at 18:00, or a deploy to check tomorrow morning. Schedule the session and it leaves Ready or Needs Attention for the **Scheduled** column until then. The column appears with the first scheduled session and disappears with the last.

To schedule a session, hover its card and click the clock (**Schedule…**). In the dialog:

- **Time** — choose **In 1 hour**, **Today 18:00** (until then), **Tomorrow 09:00** or **Next Monday 09:00**, or enter a date and time. Times are in your Mac's time zone.
- **Note** — why the session is waiting, shown on its card
- **Prompt to send then** — sent to the session when the time comes, so it carries on by itself. Leave it empty to get a reminder instead: the session moves to **Needs Attention**.

Sessions that cannot receive prompts from mcode (plain terminals, or agents without live hooks) offer only the reminder. A session at a permission prompt or a question cannot be scheduled until you answer it.

A scheduled card shows the time with a countdown (for example `Today 18:00 · in 1h 40m`), the note, and whether you or the agent set it. Hover over these to read the full prompt. Its buttons are **Run now**, **Edit schedule** and **Cancel schedule**.

Needs Attention and Working come first: a scheduled session that is running or needs you stays in that column, with a one-line reminder of its schedule. An ended session stays in Scheduled, and **Clear all** and **Delete ended sessions** leave it alone.

### Completed column

**Completed** starts collapsed as a narrow rail at the right edge of the board, showing the number of completed sessions. Click the rail (or Tab to it and press `Enter` or `Space`) to expand it into a normal column; click the **»** button in its header to collapse it again. Keyboard focus moves to the rail or the collapse button, whichever replaced the one you pressed. mcode remembers whether the column is collapsed across restarts.

When a session ends while the column is collapsed, the rail is briefly outlined so you can see where it went.

## Cards

Each card shows:

- **Title row** — status glyph (see [Status glyphs](attention-and-tasks.md#status-glyphs)), agent icon and session label, and the time since the session started (`now`, `5m`, `3h`, `2d`, then a date; hover for the full date and time)
- **The ask** — for sessions that need attention, the reason in amber text (for example `Permission: Bash`). Long reasons are cut off; hover to read the full text.
- **Schedule** — on a scheduled session, when it comes back and why it is parked. See [Scheduled column](#scheduled-column).
- **Permission request** — when a Claude session is asking for tool permission, the request itself: the full command, URL, path or MCP arguments, with **Allow** and **Deny** (or **Deny** and **Open to review** for file changes and very large requests). Clicking these buttons never opens or selects the card. See [Answering permission prompts](attention-and-tasks.md#answering-permission-prompts).
- **Reply box** — on a session that finished its turn and is waiting for your next message (**Finished — awaiting input**), a one-line input at the bottom of the card. See [Replying from a card](#replying-from-a-card).
- **Meta row** — the project name (hover to see the full working directory), the account initials badge for non-default profiles, the `auto` chip for auto-close sessions, and the [activity line](#activity-line): what the agent is doing right now, updated live. A long activity is cut off so it never hides the project name.

Hover over the account initials or focus them with Tab to see the profile name and provider identity when available.

### Activity line

The activity line turns the agent's latest tool call into one short line, so you can tell whether a session is healthy, stuck or off track without opening its terminal. The same line appears on Kanban cards, sidebar session rows and tile headers. A muted verb comes first, then the target in a monospace chip:

| Tool call | Activity line |
|-----------|---------------|
| Shell command (Claude `Bash`, Codex shell, Copilot `bash`) | `Run` `pnpm test partner` (first line of the command; a leading `cd <dir> &&` is dropped) |
| File edit or write (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`, Codex `apply_patch`, Copilot `edit` / `create`) | `Edit` `src/partner/sync.ts` (relative to the session folder; `~` for your home folder) |
| File read (`Read`, Copilot `view`) | `Read` `src/partner/sync.ts` |
| Search (`Grep`, `Glob`) | `Search` `"pattern"` |
| Web (`WebFetch`, `WebSearch`) | `Fetch` `docs.example.com` (host only) / `Web search` `"query"` |
| Subagent (`Task` / `Agent`) | `Agent` `<description>` |
| `TodoWrite` | `Update todos` |
| MCP tool (`mcp__<server>__<tool>`) | `playwright · browser_click` |
| Any other tool | the tool name |

When a tool fails, a red **failed** marker follows the line. Hover the line to read it in full, including whether the tool is still running, done or failed. When the agent finishes its turn the line stays, but it no longer counts as running. A new prompt clears it, and it is hidden once the session ends.

The line is read-only: it never sends anything to the session. Only the short summary is kept, never the full tool input, and common secrets in commands are masked: tokens, passwords, `NAME_TOKEN=…`-style values, `Bearer …` headers and `user:password@` in URLs. Sessions last active before this feature show the bare tool name until their next tool call.

Cards that need action have an amber border and a faint amber background, so the Needs Attention column reads at a glance. Info-level attention gets a fainter amber border. The selected card has a blue outline.

### Replying from a card

When an agent finishes its turn, its card in **Needs Attention** shows a **Reply…** box. Type a short follow-up such as "yes, go ahead" or "also update the docs" and press `Enter` (or click the send button) to queue it for that session without opening the terminal. The reply is queued as a prompt [task](attention-and-tasks.md#task-queue) for that session, exactly like **New Task**, and is sent as soon as the session is ready. The box shows **Queued** briefly, and the card moves once the agent starts working.

- `Shift+Enter` adds a new line; the box grows to a few lines
- `Esc` leaves the box without sending
- Empty replies cannot be sent. While a reply is being queued the box is disabled. If it fails, your text is kept and the error is shown under the box.
- Clicking or typing in the box never selects or opens the card, and your draft is kept if the card re-renders or moves.

The box is not offered for sessions still working, ended or detached sessions, sessions that cannot queue tasks (plain terminals, or agents without live hooks), sessions with a pending permission request (use **Allow** / **Deny**), or sessions at a plan review or question menu (open the session, or use **Queue response** on its tile).

### Actions

- **Click** a card to select it
- **Double-click** a card to expand the session to a full terminal view
- **Hover** a card, or Tab into it, to reveal icon buttons in its top-right corner (hover each for a tooltip). They appear on top of the card, so the card does not change size:
  - **Open** — expand to full terminal view (**View / Resume** for ended sessions)
  - **Change project** — pick a different project for the session (see [Projects](#projects))
  - **Schedule…** — park the session until a time (see [Scheduled column](#scheduled-column)). A scheduled session has **Run now**, **Edit schedule** and **Cancel schedule** instead.
  - **Kill** — terminates the agent process (running sessions only)
  - **Delete** — permanently removes the session (ended sessions only)

Use `Cmd+]` / `Cmd+[` to move the selection through the cards in board order (columns left to right, cards top to bottom), or `Cmd+1` – `Cmd+9` to select by position. Ended sessions are skipped. Like a click, this only selects the card, so its attention is kept. When a session is expanded, or open files cover the board, the same keys open the session instead.

Use `Cmd+Enter` to expand the card that has keyboard focus, or the selected session when focus is elsewhere on the board (including on the collapsed Completed rail).

In **All Sessions**, the expanded **Completed** column's **Clear all** button deletes all ended sessions after confirmation, except scheduled ones and those that still need your attention. In a project view, **Clear in [project]** deletes only completed sessions shown in that project.

## Expanded View

Double-clicking a card (or pressing `Cmd+Enter`) expands it to a full-screen view. Press `Cmd+W` (or click the × in the tile header) to close the terminal and return to the board.

The expanded view adapts based on what's open:

- **Terminal only** — if no files are open, the terminal fills the whole area
- **Files only** — if no session is expanded but files are open (e.g., via Quick Open), the file panel fills the area
- **Split view** — if a session is expanded and files are open, the terminal appears on the left and the file panel on the right; drag the divider to adjust the ratio

### Scrolling Claude Code history

In Claude Code’s fullscreen renderer, Claude handles the mouse wheel itself. When you expand a session, mcode restores the terminal modes Claude set at startup (alternate screen, mouse tracking, focus reporting), even for long-running sessions whose early output has been trimmed, so wheel scrolling works right away. If you prefer mcode’s native terminal scrollback, run `/tui default` at the Claude Code prompt to switch to its classic renderer. [Claude Code scrolling guidance](https://code.claude.com/docs/en/troubleshooting#mouse-wheel-scrolls-one-line-at-a-time-in-fullscreen-rendering)

### File panel

The file panel shows:

- **Open file tabs** at the top — click a tab to switch files; `Cmd+W` closes the active tab; `Escape` closes all
- **Git changes panel** below the tabs — staged and unstaged changes for the session's repo (see [Git Changes](git-changes.md))

See [File Viewer](file-viewer.md) for details on viewing and editing files.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Cmd+Shift+L` | Toggle between tiles and kanban |
| `Cmd+]` / `Cmd+[` | Next / previous session in board order |
| `Cmd+1` – `Cmd+9` | Session by board position |
| `Cmd+J` | Open the next session needing attention (all projects) |
| `Cmd+Enter` | Expand the focused card or selected session to the full terminal |
