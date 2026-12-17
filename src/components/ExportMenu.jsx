import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { AlignLeft, Check, ChevronDown, Download, FileCode2, FileSpreadsheet, FileText, Globe, LoaderCircle, Sparkles } from 'lucide-react'
import { exportFile } from '../api.js'
import { isElectronDesktop, isImeComposing } from '../utils/keyboard.js'

const FORMAT_OPTIONS = [
  { id: 'xlsx', label: 'Excel 表格', ext: '.xlsx', desc: '多表头，可直接筛选', Icon: FileSpreadsheet },
  { id: 'pdf', label: 'PDF 报告', ext: '.pdf', desc: '适合打印与分享', Icon: FileText },
  { id: 'docx', label: 'Word 文档', ext: '.docx', desc: '支持二次编辑批注', Icon: FileText },
  { id: 'html', label: 'HTML 网页报告', ext: '.html', desc: '浏览器直接打开', Icon: Globe },
  { id: 'md', label: 'Markdown 文档', ext: '.md', desc: '结构化纯文本', Icon: FileCode2 },
  { id: 'txt', label: 'TXT 纯文本', ext: '.txt', desc: '通用纯文本', Icon: AlignLeft },
]

const PRESET_OPTIONS = [
  { id: 'five_star', label: '5 星高口碑导师', tag: '5分评价' },
  { id: 'zero_risk', label: '零负面评价导师', tag: '无风险标签' },
  { id: 'internship_no_clock', label: '可实习不打卡导师', tag: '就业友好' },
  { id: 'doctoral', label: '可指导博士导师', tag: '读博/直博' },
  { id: 'library', label: '我的候选库', tag: '含备注进度' },
  { id: 'all', label: '全部收录导师汇总', tag: '全量档案' },
]

export default function ExportMenu({
  label = '导出',
  ariaLabel,
  title,
  variant = 'compact',
  align = 'right',
  disabled = false,
  getPayload,
  onCustomFormat,
  formats = ['xlsx', 'pdf', 'docx', 'md', 'txt'],
  showPresets = false,
  presetsOnly = false,
  className = '',
  onSuccess,
  onError,
}) {
  const [open, setOpen] = useState(false)
  const [presetFmt, setPresetFmt] = useState('xlsx')
  const [busyKey, setBusyKey] = useState('')
  const [doneKey, setDoneKey] = useState('')
  const [localError, setLocalError] = useState('')
  const [coords, setCoords] = useState({ alignRight: align === 'right', openUp: false, scrollable: false, style: null })
  const wrapRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const timerRef = useRef(null)
  const menuId = useId()

  useEffect(() => () => clearTimeout(timerRef.current), [])

  useEffect(() => {
    if (!open) return
    function handleOutside(event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false)
      }
    }
    function handleKey(event) {
      if (isImeComposing(event)) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    document.addEventListener('keydown', handleKey, true)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      document.removeEventListener('keydown', handleKey, true)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !menuRef.current) return
    const findFixedContainingBlock = node => {
      let cur = node?.parentElement
      while (cur && cur !== document.documentElement) {
        const cs = getComputedStyle(cur)
        if (
          (cs.transform && cs.transform !== 'none') ||
          (cs.backdropFilter && cs.backdropFilter !== 'none') ||
          (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none') ||
          (cs.filter && cs.filter !== 'none') ||
          (cs.perspective && cs.perspective !== 'none') ||
          /paint|layout|strict|content/.test(cs.contain || '')
        ) {
          return cur
        }
        cur = cur.parentElement
      }
      return null
    }
    const reposition = () => {
      if (!triggerRef.current || !menuRef.current) return
      const rect = triggerRef.current.getBoundingClientRect()
      const cb = findFixedContainingBlock(menuRef.current)
      const cbRect = cb ? cb.getBoundingClientRect() : null
      const vw = window.innerWidth
      const vh = window.innerHeight
      const pad = 12
      const menuWidth = Math.min(menuRef.current.offsetWidth || 308, vw - pad * 2)
      const rawScrollHeight = menuRef.current.scrollHeight || 360
      const naturalHeight = Math.min(rawScrollHeight, 640)
      const desiredLeft = align === 'right' ? rect.right - menuWidth : rect.left
      const minLeft = cbRect ? Math.max(pad, cbRect.left + 6) : pad
      const vpLeft = Math.max(minLeft, Math.min(desiredLeft, vw - menuWidth - pad))
      const spaceBelow = Math.max(0, vh - rect.bottom - pad)
      const spaceAbove = Math.max(0, rect.top - pad)
      const openUp = spaceBelow < Math.min(naturalHeight + 8, 360) && spaceAbove > spaceBelow
      const available = openUp ? spaceAbove : spaceBelow
      const maxHeight = Math.min(640, Math.max(120, Math.floor(available - 8)), Math.max(120, vh - pad * 2))
      const scrollable = rawScrollHeight > maxHeight + 2
      const effectiveH = Math.min(naturalHeight, maxHeight)
      const desiredTop = openUp ? rect.top - 6 - effectiveH : rect.bottom + 6
      const vpTop = Math.max(pad, Math.min(desiredTop, vh - effectiveH - pad))
      const leftPx = Math.round(vpLeft - (cbRect ? cbRect.left : 0))
      const topPx = Math.round(vpTop - (cbRect ? cbRect.top : 0))
      const style = {
        position: 'fixed',
        left: `${leftPx}px`,
        right: 'auto',
        top: `${topPx}px`,
        bottom: 'auto',
        maxHeight: `${maxHeight}px`,
        width: `${Math.round(menuWidth)}px`,
      }
      setCoords(prev => {
        if (prev.openUp === openUp && prev.scrollable === scrollable && prev.style?.left === style.left && prev.style?.top === style.top && prev.style?.maxHeight === style.maxHeight && prev.style?.width === style.width) {
          return prev
        }
        return { alignRight: align === 'right', openUp, scrollable, style }
      })
    }
    reposition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, align])

  async function runExport(key, payload, customFormatId = null) {
    if (busyKey) return
    setBusyKey(key)
    setLocalError('')
    try {
      const customRes = customFormatId && onCustomFormat ? await onCustomFormat(customFormatId) : null
      const result = customRes || await exportFile(payload)
      setOpen(false)
      if (!isElectronDesktop()) {
        setDoneKey(key)
        clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => setDoneKey(''), 1800)
        if (!customRes) onSuccess?.(result)
      }
    } catch (err) {
      const msg = err?.message || '导出失败，请重试'
      setLocalError(msg)
      onError?.(err instanceof Error ? err : new Error(msg))
    } finally {
      setBusyKey('')
    }
  }

  const visibleFormats = FORMAT_OPTIONS.filter(f => formats.includes(f.id))
  const isBusy = Boolean(busyKey)
  const triggerClass = [
    'export-menu-trigger',
    `is-${variant}`,
    open ? 'is-open' : '',
    doneKey ? 'is-done' : '',
    className,
  ].filter(Boolean).join(' ')

  return (
    <div className="export-menu-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClass}
        aria-label={ariaLabel || label}
        title={title || ariaLabel || label}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled || isBusy}
        onClick={() => { setLocalError(''); setOpen(v => !v) }}
      >
        {isBusy ? <LoaderCircle size={variant === 'icon' ? 15 : 13} className="spin" aria-hidden="true" /> : doneKey ? <Check size={variant === 'icon' ? 15 : 13} aria-hidden="true" /> : <Download size={variant === 'icon' ? 15 : 13} aria-hidden="true" />}
        {variant !== 'icon' && <span>{isBusy ? '生成中…' : label}</span>}
        {variant !== 'icon' && <ChevronDown size={12} className="export-caret" aria-hidden="true" />}
      </button>

      {open && (
        <div
          id={menuId}
          ref={menuRef}
          role="region"
          aria-label={ariaLabel || '选择导出格式'}
          className={`export-menu-popover${coords.alignRight ? ' align-right' : ' align-left'}${coords.openUp ? ' open-up' : ''}${coords.scrollable ? ' is-scrollable' : ''}`}
          style={coords.style || undefined}
        >
          {!presetsOnly && getPayload && (
            <div className="export-menu-group">
              <div className="export-menu-title">导出当前内容为</div>
              {visibleFormats.map(({ id, label: fmtLabel, ext, desc, Icon }) => {
                const key = `main:${id}`
                const itemBusy = busyKey === key
                return (
                  <button
                    key={id}
                    type="button"
                    className="export-menu-item"
                    disabled={isBusy}
                    onClick={() => runExport(key, { ...getPayload(id), format: id }, id)}
                  >
                    <span className="export-item-icon"><Icon size={15} aria-hidden="true" /></span>
                    <span className="export-item-copy">
                      <strong>{fmtLabel} <small>{ext}</small></strong>
                      <span>{itemBusy ? '正在生成文件…' : desc}</span>
                    </span>
                    {itemBusy && <LoaderCircle size={13} className="spin" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          )}

          {(showPresets || presetsOnly) && (
            <div className="export-menu-group export-presets-group">
              <div className="export-preset-head">
                <div className="export-menu-title"><Sparkles size={12} aria-hidden="true" />快捷专题导出</div>
                <div className="export-fmt-tabs" role="radiogroup" aria-label="选择专题导出格式">
                  {[
                    ['xlsx', 'Excel'],
                    ['pdf', 'PDF'],
                    ['docx', 'Word'],
                    ['md', 'MD'],
                    ['txt', 'TXT'],
                  ].map(([fmt, lbl]) => (
                    <button
                      key={fmt}
                      type="button"
                      role="radio"
                      aria-checked={presetFmt === fmt}
                      className={`export-fmt-tab${presetFmt === fmt ? ' is-selected' : ''}`}
                      onClick={() => setPresetFmt(fmt)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="export-preset-list">
                {PRESET_OPTIONS.map(preset => {
                  const key = `preset:${preset.id}:${presetFmt}`
                  const itemBusy = busyKey === key
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className="export-preset-action"
                      aria-label={`导出${preset.label} ${presetFmt.toUpperCase()}`}
                      disabled={isBusy}
                      onClick={() => runExport(key, { kind: 'preset', preset: preset.id, format: presetFmt })}
                    >
                      <span className="export-preset-meta">
                        <strong>{preset.label}</strong>
                        <small>{preset.tag}</small>
                      </span>
                      <span className="export-preset-badge">
                        {itemBusy ? <LoaderCircle size={12} className="spin" aria-hidden="true" /> : <Download size={12} aria-hidden="true" />}
                        <span>.{presetFmt}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {localError && <p className="export-menu-error" role="alert">{localError}</p>}
        </div>
      )}
    </div>
  )
}
