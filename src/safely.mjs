// One section that meets data it does not know must not take the others down with it.
// → what `view` returns, or `empty` with the error.
export function safely(view, empty) {
  try {
    return view()
  } catch (error) {
    return { ...empty, ready: false, error: error.message }
  }
}
