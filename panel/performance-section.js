import { durationText, escapeHtml, tokensText } from './html.js'

const UNKNOWN = '<span class="muted">Chưa đủ dữ liệu</span>'

const share = ({ hit, of }, unit = '') => (of > 0 ? `${Math.round((hit / of) * 100)}% · ${hit}/${of}${unit}` : null)

const statHtml = ([label, value, title]) =>
  `<li${title ? ` title="${escapeHtml(title)}"` : ''}><span>${label}</span><b>${value ?? UNKNOWN}</b></li>`

function tokenParts({ input, cacheWrite, cacheRead, output }) {
  const number = (value) => value.toLocaleString('vi-VN')
  return `đầu vào mới ${number(input)} · ghi cache ${number(cacheWrite)} · đọc cache ${number(cacheRead)} · đầu ra ${number(output)}`
}

const statsOf = ({ completed, firstTry, mean, questions, tokens, autonomy }) => [
  ['Task hoàn thành', completed === null ? null : String(completed)],
  ['Đạt lần đầu', share(firstTry)],
  [
    'Thời gian TB/task',
    mean?.of > 0 ? durationText(mean.ms) : null,
    mean?.of > 0 && `Từ lúc lập kế hoạch đến lúc đạt, tính cả thời gian chờ · ${mean.of} task có đủ mốc`
  ],
  [
    'Số lần hỏi bạn',
    questions === null ? null : String(questions),
    'Đếm câu hỏi của Claude trong 24 giờ. Chưa tách được bước duyệt bắt buộc khỏi can thiệp ngoài kế hoạch.'
  ],
  ['Token Claude đã dùng', tokens && tokensText(tokens.total), tokens && tokenParts(tokens)],
  [
    'Mức tự chủ',
    share(autonomy, ' task'),
    autonomy.missing > 0 && `${autonomy.missing} task không ghi số lần can thiệp ngoài kế hoạch nên không được tính`
  ]
]

export function performanceSummary({ ready, error, completed, tokens }) {
  // The section starts closed, so its heading has to tell about a failure.
  if (!ready) return error ? 'không đọc được' : ''
  const tasks = completed > 0 ? `${completed} task` : completed === 0 && 'chưa có task'
  return [tasks, tokens && `${tokensText(tokens.total)} token`].filter(Boolean).join(' · ')
}

export function performanceHtml(performance) {
  const { ready, error, open } = performance
  const failure = error ? `<p class="error">Không đọc được: ${escapeHtml(error)}</p>` : ''
  if (!ready) return failure || '<p class="note">Đang đọc sổ nghiệm thu…</p>'
  const left = open > 0 ? `<p class="footnote">${open} task đang làm chưa được tính.</p>` : ''
  return (
    failure +
    `<ul>${statsOf(performance).map(statHtml).join('')}</ul>` +
    '<p class="footnote">Task = kế hoạch có nghiệm thu verify-gate trong sổ gate-outcomes.</p>' +
    left
  )
}
