import {APP_NAME} from '../../lib/brand.js'
import React, { forwardRef, memo, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, Bookmark, Brain, Building2, ChevronRight, Coins, Compass, CornerDownLeft, Database, GraduationCap, Keyboard, ListOrdered, LoaderCircle, Mail, MessageSquare, Moon, Pencil, Pin, Plus, Scale, Search, Settings2, ShieldAlert, SlidersHorizontal, Sparkles, Square, Sun, Trash2, X, Zap } from 'lucide-react'
import { compactNumber, effortLabel } from '../presentation.js'
import { tokenNumber } from '../api.js'
import { useTheme } from '../theme-hook.jsx'
import { usePolaris } from '../insights.jsx'
import { hasProfile } from '../../lib/profile.js'
import { AgentMark } from './Polaris.jsx'
import SidebarPane from './SidebarPane.jsx'
import {ProfileBar} from './ProfileBar.jsx'
import { isImeComposing } from '../utils/keyboard.js'
import { QUICK_COLLEGES, SLASH_COMMANDS, WELCOME_CATEGORIES, compactCount, groupChatsByTime } from '../utils/composer-tools.js'

const STARTER_PROMPTS = [
  '网安学院不打卡能实习的导师有哪些？',
  '计算机学院大模型方向口碑好的导师推荐',
  '帮我对比几位就业友好且补助高的导师',
  '怎么写一封高回复率的考研套磁邮件？',
]

const CATEGORY_ICONS = {
  recommend: Sparkles,
  avoid: ShieldAlert,
  compare: Scale,
  email: Mail,
  students: GraduationCap,
}

export const Sidebar = memo(function Sidebar({ chats, chatId, page, mentorCount = 0, savedCount = 0, usage, configured, hasUpdate = false, updateVersion = '', open, collapsed, isMac = false, onCollapse, onClose, onNew, onSelect, onSearch, onRemove, onRename, onTogglePin, onOpenMentors, onOpenLibrary, onOpenSources, onTrash, onSettings, onUsage, onShortcuts }) {
  const { resolved, toggleQuickTheme } = useTheme()
  const [search,setSearch] = useState('')
  const [found,setFound] = useState({query:'',items:[]}),[searchError,setSearchError] = useState('')
  useEffect(()=>{
    if(!search.trim())return
    let current=true
    setSearchError('')
    const timer=setTimeout(()=>onSearch(search).then(items=>{if(current)setFound({query:search,items})}).catch(e=>{if(current)setSearchError(e.message)}),180)
    return()=>{current=false;clearTimeout(timer)}
  },[search,onSearch])
  const start=()=>{setSearch('');onNew()}
  const searching=Boolean(search.trim()),waiting=searching&&found.query!==search
  const shown = searching ? found.query===search?found.items:[] : chats
  const groups = useMemo(() => groupChatsByTime(shown), [shown])
  return <SidebarPane collapsed={collapsed} open={open} onCollapse={onCollapse}><aside className="sidebar">
    <div className="sidebar-heading"><button className="brand" onClick={start} aria-label={`${APP_NAME}首页`}><AgentMark/><strong>{APP_NAME}</strong></button><button className="icon-button sidebar-mobile-close" aria-label="关闭对话列表" onClick={onClose}><X size={18}/></button></div>
    <button className="new-chat" onClick={start}><Plus size={15}/><span>开启新对话</span><kbd aria-hidden="true">{isMac ? '⌘N' : 'Ctrl N'}</kbd></button>
    <div className="sidebar-quick-links" role="navigation" aria-label="快捷入口">
      {onOpenMentors && <button type="button" className={`sidebar-nav-link${page==='mentors'?' is-active':''}`} onClick={onOpenMentors}><Compass size={14} aria-hidden="true"/><span>导师档案库</span>{mentorCount > 0 && <small title="四院收录导师总数（含官网档案与评价库）">{mentorCount}</small>}</button>}
      {onOpenLibrary && <button type="button" className={`sidebar-nav-link${page==='library'?' is-active':''}`} onClick={onOpenLibrary}><Bookmark size={14} aria-hidden="true"/><span>我的候选库</span>{savedCount > 0 && <small className="is-accent">{savedCount}</small>}</button>}
      {onOpenSources && <button type="button" className="sidebar-nav-link" onClick={onOpenSources}><Database size={14} aria-hidden="true"/><span>评价与数据源</span></button>}
    </div>
    <div className="history-search"><Search size={14} aria-hidden="true"/><input type="search" aria-label="搜索对话" placeholder="搜索历史对话" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" className="icon-button history-search-clear" aria-label="清空搜索" title="清空搜索" onClick={()=>setSearch('')}><X size={13}/></button>}</div>
    <nav className="chat-history" aria-label="历史对话">
      {!shown.length && (
        <div className="history-empty-card">
          <MessageSquare size={16} aria-hidden="true"/>
          <p className="history-empty">{searchError?'搜索暂不可用':waiting?'搜索中…':searching?'没有匹配对话':'暂无历史对话'}</p>
          {!searching && !searchError && !waiting && <small>提问后自动保存在此</small>}
        </div>
      )}
      {groups.map(group => (
        <div className="history-group" key={group.id}>
          <div className="history-heading">{group.label}</div>
          {group.items.map(c => <div className={`history-item ${chatId === c.id ? 'active' : ''}${c.pinned ? ' is-pinned' : ''}`} key={c.id}><button onClick={() => onSelect(c.id)} onDoubleClick={() => onRename(c)} title={`${c.title}（双击重命名）`}>{c.pinned ? <Pin size={13} className="history-pin-icon" aria-hidden="true"/> : <MessageSquare size={14}/>}<span>{c.title}</span>{c.running && <i className="history-running"/>}</button><div className="history-actions">{onTogglePin && <button className={c.pinned ? 'is-pinned' : ''} aria-label={`${c.pinned ? '取消置顶' : '置顶对话'} ${c.title}`} title={c.pinned ? '取消置顶' : '置顶对话'} onClick={() => onTogglePin(c.id, !c.pinned)}><Pin size={13}/></button>}<button aria-label={`重命名对话 ${c.title}`} title="重命名" onClick={()=>onRename(c)}><Pencil size={13}/></button><button disabled={c.running} aria-label={`移到回收站 ${c.title}`} title={c.running ? '正在生成，请先停止' : '移到回收站'} onClick={() => onRemove(c.id)}><Trash2 size={13}/></button></div></div>)}
        </div>
      ))}
    </nav>
    <div className="sidebar-bottom">
      <button className="usage-summary" onClick={onUsage} aria-label="Token 用量"><Coins size={16}/><span>Token 用量</span><strong>{compactCount(usage?.totalTokens || 0)}</strong></button>
      <div className="sidebar-settings-row"><button className={`sidebar-setting${hasUpdate ? ' has-update' : ''}`} onClick={onSettings} disabled={!configured} title={hasUpdate ? `发现新版本 v${updateVersion}，点击前往一键更新` : '设置'}><Settings2 size={16}/><span>设置</span>{hasUpdate && <span className="sidebar-update-badge" aria-label={`有新版本 v${updateVersion}`}><i className="sidebar-update-dot" aria-hidden="true"/>新版</span>}</button><button className="icon-button" aria-label={resolved === 'dark' ? '切换为浅色模式' : '切换为深色模式'} aria-pressed={resolved === 'dark'} title={resolved === 'dark' ? '切换为浅色模式' : '切换为深色模式'} onClick={toggleQuickTheme}>{resolved === 'dark' ? <Sun size={16}/> : <Moon size={16}/>}</button>{onShortcuts&&<button className="icon-button sidebar-shortcuts-btn" aria-label="快捷键" title={`快捷键（${isMac?'⌘/':'Ctrl+/'} 或 ?）`} onClick={onShortcuts}><Keyboard size={16}/></button>}<button className="icon-button" aria-label="回收站" title="回收站" onClick={onTrash}><Trash2 size={16}/></button></div>
    </div>
  </aside></SidebarPane>
})

export function Welcome({ data, failed = false, vaultLocked = false, configured, onOpenSettings, onQuickAsk, children }) {
  const [activeCategory, setActiveCategory] = useState(null)
  const counts=data?.metadata?.counts
  const effectiveLocked=vaultLocked||(data!=null&&(counts?.mentors??0)===0&&!(data.sources?.length))
  const currentCat = WELCOME_CATEGORIES.find(c => c.id === activeCategory) || null
  return <>
    <div className="start-heading">
      <div className="start-brand-row">
        <AgentMark/>
        <h2>{APP_NAME}</h2>
      </div>
      {data&&<div className="start-dataset">{effectiveLocked ? <span>数据库已加密锁定 · 0 位评价导师</span> : <><span>北京邮电大学 {counts.mentors} 位评价导师</span><span>{counts.reviews} 条评价</span>{counts.web_profiles>0&&<span>{counts.web_profiles} 份官网档案</span>}</>}</div>}
    </div>
    {children}
    {onQuickAsk && !effectiveLocked && (
      <div className="welcome-discover">
        <div className="capability-pills" role="group" aria-label="快捷场景">
          {WELCOME_CATEGORIES.map(cat => {
            const Icon = CATEGORY_ICONS[cat.id] || Sparkles
            const isOpen = activeCategory === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={isOpen}
                className={`capability-pill tone-${cat.tone}${isOpen ? ' is-active' : ''}`}
                onClick={() => setActiveCategory(cur => cur === cat.id ? null : cat.id)}
              >
                <Icon size={14} aria-hidden="true"/>
                <span>{cat.label}</span>
              </button>
            )
          })}
        </div>
        {currentCat ? (
          <div className="capability-tray" role="region" aria-label={`${currentCat.label}快捷提问`}>
            {currentCat.prompts.map(prompt => (
              <button key={prompt} type="button" className="capability-tray-item" onClick={() => onQuickAsk(prompt)}>
                <span>{prompt}</span>
                <ArrowUpRight size={14} aria-hidden="true"/>
              </button>
            ))}
          </div>
        ) : (
          <div className="starter-prompts" role="group" aria-label="快捷开场问题">
            {STARTER_PROMPTS.map(prompt => (
              <button key={prompt} type="button" className="starter-prompt-chip" onClick={() => onQuickAsk(prompt)}>
                <span>{prompt}</span>
                <ArrowUpRight size={13} className="starter-arrow" aria-hidden="true"/>
              </button>
            ))}
          </div>
        )}
      </div>
    )}
    {configured===false&&<div className="start-onboarding-chip" role="note" aria-label="模型未配置提示"><span>尚未配置大模型 API</span><button type="button" className="text-button" onClick={onOpenSettings}>立即填写 API Key →</button></div>}
    {!data&&<p className="start-status" role="status">{failed ? '资料未加载' : '加载中…'}</p>}
  </>
}

export const Composer = memo(forwardRef(function Composer({ chat, config, colleges=[], loading, busy, stopping, text, onText, onSend, onSteer, onStop, onLatest, showLatest, onExecution, onToggleReasoning, reasoningBusy = false, scopedCollege = '', onScopedCollege, queue=[], onRemoveQueued, onEditQueued, onSendQueuedNow, onClearQueue, isMac = false }, ref) {
  const { profile } = usePolaris()
  const [toolMenuOpen, setToolMenuOpen] = useState(false)
  const [collegeMenuOpen, setCollegeMenuOpen] = useState(false)
  const [slashIndex, setSlashIndex] = useState(0)
  const composerAreaRef = useRef(null)
  const slashListRef = useRef(null)
  const plusBtnRef = useRef(null)
  const collegeBtnRef = useRef(null)
  const continuing=Boolean(chat?.messages.length)
  const profileSet = hasProfile(profile)
  const useInlineProfile = !profileSet
  const tokens = chat?.context?.inputTokens || chat?.context?.estimatedTokens || 0
  const threshold = config?.compressionTriggerTokens || Math.floor((config?.contextWindow || 32768) * .8)
  const canSubmit = Boolean(text.trim()) && text.trim() !== '/' && Boolean(config) && !loading
  const steerKey = isMac ? '⌘ + Enter' : 'Ctrl + Enter'
  const reasoningOn = Boolean(config?.reasoningEffort && config.reasoningEffort !== 'off')
  const canToggleReasoning = Boolean(config?.configured && (config.reasoningOptions?.length || 0) > 1 && onToggleReasoning)

  const slashQuery = !busy && text.startsWith('/') && !text.includes('\n') ? text.slice(1).trim().toLowerCase() : null
  const slashMatches = useMemo(() => {
    if (slashQuery === null && !toolMenuOpen) return []
    const q = slashQuery || ''
    return SLASH_COMMANDS.filter(item => !q || item.cmd.toLowerCase().includes(q) || item.label.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q))
  }, [slashQuery, toolMenuOpen])
  const showCommandMenu = slashQuery !== null || toolMenuOpen

  useEffect(() => { setSlashIndex(0) }, [slashQuery, toolMenuOpen])
  useEffect(() => {
    if (!showCommandMenu || !slashListRef.current) return
    const activeEl = slashListRef.current.querySelector('.slash-item.is-active')
    activeEl?.scrollIntoView?.({ block: 'nearest' })
  }, [slashIndex, showCommandMenu])
  useEffect(() => {
    if (!toolMenuOpen && !collegeMenuOpen) return
    const onPointerDown = e => {
      if (composerAreaRef.current && !composerAreaRef.current.contains(e.target)) {
        setToolMenuOpen(false)
        setCollegeMenuOpen(false)
      }
    }
    const onKeyDown = e => {
      if (e.key === 'Escape' && !isImeComposing(e)) {
        e.preventDefault()
        e.stopPropagation()
        if (collegeMenuOpen) {
          setCollegeMenuOpen(false)
          collegeBtnRef.current?.focus({ preventScroll: true })
        } else if (toolMenuOpen) {
          setToolMenuOpen(false)
          plusBtnRef.current?.focus({ preventScroll: true })
        }
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [toolMenuOpen, collegeMenuOpen])

  function applyCommand(item) {
    setToolMenuOpen(false)
    if (item.autoSend && !busy) {
      onText('')
      onSend(item.template)
      return
    }
    onText(item.template)
    requestAnimationFrame(() => {
      if (ref && typeof ref !== 'function' && ref.current) {
        ref.current.focus()
        const pos = item.template.indexOf(' 分') > 0 ? item.template.indexOf(' 分') : item.template.length
        ref.current.setSelectionRange?.(pos, pos)
      }
    })
  }

  const activeCollegeMeta = QUICK_COLLEGES.find(c => c.value === scopedCollege) || QUICK_COLLEGES[0]

  return <div className={`composer-area${continuing ? '' : ' is-welcome-composer'}`} ref={composerAreaRef}>
    {showLatest && (
      <button type="button" className="composer-latest floating-latest" onClick={onLatest} aria-label="回到最新消息">
        <ArrowDown size={14} aria-hidden="true"/><span>最新消息</span>
      </button>
    )}
    {!useInlineProfile && <ProfileBar colleges={colleges} compact={continuing}/>}
    {showCommandMenu && (
      <div className="composer-popover slash-popover">
        <div className="composer-popover-head">快捷指令 · 输入 / 随时唤起</div>
        {slashMatches.length > 0 ? (
          <div className="slash-list" ref={slashListRef} role="listbox" aria-label="快捷指令">
            {slashMatches.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === slashIndex}
                className={`slash-item${idx === slashIndex ? ' is-active' : ''}`}
                onMouseEnter={() => setSlashIndex(idx)}
                onClick={() => applyCommand(item)}
              >
                <span className="slash-cmd">{item.cmd}</span>
                <span className="slash-meta"><b>{item.label}</b><small>{item.desc}</small></span>
              </button>
            ))}
          </div>
        ) : (
          <div className="slash-empty" role="status">未匹配到快捷指令，可继续输入完整问题或按 Esc 关闭</div>
        )}
        <div className="slash-footer" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> 切换</span>
          <span><kbd>Enter</kbd> 填入</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </div>
      </div>
    )}
    {collegeMenuOpen && (
      <div className="composer-popover college-popover">
        <div className="composer-popover-head">限定提问学院范围</div>
        <div className="college-popover-grid" role="radiogroup" aria-label="选择限定学院">
          {QUICK_COLLEGES.map(item => (
            <button
              key={item.value || 'all'}
              type="button"
              role="radio"
              aria-checked={scopedCollege === item.value}
              className={`college-opt${scopedCollege === item.value ? ' is-selected' : ''}`}
              onClick={() => { onScopedCollege?.(item.value); setCollegeMenuOpen(false) }}
            >
              {item.short}
            </button>
          ))}
        </div>
      </div>
    )}
    {queue.length > 0 && (
      <section className="composer-queue" aria-label="待发送消息队列">
        <header className="composer-queue-head">
          <span className="composer-queue-title">
            <ListOrdered size={13} aria-hidden="true" />
            <span>待发送队列（{queue.length}）</span>
            <small>{busy ? '本轮结束后发送，或点「实时引导」' : '已暂停'}</small>
          </span>
          {queue.length > 1 && onClearQueue && (
            <button type="button" className="composer-queue-clear" onClick={onClearQueue}>清空队列</button>
          )}
        </header>
        <ol className="composer-queue-list">
          {queue.map((item, idx) => (
            <li key={item.id} className="composer-queue-item">
              <span className="composer-queue-index" aria-hidden="true">{idx + 1}</span>
              <span className="composer-queue-text" title={item.text}>{item.text}</span>
              <div className="composer-queue-ops">
                <button type="button" className="composer-queue-btn is-send" onClick={() => onSendQueuedNow?.(item.id)} title={busy ? '实时引导当前回答' : '立即发送'} aria-label={busy ? `实时引导：${item.text.slice(0, 20)}` : `立即发送：${item.text.slice(0, 20)}`}>
                  {busy ? <Zap size={12} aria-hidden="true" /> : <CornerDownLeft size={12} aria-hidden="true" />}
                  <span>{busy ? '实时引导' : '发送'}</span>
                </button>
                <button type="button" className="composer-queue-btn" onClick={() => onEditQueued?.(item.id)} title="放回输入框编辑" aria-label={`编辑排队消息：${item.text.slice(0, 20)}`}>
                  <Pencil size={12} aria-hidden="true" />
                </button>
                <button type="button" className="composer-queue-btn is-remove" onClick={() => onRemoveQueued?.(item.id)} title="移出队列" aria-label={`移出队列：${item.text.slice(0, 20)}`}>
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ol>
      </section>
    )}
    <form className={`composer ${busy ? 'generating' : ''}`} onSubmit={e => { e.preventDefault(); onSend() }}>
      <textarea ref={ref} aria-label={`向${APP_NAME}提问`} aria-busy={loading} placeholder={loading?'加载中…':busy?'输入新问题或实时引导指令…':continuing?'继续提问，或输入 / 唤起快捷指令…':'向北极星提问，或输入 / 使用快捷指令…'} rows={continuing?1:2} value={text} maxLength={20000} disabled={!config||loading} onChange={e => onText(e.target.value)} onKeyDown={e => {
        if (showCommandMenu && !isImeComposing(e)) {
          if (e.key === 'ArrowDown' && slashMatches.length) { e.preventDefault(); setSlashIndex(i => (i + 1) % slashMatches.length); return }
          if (e.key === 'ArrowUp' && slashMatches.length) { e.preventDefault(); setSlashIndex(i => (i - 1 + slashMatches.length) % slashMatches.length); return }
          if (e.key === 'Enter' && !e.shiftKey && slashMatches.length) { e.preventDefault(); applyCommand(slashMatches[slashIndex] || slashMatches[0]); return }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setToolMenuOpen(false); if (slashQuery !== null) onText(''); return }
        }
        if (e.key === 'Enter' && !e.shiftKey && !isImeComposing(e)) {
          e.preventDefault()
          if (busy && (e.metaKey || e.ctrlKey) && onSteer) onSteer()
          else onSend()
        } else if (e.key === 'ArrowUp' && !text && !busy && !e.metaKey && !e.ctrlKey && !e.altKey && !isImeComposing(e)) {
          const lastUser = chat?.messages?.findLast?.(m => m.role === 'user')?.content
          if (lastUser) {
            e.preventDefault()
            onText(lastUser)
          }
        }
      }}/>
      <div className="composer-bottom">
        <div className="composer-left-tools">
          {busy ? (
            text.trim() ? <span className="composer-hint" role="status"><kbd>Enter</kbd> 加入队列 · <kbd>{steerKey}</kbd> 实时引导</span>
            : queue.length > 0 ? <span className="composer-hint" role="status">已排队 {queue.length} 条，本轮结束后自动发送</span>
            : <span className="composer-hint" role="status">可按 <kbd>Enter</kbd> 排队，或 <kbd>{steerKey}</kbd> 实时引导</span>
          ) : (
            <>
              <button
                ref={plusBtnRef}
                type="button"
                className={`composer-tool-btn is-icon${toolMenuOpen ? ' is-active' : ''}`}
                aria-label="快捷指令菜单"
                aria-expanded={toolMenuOpen}
                title="快捷指令（或输入 /）"
                onClick={() => { setCollegeMenuOpen(false); setToolMenuOpen(v => !v) }}
              >
                <Plus size={15} aria-hidden="true"/>
              </button>
              {canToggleReasoning && (
                <button
                  type="button"
                  className={`composer-tool-btn${reasoningOn ? ' is-active' : ''}`}
                  aria-pressed={reasoningOn}
                  disabled={reasoningBusy}
                  title={reasoningOn ? '已开启深度思考（点击关闭）' : '点击一键开启深度思考'}
                  onClick={onToggleReasoning}
                >
                  <Brain size={13} aria-hidden="true"/>
                  <span>深度思考</span>
                </button>
              )}
              {onScopedCollege && (
                <div className={`composer-tool-split${scopedCollege ? ' is-active' : ''}`}>
                  <button
                    ref={collegeBtnRef}
                    type="button"
                    className={`composer-tool-btn${scopedCollege ? ' is-active' : ''}`}
                    aria-expanded={collegeMenuOpen}
                    title={scopedCollege ? `已限定学院：${scopedCollege}` : '限定提问学院范围'}
                    onClick={() => { setToolMenuOpen(false); setCollegeMenuOpen(v => !v) }}
                  >
                    <Building2 size={13} aria-hidden="true"/>
                    <span>{activeCollegeMeta.short}</span>
                  </button>
                  {scopedCollege && (
                    <button
                      type="button"
                      className="composer-tool-clear"
                      aria-label="清除学院限定"
                      title="清除学院限定"
                      onClick={() => { setCollegeMenuOpen(false); onScopedCollege('') }}
                    >
                      <X size={11} aria-hidden="true"/>
                    </button>
                  )}
                </div>
              )}
              {useInlineProfile && <ProfileBar colleges={colleges} inline/>}
            </>
          )}
        </div>
        <div className="composer-actions">
          {config?.configured && continuing && <button type="button" className="context-button" aria-label="上下文与压缩设置" onClick={onExecution} title={`推理 · ${effortLabel(config.reasoningEffort || 'off')} · 输入 ${tokenNumber(tokens)} Token · 压缩阈值 ${tokenNumber(threshold)} Token`}><SlidersHorizontal size={12}/><span><span className="context-reasoning-label">推理·{effortLabel(config.reasoningEffort || 'off')} · </span>上下文 {compactNumber(tokens)} / {compactNumber(config.contextWindow)}</span></button>}
          {busy ? <div className="composer-busy-btns">{canSubmit && onSteer && <button type="button" className="steer-button" onClick={onSteer} aria-label="实时引导当前回答" title={`实时引导（${steerKey}）`}><Zap size={13} aria-hidden="true"/><span>实时引导</span></button>}<button type="submit" className="send-button queue-send-button" disabled={!canSubmit} aria-label="加入发送队列" title="加入发送队列（Enter）"><ArrowUp size={17}/></button><button type="button" className="send-button stop-button" aria-label="停止生成" title="停止生成" disabled={stopping} onClick={onStop}>{stopping ? <LoaderCircle className="spin" size={17}/> : <Square size={12} fill="currentColor"/>}</button></div> : <button className="send-button" type="submit" disabled={!canSubmit} aria-label="发送问题" title="发送（Enter）"><ArrowUp size={18}/></button>}
        </div>
      </div>
    </form>
  </div>
}))
