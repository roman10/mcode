# Attention & Tasks

## Attention System

When a session needs your input — for example, a permission request or a completed turn — mcode raises its attention level so you notice it even when focused on another tile.

### Attention levels

| Level | Sidebar indicator | Meaning |
|---|---|---|
| Action | Amber left border, "needs you" status glyph (ring with a filled centre) that pops once when attention arrives, and the reason in amber text | Immediate action needed (e.g., permission request) |
| Info | Faded amber left border and the reason in amber text | Session completed a turn or sent a notification |
| None | No border | Nothing to act on |

The reason (for example `Permission: Bash`) is shown under the session name in the sidebar and on Kanban cards, so you can see what a session is asking without opening it. Long reasons are cut off; hover to read the full text.

### Status glyphs

Each session's status is drawn as a small shape, so it reads without relying on colour. Hover the glyph for its name; screen readers announce the same name.

| Glyph | Status |
|---|---|
| Ring with a filled centre (amber) | Needs you — waiting for input or action-level attention |
| Spinning arc (blue) | Working |
| Spinning dashed circle (light blue) | Starting |
| Check mark (green) | Ready — idle, waiting for a prompt |
| Hollow circle (grey) | Ended or detached |

The spinning glyphs stop when **Reduce motion** is on in macOS accessibility settings.

### Session times

Sidebar rows and Kanban cards show how long ago a session started in one compact format: `now`, `5m`, `3h`, `2d`, then a short date such as `Nov 3`. Hover the time to see the full date and time.

### Other visual cues

- **Tile** — when a session needs you (action-level attention, or its status is Waiting), its tile header is tinted amber, the tile gets an amber outline, and a slim **Needs you — <reason>** banner appears under the header (e.g. "Needs you — Permission needed: Bash"; hover it for the full text). The banner shows a generic "Waiting for your input" when no reason was reported. When Claude is asking for tool permission, the banner also offers **Allow** and **Deny** — see [Answering permission prompts](#answering-permission-prompts). When the reason is a plan review ("Waiting for your response"), the banner also offers **Queue response ›** — see [Plan Mode Response](#plan-mode-response). Info-level attention only gets a faint amber outline. The focused tile keeps its blue outline even while it needs you; the amber header and banner still show.
- **Activity bar** — the Sessions icon shows an amber badge with the number of action-level attention sessions
- **Dock badge** — the app icon shows a badge count of action-level attention sessions
- **System notification** — a macOS notification is sent for action-level attention when the app is not focused

### Jumping to the next session that needs you

Press `Cmd+J` (or run **Next Session Needing Attention** from the Command Palette) to open the next session with action-level attention or waiting for input, in any project. Press it again to go on to the next one. It goes from the newest session to the oldest, then starts over, and includes ended sessions that still need attention. Plain terminals are skipped.

- **Tiles** — the session's tile is added if needed and focused. If another tile is maximized, the maximized view moves to this session.
- **Kanban** — the session is expanded. If it is outside the selected project, the board returns to All Sessions.

### Answering permission prompts

When a Claude Code session asks for permission to use a tool (for example to run a shell command), you can answer it without opening the terminal:

- **Tile banner** — the **Needs you — Permission needed: <tool>** banner shows **Allow** and **Deny**. Claude's own dialog is right below in the terminal, so you can read the full request there first.
- **Kanban card** — the card shows the request itself: the complete shell command and its description, the URL for a fetch, the path or pattern for a read or search, the server, tool and arguments for an MCP tool, and any other settings of the call. Long requests scroll inside the card; nothing is cut off. Characters that could hide part of a command (control characters, zero-width or right-to-left marks) are shown as `⟨U+…⟩`.
  - **Allow** is offered on a card only when the card shows everything you would be approving.
  - For file changes (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`) the card shows only the file path, and for requests too large to show (over 64 KB) it says so. These cards offer **Deny** and **Open to review**, which opens the session so you can read the change in Claude's dialog.
- Sidebar rows show the reason only; they have no buttons.

If several prompts are queued, the banner and card answer the oldest one and show how many more are waiting.

**What Allow does:** it approves this one tool call, exactly like choosing "Yes" in Claude's dialog. It never chooses "always allow", never changes your permission settings, and never edits the request. **Deny** blocks this one call and tells Claude "The user denied this tool call in mcode."; there is no free-text reply here, so use the terminal if you want to tell Claude what to do instead. mcode never types into the terminal: your answer is sent back to Claude as the reply to the request Claude made, so nothing else can answer on your behalf through these buttons.

**Limits:**

- Only Claude Code sessions started by mcode get the buttons. Codex, Copilot and other agents, sessions started outside mcode, and plan reviews or questions (`ExitPlanMode`, `AskUserQuestion`) work as before: answer them in the terminal (or with **Queue response ›** for plan reviews).
- You can still answer in the terminal at any time; whichever answer comes first wins. If you answer **Yes** in the terminal, the buttons disappear when the tool finishes. If you reject it in the terminal (Esc), Claude drops its pending request and the buttons disappear at once. Should a rejection ever reach mcode late, the buttons go when the terminal is back at Claude's prompt (about five seconds) or you send your next message; a click in that window has no effect on the call you already answered.
- The buttons ignore clicks for half a second after they appear, so a layout shift can't turn a click meant for something else into an answer. After you click, both buttons are disabled until the answer is delivered. If the prompt was already answered elsewhere, mcode says **Answered in terminal**.
- **Agents using mcode's devtools (MCP) server cannot answer for you.** The server can type into sessions, but while one of your own (non-test) sessions is waiting at a permission prompt, plan review or question menu, typed input, file drops and "proceed" plan-response tasks sent through it are refused with an error; only Esc and Ctrl-C (which reject or interrupt) still go through. Everything else works as before, and the app's own buttons and shortcuts are unaffected. This is a guard against accidents and prompt-injected agents, not a sandbox: it relies on mcode already knowing the session is waiting, so keystrokes sent a moment before the prompt appears can still land in it, and an agent that can run shell commands on your Mac has other ways to act as you.
- The buttons are dropped (and Claude's dialog stays in the terminal, still answerable) when the session ends or is killed, when you quit mcode, or after mcode has held the prompt for almost an hour.
- The request's details are kept only in memory while it waits; they are not saved or logged.

### Clearing attention

- Click the **Mark all read** button (bell-off icon) in the sidebar header to clear all sessions at once, or press `Cmd+Shift+M`
- Attention on an individual session clears automatically when you interact with its tile

## Task Queue

The task queue lets you schedule prompts to be dispatched to sessions. Tasks are created via the New Task dialog (`Cmd+Shift+T`) and appear in the task panel at the top of each session's terminal tile.

### Creating a task

Press `Cmd+Shift+T` to open the New Task dialog. When at least one Claude session is open and live, the dialog shows a **New prompt / Plan Mode response** toggle at the top — see [Plan Mode Response](#plan-mode-response) below. For a regular prompt task, fill in:

- **Prompt** — the instruction to send
- **Working directory** — the project folder for the task
- **Target session** — pick an existing active or idle session (required)
- **Permission mode** (optional) — change the target session's permission mode when this task is dispatched; disabled until a target session is selected; defaults to "Don't change". Available modes depend on the target session's agent type.

### Replying from the Kanban board

A session that finished its turn can also be answered from its Kanban card: the **Reply…** box queues the text as the same kind of prompt task, targeted at that session. See [Replying from a card](kanban-view.md#replying-from-a-card).

### Scheduling a task

A task can carry a time (`scheduledAt` in the `task_create` and `task_update` MCP tools). It is then held in the queue and sent at the first idle moment after that time. The time must say which zone it means: end it with `Z` or an offset, for example `2026-12-24T09:00:00-08:00`. A time without an offset is refused.

To put the session itself aside until a time, use a schedule instead.

### When a task is held back

mcode does not type into a menu or a permission prompt. If a session shows one when a task is due, for example Claude's choice between resuming from a summary or the full session, the session moves to **Needs you** and the task is sent after you answer. After resuming an ended session, mcode also waits until the agent shows its input prompt or reports that it has started. If that takes longer than 30 seconds, the session asks for attention and the task stays queued.

### Task statuses

| Status | Color | Meaning |
|---|---|---|
| Queued | Gray | Waiting to be dispatched |
| Running | Blue | Currently being executed |
| Done | Green | Completed successfully |
| Failed | Red | Open Failed tasks in the status bar to see the reason |

### Task panel in tiles

When a session has pending or in-progress tasks, a collapsible **Tasks** bar appears at the top of its terminal tile (just below the header and any Needs you banner). It shows how many tasks are queued, and expands to list them with their status:

- **Gray dot** — Queued (waiting to be dispatched)
- **Blue dot** — Running (currently being dispatched)

For queued tasks you can hover to reveal:
- **Up/down arrows** — reorder the task within the queue
- **Pencil icon** — open the Edit Task dialog; `Cmd+Enter` to save, `Escape` to cancel
- **× icon** — cancel the task

Click the Tasks bar header to collapse or expand the panel. Failed tasks stay available in the status bar after their session closes. Open **Failed tasks** to read the error and copy the prompt.

## Session Schedules

A schedule parks a session until a time. It is for work that waits for a clock, not for you: "check the canary tomorrow morning", "send the email on Monday". A session has at most one schedule.

When the time comes:

- **With a prompt**, mcode sends the prompt to the session through the task queue. An ended session is resumed first; a busy one gets the prompt at its next idle moment. The message starts with a line giving the planned time, and says so if it is two or more minutes late. A prompt that is a slash command is sent exactly as written.
- **Without a prompt**, the session asks for your attention with the reason "Scheduled time reached" and the note, if there is one.

While a session is scheduled:

- Finishing a turn does not raise attention. Permission prompts and questions still do, and a session waiting at one cannot be scheduled until you answer it. If the time comes while a prompt is open, the schedule fires once you have answered.
- You can keep talking to it. The schedule stays until it fires or is cancelled.
- Clear all, deleting several sessions at once, and auto-close skip it. Deleting in bulk also skips ended sessions that still need your attention. Deleting that one session still deletes it, and killing it cancels the schedule. A session that ends by itself keeps its schedule.
- An idle scheduled session does not keep your Mac awake. If the Mac was asleep or mcode was closed at the time, the schedule fires on wake or at the next launch.

Prompts need an agent session with live hooks, and an ended session must be one mcode can resume. Terminals and other sessions can only have reminders. If a prompt cannot be sent when it is due, or the session ends before it was delivered, the schedule is cleared and the session asks for attention with the reason. The prompt is kept: open **Failed tasks** in the status bar to read or copy it. **Run now** is different: if it cannot run, the card shows why and the schedule stays.

If the session looks busy but its terminal has been quiet for 10 minutes, for example because its turn ended while mcode was closed, it asks for attention once. The prompt stays queued and is sent when the session is ready.

### Scheduling from an agent

Agents connected to mcode's MCP server can park themselves:

| Tool | Parameters |
|---|---|
| `session_schedule` | `sessionId`, exactly one of `at` (ISO 8601 with `Z` or an offset) and `inMinutes`, and optionally `prompt` and `note` |
| `session_unschedule` | `sessionId` |

An agent finds its own session ID in the `MCODE_SESSION_ID` environment variable. `session_schedule` returns at once, so the agent should call it and then end its turn. Calling it again replaces the schedule. This differs from the `session_wait_for_*` tools, which block the agent's turn until something changes or they time out.

For example, you can tell an agent: "Check back on the deploy in two hours. Use mcode's session_schedule on yourself."

## Plan Mode Response

When a Claude session finishes plan mode and is waiting for you to accept, modify, or reject the plan, you can queue your response as a task instead of typing it directly into the terminal. This is useful when juggling many sessions — you queue the response and move on, and mcode dispatches it the moment that session is ready.

**Open the Plan Mode Response dialog** with `Cmd+Shift+R`, or open the regular New Task dialog (`Cmd+Shift+T`) and switch to the **Plan Mode response** tab at the top. The tab only appears when at least one open Claude session can receive a plan response.

### Choose one of three actions

| Option | Effect |
|---|---|
| **Yes, auto-accept edits** | Approves the plan and lets Claude apply edits without further prompts |
| **Yes, manually approve edits** | Approves the plan but leaves Claude in a mode that asks before each edit |
| **Tell Claude what to change** | Sends a revise instruction. A prompt field appears so you can describe what to change. |

Plan-response tasks are dispatched the same way as normal tasks — they queue against the target Claude session and run when it's ready. The working directory is locked to the target session's cwd, and the permission mode is inherited from the target session (the field is hidden in this mode).
