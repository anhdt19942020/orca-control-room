const whole = (value) => Math.round(value).toLocaleString('en-US')
const oneDecimal = (value) => `${value.toFixed(1)}%`

const chip = (label, value, tone = '') => `<span>${label} <b class="${tone}">${value}</b></span>`

// The same bands as the colours of the chart.
const loadWord = (percent) => (percent < 50 ? 'tải thấp' : percent < 80 ? 'tải vừa' : 'tải cao')

export function cpuHeadHtml(cpu, counts) {
  if (!cpu.load) return '<p class="note">Đang đọc CPU…</p>'
  const { total, user, system, idle } = cpu.load
  const totals = counts ? chip('Threads', whole(counts.threads)) + chip('Processes', whole(counts.processes)) : ''
  // The load word wraps out of sight when the line has no room for it.
  return (
    `<div class="total"><span><small>CPU </small>${Math.round(total)}%<small title="${cpu.cores} luồng logic theo hệ điều hành"> · ${cpu.cores} cores</small></span>` +
    `<small class="load">${loadWord(total)}</small></div>` +
    `<div class="chips">${chip('User', oneDecimal(user), 'user')}${chip('System', oneDecimal(system), 'system')}${chip('Idle', oneDecimal(idle))}</div>` +
    `<div class="chips muted">${totals}</div>`
  )
}
