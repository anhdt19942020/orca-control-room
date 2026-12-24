// CPU load from two readings of os.cpus(). On Windows `irq` is already part of `sys`, so it is not added again.

const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0)

const delta = (before, after) => ({
  user: after.user - before.user + after.nice - before.nice,
  system: after.sys - before.sys,
  idle: after.idle - before.idle
})

// → { total, user, system, idle } in percent, or null when the readings cannot be compared.
export function cpuLoad(before, after) {
  if (!before || before.length !== after.length) return null
  const cores = after.map((times, i) => delta(before[i], times))
  const user = sum(cores, (core) => core.user)
  const system = sum(cores, (core) => core.system)
  const idle = sum(cores, (core) => core.idle)
  const all = user + system + idle
  if (all <= 0) return null
  const percent = (value) => (Math.max(0, value) / all) * 100
  return { total: percent(user + system), user: percent(user), system: percent(system), idle: percent(idle) }
}
