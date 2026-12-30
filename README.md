# Control Room

An Orca sidebar panel for the working information of one machine. For Windows and macOS.

It has two tabs. **Dashboard** shows what the machine and the agents do:

- **Máy** (machine): CPU load with a chart of 59 seconds, memory, disk activity and free space, and one line of advice about starting more agents.
- **Phiên làm việc** (sessions): what needs you first, then what went wrong, what looks risky, and what is being worked on.
- **Hàng chờ máy** (host queue): every command started through `ak host gate`, running or waiting.
- **Hiệu suất 24 giờ qua** (performance): accepted tasks, time, questions to you, and tokens.
- **Model Claude 24 giờ qua**: the share of each Claude model.

**Cài đặt** (settings) holds what you choose:

- **Vai worker** (worker roles): which agent and model write code, review and scout, and a way to pick another one.
- **Model cho bot** (bot models): the agent, model and effort of every Orca bot, and a way to change several bots at once.

The panel opens on the tab that you used last.

Every limit behind a label, a colour or a warning is in `src/thresholds.mjs`.

## Machine

CPU and memory come from the operating system. Free memory is what programs can still get; on macOS that includes memory the system can take back, such as the file cache. Disk activity and free space come from the snapshot of `ak host watch`; without a snapshot from the last minute the panel says so. macOS does not tell how busy a disk is, so there the panel shows free space and latency.

The chart runs 3 seconds behind, so that it can slide evenly. The figures above it are current. With reduced motion set in Windows, the chart moves once per second.

The advice needs about a minute of samples. It says to hold back when the CPU was at 85% or more on average for a minute, or when less than 15% of the memory was free for a whole minute. It clears after a minute below 75% CPU and above 20% free memory. It names no number of agents, because the cost of one agent is not measured.

## Sessions

Each session is in one group. The groups, in this order: needs you (longest wait first), failed (the session, or the checks of its pull request, merged ones included), warning, waiting for your review, at work, interrupted or connection lost, done. Press a group in the header to see only that group.

| Shown | Source |
|---|---|
| State, waiting time, pull request and its checks | `orca worktree ps`, every 5 seconds |
| Which Claude log belongs to a session, and whether the session is alive | Orca's own session database, opened read-only |
| Question, current step, test counts, context, lines written, repeated errors | the Claude log of the session, new lines only |

Details worth knowing:

- **Context** is the size of the last request plus its answer, against the point where Claude Code compacts by itself. With `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=60` and a window of 1,000,000 tokens that point is 588,000. The tooltip has all the numbers.
- **Lines and files** are what the session wrote with its edit tools, its subagents included. Changes made by shell commands are not in it. When Claude Code continues a session in a new log, the counts start again there.
- **Possibly stuck** needs a session that is at work and alive, with no thinking, no running command and no progress for 5 minutes.
- **Same error** needs 3 attempts in a row of the same operation with the same error. Only the lines that name an error are compared; times, ids and line numbers in them are ignored. A subagent counts while it is at work.
- **Same file** needs two active sessions that wrote one real path within 30 minutes. Equal names in two worktrees do not count.
- Only Claude sessions have a log that this plugin can read. Other agents show their state, and nothing in place of what is unknown.

A click opens the workspace of the session, or its terminal when it runs in one. Orca gives plugins no way to select one chat in a workspace with several.

The database and the log format are internal to Orca and Claude Code. When an update changes them, the details disappear and the states stay.

## Performance

A task is a plan with an acceptance check in `plans/gate-outcomes.jsonl` of any workspace that Orca lists: a `verify-gate` line, or a `vibe-run` line with all its criteria met (`acs_pass` equals `acs_total`). A closed session, an opened or a merged pull request is not an accepted task.

| Shown | Meaning |
|---|---|
| Task hoàn thành | plans whose latest check passed in the last 24 hours |
| Đạt lần đầu | finished tasks whose first check passed |
| Thời gian TB/task | from the time in the name of the plan folder to the passed check, waiting included |
| Mức tự chủ | accepted tasks that needed no unplanned help, of all finished ones. It needs `unplanned_waits` in the `vibe-run` line. No tool writes that field yet, so the panel says that the data is missing; `human_waits` cannot stand in, because it also counts the approvals that the workflow asks for |
| Số lần hỏi bạn | questions that Claude asked; planned approvals cannot be told apart |
| Token Claude đã dùng | input, cache and output tokens of every Claude answer, each counted once |

## Claude models

The share is by output tokens in the last 24 hours, from the session logs in `~/.claude/projects`. It covers every Claude Code session on this machine, inside Orca or not. Other agents, such as Codex, OMP and Antigravity, are not counted. The first scan reads all logs of the last day and can take 10 seconds or more; after that, every 5 minutes, only new lines are read.

## Worker roles

The harness keeps one role config, `~/.agents/orca-workers.json`, with three roles: `fix` writes code, `grade` reviews, `general` scouts. The section shows the agent and model of each role with its fallbacks.

"Đổi" lists the agents that Orca has installed and the models that Orca offers for each (`orca agent models`). Pick one, read the line that says what the role will be after saving, and press "Lưu".

- Every change goes through `worker-config.cjs` of the harness, which checks the whole file. The preview runs on a copy. The plugin never writes the config itself.
- A config that changed elsewhere since the preview is not overwritten; the panel asks you to look again.
- A change counts for the next worker. Workers that already run keep their model.
- A model that the config did not list gets a tier (1 light, 2 medium, 3 strong). The first worker of each session tries the model before it takes work; the panel starts no worker.
- The picked model becomes the only model of its agent in that role. Before, the harness chose among several by the tier of the task.
- When the agent of a role changes, the old one becomes its last fallback.
- The fallback order, the effort range and a new role config are still set with `/man:worker-setup` in a chat.

## Bot models

The section lists the bots that `orca bot list` reports on this machine, each with its agent, model and effort. Orca's command line does not print the saved model, so the model and effort come from Orca's own profile state, read-only. That format is internal to Orca: when it cannot be read, the line says "chưa rõ" and the change below still works.

Tick one or more bots, or "Chọn tất cả". Pick the agent, a model from the list that Orca offers for that agent (`orca agent models`), and an effort. Read the line of each bot, before and after, and press "Áp dụng".

- Every change is one `orca bot set` per bot. Orca checks the agent, model and effort before it saves. The plugin never writes Orca's state itself.
- Each bot gets its own result. A bot that Orca refuses stays ticked with the reason; the others are changed.
- "Giữ nguyên" leaves the effort of each bot alone. Orca still clears an effort that the new model does not have, and clears model and effort when the agent changes; the preview shows that as "effort mặc định".
- A change counts for the new chats and automations of the bot. A chat that is open on the defaults of the bot can switch on its next turn.

## Host queue

`ak host gate` keeps no record of its queue, so the panel reads the process table every 3 seconds. A gate whose command has started is running; a gate without one is waiting. The reason for a wait comes from the snapshot of `ak host watch`.

| Shown | Meaning |
|---|---|
| `68%` | Real progress: the command is a `ledger-test-run`, and its log has `[27/40] ok …` lines |
| `~40%` | Estimate: time so far against the median of the last 5 runs of the same command in the same project, at most 95% |
| time only | No earlier run of at least 3 seconds is known, or the folder of the command cannot be read |

Limits:

- A command that prints its progress only to the terminal cannot be read, so it gets an estimate.
- A run that was stopped early also counts as a run time. The median hides one such run once there are at least three.
- Run times are learned while Orca is open.

## Install

```sh
orca plugin install anhdt19942020/orca-control-room
```

Orca lists the access and prints the command that approves it. The plugin runs as a trusted worker because these sources need full access to the machine. It reads the process list, the Orca sessions and the Claude session logs, changes the worker role config only when you press "Lưu", and changes the default agent, model and effort of a bot only when you press "Áp dụng". The permission to change workspaces is used only to open the session that you click. It makes no network connections, and answers or stops no agent. It stores only run times, under a hash of the project and command, which sections are collapsed and which tab is open; prompts and logs are never written anywhere.

## Add a section

1. Put the reading in its own module in `src/`, and add its `view()` to the answer of `room.read` in `src/worker.mjs`.
2. Put the HTML in `panel/<name>-section.js` as a function from that view to a string. Pass every outside text through `escapeHtml`.
3. Add a `<section>` to the tab it belongs to in `panel/index.html` (`#dashboard` or `#settings`) and one line to `render()` in `panel/panel.js`.

## Develop

```sh
node --test
orca plugin validate .
orca plugin dev watch .
```

The CPU header and the look of the chart are based on [Activity Monitor](https://github.com/aamonnaig4/orca-plugins) (MIT).
