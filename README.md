# Control Room

An Orca sidebar panel for the working information of one machine. Windows only for now.

It has four sections:

- **Máy** (machine): CPU load with a chart of 59 seconds, thread and process counts, memory, disk activity and free space.
- **Phiên làm việc** (sessions): what needs you, what is being worked on, and what just finished.
- **Hàng chờ máy** (host queue): every command started through `ak host gate`, running or waiting.
- **Model Claude 24 giờ qua**: the share of each Claude model.

## Machine

CPU and memory come from Windows. Disk activity and free space come from the snapshot of `ak host watch`; without a snapshot from the last minute the panel says so.

The chart runs 3 seconds behind, so that it can slide evenly. The figures above it are current. With reduced motion set in Windows, the chart moves once per second.

## Sessions

Read every 5 seconds with `orca worktree ps`. Shown in this order:

1. Agents that wait for a person.
2. Open pull requests with failed checks.
3. Agents at work.
4. Agents that were interrupted or finished in the last hour.

The text is the last prompt. Prompts that start like the ones Orca and bots write give way to the session title.

## Claude models

The share is by output tokens in the last 24 hours, from the session logs in `~/.claude/projects`. It covers every Claude Code session on this machine, inside Orca or not. Other agents, such as Codex, OMP and Antigravity, are not counted. The first scan reads all logs of the last day and can take 10 seconds or more; after that, every 5 minutes, only new lines are read.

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

Orca lists the access and prints the command that approves it. The plugin runs as a trusted worker because these sources need full access to the machine. It reads the process list, the Orca sessions and the Claude session logs. It makes no network connections. It stores only run times, under a hash of the project and command; prompts and logs are never written anywhere.

## Add a section

1. Put the reading in its own module in `src/`, and add its `view()` to the answer of `room.read` in `src/worker.mjs`.
2. Put the HTML in `panel/<name>-section.js` as a function from that view to a string. Pass every outside text through `escapeHtml`.
3. Add a `<section>` to `panel/index.html` and one line to `render()` in `panel/panel.js`.

## Develop

```sh
node --test
orca plugin validate .
orca plugin dev watch .
```

The CPU header and the look of the chart are based on [Activity Monitor](https://github.com/aamonnaig4/orca-plugins) (MIT).
