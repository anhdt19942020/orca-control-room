import { escapeHtml } from './html.js'

const TIGHT_PERCENT = 80
const FULL_PERCENT = 90

const levelOf = (percent) => (percent >= FULL_PERCENT ? 'full' : percent >= TIGHT_PERCENT ? 'tight' : 'calm')

const meterHtml = (label, percent, text) =>
  `<div class="meter ${levelOf(percent)}"><span>${label}</span>` +
  `<div class="bar" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div>` +
  `<b>${text}</b></div>`

const oneDecimal = (value) => value.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

const driveHtml = ({ name, freeGb, low }) =>
  `<span class="${low ? 'low' : ''}">${escapeHtml(name.replace(/:$/, ''))} còn ${Math.round(freeGb)} GB${low ? ', sắp đầy' : ''}</span>`

function diskHtml(disk) {
  if (!disk) return '<p class="hint">Chưa có số liệu ổ đĩa mới từ ak host watch.</p>'
  const drives = `<div class="drives">${disk.drives.map(driveHtml).join(' · ')}</div>`
  if (disk.activePercent !== null) return meterHtml('Ổ đĩa', disk.activePercent, `bận ${disk.activePercent}%`) + drives
  return `<div class="meter"><span>Ổ đĩa</span>${drives}<b>${disk.latencyMs === null ? '' : `trễ ${oneDecimal(disk.latencyMs)} ms`}</b></div>`
}

const ADVICE = {
  hold: ({ reasons }) => `⚠ Hạn chế mở thêm · ${escapeHtml(reasons.join(', '))}`,
  ok: ({ cpuMean }) => ['Chưa thấy quá tải', cpuMean !== null && `CPU trung bình 60 giây ${Math.round(cpuMean)}%`].filter(Boolean).join(' · '),
  unknown: () => 'Đang đo tải, cần khoảng 1 phút'
}

const adviceHtml = (advice) => (advice ? `<p class="advice ${advice.level}">${ADVICE[advice.level](advice)}</p>` : '')

export const machineHtml = ({ memory, disk, advice }) =>
  meterHtml('RAM', memory.usedPercent, `${memory.usedPercent}% · còn ${oneDecimal(memory.freeGb)} GB`) + diskHtml(disk) + adviceHtml(advice)
