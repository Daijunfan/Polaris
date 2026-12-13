import React, { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { isImeComposing } from '../utils/keyboard.js'

const dialogStack = []
let savedRootInert = false
let savedBodyOverflow = ''

export default function Dialog({ title, leading = null, headerActions = null, children, onClose, className = '' }) {
  const backdrop = useRef(), panel = useRef(), close = useRef(onClose), heading = useId()
  close.current = onClose
  useEffect(() => {
    const previous = document.activeElement
    const root = document.getElementById('root')
    const entry = { backdrop, panel, previous }
    if (dialogStack.length === 0) {
      savedRootInert = Boolean(root?.inert)
      savedBodyOverflow = document.body.style.overflow
      if (root) root.inert = true
      document.body.style.overflow = 'hidden'
    } else {
      const covered = dialogStack.at(-1)
      if (covered?.backdrop.current) covered.backdrop.current.inert = true
    }
    dialogStack.push(entry)
    panel.current?.focus({ preventScroll: true })
    function key(event) {
      if (isImeComposing(event)) return
      if (dialogStack.at(-1) !== entry) return
      if (event.key === 'Escape') { event.preventDefault(); close.current() }
      if (event.key === 'Tab') {
        const nodes = [...panel.current.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"],a[href]')].filter(n => n.getClientRects().length)
        const first = nodes[0], last = nodes.at(-1)
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus() }
        if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first?.focus() }
      }
    }
    function closeAll() {
      close.current()
    }
    document.addEventListener('keydown', key)
    window.addEventListener('polaris:close-all-dialogs', closeAll)
    return () => {
      const idx = dialogStack.lastIndexOf(entry)
      if (idx >= 0) dialogStack.splice(idx, 1)
      document.removeEventListener('keydown', key)
      window.removeEventListener('polaris:close-all-dialogs', closeAll)
      if (dialogStack.length > 0) {
        const top = dialogStack.at(-1)
        if (top?.backdrop.current) top.backdrop.current.inert = false
        if (previous?.isConnected && top?.panel.current?.contains(previous)) {
          previous.focus({ preventScroll: true })
        } else {
          top?.panel.current?.focus({ preventScroll: true })
        }
      } else {
        document.body.style.overflow = savedBodyOverflow
        if (root) root.inert = savedRootInert
        if (previous?.isConnected) previous.focus({ preventScroll: true })
      }
    }
  }, [])
  return createPortal(
    <div ref={backdrop} className={`modal-backdrop ${className}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal-panel" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={heading}>
        <div className="modal-header">
          <div className="modal-header-main">{leading}<h2 id={heading}>{title}</h2></div>
          <div className="modal-header-actions">{headerActions}<button className="icon-button" aria-label="关闭面板" onClick={onClose}><X size={18}/></button></div>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  )
}
