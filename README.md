# Control Room

An Orca sidebar panel for the working information of one machine. Windows only for now.

It has two sections:

- **CPU**: total load, user / system / idle, thread and process counts, and a chart of the last 59 seconds.
- **Hàng chờ máy** (host queue): every command started through `ak host gate`, running or waiting.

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

Orca lists the access and prints the command that approves it. The plugin runs as a trusted worker because it reads the process list. It makes no network connections. It stores only run times, under a hash of the project and command.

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

The CPU header and chart are based on [Activity Monitor](https://github.com/aamonnaig4/orca-plugins) (MIT).
