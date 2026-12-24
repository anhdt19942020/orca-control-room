import { escapeHtml } from './html.js'

const TIGHT_PERCENT = 80
const FULL_PERCENT = 90

const levelOf = (percent) => (percent >= FULL_PERCENT ? 'full' : percent >= TIGHT_PERCENT ? 'tight' : 'calm')

const meterHtml = (label, percent, text) =>
  `<div class="meter ${levelOf(percent)}"><span>${label}</span>` +
  `<div class="bar" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div>` +
  `<b>${text}</b></div>`

const driveHtml = ({ name, freeGb, low }) =>
  `<span class="${low ? 'low' : ''}">${escapeHtml(name)} còn ${Math.round(freeGb)} GB${low ? ', sắp đầy' : ''}</span>`

function diskHtml(disk) {
  if (!disk) return '<p class="hint">Chưa có số liệu ổ đĩa mới từ ak host watch.</p>'
  return meterHtml('Ổ đĩa', disk.activePercent, `bận ${disk.activePercent}%`) + `<div class="drives">${disk.drives.map(driveHtml).join('')}</div>`
}

export const machineHtml = ({ memory, disk }) =>
  meterHtml('RAM', memory.usedPercent, `${memory.usedPercent}% · còn ${memory.freeGb.toFixed(1)} GB`) + diskHtml(disk)
