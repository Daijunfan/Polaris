import { APP_NAME } from '../lib/brand.js'
import { sanitizeFilename } from '../lib/formatting.js'
import React, { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, Check, ChevronDown, Database, FileText, LoaderCircle, Lock, Menu, MessageSquare, PanelLeftClose, PanelLeftOpen, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { api, downloadFile, editChatMessage, modelLabel, observeChat, streamChat } from './api.js'
import { Sidebar, Welcome, Composer } from './components/WorkspaceViews.jsx'
import { MessageListSkeleton, QuickSearchSkeleton, WorkbenchSkeleton } from './components/Skeleton.jsx'
import ExportMenu from './components/ExportMenu.jsx'
import { effortLabel, messageMarkdown, sourcesMarkdown } from './presentation.js'
import './styles.css'
import './components/content.css'
import './components/settings.css'
import './components/sidebar.css'
import './components/workbench.css'
import './components/export.css'
import {usePolaris} from './insights.jsx'
import './components/polaris.css'
import './components/pages.css'
import './components/mobile.css'
import './components/theme-dark.css'
import './components/design-system.css'
import {useWorkspace} from './workspace.jsx'
import {useToast} from './toast.jsx'
import { isElectronDesktop, isMacPlatform } from './utils/keyboard.js'
import { nextStreamPrefix } from './utils/stream-prefix.js'
import { QUICK_COLLEGES } from './utils/composer-tools.js'
import { useScrollFollow } from './hooks/useScrollFollow.js'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts.js'

function readPageFromHash() {
  if (typeof window === 'undefined') return 'agent'
  const h = window.location.hash
  if (h === '#/mentors') return 'mentors'
  if (h === '#/library') return 'library'
  return 'agent'
}

class ChunkErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null, retryKey: 0 }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error) {
    const msg = String(error?.message || error || '')
    if (/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|MIME type/i.test(msg)) {
      try {
        const last = Number(sessionStorage.getItem('polaris-chunk-reload') || 0)
        if (!last || Date.now() - last > 15000) {
          sessionStorage.setItem('polaris-chunk-reload', String(Date.now()))
          window.location.reload()
        }
      } catch {}
    }
  }
  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }
  render() {
    if (this.state.error) {
      const label = this.props.label || '页面模块'
      return (
        <div className={this.props.inline ? 'chunk-error-inline' : 'chunk-error-fallback'} role="alert">
          <p>{label}加载失败，请检查网络连接后重试。</p>
          <div className="chunk-error-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                this.props.onRetry?.()
                this.setState(prev => ({ error: null, retryKey: prev.retryKey + 1 }))
              }}
            >
              重新加载
            </button>
            {this.props.onClose && (
              <button type="button" className="secondary-button" onClick={this.props.onClose}>
                关闭
              </button>
            )}
          </div>
        </div>
      )
    }
    return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>
  }
}

function cachedChunk(loader){
  let mod=null,promise=null
  const load=()=>(promise??=loader().then(m=>(mod=m),err=>{promise=null;throw err}))
  const pick=(name='default')=>{
    let Lazy=null
    const getLazy=()=>(Lazy??=lazy(()=>load().then(m=>({default:m[name]}),err=>{Lazy=null;throw err})))
    return function SplitComponent(props){
      if(!Lazy&&mod){const Comp=mod[name];return <Comp {...props}/>}
      const Comp=getLazy()
      return <Comp {...props}/>
    }
  }
  return {load,pick}
}
const messageChunk=cachedChunk(()=>import('./components/Message.jsx'))
const dialogsChunk=cachedChunk(()=>import('./components/Dialogs.jsx'))
const quickSearchChunk=cachedChunk(()=>import('./components/QuickSearch.jsx'))
const insightChunk=cachedChunk(()=>import('./components/MentorInsight.jsx'))
const workbenchChunk=cachedChunk(()=>import('./components/Workbench.jsx'))
const loadMessage=messageChunk.load
const loadDialogs=dialogsChunk.load
const loadQuickSearch=quickSearchChunk.load
const loadInsight=insightChunk.load
const loadWorkbench=workbenchChunk.load
const Message=messageChunk.pick('default')
const QuickSearch=quickSearchChunk.pick('default')
const MentorDossier=insightChunk.pick('MentorDossier')
const Settings=dialogsChunk.pick('Settings')
const ShortcutHelp=dialogsChunk.pick('ShortcutHelp')
const Sources=dialogsChunk.pick('Sources')
const Trash=dialogsChunk.pick('Trash')
const Usage=dialogsChunk.pick('Usage')
const RenameConversation=dialogsChunk.pick('RenameConversation')
const VaultUnlockDialog=dialogsChunk.pick('VaultUnlockDialog')
const WorkspaceLayer=workbenchChunk.pick('default')

export default function App() {
  const workspace=useWorkspace(),polaris=usePolaris(),toast=useToast()
  const [page, setPage] = useState(readPageFromHash)
  const pageRef = useRef(page)
  pageRef.current = page
  const [visitedPages, setVisitedPages] = useState(() => new Set([readPageFromHash()]))
  const [mentorsFocus, setMentorsFocus] = useState(0)
  const navigate = useCallback((nextPage, { replace = false } = {}) => {
    const p = nextPage === 'mentors' || nextPage === 'library' ? nextPage : 'agent'
    setVisitedPages(prev => (prev.has(p) ? prev : new Set([...prev, p])))
    setPage(p)
    if (typeof window !== 'undefined') {
      const targetHash = p === 'agent' ? '' : `#/${p}`
      const currentHash = window.location.hash === '#/mentors' || window.location.hash === '#/library' ? window.location.hash : ''
      if (currentHash !== targetHash) {
        const targetUrl = p === 'agent' ? (window.location.pathname + window.location.search) : targetHash
        if (replace) window.history.replaceState(null, '', targetUrl)
        else window.history.pushState(null, '', targetUrl)
      }
    }
  }, [])
  const [data, setData] = useState(null), [config, setConfig] = useState(null), [chats, setChats] = useState([]), [chat, setChat] = useState(null), [usage, setUsage] = useState(null), [vaultStatus, setVaultStatus] = useState(null)
  const readDraft = key => { try { return localStorage.getItem(key) || '' } catch { return sessionStorage.getItem(key) || '' } }
  const writeDraft = (key, val) => {
    try { if (val) localStorage.setItem(key, val); else localStorage.removeItem(key) } catch { try { if (val) sessionStorage.setItem(key, val); else sessionStorage.removeItem(key) } catch {} }
  }
  const draftId = useRef(sessionStorage.getItem('mentor-active-chat') || 'new')
  const draftVersion = useRef(0)
  const [text, setText] = useState(()=>readDraft(`mentor-draft-${draftId.current}`)), [busy, setBusy] = useState(false), [stopping, setStopping] = useState(false), [modal, setModal] = useState(null), [sourceId, setSourceId] = useState(null), [sourceContext, setSourceContext] = useState(null), [sidebar, setSidebar] = useState(false), [error, setError] = useState('')
  const [modelLoading, setModelLoading] = useState(false)
  const [reasoningBusy, setReasoningBusy] = useState(false)
  const [reasoningMenuOpen, setReasoningMenuOpen] = useState(false)
  const reasoningMenuRef = useRef(null)
  const [scopedCollege, setScopedCollege] = useState('')
  const [updateState, setUpdateState] = useState(null)
  const updateAvailableRef = useRef(false)
  updateAvailableRef.current = Boolean(updateState?.available)
  const [sidebarCollapsed,setSidebarCollapsed] = useState(()=>{try{return localStorage.getItem('mentor-sidebar-collapsed')==='true'}catch{return false}})
  const sidebarToggle = useRef(), mobileToggle = useRef(), deltaFrame = useRef(null), pendingDelta = useRef(null)
  const lastDeltaTimeRef = useRef(0), charBudgetRef = useRef(0), pendingDoneRef = useRef(null)
  const reducedMotionRef = useRef(typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches))
  const [loadingChat, setLoadingChat] = useState(false)
  const loadingChatRef = useRef(false)
  const busyRef = useRef(false)
  const [queuesByChat, setQueuesByChat] = useState({})
  const queuesByChatRef = useRef({})
  const lastRunOutcomeRef = useRef(null)
  const steerNextRef = useRef(null)
  const [renameTarget, setRenameTarget] = useState(null)
  const modalRef = useRef(modal)
  modalRef.current = modal
  const setBusyState = useCallback(val => { busyRef.current = val; setBusy(val) }, [])
  const setLoadingChatState = useCallback(val => { loadingChatRef.current = val; setLoadingChat(val) }, [])
  const updateQueues = useCallback(updater => {
    const next = updater(queuesByChatRef.current)
    queuesByChatRef.current = next
    setQueuesByChat(next)
  }, [])
  const textarea = useRef(), sending = useRef(false), assistantId = useRef(null), observer = useRef(), view = useRef(0), cancelPending = useRef(false)
  const streamAbortRef = useRef(null), runStartedRef = useRef(false), activeChatIdRef = useRef(null)
  const streamContentRef = useRef(''), pendingSubmissionRef = useRef(null)
  const scrollFollow = useScrollFollow({ chatId: chat?.id, messages: chat?.messages, busy })
  const closeModal = useCallback(() => setModal(null), [])
  const closeSidebar=useCallback(()=>{setSidebar(open=>{if(open)queueMicrotask(()=>mobileToggle.current?.focus({preventScroll:true}));return false})},[])
  const showSettings=useCallback(()=>{loadDialogs().catch(()=>{});closeSidebar();setModal(updateAvailableRef.current?'updates':'settings')},[closeSidebar]),showTrash=useCallback(()=>{loadDialogs().catch(()=>{});closeSidebar();setModal('trash')},[closeSidebar]),showUsage=useCallback(()=>{loadDialogs().catch(()=>{});closeSidebar();setModal('usage')},[closeSidebar]),showShortcuts=useCallback(()=>{loadDialogs().catch(()=>{});closeSidebar();setModal('shortcuts')},[closeSidebar])
  const showRename=useCallback(item=>{loadDialogs().catch(()=>{});setRenameTarget(item);setModal('rename')},[])
  const collapseSidebar=useCallback(()=>{setSidebarCollapsed(true);sidebarToggle.current?.focus({preventScroll:true})},[])
  useEffect(()=>{
    try{localStorage.setItem('mentor-sidebar-collapsed',String(sidebarCollapsed))}catch{}
    document.documentElement.dataset.sidebarCollapsed = String(sidebarCollapsed)
  },[sidebarCollapsed])
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => { reducedMotionRef.current = media.matches }
    sync()
    media.addEventListener?.('change', sync)
    return () => media.removeEventListener?.('change', sync)
  }, [])
  const editText = useCallback(value => {
    draftVersion.current += 1
    setText(value)
    writeDraft(`mentor-draft-${draftId.current}`, value)
  }, [])
  function openDraft(id) { draftVersion.current += 1; draftId.current=id; setText(readDraft(`mentor-draft-${id}`)) }
  const resetStreamState = useCallback(({ abort = true, clearAssistant = false } = {}) => {
    cancelAnimationFrame(deltaFrame.current)
    deltaFrame.current = null
    pendingDelta.current = null
    charBudgetRef.current = 0
    lastDeltaTimeRef.current = 0
    if (pendingDoneRef.current) {
      clearTimeout(pendingDoneRef.current.timer)
      pendingDoneRef.current.resolve?.()
      pendingDoneRef.current = null
    }
    streamContentRef.current = ''
    if (abort) {
      observer.current?.abort()
      streamAbortRef.current?.abort()
      streamAbortRef.current = null
    }
    runStartedRef.current = false
    cancelPending.current = false
    if (clearAssistant) assistantId.current = null
  }, [])
  const searchChats = useCallback(async query=>(await api(`/chats?q=${encodeURIComponent(query)}`)).chats,[])
  useEffect(() => {
    const syncFromLocation = () => {
      const next = readPageFromHash()
      setVisitedPages(prev => (prev.has(next) ? prev : new Set([...prev, next])))
      setPage(next)
    }
    window.addEventListener('popstate', syncFromLocation)
    window.addEventListener('hashchange', syncFromLocation)
    return () => {
      window.removeEventListener('popstate', syncFromLocation)
      window.removeEventListener('hashchange', syncFromLocation)
    }
  }, [])
  useEffect(() => {
    if (workspace.view && pageRef.current !== 'library') navigate('library')
  }, [workspace.view, navigate])
  useEffect(() => {
    if (page === 'library') {
      if (!workspace.view) workspace.setView('library')
    } else if (workspace.view) {
      workspace.setView(null)
    }
  }, [page])
  useEffect(() => { initialize(); return () => { resetStreamState({ abort: true, clearAssistant: true }) } }, [resetStreamState])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const prefetch = () => {
      loadMessage().catch(() => {})
      loadDialogs().catch(() => {})
      loadQuickSearch().catch(() => {})
      loadWorkbench().catch(() => {})
      loadInsight().catch(() => {})
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch)
      return () => window.cancelIdleCallback(id)
    }
    const timer = setTimeout(prefetch, 1200)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    const desktop = typeof window !== 'undefined' ? window.polarisDesktop : null
    let cancelled = false
    if (desktop?.getUpdateState) {
      desktop.getUpdateState().then(s => { if (!cancelled && s) setUpdateState(s) }).catch(() => {})
    } else {
      api('/update/status').then(s => { if (!cancelled && s) setUpdateState(s) }).catch(() => {})
    }
    if (!desktop) return () => { cancelled = true }
    const offSettings = desktop.onOpenSettings?.(() => { loadDialogs().catch(() => {}); closeSidebar(); setModal('settings') })
    const offUpdates = desktop.onOpenUpdates?.(() => { loadDialogs().catch(() => {}); closeSidebar(); setModal('updates') })
    const offUpdateStatus = desktop.onUpdateStatus?.(s => { if (s) setUpdateState(s) })
    const offNewChat = desktop.onNewChat?.(() => { onNewChatRef.current?.() })
    const offDownload = desktop.onDownloadDone?.(payload => {
      if (!payload?.filename) return
      toast.success(`已保存 ${payload.filename}`, { desktopSavedPath: payload.savedPath || '' })
    })
    const offDownloadFailed = desktop.onDownloadFailed?.(payload => {
      toast.error(payload?.reason || `保存 ${payload?.filename || '文件'} 失败，请重试`)
    })
    return () => { cancelled = true; offSettings?.(); offUpdates?.(); offUpdateStatus?.(); offNewChat?.(); offDownload?.(); offDownloadFailed?.() }
  }, [closeSidebar, toast])
  const handleCheckUpdate = useCallback(async () => {
    const desktop = typeof window !== 'undefined' ? window.polarisDesktop : null
    try {
      const next = desktop?.checkUpdate
        ? await desktop.checkUpdate()
        : await api('/update/check', { method: 'POST' })
      if (next) setUpdateState(next)
      if (next?.available) toast.info(`发现新版本 v${next.latestVersion}，可一键更新`)
      else if (next?.status === 'up-to-date') toast.success('当前已是最新版本')
    } catch (e) {
      toast.error(e?.message || '检查更新失败')
    }
  }, [toast])
  const handleApplyUpdate = useCallback(async () => {
    const desktop = typeof window !== 'undefined' ? window.polarisDesktop : null
    try {
      const next = desktop?.applyUpdate
        ? await desktop.applyUpdate()
        : await api('/update/apply', { method: 'POST' })
      if (next) setUpdateState(next)
    } catch (e) {
      toast.error(e?.message || '更新失败，请前往发布页手动下载')
    }
  }, [toast])
  const handleUpdatePrefs = useCallback(async prefs => {
    const desktop = typeof window !== 'undefined' ? window.polarisDesktop : null
    try {
      const next = desktop?.setUpdatePrefs
        ? await desktop.setUpdatePrefs(prefs)
        : await api('/update/prefs', { method: 'PUT', body: prefs })
      if (next) setUpdateState(next)
    } catch (e) {
      toast.error(e?.message || '保存更新设置失败')
    }
  }, [toast])
  async function initialize({ restoreChat = true } = {}) {
    try {
      const [d, c, history, u, vs] = await Promise.all([
        api('/data'),
        api('/config'),
        api('/chats'),
        api('/usage'),
        api('/vault/status').catch(() => api('/health').then(h => h ? { locked: Boolean(h.vault_locked), vaults: 6 } : null).catch(() => null)),
      ])
      setData(d); setConfig(c); setChats(history.chats); setUsage(u); setVaultStatus(vs); setError('')
      if (c.configured && (!c.models?.length || !c.models.every(m => m.reasoning))) api('/models?refresh=1').then(r => api('/config')).then(setConfig).catch(() => {})
      if (restoreChat) {
        const saved = sessionStorage.getItem('mentor-active-chat')
        const ongoing = saved === 'new' ? null : history.chats.find(item => item.id === saved) || history.chats.find(item=>item.running)
        if (ongoing) { loadMessage().catch(() => {}); await selectChat(ongoing.id) }
        else if (pageRef.current === 'agent') { requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true })) }
      }
    } catch (e) { setError(`无法连接本机后端：${e.message}`) }
  }
  async function handleVaultUnlocked(result) {
    await Promise.all([initialize({ restoreChat: false }), polaris.reload(), workspace.refresh()])
    setModal(null)
    const count = result?.mentor_count
    toast.success(count != null ? `导师库已解锁，已加载 ${count} 位评价导师` : '导师库已解锁')
    if (!workspace.view && !polaris.dossier) {
      requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }))
    }
  }
  async function refreshHistory() {
    const [history, u] = await Promise.all([api('/chats'), api('/usage')])
    setChats(history.chats); setUsage(u)
  }
  useEffect(() => {
    if (textarea.current) { textarea.current.style.height = 'auto'; textarea.current.style.height = `${Math.min(textarea.current.scrollHeight, 180)}px` }
  }, [text,Boolean(chat?.messages.length)])
  const isMac = isMacPlatform()
  useGlobalShortcuts({
    getModal: () => modalRef.current,
    onOpenQuickSearch: () => {
      loadQuickSearch().catch(() => {})
      setSidebar(false)
      setModal(null)
      polaris.dismissMentorAll()
      window.dispatchEvent(new Event('polaris:close-all-dialogs'))
      navigate('mentors')
      setMentorsFocus(c => c + 1)
    },
    onNewChat: () => {
      onNewChatRef.current?.()
    },
    onToggleSidebar: () => {
      setSidebarCollapsed(value => !value)
    },
    onOpenSettings: () => {
      loadDialogs().catch(() => {})
      setSidebar(false)
      setModal(current => (current === 'settings' ? null : 'settings'))
    },
    onToggleShortcuts: () => {
      loadDialogs().catch(() => {})
      setSidebar(false)
      setModal(current => (current === 'shortcuts' ? null : 'shortcuts'))
    },
    onFocusSearchOrComposer: () => {
      if (pageRef.current === 'mentors') {
        setMentorsFocus(c => c + 1)
      } else if (pageRef.current === 'library') {
        document.querySelector('.library-page .workspace-search input')?.focus()
      } else {
        textarea.current?.focus()
      }
    },
    onEscape: ({ openDialog } = {}) => {
      if (sidebar) {
        setSidebar(false)
        queueMicrotask(() => mobileToggle.current?.focus({ preventScroll: true }))
        return
      }
      if (!openDialog && !polaris.dossier && busyRef.current) {
        stopRef.current?.()
      }
    },
  })
  const sources = useCallback((id, ctx = null) => { loadDialogs().catch(() => {}); setSourceId(id || null); setSourceContext(ctx || null); setModal('sources') }, [])
  const { isFollowing } = scrollFollow
  function restoreUnacknowledgedSubmission() {
    const pending = pendingSubmissionRef.current
    if (!pending) return
    pendingSubmissionRef.current = null
    if (pending.acknowledged) return
    if (!readDraft(pending.draftKey)) {
      writeDraft(pending.draftKey, pending.question)
    }
  }
  const selectChat=useCallback(async(id)=>{
    restoreUnacknowledgedSubmission()
    loadMessage().catch(() => {})
    const token = ++view.current
    resetStreamState({ abort: true })
    activeChatIdRef.current = id; sending.current = true; setBusyState(false);setStopping(false);setLoadingChatState(true)
    openDraft(id)
    try {
      const c = await api(`/chats/${id}`)
      if (token !== view.current) return
      setLoadingChatState(false);setChat(c); setSidebar(false); setError(''); scrollFollow.resetFollow()
      sessionStorage.setItem('mentor-active-chat', id)
      if (c.running) { lastRunOutcomeRef.current = null; runStartedRef.current = true; setBusyState(true); try { await watchRun(id, token) } finally { await finishRun(token) } }
      else sending.current = false
    }
    catch (e) { if (token === view.current) { setLoadingChatState(false);setError(e.message); sending.current = false; setBusyState(false); setStopping(false) } }
  },[resetStreamState, setBusyState, setLoadingChatState])
  const newChat=useCallback(()=>{ restoreUnacknowledgedSubmission(); view.current++; resetStreamState({ abort: true, clearAssistant: true }); activeChatIdRef.current = null; sending.current = false; setLoadingChatState(false);setBusyState(false); setStopping(false); sessionStorage.setItem('mentor-active-chat', 'new'); setChat(null);openDraft('new'); setSidebar(false); setError(''); scrollFollow.resetToTop(); requestAnimationFrame(()=>requestAnimationFrame(()=>textarea.current?.focus({preventScroll:true}))) },[resetStreamState, scrollFollow.resetToTop, setBusyState, setLoadingChatState])
  const removeChat=useCallback(async(id)=>{
    try {
      await api(`/chats/${id}`, { method: 'DELETE' })
      writeDraft(`mentor-draft-${id}`, '')
      updateQueues(prev => {
        if (!prev[id]) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
      if (steerNextRef.current?.chatId === id) steerNextRef.current = null
      const wasActive = chat?.id === id
      if (wasActive) newChat()
      toast.info('已移到回收站', {
        actionLabel: '撤销',
        durationMs: 6500,
        onAction: () => restoreChat(id, { reopen: wasActive }).catch(e => setError(e.message)),
      })
      await refreshHistory()
    }
    catch (e) { setError(e.message) }
  },[chat?.id, newChat, toast, updateQueues])
  async function restoreChat(id, { reopen = false } = {}) {
    await api(`/chats/${id}/restore`,{method:'POST'});await refreshHistory();toast.success('对话已恢复')
    if (reopen) { navigate('agent'); selectChat(id) }
  }
  async function renameChat(id,title) {
    const renamed=await api(`/chats/${id}`,{method:'PATCH',body:{title}})
    setChat(current=>current?.id===id?{...current,title:renamed.title}:current)
    await refreshHistory();setModal(null);toast.success('已重命名')
  }
  const togglePinChat=useCallback(async(id,pinned)=>{
    try {
      const updated=await api(`/chats/${id}`,{method:'PATCH',body:{pinned}})
      setChat(current=>current?.id===id?{...current,pinned:updated.pinned}:current)
      await refreshHistory()
      toast.success(updated.pinned?'已置顶对话':'已取消置顶')
    } catch (e) { setError(e.message) }
  },[toast])
  function updateAssistant(id, update) {
    setChat(c => c ? { ...c, messages: c.messages.map(m => m.id === id ? { ...m, ...update(m) } : m) } : c)
  }
  function applyDone(payload, token) {
    if (token !== view.current) return
    const completed = payload.message || payload.chat?.messages.at(-1)
    const readResult = isFollowing() && !completed?.content && completed?.artifacts?.length
    if (readResult) scrollFollow.scrollIntent(-1)
    if (payload.chat) setChat(payload.chat)
    else { updateAssistant(assistantId.current, () => payload.message); setChat(c => c ? ({ ...c, usage: payload.usage }) : c) }
    if (readResult) requestAnimationFrame(() => {
      if (token !== view.current) return
      scrollFollow.scrollToLastResult()
    })
  }
  function settlePendingDone(apply = true) {
    const pending = pendingDoneRef.current
    if (!pending) return
    pendingDoneRef.current = null
    clearTimeout(pending.timer)
    if (apply) applyDone(pending.payload, pending.token)
    pending.resolve?.()
  }
  function flushDelta(immediate = false) {
    cancelAnimationFrame(deltaFrame.current);deltaFrame.current=null
    const next=pendingDelta.current
    if(!next||next.token!==view.current){
      pendingDelta.current=null
      charBudgetRef.current=0
      lastDeltaTimeRef.current=0
      settlePendingDone(false)
      return
    }
    if(immediate){
      pendingDelta.current=null
      charBudgetRef.current=0
      lastDeltaTimeRef.current=0
      updateAssistant(next.id,m=>({content:next.target??(m.content+next.text)}))
      settlePendingDone(true)
      return
    }
    if(next.target!=null){
      const now=typeof performance!=='undefined'?performance.now():Date.now()
      const dt=lastDeltaTimeRef.current?Math.min(64,Math.max(8,now-lastDeltaTimeRef.current)):16
      lastDeltaTimeRef.current=now
      const backlog=next.target.length-next.shownLen
      const charsPerSec=backlog<=180?105:backlog<=480?105+(backlog-180)*0.55:Math.max(320,backlog/1.4)
      charBudgetRef.current+=charsPerSec*dt/1000
      const stepBudget=Math.floor(charBudgetRef.current)
      if(stepBudget<1&&backlog>0&&!document.hidden&&!reducedMotionRef.current){
        deltaFrame.current=requestAnimationFrame(()=>flushDelta(false))
        return
      }
      charBudgetRef.current=Math.max(0,charBudgetRef.current-Math.max(1,stepBudget))
      const shown=nextStreamPrefix(next.target,next.shownLen,{maxStep:Math.max(1,stepBudget)})
      next.shownLen=shown.length
      updateAssistant(next.id,()=>({content:shown}))
      if(shown.length<next.target.length){
        deltaFrame.current=requestAnimationFrame(()=>flushDelta(false))
      }else{
        pendingDelta.current=null
        charBudgetRef.current=0
        lastDeltaTimeRef.current=0
        settlePendingDone(true)
      }
      return
    }
    pendingDelta.current=null
    charBudgetRef.current=0
    lastDeltaTimeRef.current=0
    updateAssistant(next.id,m=>({content:m.content+next.text}))
    settlePendingDone(true)
  }
  function runEvent(event, payload, token) {
    if (token !== view.current) return
    if(event==='delta') {
      const previous=pendingDelta.current,same=previous?.token===token&&previous.id===assistantId.current
      const deltaText=payload.text||''
      const incomingTarget=payload.content??(same&&previous.target!=null?previous.target+deltaText:streamContentRef.current+deltaText)
      const shownLen=same?previous.shownLen:Math.min(streamContentRef.current.length,incomingTarget.length)
      streamContentRef.current=incomingTarget
      pendingDelta.current={id:assistantId.current,token,target:incomingTarget,shownLen,text:(same?previous.text:'')+deltaText}
      if(deltaFrame.current==null){
        lastDeltaTimeRef.current=typeof performance!=='undefined'?performance.now():Date.now()
        deltaFrame.current=requestAnimationFrame(()=>flushDelta(false))
      }
      return
    }
    if (event === 'sync' || event === 'start' || event === 'error') {
      flushDelta(true)
    }
    if (event === 'sync') {
      const pending = pendingSubmissionRef.current
      if (pending?.token === token) {
        const appended = Array.isArray(payload.messages) ? payload.messages.slice(pending.priorMessageCount || 0) : []
        if (appended.some(m => m.role === 'user' && m.content === pending.question)) {
          pending.acknowledged = true
        }
      }
      streamContentRef.current = payload.messages?.at(-1)?.content || ''
      setChat(prev => {
        if (!prev || prev.id !== payload.id || !Array.isArray(prev.messages) || !Array.isArray(payload.messages)) return payload
        const prevById = new Map(prev.messages.map(m => [m.id, m]))
        const messages = payload.messages.map(m => {
          const old = prevById.get(m.id)
          if (!old?.artifacts?.length || !m.artifacts?.length) return m
          const oldArtById = new Map(old.artifacts.map(a => [a.id, a]))
          let changed = false
          const mergedArtifacts = m.artifacts.map(nextArt => {
            const oldArt = oldArtById.get(nextArt.id)
            if (!oldArt) return nextArt
            const oldRows = oldArt.rows?.length || 0
            const nextRows = nextArt.rows?.length || 0
            if ((!oldArt.streaming && nextArt.streaming) || (oldArt.streaming && nextArt.streaming && oldRows > nextRows)) {
              changed = true
              return oldArt
            }
            return nextArt
          })
          return changed ? { ...m, artifacts: mergedArtifacts } : m
        })
        return { ...payload, messages }
      })
      assistantId.current = payload.messages.at(-1)?.id
      sessionStorage.setItem('mentor-active-chat', payload.id)
      if (payload.running || payload.messages?.at(-1)?.status === 'running') {
        runStartedRef.current = true
        if (cancelPending.current) {
          cancelPending.current = false
          api(`/chats/${payload.id}/cancel`, { method: 'POST' }).catch(() => {})
        }
      }
    }
    if (event === 'start') {
      if (pendingSubmissionRef.current?.token === token) pendingSubmissionRef.current.acknowledged = true
      streamContentRef.current = payload.message?.content || ''
      runStartedRef.current = true
      assistantId.current = payload.message.id
      if (payload.chat) { setChat(payload.chat); sessionStorage.setItem('mentor-active-chat', payload.chat.id) }
      else setChat(c => c ? ({ ...c, title: payload.title, messages: [...c.messages, payload.message] }) : c)
      refreshHistory().catch(() => {})
      if (cancelPending.current) {
        cancelPending.current = false
        const activeId = payload.chat?.id || activeChatIdRef.current
        if (activeId) api(`/chats/${activeId}/cancel`, { method: 'POST' }).catch(() => {})
      }
    }
    if(event==='workspace')workspace.refresh()
    if(event==='profile'&&payload)polaris.setProfile(payload)
    if(event==='file')updateAssistant(assistantId.current,m=>({files:[...(m.files||[]),payload]}))
    if (event === 'steer' && payload) {
      if (payload.resetContent) {
        cancelAnimationFrame(deltaFrame.current)
        deltaFrame.current = null
        pendingDelta.current = null
        charBudgetRef.current = 0
        lastDeltaTimeRef.current = 0
        streamContentRef.current = ''
      }
      updateAssistant(assistantId.current, m => ({
        steers: payload.steers || m.steers,
        ...(payload.activity ? { activity: payload.activity } : {}),
        ...(payload.resetContent ? { content: '', artifacts: [], progress: '正在按实时引导调整回答…' } : {}),
      }))
    }
    if (event === 'progress') {
      const incoming = payload.content || ''
      const streamingActive = Boolean(pendingDelta.current && pendingDelta.current.token === token && pendingDelta.current.id === assistantId.current)
      if (!streamingActive && incoming.length >= streamContentRef.current.length) {
        streamContentRef.current = incoming
        updateAssistant(assistantId.current, m => ({ content: incoming, progress: payload.text, activity: payload.activity || m.activity }))
      } else {
        updateAssistant(assistantId.current, m => ({ progress: payload.text, activity: payload.activity || m.activity }))
      }
    }
    if (event === 'tool_start') updateAssistant(assistantId.current, m => ({ tools: [...m.tools, payload] }))
    if (event === 'tool_end') updateAssistant(assistantId.current, m => ({ tools: m.tools.map(t => t.id === payload.tool.id ? payload.tool : t), sources: payload.sources }))
    if (event === 'artifact') updateAssistant(assistantId.current, m => {
      const idx = m.artifacts.findIndex(a => a.id === payload.id)
      if (idx >= 0) {
        const existing = m.artifacts[idx]
        const prevRows = existing?.rows?.length || 0
        const nextRows = payload?.rows?.length || 0
        if ((!existing?.streaming && payload?.streaming) || (existing?.streaming && payload?.streaming && prevRows > nextRows)) {
          return {}
        }
        const next = [...m.artifacts]
        next[idx] = payload
        return { artifacts: next }
      }
      return { artifacts: [...m.artifacts, payload] }
    })
    if (event === 'context') setChat(c => c ? ({ ...c, context: payload }) : c)
    if (event === 'usage') { if (payload.context) setChat(c => c ? ({ ...c, context: payload.context }) : c); updateAssistant(assistantId.current, () => ({ usage: payload.turn })); setUsage(payload.total) }
    if (event === 'done') {
      lastRunOutcomeRef.current = 'complete'
      const completed = payload.message || payload.chat?.messages.at(-1)
      const finalContent = completed?.content || ''
      const canSmoothDrain = Boolean(
        pendingDelta.current &&
        pendingDelta.current.token === token &&
        pendingDelta.current.id === assistantId.current &&
        pendingDelta.current.shownLen < finalContent.length &&
        typeof document !== 'undefined' && !document.hidden &&
        !reducedMotionRef.current
      )
      if (canSmoothDrain) {
        streamContentRef.current = finalContent
        pendingDelta.current.target = finalContent
        if (pendingDoneRef.current) {
          clearTimeout(pendingDoneRef.current.timer)
          pendingDoneRef.current.resolve?.()
        }
        let resolveDrain
        const promise = new Promise(resolve => { resolveDrain = resolve })
        const timer = setTimeout(() => { flushDelta(true) }, 3200)
        pendingDoneRef.current = { payload, token, promise, resolve: resolveDrain, timer }
        if (deltaFrame.current == null) {
          deltaFrame.current = requestAnimationFrame(() => flushDelta(false))
        }
        return
      }
      flushDelta(true)
      applyDone(payload, token)
    }
    if (event === 'error' && !payload.reconnect) {
      lastRunOutcomeRef.current = payload.canceled ? 'canceled' : 'error'
      if (payload.chat) setChat(payload.chat)
      else updateAssistant(assistantId.current, m => ({ status: payload.canceled ? 'canceled' : 'error', error: payload.error, tools: m.tools.map(t => t.status === 'running' ? { ...t, status: 'canceled' } : t) }))
    }
  }
  async function watchRun(id, token) {
    if (token !== view.current) return
    observer.current?.abort(); observer.current = new AbortController()
    await observeChat(id, (event, payload) => runEvent(event, payload, token), observer.current.signal)
  }
  async function finishRun(token) {
    const finishedChatId = activeChatIdRef.current || (draftId.current !== 'new' ? draftId.current : null)
    if (pendingDoneRef.current?.token === token) {
      await pendingDoneRef.current.promise
    }
    if (pendingSubmissionRef.current?.token === token) pendingSubmissionRef.current = null
    if (token === view.current) { sending.current = false; setBusyState(false); setStopping(false); streamAbortRef.current = null; runStartedRef.current = false; cancelPending.current = false; activeChatIdRef.current = null }
    try { await refreshHistory() } catch { }
    if (token === view.current && finishedChatId) {
      const steer = steerNextRef.current
      if (steer && (steer.chatId === finishedChatId || steer.chatId === 'pending-chat')) {
        steerNextRef.current = null
        setTimeout(() => { if (token === view.current && !sending.current) sendRef.current(steer.text, { fromQueue: true }) }, 0)
        return
      }
      if (lastRunOutcomeRef.current === 'complete') {
        const list = queuesByChatRef.current[finishedChatId] || []
        if (list.length > 0) {
          const [nextItem, ...rest] = list
          updateQueues(prev => {
            const next = { ...prev }
            if (rest.length) next[finishedChatId] = rest
            else delete next[finishedChatId]
            return next
          })
          setTimeout(() => { if (token === view.current && !sending.current) sendRef.current(nextItem.text, { fromQueue: true }) }, 0)
          return
        }
      }
    }
    if (token === view.current && isFollowing() && [document.body,textarea.current].includes(document.activeElement)) textarea.current?.focus({ preventScroll: true })
  }
  async function send(value, options = {}) {
    const fromComposer = value === undefined
    let question = (value ?? text).trim()
    if (!question || !config || loadingChatRef.current) return
    if (fromComposer && scopedCollege) {
      const meta = QUICK_COLLEGES.find(c => c.value === scopedCollege)
      const shortKey = meta?.short ? meta.short.replace(/学院$|院$/, '') : ''
      if (!question.includes(scopedCollege) && (!shortKey || !question.includes(shortKey))) {
        question = `【限定学院：${scopedCollege}】${question}`
      }
    }
    if (!config.configured) {
      if (!fromComposer) {
        polaris.dismissMentorAll()
        window.dispatchEvent(new Event('polaris:close-all-dialogs'))
      }
      if (fromComposer || !text.trim()) editText(question)
      setModal('settings')
      return
    }
    if (sending.current) {
      if (!busyRef.current) return
      const targetKey = activeChatIdRef.current || chat?.id || 'pending-chat'
      const item = { id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: question }
      updateQueues(prev => ({ ...prev, [targetKey]: [...(prev[targetKey] || []), item] }))
      if (fromComposer) {
        editText('')
        requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }))
      } else {
        polaris.dismissMentorAll()
        setModal(null)
        window.dispatchEvent(new Event('polaris:close-all-dialogs'))
        if (pageRef.current !== 'agent') navigate('agent')
        toast.info('已加入发送队列，本轮结束后自动发送')
      }
      return
    }
    if (!fromComposer) {
      polaris.dismissMentorAll()
      setModal(null)
      window.dispatchEvent(new Event('polaris:close-all-dialogs'))
    }
    if (pageRef.current !== 'agent') navigate('agent')
    loadMessage().catch(() => {})
    lastRunOutcomeRef.current = null
    sending.current = true; setBusyState(true); setError('')
    const priorChat = chat
    const originDraftKey = `mentor-draft-${priorChat?.id || 'new'}`
    if (fromComposer) editText('')
    const sendDraftVer = draftVersion.current
    const restoreDraftIfUntouched = () => {
      if ((fromComposer || options.fromQueue) && draftVersion.current === sendDraftVer) editText(question)
    }
    scrollFollow.followBottom()
    resetStreamState({ abort: true, clearAssistant: true })
    const streamAbort = new AbortController()
    streamAbortRef.current = streamAbort
    const token = view.current
    let current = chat
    activeChatIdRef.current = priorChat?.id || null
    const priorMessageCount = priorChat?.messages?.length || 0
    pendingSubmissionRef.current = { token, draftKey: originDraftKey, question, priorMessageCount, acknowledged: false }
    const pendingUser = { id: `pending-${Date.now()}`, role: 'user', content: question }
    setChat(priorChat ? { ...priorChat, messages: [...priorChat.messages, pendingUser] } : { id: 'pending-chat', title: question.slice(0, 24), messages: [pendingUser] })
    try {
      if (!current) {
        current = await api('/chats', { method: 'POST' })
        if (token !== view.current) {
          api(`/chats/${current.id}`, { method: 'DELETE' }).catch(() => {})
          if (!readDraft(originDraftKey)) {
            writeDraft(originDraftKey, question)
            if (draftId.current === 'new') setText(cur => cur || question)
          }
          if (pendingSubmissionRef.current?.token === token) pendingSubmissionRef.current = null
          return
        }
        if (cancelPending.current) {
          cancelPending.current = false
          if (pendingSubmissionRef.current?.token === token) pendingSubmissionRef.current = null
          api(`/chats/${current.id}`, { method: 'DELETE' }).catch(() => {})
          setChat(priorChat)
          restoreDraftIfUntouched()
          return
        }
      }
      activeChatIdRef.current = current.id
      if (queuesByChatRef.current['pending-chat']?.length) {
        const pendingQ = queuesByChatRef.current['pending-chat']
        updateQueues(prev => {
          const next = { ...prev }
          delete next['pending-chat']
          next[current.id] = [...(next[current.id] || []), ...pendingQ]
          return next
        })
      }
      if (steerNextRef.current?.chatId === 'pending-chat') steerNextRef.current = { ...steerNextRef.current, chatId: current.id }
      if (token === view.current) {
        if (draftId.current === 'new') {
          const typedWhilePending = readDraft('mentor-draft-new')
          if (typedWhilePending) {
            writeDraft(`mentor-draft-${current.id}`, typedWhilePending)
            writeDraft('mentor-draft-new', '')
          }
        }
        draftId.current = current.id
        sessionStorage.setItem('mentor-active-chat', current.id)
        setChat({ ...current, messages: [...current.messages, pendingUser] })
      }
      const result = await streamChat(current.id, question, (event, payload) => runEvent(event, payload, token), { signal: streamAbort.signal })
      if (result.reconnect) await watchRun(current.id, token)
    } catch (e) {
      if (token !== view.current) return
      if (e.name === 'AbortError' || cancelPending.current) {
        cancelPending.current = false
        if (current) {
          const latestChat = await api(`/chats/${current.id}`).catch(() => null)
          if (token !== view.current) return
          if (latestChat?.running) {
            api(`/chats/${current.id}/cancel`, { method: 'POST' }).catch(() => {})
            try { await watchRun(current.id, token) } catch {}
            return
          }
          if (latestChat && latestChat.messages.length > (priorChat?.messages.length || 0)) {
            setChat(latestChat)
            return
          }
          if (!priorChat && latestChat && latestChat.messages.length === 0) {
            api(`/chats/${current.id}`, { method: 'DELETE' }).catch(() => {})
            const pendingNewDraft = readDraft(`mentor-draft-${current.id}`)
            if (pendingNewDraft) {
              writeDraft('mentor-draft-new', pendingNewDraft)
              writeDraft(`mentor-draft-${current.id}`, '')
            }
            draftId.current = 'new'
            sessionStorage.setItem('mentor-active-chat', 'new')
            setChat(null)
            restoreDraftIfUntouched()
            return
          }
        }
        if (!priorChat) { draftId.current = 'new'; sessionStorage.setItem('mentor-active-chat', 'new') }
        setChat(priorChat || null)
        restoreDraftIfUntouched()
        return
      }
      if (current && !e.status) {
        try {
          await watchRun(current.id, token)
          const recovered = await api(`/chats/${current.id}`)
          const appended = Array.isArray(recovered.messages) ? recovered.messages.slice(priorMessageCount) : []
          if (token === view.current && !appended.some(message => message.role === 'user' && message.content === question)) {
            restoreDraftIfUntouched(); setChat(recovered); setError('连接已恢复，问题尚未发送，请重试。')
          }
        } catch (error) {
          if (token === view.current && !pendingSubmissionRef.current?.acknowledged) {
            restoreDraftIfUntouched()
            setChat(current || priorChat || null)
          }
          setError(error.message)
        }
      } else if (assistantId.current) updateAssistant(assistantId.current, () => ({ status: 'error', error: e.message }))
      else { setError(e.message); restoreDraftIfUntouched(); setChat(current || priorChat || null) }
    } finally {
      await finishRun(token)
    }
  }
  async function retry(messageId) {
    if (!chat || sending.current) return
    const token = view.current
    const retryChatId = chat.id
    const priorChat = chat
    lastRunOutcomeRef.current = null
    sending.current = true; setBusyState(true); setError('')
    scrollFollow.followBottom(true)
    resetStreamState({ abort: true, clearAssistant: true })
    activeChatIdRef.current = retryChatId
    const streamAbort = new AbortController()
    streamAbortRef.current = streamAbort
    try {
      await api(`/chats/${retryChatId}/retry`, { method: 'POST', body: messageId ? { messageId } : {}, signal: streamAbort.signal })
      if (token !== view.current) return
      if (cancelPending.current) {
        cancelPending.current = false
        await api(`/chats/${retryChatId}/cancel`, { method: 'POST' }).catch(() => {})
      }
      await watchRun(retryChatId, token)
    }
    catch (e) {
      if (token !== view.current) return
      if (e.name === 'AbortError' || cancelPending.current) {
        cancelPending.current = false
        const latestChat = await api(`/chats/${retryChatId}`).catch(() => null)
        if (token !== view.current) return
        if (latestChat?.running) {
          api(`/chats/${retryChatId}/cancel`, { method: 'POST' }).catch(() => {})
          try { await watchRun(retryChatId, token) } catch {}
          return
        }
        setChat(latestChat || priorChat)
        return
      }
      setError(e.message)
    }
    finally { await finishRun(token) }
  }
  async function editUserMessage(messageId, newText) {
    const clean = String(newText || '').trim()
    if (!chat || !clean || sending.current) return
    if (!config?.configured) { setModal('settings'); return }
    const idx = chat.messages.findIndex(m => m.id === messageId && m.role === 'user')
    if (idx < 0) return
    const targetChatId = chat.id
    const priorChat = chat
    const token = ++view.current
    activeChatIdRef.current = targetChatId
    sending.current = true
    setBusyState(true); setStopping(false); setError('')
    resetStreamState({ abort: true, clearAssistant: true })
    lastRunOutcomeRef.current = null
    runStartedRef.current = false
    cancelPending.current = false
    scrollFollow.resetFollow()
    const streamCtrl = new AbortController()
    streamAbortRef.current = streamCtrl
    const optimisticMessages = [...chat.messages.slice(0, idx), { id: `pending-edit-${Date.now()}`, role: 'user', content: clean }]
    setChat({ ...chat, messages: optimisticMessages, ...(idx === 0 ? { title: clean.slice(0, 32) } : {}) })
    try {
      const outcome = await editChatMessage(targetChatId, messageId, clean, (event, payload) => {
        runEvent(event, payload, token)
      }, { signal: streamCtrl.signal })
      if (token !== view.current) return
      if (outcome.reconnect || !outcome.ended) await watchRun(targetChatId, token)
    } catch (e) {
      if (token !== view.current) return
      if (e.name === 'AbortError' || cancelPending.current) {
        cancelPending.current = false
        const latestChat = await api(`/chats/${targetChatId}`).catch(() => null)
        if (token !== view.current) return
        if (latestChat?.running) {
          api(`/chats/${targetChatId}/cancel`, { method: 'POST' }).catch(() => {})
          try { await watchRun(targetChatId, token) } catch {}
          return
        }
        setChat(latestChat || priorChat)
        return
      }
      setChat(priorChat)
      setError(e.message)
    } finally {
      await finishRun(token)
    }
  }
  async function loadModels() {
    if (config.models?.length && config.models.every(m => m.reasoning) || modelLoading) return
    setModelLoading(true)
    try { await api('/models'); setConfig(await api('/config')) }
    catch (e) { setError(e.message) }
    finally { setModelLoading(false) }
  }
  async function changeModel(model) {
    setModelLoading(true)
    try { const result = await api('/config/model', { method: 'PUT', body: { model } }); setConfig(result) }
    catch (e) { setError(e.message) }
    finally { setModelLoading(false) }
  }
  async function setReasoningLevel(next) {
    if (!config?.configured || reasoningBusy || !next || next === config.reasoningEffort) {
      setReasoningMenuOpen(false)
      return
    }
    setReasoningBusy(true)
    try {
      const result = await api('/config/execution', { method: 'PUT', body: { reasoningEffort: next } })
      setConfig(result)
      setReasoningMenuOpen(false)
      toast.info(next === 'off' ? '已关闭深度思考' : `推理强度已设为「${effortLabel(next)}」`)
    } catch (e) {
      setError(e.message)
    } finally {
      setReasoningBusy(false)
    }
  }
  async function toggleQuickReasoning() {
    if (!config?.configured || reasoningBusy) return
    const options = config.reasoningOptions || []
    if (options.length < 2) return
    const isOn = Boolean(config.reasoningEffort && config.reasoningEffort !== 'off')
    const next = isOn
      ? (options.includes('off') ? 'off' : options[0])
      : (options.find(o => o === 'high') || options.find(o => o === 'medium') || options.find(o => o === 'auto') || options.find(o => o !== 'off'))
    await setReasoningLevel(next)
  }
  useEffect(() => {
    if (!reasoningMenuOpen) return
    const onPointerDown = e => {
      if (reasoningMenuRef.current && !reasoningMenuRef.current.contains(e.target)) setReasoningMenuOpen(false)
    }
    const onKeyDown = e => {
      if (e.key === 'Escape') { e.stopPropagation(); setReasoningMenuOpen(false) }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [reasoningMenuOpen])
  async function stop() {
    if (!chat || stopping) return
    if (pendingDoneRef.current) {
      flushDelta(true)
      return
    }
    if (chat.id === 'pending-chat') { cancelPending.current = true; setStopping(true); return }
    setStopping(true)
    if (!runStartedRef.current) {
      cancelPending.current = true
      streamAbortRef.current?.abort()
      api(`/chats/${chat.id}/cancel`, { method: 'POST' }).catch(() => {})
      return
    }
    try { await api(`/chats/${chat.id}/cancel`, { method: 'POST' }) }
    catch (e) { setError(e.message); setStopping(false) }
  }
  function exportChat() {
    if (!chat) return
    const cited=chat.messages.flatMap(message=>[...(message.sources||[]),...(message.artifacts||[]).flatMap(artifact=>artifact.sources||[])])
    const body = `# ${chat.title}\n\n` + chat.messages.map(m => `## ${m.role === 'user' ? '我' : APP_NAME}\n\n${m.status && m.status !== 'complete' ? `本条状态：${m.status === 'running' ? '生成中' : '未完成'}\n\n` : ''}${m.role==='assistant'?messageMarkdown(m,{withSources:false}):m.content}`).join('\n\n') + (cited.length?`\n\n## 资料来源\n\n${sourcesMarkdown(cited)}`:'')
    downloadFile(`${sanitizeFilename(chat.title, '北极星对话')}.md`, body)
    if (!isElectronDesktop()) toast.success('已导出对话 Markdown')
  }
  const sendRef = useRef(send)
  sendRef.current = send
  const stableSend = useCallback(val => sendRef.current(val), [])
  const retryRef = useRef(retry)
  retryRef.current = retry
  const stableRetry = useCallback(messageId => retryRef.current(messageId), [])
  const editUserRef = useRef(editUserMessage)
  editUserRef.current = editUserMessage
  const stableEditUser = useCallback((messageId, newText) => editUserRef.current(messageId, newText), [])
  const stopRef = useRef(stop)
  stopRef.current = stop
  const stableStop = useCallback(() => stopRef.current(), [])
  const activeQueueKey = chat?.id || 'new'
  const queuedMessages = queuesByChat[activeQueueKey] || []
  const removeQueued = useCallback(itemId => {
    const key = activeChatIdRef.current || draftId.current || 'new'
    const fallbackKey = chat?.id || key
    updateQueues(prev => {
      const targetKey = prev[fallbackKey]?.some(i => i.id === itemId) ? fallbackKey : (prev[key]?.some(i => i.id === itemId) ? key : null)
      if (!targetKey) return prev
      const rest = prev[targetKey].filter(i => i.id !== itemId)
      const next = { ...prev }
      if (rest.length) next[targetKey] = rest
      else delete next[targetKey]
      return next
    })
  }, [chat?.id, updateQueues])
  const clearQueued = useCallback(() => {
    const key = chat?.id || activeChatIdRef.current || draftId.current || 'new'
    updateQueues(prev => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [chat?.id, updateQueues])
  const editQueued = useCallback(itemId => {
    const key = chat?.id || activeChatIdRef.current || draftId.current || 'new'
    const list = queuesByChatRef.current[key] || []
    const target = list.find(i => i.id === itemId)
    if (!target) return
    removeQueued(itemId)
    const currentText = textarea.current?.value?.trim() || ''
    editText(currentText ? `${target.text}\n${currentText}` : target.text)
    requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }))
  }, [chat?.id, editText, removeQueued])
  const steerActiveRun = useCallback(async (rawText, { fromComposer = false } = {}) => {
    const clean = (rawText ?? textarea.current?.value ?? '').trim()
    if (!clean || !config || loadingChatRef.current) return
    if (fromComposer) editText('')
    const targetId = activeChatIdRef.current || chat?.id
    if (!sending.current || !busyRef.current) {
      sendRef.current(clean, { fromQueue: true })
      return
    }
    if (!targetId || targetId === 'pending-chat') {
      steerNextRef.current = { chatId: targetId || 'pending-chat', text: clean }
      stopRef.current()
      return
    }
    try {
      await api(`/chats/${targetId}/steer`, { method: 'POST', body: { message: clean } })
      toast.info('已实时引导当前回答')
      if (fromComposer) requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true }))
    } catch (e) {
      if (e?.status === 409) {
        if (!sending.current) sendRef.current(clean, { fromQueue: true })
        else {
          steerNextRef.current = { chatId: targetId, text: clean }
          stopRef.current()
        }
      } else {
        setError(e.message)
      }
    }
  }, [chat?.id, config, editText, toast])
  const onComposerSteer = useCallback(() => steerActiveRun(undefined, { fromComposer: true }), [steerActiveRun])
  const sendQueuedNow = useCallback(itemId => {
    const key = chat?.id || activeChatIdRef.current || draftId.current || 'new'
    const list = queuesByChatRef.current[key] || []
    const target = list.find(i => i.id === itemId)
    if (!target) return
    removeQueued(itemId)
    if (sending.current && busyRef.current) {
      steerActiveRun(target.text)
    } else if (!sending.current) {
      sendRef.current(target.text, { fromQueue: true })
    }
  }, [chat?.id, removeQueued, steerActiveRun])
  const openExecution = useCallback(() => { loadDialogs().catch(() => {}); setModal('execution') }, [])
  const openSettings = useCallback(() => { loadDialogs().catch(() => {}); setModal('settings') }, [])
  const onNewChat = useCallback(() => { navigate('agent'); newChat() }, [navigate, newChat])
  const onNewChatRef = useRef(onNewChat)
  onNewChatRef.current = onNewChat
  const onSelectChat = useCallback(id => { navigate('agent'); selectChat(id) }, [navigate, selectChat])
  const isWelcome = !chat?.messages.length
  const runningReply = busy ? chat?.messages.findLast(m => m.role === 'assistant') : null
  const shownModel = runningReply?.model || config?.model
  const savedCount = workspace.state?.items?.length || 0
  const compareCount = workspace.state?.comparison?.length || 0
  const mentorTotalCount = useMemo(() => Object.keys(polaris.insights || {}).length || data?.metadata?.counts?.web_profiles || data?.metadata?.counts?.mentors || 0, [polaris.insights, data])
  const profileColleges = useMemo(() => data?.metadata?.profile_colleges || data?.metadata?.colleges || [], [data])
  const openMentors = useCallback(() => { loadQuickSearch().catch(() => {}); polaris.dismissMentorAll(); closeSidebar(); setModal(null); navigate('mentors') }, [closeSidebar, polaris, navigate])
  const openLibrary = useCallback(() => { loadWorkbench().catch(() => {}); polaris.dismissMentorAll(); closeSidebar(); setModal(null); navigate('library') }, [closeSidebar, polaris, navigate])
  const openSourcesModal = useCallback(() => { closeSidebar(); sources() }, [closeSidebar, sources])
  const focusAgent = useCallback(() => { polaris.dismissMentorAll(); closeSidebar(); setModal(null); navigate('agent'); requestAnimationFrame(() => textarea.current?.focus()) }, [closeSidebar, polaris, navigate])
  const showChatExport = page === 'agent' && !isWelcome
  useEffect(() => {
    document.title = page === 'mentors'
      ? `查看导师 · ${APP_NAME}`
      : page === 'library'
        ? `候选库 · ${APP_NAME}`
        : (chat?.title ? `${chat.title} · ${APP_NAME}` : APP_NAME)
  }, [page, chat?.title])
  const composer = <Composer ref={textarea} chat={chat} config={config} colleges={profileColleges} loading={loadingChat} busy={busy} stopping={stopping} text={text} onText={editText} onSend={stableSend} onSteer={onComposerSteer} onStop={stableStop} onLatest={scrollFollow.latest} showLatest={scrollFollow.showLatest&&!isWelcome} onExecution={openExecution} onToggleReasoning={toggleQuickReasoning} reasoningBusy={reasoningBusy} scopedCollege={scopedCollege} onScopedCollege={setScopedCollege} queue={queuedMessages} onRemoveQueued={removeQueued} onEditQueued={editQueued} onSendQueuedNow={sendQueuedNow} onClearQueue={clearQueued} isMac={isMac}/>
  return <div className="app-shell">
    {sidebar && <div className="sidebar-backdrop" onClick={closeSidebar}/>}
    <Sidebar chats={chats} chatId={chat?.id} page={page} mentorCount={mentorTotalCount} savedCount={savedCount} usage={usage} configured={Boolean(config)} hasUpdate={Boolean(updateState?.available)} updateVersion={updateState?.latestVersion || ''} open={sidebar} collapsed={sidebarCollapsed} isMac={isMac} onCollapse={collapseSidebar} onClose={closeSidebar} onNew={onNewChat} onSelect={onSelectChat} onSearch={searchChats} onRemove={removeChat} onRename={showRename} onTogglePin={togglePinChat} onOpenMentors={openMentors} onOpenLibrary={openLibrary} onOpenSources={data ? openSourcesModal : undefined} onTrash={showTrash} onSettings={showSettings} onUsage={showUsage} onShortcuts={showShortcuts} />
    <main className="chat-main"><header className="topbar"><div className="topbar-left"><button ref={sidebarToggle} className="icon-button desktop-sidebar-toggle" aria-label={sidebarCollapsed?"展开侧栏":"收起侧栏"} title={sidebarCollapsed?"展开侧栏":"收起侧栏"} aria-expanded={!sidebarCollapsed} aria-controls="sidebar-content" onClick={()=>setSidebarCollapsed(value=>!value)}>{sidebarCollapsed?<PanelLeftOpen size={18}/>:<PanelLeftClose size={18}/>}</button>{sidebarCollapsed && <button type="button" className="icon-button topbar-collapsed-new" aria-label="开启新对话" title={`开启新对话（${isMac ? '⌘N' : 'Ctrl N'}）`} onClick={onNewChat}><Plus size={17}/></button>}<button ref={mobileToggle} className="icon-button mobile-menu" aria-label="打开对话列表" aria-expanded={sidebar} onClick={() => setSidebar(true)}><Menu size={19}/></button><h1 className="topbar-topic" title={showChatExport ? chat.title : undefined}>{page === 'mentors' ? '查看导师' : page === 'library' ? '候选库' : isWelcome ? '新对话' : chat.title}</h1></div><nav className="core-nav" aria-label="核心功能"><button type="button" className={'core-nav-btn'+(page==='agent'?' active':'')} aria-label="Agent 交互" title="Agent 交互" aria-current={page==='agent'?'page':undefined} onClick={focusAgent}><MessageSquare size={13} aria-hidden="true"/><span>Agent 交互</span></button><button type="button" className={'core-nav-btn quick-search-trigger'+(page==='mentors'?' active':'')} aria-keyshortcuts="Meta+K Control+K" aria-current={page==='mentors'?'page':undefined} onClick={openMentors} aria-label="查看导师" title={`查看全校导师档案（${isMac?'⌘K':'Ctrl+K'}）`}><Search size={13} aria-hidden="true"/><span>查看导师</span><kbd aria-hidden="true">{isMac?'⌘K':'Ctrl K'}</kbd></button><button type="button" className={'core-nav-btn workspace-open-button'+(page==='library'?' active':'')} aria-current={page==='library'?'page':undefined} onClick={openLibrary} aria-label="候选库" title="打开候选库"><Bookmark size={13} aria-hidden="true"/><span>候选库</span>{savedCount>0&&<small aria-hidden="true">{savedCount}</small>}</button></nav><div className="topbar-right">{config?.configured ? <div className="model-pill model-picker"><select aria-label="选择模型" value={shownModel} onFocus={loadModels} onChange={e => changeModel(e.target.value)} disabled={busy || modelLoading}>{!config.models?.some(m => m.id === shownModel) && <option value={shownModel}>{shownModel}</option>}{config.models?.map(m => <option key={m.id} value={m.id}>{modelLabel(m,{compact:true})}</option>)}</select>{modelLoading ? <LoaderCircle className="spin" size={12}/> : <ChevronDown size={13}/>}</div> : <button className="model-pill" onClick={() => { if (config) { loadDialogs().catch(() => {}); setModal('settings') } }}>连接模型<ChevronDown size={13}/></button>}{config?.configured && <div className="reasoning-menu-wrap" ref={reasoningMenuRef}><button type="button" className={`reasoning-button${reasoningMenuOpen ? ' is-open' : ''}`} aria-label="推理强度与上下文设置" aria-expanded={reasoningMenuOpen} onClick={() => setReasoningMenuOpen(v => !v)} title="切换推理强度或打开上下文设置"><SlidersHorizontal size={14}/><span>推理 · {effortLabel(runningReply?.reasoningEffort || config.reasoningEffort || 'off')}</span></button>{reasoningMenuOpen && <div className="reasoning-popover" role="region" aria-label="快捷切换推理强度"><div className="reasoning-popover-head">推理强度</div><div className="reasoning-popover-opts" role="radiogroup" aria-label="选择推理档位">{(config.reasoningOptions || ['off', 'auto']).map(opt => { const active = (config.reasoningEffort || 'off') === opt; return <button key={opt} type="button" role="radio" aria-checked={active} disabled={reasoningBusy} className={`reasoning-popover-opt${active ? ' is-active' : ''}`} onClick={() => setReasoningLevel(opt)}><span>{effortLabel(opt)}</span>{active && <Check size={13} aria-hidden="true"/>}</button> })}</div><button type="button" className="reasoning-popover-more" onClick={() => { setReasoningMenuOpen(false); loadDialogs().catch(() => {}); setModal('execution') }}><SlidersHorizontal size={12} aria-hidden="true"/><span>上下文与压缩设置…</span></button></div>}</div>}<button className="data-button" aria-label="资料与来源" onClick={() => sources()} disabled={!data}><Database size={15}/><span>资料</span></button>{data && !vaultStatus?.locked && <ExportMenu variant="topbar" className="export-topbar-trigger" label={showChatExport ? '多格式导出' : '导出数据'} ariaLabel={showChatExport ? '导出为 Excel / PDF / Word / MD / TXT' : '快捷导出导师数据'} showPresets={true} presetsOnly={!showChatExport} getPayload={showChatExport ? (format => ({ kind: 'chat', format, chatId: chat.id, title: chat.title })) : undefined} onSuccess={({ filename }) => toast.success(`已导出 ${filename}`)} onError={err => setError(err.message)} />}{showChatExport && <button className="icon-button export-chat" aria-label="导出对话" title="导出对话 Markdown" onClick={exportChat}><FileText size={16}/></button>}</div></header>
      {vaultStatus?.locked && <div className="vault-lock-banner" role="region" aria-label="导师加密库锁定提示"><div className="vault-lock-banner-copy"><Lock size={15} aria-hidden="true"/><span>导师加密库当前处于锁定状态（{vaultStatus.vaults || 6} 个加密数据集未解密），暂仅展示空目录。</span></div><button type="button" className="primary-button vault-lock-banner-btn" onClick={() => { loadDialogs().catch(() => {}); setModal('vault-unlock') }}>解锁导师库</button></div>}
      {error && <div className="app-error" role="alert"><span>{error}</span><button onClick={() => config ? setError('') : initialize()}>{config ? '关闭' : '重试'}</button></div>}
      <div className="app-page agent-page" hidden={page !== 'agent'}>
        <div className="conversation-panel">
        <div className={`conversation-scroll${isWelcome ? ' is-empty' : ''}`} ref={scrollFollow.scrollRef} role="region" aria-label="对话内容" tabIndex={0} onScroll={scrollFollow.trackScroll} onWheel={scrollFollow.wheelScroll} onTouchStart={scrollFollow.touchStart} onTouchMove={scrollFollow.touchScroll} onKeyDown={scrollFollow.keyScroll}>
          {isWelcome ? <div className="start-view"><Welcome data={data} failed={Boolean(error && !data)} vaultLocked={Boolean(vaultStatus?.locked)} configured={config?.configured} onOpenSettings={openSettings} onQuickAsk={stableSend}>{composer}</Welcome></div> : <div className="messages"><ChunkErrorBoundary label="对话消息" inline resetKey={chat?.id}><Suspense fallback={<MessageListSkeleton/>}>{chat.messages.map((m, idx) => <Message key={m.id} message={m} chatId={chat.id} chatTitle={chat.title} mentorTotal={data?.metadata?.counts?.mentors} busy={busy} trailingCount={chat.messages.length - 1 - idx} onEditUser={stableEditUser} onRetry={!busy && m.role === 'assistant' && ['complete','error','canceled'].includes(m.status) ? () => stableRetry(m.id) : undefined} onFollowUp={m===chat.messages.at(-1)&&!busy?stableSend:undefined} onSources={sources} isFollowing={isFollowing}/>)}</Suspense></ChunkErrorBoundary>{busy && chat.messages.at(-1)?.role === 'user' && <div className="connecting"><LoaderCircle className="spin" size={15}/><span>连接中…</span></div>}</div>}
        </div>
        </div>
        {!isWelcome && composer}
      </div>
      {visitedPages.has('mentors') && (
        <div className="app-page" hidden={page !== 'mentors'}>
          <ChunkErrorBoundary label="查看导师页面" resetKey={page}>
            <Suspense fallback={<section className="app-page-panel mentors-page" aria-labelledby="mentors-page-loading"><header className="page-header"><h2 id="mentors-page-loading">查看导师</h2></header><QuickSearchSkeleton/></section>}>
              <QuickSearch active={page === 'mentors'} focusSignal={mentorsFocus} onAsk={stableSend} busy={busy}/>
            </Suspense>
          </ChunkErrorBoundary>
        </div>
      )}
      {visitedPages.has('library') && (
        <div className="app-page" hidden={page !== 'library'}>
          <ChunkErrorBoundary label="候选库页面" resetKey={page}>
            <Suspense fallback={<section className="app-page-panel library-page" aria-labelledby="library-page-loading"><header className="page-header"><h2 id="library-page-loading">候选库</h2></header><div className="workbench-body"><WorkbenchSkeleton/></div></section>}>
              <WorkspaceLayer active={page === 'library'} onAsk={stableSend} onOpenMentors={openMentors} busy={busy}/>
            </Suspense>
          </ChunkErrorBoundary>
        </div>
      )}
    </main>
    <ChunkErrorBoundary label="弹窗内容" inline resetKey={`${modal || ''}:${polaris.dossier?.key || polaris.dossier?.name || ''}`} onClose={() => { setModal(null); polaris.dismissMentorAll() }}>
      <Suspense fallback={null}>
        {['settings', 'execution', 'updates'].includes(modal) && config && <Settings initialTab={modal === 'execution' ? 'execution' : modal === 'updates' ? 'updates' : 'connection'} config={config} updateState={updateState} onCheckUpdate={handleCheckUpdate} onApplyUpdate={handleApplyUpdate} onUpdatePrefs={handleUpdatePrefs} onClose={closeModal} onSaved={c => { setConfig(c); setModal(null); toast.success(c.warning || '已保存');  textarea.current?.focus() }}/>}
        {modal === 'vault-unlock' && <VaultUnlockDialog status={vaultStatus} onUnlocked={handleVaultUnlocked} onClose={closeModal}/>}
        {modal === 'usage' && <Usage usage={usage} onClose={closeModal}/>}
        {modal === 'shortcuts' && <ShortcutHelp isMac={isMac} onClose={closeModal}/>}
        {modal === 'sources' && data && <Sources data={data} selected={sourceId} context={sourceContext} onClose={closeModal}/>}
        {modal === 'rename' && renameTarget && <RenameConversation chat={renameTarget} onSave={renameChat} onClose={closeModal}/>}
        {modal === 'trash' && <Trash onRestore={restoreChat} onCleared={refreshHistory} onClose={closeModal}/>}
        {polaris.dossier && <MentorDossier onAsk={stableSend} busy={busy}/>}
      </Suspense>
    </ChunkErrorBoundary>
  </div>
}
