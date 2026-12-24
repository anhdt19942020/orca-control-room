// Colours and shape follow the CPU chart of Activity Monitor (MIT, see LICENSE).
//
// Once per refresh the line is drawn a few seconds past the right edge; between refreshes the browser's compositor
// slides that picture to the left. The movement stays even while the machine is busy, because no script runs for it.

export const SPAN_MS = 59000
// The chart runs this far behind, so the samples that the slide reveals have already arrived.
const DELAY_MS = 3000
// How long one slide lasts. A refresh that comes later than the newest sample reaches leaves a gap at the right edge.
const LEAD_MS = 4000
const STEP_MS = 100
const PAD = 3
const HEAT = { dark: ['#4ade80', '#fbbf24', '#f87171'], light: ['#15803d', '#b45309', '#dc2626'] }

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const withAlpha = (hex, alpha) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0')

const heatAt = (heat, value) => (value < 50 ? heat[0] : value < 80 ? heat[1] : heat[2])

const middle = (a, b) => ({ at: (a.at + b.at) / 2, value: (a.value + b.value) / 2 })

// Value at time `t` on the curve that starts at `from`, ends at `to` and bends towards `bend`.
function onCurve(from, bend, to, t) {
  const a = from.at - 2 * bend.at + to.at
  const b = 2 * (bend.at - from.at)
  const c = from.at - t
  // Evenly spaced samples make the equation for the position linear.
  const u = Math.abs(a) < 1e-6 ? -c / b : (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a)
  return (1 - u) ** 2 * from.value + 2 * u * (1 - u) * bend.value + u ** 2 * to.value
}

// The smoothed load at time `t`, or null outside the samples. A new sample changes the curve only after the middle
// of the last two, so what is already on screen never moves up or down.
export function smoothAt(samples, t) {
  const last = samples.length - 1
  if (last < 1 || t < samples[0].at || t > samples[last].at) return null
  const after = samples.findIndex((sample) => sample.at >= t)
  const next = Math.max(1, after)
  const half = middle(samples[next - 1], samples[next])
  const bend = t <= half.at ? next - 1 : next
  if (bend === 0) return onCurve(samples[0], middle(samples[0], half), half, t)
  if (bend === last) return onCurve(half, middle(half, samples[last]), samples[last], t)
  return onCurve(middle(samples[bend - 1], samples[bend]), samples[bend], middle(samples[bend], samples[bend + 1]), t)
}

// → [{ t, value }] of the smoothed line between two times.
export function curveBetween(samples, from, to) {
  if (samples.length < 2) return []
  const start = Math.max(from, samples[0].at)
  const end = Math.min(to, samples[samples.length - 1].at)
  const count = Math.max(0, Math.floor((end - start) / STEP_MS) + 1)
  return Array.from({ length: count }, (_, i) => start + i * STEP_MS).map((t) => ({ t, value: smoothAt(samples, t) }))
}

function paint(canvas, line, { width, height, xOf, yOf, light }) {
  const scale = window.devicePixelRatio || 1
  canvas.style.width = `${width}px`
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  if (line.length < 2) return
  const context = canvas.getContext('2d')
  context.scale(scale, scale)
  const heat = light ? HEAT.light : HEAT.dark
  const trace = () => {
    context.beginPath()
    line.forEach(({ t, value }) => context.lineTo(xOf(t), yOf(value)))
  }

  const fill = context.createLinearGradient(0, 0, 0, height)
  fill.addColorStop(0, withAlpha(heat[1], 0.22))
  fill.addColorStop(1, withAlpha(heat[0], 0))
  trace()
  context.lineTo(xOf(line[line.length - 1].t), height)
  context.lineTo(xOf(line[0].t), height)
  context.fillStyle = fill
  context.fill()

  const stroke = context.createLinearGradient(0, height, 0, 0)
  ;[[0, 0], [0.5, 0], [0.62, 1], [0.8, 1], [0.92, 2]].forEach(([stop, i]) => stroke.addColorStop(stop, heat[i]))
  trace()
  context.lineWidth = 1.6
  context.lineJoin = 'round'
  context.strokeStyle = stroke
  context.stroke()
}

// `box` holds a canvas for the line and an element for the dot at the right edge. → draw(samples, light)
export function createCpuChart(box) {
  const canvas = box.querySelector('canvas')
  const dot = box.querySelector('.dot')
  let slides = []

  function slide(element, keyframes, startedAt) {
    const animation = element.animate(keyframes, { duration: LEAD_MS, fill: 'forwards' })
    animation.startTime = startedAt
    return animation
  }

  return function draw(samples, light) {
    const shown = box.clientWidth
    const height = box.clientHeight
    if (!shown || !height) return
    const speed = shown / SPAN_MS
    const edge = Date.now() - DELAY_MS
    // The slides start at the moment that `edge` stands for, so each continues exactly where the last one is.
    // document.timeline.currentTime would be the time of the last frame, which can be long ago.
    const startedAt = performance.now()
    const start = edge - SPAN_MS
    const xOf = (t) => (t - start) * speed
    const yOf = (value) => PAD + (height - 2 * PAD) * (1 - value / 100)
    paint(canvas, curveBetween(samples, start - STEP_MS, edge + LEAD_MS), { width: shown + LEAD_MS * speed, height, xOf, yOf, light })

    const newest = samples[samples.length - 1]
    const valueAt = (t) => smoothAt(samples, t) ?? (newest && t > newest.at ? newest.value : null)
    const now = valueAt(edge)
    dot.hidden = now === null
    const finished = slides
    slides = []
    if (now !== null) {
      dot.style.color = heatAt(light ? HEAT.light : HEAT.dark, now)
      dot.style.transform = `translateY(${yOf(now)}px)`
    }
    if (!reducedMotion()) {
      slides = [slide(canvas, [{ transform: 'translateX(0)' }, { transform: `translateX(${-LEAD_MS * speed}px)` }], startedAt)]
      if (now !== null) {
        const path = Array.from({ length: LEAD_MS / STEP_MS + 1 }, (_, i) => ({ transform: `translateY(${yOf(valueAt(edge + i * STEP_MS))}px)` }))
        slides.push(slide(dot, path, startedAt))
      }
    }
    finished.forEach((animation) => animation.cancel())
  }
}
