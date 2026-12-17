export function isImeComposing(event) {
  return Boolean(
    event?.isComposing ||
    event?.nativeEvent?.isComposing ||
    event?.keyCode === 229 ||
    event?.nativeEvent?.keyCode === 229,
  )
}

export function isElectronDesktop() {
  return Boolean(typeof window !== 'undefined' && window.polarisDesktop?.isElectron)
}

export function isMacPlatform() {
  return Boolean(typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent))
}
