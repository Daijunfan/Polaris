import { useEffect, useRef } from 'react'
import { isImeComposing } from '../utils/keyboard.js'

export function useGlobalShortcuts(handlers) {
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers

  useEffect(() => {
    function onKeyDown(e) {
      if (isImeComposing(e)) return
      const h = handlersRef.current
      const active = document.activeElement
      const isEditing = Boolean(
        active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)
      )
      const openDialog = document.querySelector('[aria-modal="true"]')

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (e.repeat) return
        e.preventDefault()
        h.onOpenQuickSearch()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n' && !e.shiftKey && !e.altKey) {
        if (e.repeat || openDialog) return
        e.preventDefault()
        h.onNewChat?.()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b' && !e.shiftKey && !e.altKey) {
        if (e.repeat || openDialog) return
        e.preventDefault()
        h.onToggleSidebar?.()
      } else if ((e.metaKey || e.ctrlKey) && e.key === ',' && !e.shiftKey && !e.altKey) {
        if (e.repeat) return
        e.preventDefault()
        h.onOpenSettings?.()
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        if (e.repeat) return
        if (openDialog && h.getModal() !== 'shortcuts') return
        e.preventDefault()
        h.onToggleShortcuts()
      } else if ((e.key === '?' || (e.key === '/' && e.shiftKey)) && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditing) {
        if (e.repeat) return
        if (openDialog && h.getModal() !== 'shortcuts') return
        e.preventDefault()
        h.onToggleShortcuts()
      } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditing && !openDialog) {
        e.preventDefault()
        h.onFocusSearchOrComposer()
      }

      if (e.key === 'Escape') {
        h.onEscape({ openDialog: Boolean(openDialog), isEditing })
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
