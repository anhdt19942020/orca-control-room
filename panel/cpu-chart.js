// Drawing follows the CPU chart of Activity Monitor (MIT, see LICENSE).
const POINTS = 60
const PAD = 3
const HEAT = { dark: ['#4ade80', '#fbbf24', '#f87171'], light: ['#15803d', '#b45309', '#dc2626'] }

const withAlpha = (hex, alpha) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0')

const heatAt = (heat, share) => (share < 0.5 ? heat[0] : share < 0.8 ? heat[1] : heat[2])

// Newest point at the right edge; a short history leaves the left side empty.
export function chartPoints(values, width, height) {
  const shown = values.slice(-POINTS)
  const step = width / (POINTS - 1)
  return shown.map((value, i) => ({
    x: width - (shown.length - 1 - i) * step,
    y: PAD + (height - 2 * PAD) * (1 - Math.min(100, Math.max(0, value)) / 100)
  }))
}

function trace(context, points) {
  const last = points[points.length - 1]
  context.moveTo(points[0].x, points[0].y)
  points.slice(1, -1).forEach((point, i) => {
    const next = points[i + 2]
    context.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2)
  })
  context.lineTo(last.x, last.y)
}

function drawLabels(context, { width, height, colors }) {
  context.font = '9px ui-monospace, Consolas, monospace'
  context.textBaseline = 'middle'
  const labels = [
    { text: '100%', x: 2, y: 6, align: 'left' },
    { text: '50%', x: 2, y: Math.round(height / 2), align: 'left' },
    { text: `last ${POINTS - 1}s`, x: width - 2, y: height - 6, align: 'right' }
  ]
  labels.forEach(({ text, x, y, align }) => {
    const textWidth = context.measureText(text).width
    context.globalAlpha = 0.78
    context.fillStyle = colors.background
    context.fillRect(align === 'right' ? x - textWidth - 2 : x - 2, y - 6, textWidth + 4, 12)
    context.globalAlpha = 1
    context.textAlign = align
    context.fillStyle = colors.muted
    context.fillText(text, x, y)
  })
}

export function drawChart(canvas, values, colors) {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!width || !height) return
  const scale = window.devicePixelRatio || 1
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  context.scale(scale, scale)

  const middle = Math.round(height / 2) + 0.5
  context.strokeStyle = colors.border
  context.setLineDash([2, 3])
  context.beginPath()
  context.moveTo(0, middle)
  context.lineTo(width, middle)
  context.stroke()
  context.setLineDash([])

  const points = chartPoints(values, width, height)
  if (points.length >= 2) {
    const heat = colors.light ? HEAT.light : HEAT.dark
    const last = points[points.length - 1]
    const fill = context.createLinearGradient(0, 0, 0, height)
    fill.addColorStop(0, withAlpha(heat[1], 0.22))
    fill.addColorStop(1, withAlpha(heat[0], 0))
    context.beginPath()
    trace(context, points)
    context.lineTo(last.x, height)
    context.lineTo(points[0].x, height)
    context.closePath()
    context.fillStyle = fill
    context.fill()

    const line = context.createLinearGradient(0, height, 0, 0)
    ;[[0, 0], [0.5, 0], [0.62, 1], [0.8, 1], [0.92, 2]].forEach(([stop, i]) => line.addColorStop(stop, heat[i]))
    context.beginPath()
    trace(context, points)
    context.lineWidth = 1.6
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.strokeStyle = line
    context.stroke()

    const dot = heatAt(heat, 1 - last.y / height)
    ;[[5, withAlpha(dot, 0.18)], [2.6, dot]].forEach(([radius, color]) => {
      context.beginPath()
      context.arc(Math.min(last.x, width - 3), last.y, radius, 0, Math.PI * 2)
      context.fillStyle = color
      context.fill()
    })
  }
  drawLabels(context, { width, height, colors })
}
