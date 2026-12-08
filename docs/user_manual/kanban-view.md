# Kanban View

An alternative to the default tiling layout that groups sessions into columns by status.

**Toggle:** Click **Board** or **Tiles** in the title bar's view switch, press `Cmd+Shift+L`, or use the Command Palette ("Toggle Layout Mode"). Your view mode preference is persisted across restarts.

## Projects

Use the **Project** menu above the board to focus on one project or return to **All Sessions**. Under **Settings → Kanban → Project switcher**, choose **Tabs** to switch projects in one click. The setting is saved and the board starts in All Sessions each time you open mcode.

In tab view, use **Ctrl+Tab** and **Ctrl+Shift+Tab** to cycle forward and backward on the board. With a tab focused, use the **Left** and **Right** arrow keys to switch projects, **Home** to select All Sessions, and **End** to select the last tab. Scroll the tab strip horizontally to reach projects that do not fit.

The attention button counts sessions that need attention across all projects. Click it to return to All Sessions and jump to **Needs Attention**.

Sessions are grouped using their starting folder. Git subdirectories and linked worktrees share the main repository's project. Other folders get their own project, and sessions whose starting folders could not be found appear under **Unassigned**. Use **Project…** on a card to pick a different project, browse to a project folder, move the session to Unassigned, or return to automatic grouping.

## Columns

| Column | Color | Sessions shown |
|---|---|---|
| Needs Attention | Amber | Action-level attention, or waiting for input |
| Working | Blue | Starting or actively running |
| Ready | Green | Idle (waiting for a prompt) |
| Completed | Gray | Ended |

Sessions with raised attention are placed in "Needs Attention" regardless of their run status. Within each column, sessions are sorted by attention level first, then by recency.

## Cards

Each card shows:

- Status badge (colored dot)
- Session label
- Account initials badge for non-default profiles. Hover over it or focus it with Tab to see the profile name and provider identity when available.
- AI model (if specified, e.g., `sonnet-3.7`, `gpt-4o`, `gemini-2.0-pro`)
- Relative time since session started
- Working directory
- Last tool used (for running sessions) — the most recent tool call (e.g., `Read`, `Edit`, `Bash`), updated live
- Attention border (amber left border — solid for action, faded for info — matching the [attention system](attention-and-tasks.md))

### Actions

- **Click** a card to select it
- **Double-click** (or click "Open") to expand the session to a full terminal view
- **Hover** to reveal action buttons:
  - **Kill** — terminates the Claude process (running sessions only)
  - **Delete** — permanently removes the session (ended sessions only)
  - **Open** — expand to full terminal view

Use `Cmd+Enter` to expand the card that has keyboard focus, or the selected session when focus is on the board.

In **All Sessions**, the **Completed** column's **Clear all** button deletes all ended sessions after confirmation. In a project view, **Clear in [project]** deletes only completed sessions shown in that project.

## Expanded View

Double-clicking a card (or pressing `Cmd+Enter`) expands it to a full-screen view. Press `Cmd+W` (or click the × in the tile toolbar) to close the terminal and return to the board.

The expanded view adapts based on what's open:

- **Terminal only** — if no files are open, the terminal fills the whole area
- **Files only** — if no session is expanded but files are open (e.g., via Quick Open), the file panel fills the area
- **Split view** — if a session is expanded and files are open, the terminal appears on the left and the file panel on the right; drag the divider to adjust the ratio

### File panel

The file panel shows:

- **Open file tabs** at the top — click a tab to switch files; `Cmd+W` closes the active tab; `Escape` closes all
- **Git changes panel** below the tabs — staged and unstaged changes for the session's repo (see [Git Changes](git-changes.md))

See [File Viewer](file-viewer.md) for details on viewing and editing files.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Cmd+Shift+L` | Toggle between tiles and kanban |
| `Cmd+Enter` | Expand the focused card or selected session to the full terminal |
