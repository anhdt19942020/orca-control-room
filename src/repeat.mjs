// Runs `task` again `everyMs` after it ended, so slow rounds never overlap. `task` must not reject. → stop()
export function repeat(task, everyMs) {
  let timer = null
  let stopped = false
  const round = async () => {
    await task()
    if (!stopped) timer = setTimeout(round, everyMs)
  }
  void round()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
