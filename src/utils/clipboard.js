export async function copyTextToClipboard(text) {
  const value = String(text ?? '')
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      // Fall through to execCommand fallback when clipboard permission is unavailable.
    }
  }
  if (typeof document === 'undefined' || !document.body) return false
  const area = document.createElement('textarea')
  area.value = value
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '-9999px'
  area.style.left = '-9999px'
  area.style.opacity = '0'
  document.body.appendChild(area)
  const selection = document.getSelection?.()
  const savedRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  const active = document.activeElement
  try {
    area.focus({ preventScroll: true })
    area.select()
    area.setSelectionRange(0, value.length)
    return Boolean(document.execCommand?.('copy'))
  } catch {
    return false
  } finally {
    area.remove()
    if (savedRange && selection) {
      selection.removeAllRanges()
      selection.addRange(savedRange)
    }
    if (active && typeof active.focus === 'function' && active.isConnected) {
      active.focus({ preventScroll: true })
    }
  }
}
