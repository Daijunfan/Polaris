import React, { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Download, ExternalLink, Eye, EyeOff, KeyRound, Keyboard, Link2, LoaderCircle, Lock, Monitor, Moon, Palette, RefreshCw, Search, ShieldAlert, SlidersHorizontal, Sun, Trash2, X } from 'lucide-react'
import { api, modelLabel, tokenNumber } from '../api.js'
import { compactNumber, effortLabel } from '../presentation.js'
import { useTheme } from '../theme-hook.jsx'
import { useToast } from '../toast.jsx'
import Dialog from './Dialog.jsx'
import DataTable from './DataTable.jsx'
import { sourceNumber } from '../../lib/presentation.js'

function hostOf(url) {
  try { return new URL(String(url || '').trim()).host.toLowerCase() } catch { return '' }
}

export function RenameConversation({ chat, onSave, onClose }) {
  const [title,setTitle] = useState(chat.title),[saving,setSaving] = useState(false),[error,setError] = useState('')
  const input=useRef()
  useEffect(()=>{input.current.focus();input.current.select()},[])
  return <Dialog title="重命名对话" className="rename-modal" onClose={onClose}><form onSubmit={async e=>{e.preventDefault();setSaving(true);try{await onSave(chat.id,title.trim())}catch(error){setError(error.message)}finally{setSaving(false)}}}><label htmlFor="conversation-title">对话名称</label><input ref={input} id="conversation-title" value={title} maxLength={100} onChange={e=>setTitle(e.target.value)}/>{error&&<p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>取消</button><button type="submit" className="primary-button" disabled={!title.trim()||saving}>{saving?'保存中…':'保存'}</button></div></form></Dialog>
}

export function Trash({ onRestore, onCleared, onClose }) {
  const toast = useToast()
  const [items,setItems] = useState(null),[error,setError] = useState(''),[busyId,setBusyId] = useState(''),[confirmClear,setConfirmClear] = useState(false),[confirmDeleteId,setConfirmDeleteId] = useState('')
  const confirmTimerRef = useRef(null)
  useEffect(()=>{api('/chats?deleted=1').then(r=>setItems(r.chats)).catch(e=>setError(e.message));return()=>clearTimeout(confirmTimerRef.current)},[])
  function armConfirm(resetFn) {
    clearTimeout(confirmTimerRef.current)
    confirmTimerRef.current = setTimeout(resetFn, 4000)
  }
  async function permanentDelete(id) {
    if (confirmDeleteId !== id) {
      setConfirmClear(false)
      setConfirmDeleteId(id)
      armConfirm(() => setConfirmDeleteId(''))
      return
    }
    clearTimeout(confirmTimerRef.current)
    setConfirmDeleteId('')
    setBusyId(id); setError('')
    try {
      await api(`/chats/${encodeURIComponent(id)}?permanent=1`, { method: 'DELETE' })
      setItems(rows => (rows || []).filter(row => row.id !== id))
      toast.success('已永久删除对话')
      onCleared?.()
    } catch (e) { setError(e.message) }
    finally { setBusyId('') }
  }
  async function clearAll() {
    if (!confirmClear) {
      setConfirmDeleteId('')
      setConfirmClear(true)
      armConfirm(() => setConfirmClear(false))
      return
    }
    clearTimeout(confirmTimerRef.current)
    setBusyId('__all__'); setError('')
    try {
      await api('/chats?deleted=1', { method: 'DELETE' })
      setItems([])
      setConfirmClear(false)
      toast.success('已清空回收站')
      onCleared?.()
    } catch (e) { setError(e.message) }
    finally { setBusyId('') }
  }
  const headerActions = items?.length > 0 ? (
    <button
      type="button"
      className={`trash-clear-btn${confirmClear ? ' is-confirm' : ''}`}
      disabled={Boolean(busyId)}
      onClick={clearAll}
    >
      <Trash2 size={13} aria-hidden="true"/>
      <span>{busyId === '__all__' ? '清空中…' : confirmClear ? '确认清空？' : '清空回收站'}</span>
    </button>
  ) : null
  return <Dialog title="回收站" headerActions={headerActions} className="trash-modal" onClose={onClose}>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {items==null?<p className="empty-state">加载中…</p>:!items.length?<div className="trash-empty-state">
      <span className="trash-empty-icon" aria-hidden="true"><Trash2 size={22}/></span>
      <strong className="empty-state">暂无已删除对话</strong>
      <small className="trash-empty-sub">移入回收站的对话会保存在此，随时可一键恢复或永久清理。</small>
    </div>:<ul className="trash-list">{items.map(item=><li key={item.id}>
      <div><strong>{item.title}</strong><small>删除于 {new Date(item.deletedAt).toLocaleString('zh-CN')}</small></div>
      <div className="trash-item-actions">
        <button type="button" className="secondary-button" disabled={Boolean(busyId)} onClick={async()=>{setBusyId(item.id);try{await onRestore(item.id);setItems(rows=>(rows||[]).filter(row=>row.id!==item.id))}catch(e){setError(e.message)}finally{setBusyId('')}}}>恢复</button>
        <button type="button" className={`trash-delete-btn${confirmDeleteId===item.id?' is-confirm':''}`} disabled={Boolean(busyId)} aria-label={confirmDeleteId===item.id?`确认永久删除 ${item.title}`:`永久删除 ${item.title}`} title={confirmDeleteId===item.id?'再次点击确认永久删除':'永久删除'} onClick={()=>permanentDelete(item.id)}>{confirmDeleteId===item.id?'确认删除？':'永久删除'}</button>
      </div>
    </li>)}</ul>}
  </Dialog>
}

const PROVIDER_PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', hint: '官方接口 · 适配工具调用' },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', hint: 'OpenAI 官方接口' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat', hint: '多模型聚合' },
  { id: 'siliconflow', label: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3', hint: '国内直连' },
  { id: 'ollama', label: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', hint: '本机 11434 端口，无需密钥', isLocal: true },
  { id: 'custom', label: '自定义', baseUrl: '', model: '', hint: 'OpenAI 兼容接口' },
]

function detectPresetId(url) {
  const norm = String(url || '').trim().replace(/\/+$/, '').toLowerCase()
  const hit = PROVIDER_PRESETS.find(p => p.baseUrl && p.baseUrl.toLowerCase() === norm)
  return hit ? hit.id : 'custom'
}

function ConnectionForm({ config, onSaved }) {
  const [baseUrl, setBaseUrl] = useState(config.baseUrl), [apiKey, setApiKey] = useState(''), [model, setModel] = useState(config.model || '')
  const [showKey, setShowKey] = useState(false), [loading, setLoading] = useState(false), [testing, setTesting] = useState(false)
  const [error, setError] = useState(''), [testResult, setTestResult] = useState(null)
  const [models, setModels] = useState(config.models || []), [loadingModels, setLoadingModels] = useState(false)
  const lastModelsHost = useRef(hostOf(config.baseUrl)), modelTouched = useRef(Boolean(config.model))
  const activePreset = detectPresetId(baseUrl)
  const activePresetMeta = PROVIDER_PRESETS.find(p => p.id === activePreset)

  function applyPreset(preset) {
    setError(''); setTestResult(null)
    if (preset.id === 'custom') {
      setBaseUrl('')
      setModel('')
      modelTouched.current = false
      setModels([])
      lastModelsHost.current = ''
      setTimeout(() => document.getElementById('api-url')?.focus(), 0)
      return
    }
    setBaseUrl(preset.baseUrl)
    const nextHost = hostOf(preset.baseUrl)
    if (nextHost && nextHost !== lastModelsHost.current) {
      setModels([])
      lastModelsHost.current = nextHost
    }
    if (preset.model) {
      setModel(preset.model)
      modelTouched.current = false
    }
  }

  async function loadModels() {
    setLoadingModels(true); setError(''); setTestResult(null)
    try {
      const result = await api('/models', { method: 'POST', body: { baseUrl, apiKey } })
      setModels(result.models)
      lastModelsHost.current = hostOf(baseUrl)
    }
    catch (e) { setError(e.message) }
    finally { setLoadingModels(false) }
  }

  async function handleTest() {
    setTesting(true); setError(''); setTestResult(null)
    try {
      const result = await api('/config/test', { method: 'POST', body: { baseUrl, apiKey, model } })
      if (result.models?.length) {
        setModels(result.models)
        lastModelsHost.current = hostOf(baseUrl)
      }
      if (!model && result.recommendedModel) {
        setModel(result.recommendedModel)
        modelTouched.current = false
      }
      if (result.ok) {
        setTestResult(result)
      } else {
        setError(result.message || '连接失败，请检查地址与密钥')
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setTesting(false)
    }
  }

  async function save(e) {
    e.preventDefault(); setLoading(true); setError(''); setTestResult(null)
    try { onSaved(await api('/config', { method: 'PUT', body: { baseUrl, apiKey, model } })) }
    catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  const keyPlaceholder = activePreset === 'ollama'
    ? '本地 Ollama 可留空（默认无需密钥）'
    : config.hasKey
      ? '输入新密钥以替换，留空则保留现有密钥'
      : '输入 API Key（例如 sk-...）'

  return <form className="settings-form" onSubmit={save}><div className="settings-section-heading"><div><h3>模型连接</h3></div><span className={`connection-state ${config.configured ? 'configured' : ''}`}>{config.configured ? <><Check size={12}/>已配置</> : '未配置'}</span></div>
    <div className="preset-section">
      <span className="preset-section-label">快速选择服务商</span>
      <div className="provider-presets" role="group" aria-label="常用服务商预设">
        {PROVIDER_PRESETS.map(preset => (
          <button
            key={preset.id}
            type="button"
            className={`provider-preset-pill${activePreset === preset.id ? ' active' : ''}`}
            aria-pressed={activePreset === preset.id}
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      {activePresetMeta?.hint && <small className="preset-hint">{activePresetMeta.hint}</small>}
    </div>
    <label htmlFor="api-url">API URL</label><div className="field-with-icon"><Link2 size={15}/><input id="api-url" type="url" required value={baseUrl} onChange={e => { const next = e.target.value; setBaseUrl(next); setTestResult(null); const nextHost = hostOf(next); if (nextHost && nextHost !== lastModelsHost.current) { setModels([]); if (!modelTouched.current) setModel(''); lastModelsHost.current = nextHost } }} placeholder="https://api.deepseek.com" spellCheck={false}/></div>
    <label htmlFor="api-key">API Key{config.hasKey && <span className="saved-label"><Check size={12}/>已保存{config.maskedKey ? `：${config.maskedKey}` : ''}</span>}</label><div className="field-with-icon"><KeyRound size={15}/><input id="api-key" type={showKey ? 'text' : 'password'} value={apiKey} onChange={e => { setApiKey(e.target.value); setTestResult(null) }} placeholder={keyPlaceholder} autoComplete="off" spellCheck={false}/><button type="button" className="icon-button" aria-label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div>
    <div className="model-field-heading"><label htmlFor="default-model">模型</label><button type="button" className="text-button" onClick={loadModels} disabled={loadingModels || testing}>{loadingModels ? <><LoaderCircle className="spin" size={13}/>读取中</> : '获取模型列表'}</button></div><div className="select-field"><select id="default-model" value={model} onChange={e => { modelTouched.current = true; setModel(e.target.value) }}><option value="">自动选择</option>{model && !models.some(m => m.id === model) && <option value={model}>{model}</option>}{models.map(m => <option key={m.id} value={m.id}>{modelLabel(m)}</option>)}</select><ChevronDown size={14}/></div>
    <details className="advanced-settings"><summary>自定义模型 ID<ChevronDown size={13}/></summary><label htmlFor="model-id">服务商模型 ID</label><input id="model-id" value={model} onChange={e => { modelTouched.current = true; setModel(e.target.value) }} placeholder="例如 deepseek-chat"/><small>需支持工具调用</small></details>
    {testResult && <div className="form-success" role="status"><Check size={15}/><span>{testResult.message}{testResult.warning ? `（${testResult.warning}）` : ''}</span></div>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <p className="field-note settings-privacy-note">配置仅保存在本机，保存后生效。</p>
    <div className="settings-form-footer"><button type="button" className="secondary-button" onClick={handleTest} disabled={testing || loading}>{testing ? <><LoaderCircle className="spin" size={14}/>测试中…</> : '测试连接'}</button><button className="primary-button" type="submit" disabled={loading || testing}>{loading ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {loading ? '正在验证…' : '连接并保存'}</button></div>
  </form>
}

function ExecutionForm({ config, onSaved }) {
  const [effort, setEffort] = useState(config.reasoningEffort || 'off'), [automatic, setAutomatic] = useState(config.compressionThresholdTokens == null)
  const [tokens, setTokens] = useState(String(config.compressionTriggerTokens || Math.floor(config.contextWindow * .8))), [loading, setLoading] = useState(false), [error, setError] = useState('')
  const window = config.contextWindow || 32768, min = config.compressionMinTokens || 8192, max = config.compressionMaxTokens || Math.floor(window * .95)
  const effective = automatic ? Math.min(Math.floor(window * .8), max) : Number(tokens)
  const percentage = Math.round(effective / window * 1000) / 10
  const minPct = Math.ceil(min / window * 1000) / 10
  const maxPct = Math.floor(max / window * 100)
  const sliderVal = Math.min(maxPct, Math.max(minPct, percentage))
  const sliderRatio = maxPct > minPct ? Math.min(0.92, Math.max(0.08, (sliderVal - minPct) / (maxPct - minPct))) : 0.5
  async function save(e) {
    e.preventDefault(); setLoading(true); setError('')
    try { onSaved(await api('/config/execution', { method: 'PUT', body: { reasoningEffort: effort, compressionThresholdTokens: automatic ? null : Number(tokens) } })) }
    catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }
  return <form className="settings-form execution-form" onSubmit={save} noValidate>
    <div className="setting-row"><div><label htmlFor="reasoning-effort">推理强度</label></div><div className="select-field"><select id="reasoning-effort" value={effort} onChange={e => setEffort(e.target.value)}>{(config.reasoningOptions || ['off', 'auto']).map(value => <option key={value} value={value}>{effortLabel(value)}</option>)}</select><ChevronDown size={14}/></div></div>
    {effort!=='off'&&config.reasoningOptions?.includes('off')&&<p className="field-note">资料分析使用所选强度，答复整理和历史压缩采用同一模型的快速模式。</p>}
    {config.reasoningOptions?.length === 1 && <p className="field-note">模型未提供可选档位。</p>}
    {effort === 'auto' && config.reasoningDefaultLevel && <p className="field-note">默认档位：{effortLabel(config.reasoningDefaultLevel)}。</p>}
    <div className="settings-divider"/><div className="setting-row"><div><h4>上下文压缩</h4></div><label className="switch-control"><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} aria-label="自动管理压缩阈值"/><span/>自动管理</label></div>
    <div className="context-policy-card"><div><span>模型容量{config.contextWindowKnown === false ? '（估算）' : ''}</span><strong>{compactNumber(window)} <small>Token</small></strong><em className="context-policy-exact">{tokenNumber(window)} Token</em></div><div><span>触发阈值</span><strong>{compactNumber(effective)} <small>Token</small></strong><em className="context-policy-exact">{tokenNumber(effective)} Token</em></div></div>
    {config.contextWindowKnown === false && <p className="field-note">服务商未返回容量，当前使用估算值。</p>}
    <div className="range-labels"><span>{compactNumber(min)}</span><b className="range-pct-float" style={{ left: `${sliderRatio * 100}%` }}>{percentage}%</b><span>{compactNumber(max)}</span></div><input className="threshold-slider" aria-label="压缩阈值比例" type="range" min={minPct} max={maxPct} step="0.1" value={sliderVal} onChange={e => { setAutomatic(false); setTokens(String(Math.max(min, Math.round(Number(e.target.value) / 100 * window)))) }}/>
    <label htmlFor="compression-tokens">精确阈值{Number.isFinite(Number(automatic ? effective : tokens)) ? <span className="saved-label">{tokenNumber(Number(automatic ? effective : tokens))} Token</span> : null}</label><div className="number-field"><input id="compression-tokens" type="number" min={min} max={max} step="1024" value={automatic ? effective : tokens} onChange={e => { setAutomatic(false); setTokens(e.target.value) }} aria-describedby="compression-help"/><span>Token</span></div>
    <div className="threshold-presets">{[32768, 65536, 131072, 262144].filter(n => n >= min && n <= max).map(n => <button type="button" key={n} className={!automatic && Number(tokens) === n ? 'selected' : ''} onClick={() => { setAutomatic(false); setTokens(String(n)) }}>{Math.round(n / 1024)}K</button>)}</div><p id="compression-help" className="field-note">输入达到此阈值时压缩历史，保留当前任务和查询结果。</p>
    {error && <div className="form-error" role="alert">{error}</div>}<div className="settings-form-footer"><button className="primary-button" type="submit" disabled={loading}>{loading ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>}保存执行设置</button></div>
  </form>
}

const THEME_OPTIONS = [
  { value: 'system', label: '跟随系统', desc: '随系统外观自动切换', Icon: Monitor },
  { value: 'light', label: '浅色', desc: '明亮洁净界面', Icon: Sun },
  { value: 'dark', label: '深色', desc: '低眩光深色界面', Icon: Moon },
]

function AppearanceForm() {
  const { preference, resolved, setPreference } = useTheme()
  return (
    <div className="settings-form appearance-form">
      <div className="settings-section-heading">
        <div>
          <h3 id="theme-group-label">主题</h3>
        </div>
        <span className="connection-state configured">当前：{resolved === 'dark' ? '深色' : '浅色'}</span>
      </div>
      <div className="theme-radio-group" role="radiogroup" aria-labelledby="theme-group-label">
        {THEME_OPTIONS.map(({ value, label, desc, Icon }) => {
          const id = `theme-pref-${value}`
          const descId = `theme-desc-${value}`
          const checked = preference === value
          return (
            <div className={`theme-option${checked ? ' is-selected' : ''}`} key={value}>
              <input
                id={id}
                type="radio"
                name="polaris-theme"
                value={value}
                checked={checked}
                aria-describedby={descId}
                onChange={() => setPreference(value)}
              />
              <label htmlFor={id} className="theme-option-label">
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </label>
              <small id={descId} className="theme-option-desc">{desc}</small>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function formatMegabytes(bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return ''
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function UpdateForm({ updateState, onCheckUpdate, onApplyUpdate, onUpdatePrefs }) {
  const s = updateState || {}
  const prefs = s.prefs || { autoCheck: true, intervalHours: 4 }
  const isChecking = s.status === 'checking'
  const isDownloading = s.status === 'downloading'
  const isInstalling = s.status === 'installing'
  const isBusy = isChecking || isDownloading || isInstalling
  const available = Boolean(s.available)
  const canOneClick = Boolean(s.supported && s.asset?.url)
  const statusLabel = isInstalling
    ? '正在安装并重启…'
    : isDownloading
      ? `正在下载 ${s.progress || 0}%`
      : isChecking
        ? '正在检查…'
        : available
          ? `发现新版本 v${s.latestVersion}`
          : s.status === 'error'
            ? '检查失败'
            : '已是最新版本'

  function openReleasePage() {
    const url = s.releaseUrl || 'https://github.com/Daijunfan/Polaris/releases'
    if (typeof window !== 'undefined' && window.polarisDesktop?.openExternal) {
      void window.polarisDesktop.openExternal(url)
    } else if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  }

  return (
    <div className="settings-form update-form">
      <div className="settings-section-heading">
        <div><h3>软件更新</h3></div>
        <span className={`connection-state ${available ? 'has-update' : s.status === 'error' ? '' : 'configured'}`}>
          {statusLabel}
        </span>
      </div>

      <div className={`update-hero-card${available ? ' is-available' : ''}`}>
        <div className="update-hero-row">
          <div>
            <strong>北极星 Polaris v{s.currentVersion || '5.1.0'}</strong>
            <small>
              {available
                ? `最新版本：v${s.latestVersion}${s.asset?.size ? ` · ${formatMegabytes(s.asset.size)}` : ''}`
                : s.checkedAt
                  ? `上次检查：${new Date(s.checkedAt).toLocaleString('zh-CN')}`
                  : '尚未检查更新'}
            </small>
          </div>
          <button
            type="button"
            className="secondary-button"
            disabled={isBusy}
            onClick={() => onCheckUpdate?.()}
          >
            <RefreshCw size={13} className={isChecking ? 'spin' : ''} aria-hidden="true" />
            <span>{isChecking ? '检查中…' : '立即检查'}</span>
          </button>
        </div>

        {(isDownloading || isInstalling) && (
          <div className="update-progress-wrap" role="status" aria-live="polite">
            <div className="update-progress-track">
              <div className="update-progress-fill" style={{ width: `${Math.max(4, s.progress || 0)}%` }} />
            </div>
            <div className="update-progress-meta">
              <span>{isInstalling ? '下载完成，正在替换应用并自动重启…' : `正在下载 ${s.asset?.name || '安装包'}…`}</span>
              <b>
                {isInstalling
                  ? '100%'
                  : s.totalBytes > 0
                    ? `${s.progress || 0}% · ${formatMegabytes(s.downloadedBytes)} / ${formatMegabytes(s.totalBytes)}`
                    : `${s.progress || 0}%`}
              </b>
            </div>
          </div>
        )}

        {available && s.notes && (
          <div className="update-notes-box">
            <div className="update-notes-title">更新内容</div>
            <pre>{s.notes}</pre>
          </div>
        )}

        {available && (
          <div className="update-actions">
            {canOneClick ? (
              <button
                type="button"
                className="primary-button"
                disabled={isBusy}
                onClick={() => onApplyUpdate?.()}
              >
                {isDownloading || isInstalling
                  ? <LoaderCircle size={15} className="spin" aria-hidden="true" />
                  : <Download size={15} aria-hidden="true" />}
                <span>{isInstalling ? '正在安装并重启…' : isDownloading ? `正在下载 (${s.progress || 0}%)` : '一键更新并重启'}</span>
              </button>
            ) : (
              <button type="button" className="primary-button" onClick={openReleasePage}>
                <Download size={15} aria-hidden="true" />
                <span>前往下载 v{s.latestVersion}</span>
              </button>
            )}
            <button type="button" className="text-button" onClick={openReleasePage}>
              <span>查看发布说明</span>
              <ExternalLink size={12} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {s.error && <div className="form-error" role="alert">{s.error}</div>}

      <div className="settings-divider" />

      <div className="setting-row">
        <div>
          <h4>自动检查更新</h4>
          <p className="field-note">启动后及后台定时静默检查新版本，有更新时在左下角设置提示。</p>
        </div>
        <label className="switch-control">
          <input
            type="checkbox"
            checked={prefs.autoCheck !== false}
            onChange={e => onUpdatePrefs?.({ autoCheck: e.target.checked })}
            aria-label="开启自动检查更新"
          />
          <span />
          {prefs.autoCheck !== false ? '已开启' : '已关闭'}
        </label>
      </div>

      <div className="setting-row">
        <div><label htmlFor="update-interval">自动检查频率</label></div>
        <div className="select-field">
          <select
            id="update-interval"
            value={String(prefs.intervalHours || 4)}
            disabled={prefs.autoCheck === false}
            onChange={e => onUpdatePrefs?.({ intervalHours: Number(e.target.value) })}
          >
            <option value="1">每 1 小时</option>
            <option value="4">每 4 小时</option>
            <option value="12">每 12 小时</option>
            <option value="24">每 24 小时</option>
          </select>
          <ChevronDown size={14} />
        </div>
      </div>

      <p className="field-note settings-privacy-note">
        更新包直接来自官方 GitHub Releases（macOS DMG / Windows EXE），安装前自动校验文件完整性。
      </p>
    </div>
  )
}

export function Settings({ config, onSaved, onClose, initialTab = 'connection', updateState, onCheckUpdate, onApplyUpdate, onUpdatePrefs }) {
  const [tab, setTab] = useState(initialTab)
  return <Dialog title="设置" className="settings-modal" onClose={onClose}><div className="settings-layout"><nav className="settings-tabs" aria-label="设置分类"><button className={tab === 'connection' ? 'active' : ''} aria-current={tab === 'connection' ? 'page' : undefined} onClick={() => setTab('connection')}><Link2 size={15}/>模型连接</button><button className={tab === 'execution' ? 'active' : ''} aria-current={tab === 'execution' ? 'page' : undefined} onClick={() => setTab('execution')}><SlidersHorizontal size={15}/>执行参数</button><button className={tab === 'appearance' ? 'active' : ''} aria-current={tab === 'appearance' ? 'page' : undefined} onClick={() => setTab('appearance')}><Palette size={15}/>外观</button><button className={tab === 'updates' ? 'active' : ''} aria-current={tab === 'updates' ? 'page' : undefined} onClick={() => setTab('updates')}><RefreshCw size={15}/><span>软件更新</span>{updateState?.available && <i className="settings-tab-dot" aria-label="有可用更新"/>}</button></nav><div className="settings-content">{tab === 'connection' ? <ConnectionForm config={config} onSaved={onSaved}/> : tab === 'execution' ? <ExecutionForm config={config} onSaved={onSaved}/> : tab === 'appearance' ? <AppearanceForm/> : <UpdateForm updateState={updateState} onCheckUpdate={onCheckUpdate} onApplyUpdate={onApplyUpdate} onUpdatePrefs={onUpdatePrefs}/>}</div></div></Dialog>
}

export function Usage({ usage, onClose }) {
  const total = usage || {}
  return <Dialog title="Token 用量" className="usage-modal" onClose={onClose}><div className="usage-grid">{[['累计 Token', total.totalTokens, 'total'], ['输入', total.inputTokens], ['输出', total.outputTokens], ['缓存命中', total.cachedTokens]].map(([label, value, tone]) => <div className={tone || ''} key={label}><small>{label}</small><strong>{tokenNumber(value)}</strong></div>)}</div><p className="usage-note">{total.requests || 0} 次请求{total.unreportedRequests > 0 && <span> · {total.unreportedRequests} 次未返回计量</span>}</p>{total.recent?.length > 0 && <div className="usage-records"><h3>最近请求</h3><div className="data-table-scroll"><table><thead><tr><th>模型 / 时间</th><th className="numeric">输入</th><th className="numeric">输出</th><th className="numeric">耗时</th></tr></thead><tbody>{total.recent.slice(0, 12).map(entry => <tr key={entry.id}><td><b>{entry.model}</b><small>{entry.purpose === 'compaction' ? '上下文压缩' : entry.purpose === 'delivery' ? '答复整理' : entry.purpose === 'verification' ? '答复核对' : (entry.reasoningEffort === 'off' ? '推理关闭' : `推理·${effortLabel(entry.reasoningEffort || 'auto')}`)} · {new Date(entry.at).toLocaleString('zh-CN')}</small></td><td className="numeric">{entry.unreportedRequests ? '—' : tokenNumber(entry.inputTokens)}</td><td className="numeric">{entry.unreportedRequests ? '—' : tokenNumber(entry.outputTokens)}</td><td className="numeric">{(entry.durationMs / 1000).toFixed(1)}s</td></tr>)}</tbody></table></div></div>}</Dialog>
}

export function Sources({ data, selected, context = null, onClose }) {
  const [query,setQuery]=useState(''),[activeId,setActiveId]=useState(selected),[mentorFilter,setMentorFilter]=useState(context?.mentor||''),[browse,setBrowse]=useState(!selected),[detail,setDetail]=useState(null),[loadingDetail,setLoadingDetail]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    setActiveId(selected)
    setMentorFilter(context?.mentor||'')
    setBrowse(!selected)
    setQuery('')
  },[selected, context?.mentor])
  const focused=!browse&&data.sources.find(source=>source.id===activeId)
  const serverSearchable=Boolean(focused&&(focused.kind==='第三方评价'||detail?.truncated||detail?.table||mentorFilter))
  useEffect(()=>{
    let current=true
    if(!activeId||browse){setDetail(null);setError('');setLoadingDetail(false);return}
    const trimmed=query.trim()
    const params=new URLSearchParams()
    if(mentorFilter)params.set('mentor',mentorFilter)
    if(trimmed&&serverSearchable)params.set('q',trimmed)
    const qs=params.toString()
    const run=()=>{
      setLoadingDetail(true);setError('')
      api(`/sources/${encodeURIComponent(activeId)}${qs?'?'+qs:''}`)
        .then(result=>{if(current){setDetail(result);setLoadingDetail(false)}})
        .catch(err=>{if(current){setError(err.message);setLoadingDetail(false)}})
    }
    if(trimmed&&serverSearchable){
      const timer=setTimeout(run,220)
      return()=>{current=false;clearTimeout(timer)}
    }
    run()
    return()=>{current=false}
  },[activeId,browse,mentorFilter,serverSearchable?query.trim():''])
  const needle=query.trim().toLocaleLowerCase()
  const sources=focused?[focused]:data.sources.filter(source=>!needle||[source.title,source.scope,source.publisher,source.kind].some(value=>value?.toLocaleLowerCase().includes(needle)))
  const loaded=detail?.source.id===activeId?detail:null
  const entries=(loaded?.entries||[]).filter(entry=>serverSearchable||!needle||`${entry.title}\n${entry.text}`.toLocaleLowerCase().includes(needle))
  const hasTable=Boolean(loaded?.table)
  const tableRows=loaded?.table?.rows||[]
  const matchedTotal=loaded?.matched_entries!=null
    ? loaded.matched_entries
    : (entries.length + (hasTable ? tableRows.length : 0))
  const visibleTotal=entries.length + (hasTable ? tableRows.length : 0)
  const showEntrySearch=Boolean(loaded&&(loaded.entries.length>5||(hasTable&&((loaded.total_table_rows??tableRows.length)>5||tableRows.length>0))||loaded.truncated||mentorFilter||query))
  return <Dialog title="资料与来源" className="sources-modal" onClose={onClose}>
    {focused?<div className="source-navigation"><button className="text-button" onClick={()=>{setBrowse(true);setMentorFilter('');setQuery('')}}>← 全部资料</button><span>引用 {sourceNumber(focused.id)}</span></div>:<p className="source-scope">{data.metadata.scope}</p>}
    {!focused&&data.sources.length>8&&<label className="source-search"><Search size={16}/><input aria-label="查找资料来源" placeholder="按老师、网站或来源查找" value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" className="icon-button source-search-clear" aria-label="清空来源查找" title="清空查找" onClick={()=>setQuery('')}><X size={13}/></button>}<span>{sources.length} 条</span></label>}
    <ol className="source-list" aria-label="引用资料">{sources.map(source => <li className={`source-row ${activeId === source.id ? 'highlighted' : ''}`} aria-current={activeId === source.id ? 'true' : undefined} key={source.id}>
      <span className="source-id">{sourceNumber(source.id)}</span>
      <div className="source-info"><h3>{focused?source.title:<button className="source-title-button" onClick={()=>{setActiveId(source.id);setMentorFilter('');setBrowse(false);setQuery('')}}>{source.title}</button>}</h3><p>{[source.kind,source.publisher,source.published_at?`发布 ${source.published_at}`:source.year,!source.url&&!data.metadata.colleges.includes(source.scope)&&source.scope].filter(Boolean).join(' · ')}</p>{source.url&&<div className="source-web"><a href={source.url} target="_blank" rel="noopener noreferrer">查看原始网页<ExternalLink size={12}/></a>{source.fetched_at&&<span>抓取 {new Date(source.fetched_at).toLocaleDateString('zh-CN')}</span>}</div>}</div>
    </li>)}</ol>
    {focused&&<div className="source-content">
      {mentorFilter&&<div className="source-filter-pill" role="status"><span>已按导师定位：<strong>{mentorFilter}</strong>{loaded?` · ${matchedTotal} 条相关`:''}</span><button type="button" className="text-button" onClick={()=>setMentorFilter('')}><X size={12} aria-hidden="true"/>{hasTable&&!entries.length?'查看本来源全部记录':'查看本来源全部摘要'}</button></div>}
      {error?<p className="form-error" role="alert">{error}</p>:!loaded?<p className="source-loading" role="status">载入资料内容…</p>:<>
        {(loaded.truncated || loaded.protection_notice) && (
          <div className="source-protection-banner" role="note" aria-label={loaded.truncated ? '预览截断与资料保护提示' : '资料访问保护提示'}>
            <div className="source-protection-head">
              <ShieldAlert size={15} aria-hidden="true"/>
              <strong>{loaded.truncated ? '已按摘要模式预览' : '资料使用说明'}</strong>
              {loaded.truncated && loaded.total_entries != null && (
                <span className="source-truncation-badge">显示前 {visibleTotal} / 共 {loaded.total_entries} 条</span>
              )}
            </div>
            {loaded.protection_notice && <p>{loaded.protection_notice}</p>}
          </div>
        )}
        {showEntrySearch&&<label className="source-search"><Search size={16}/><input aria-label="在本资料内查找" placeholder={hasTable&&!entries.length?'按导师姓名、学生或关键词查找表中内容':'输入导师姓名或关键词定位评价'} value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" className="icon-button source-search-clear" aria-label="清空资料内查找" title="清空查找" onClick={()=>setQuery('')}><X size={13}/></button>}<span>{loadingDetail?'检索中…':`${visibleTotal} 条`}</span></label>}
        {entries.map((entry,index)=><details className="source-entry" key={`${entry.title||index}-${index}`} open={entries.length<=3}><summary>{entry.title}{entry.rating!=null&&<small className="source-entry-rating" title="培养体验评分">{entry.rating} / 5</small>}</summary><div>{entry.text}</div></details>)}
        {!loadingDetail&&!entries.length&&(!hasTable||!tableRows.length)&&<p className="empty-state">{mentorFilter?`本来源中未直接检索到“${mentorFilter}”的相关记录，可点击上方“${hasTable?'查看本来源全部记录':'查看本来源全部摘要'}”或换关键词查找。`:'没有匹配的内容'}</p>}
        {hasTable&&tableRows.length>0&&<div className="source-data-table"><DataTable rows={tableRows} columns={loaded.table.columns} caption={loaded.table.title} hideSearch={showEntrySearch}/></div>}
        {loaded.note&&<p className="source-note">{loaded.note}</p>}
      </>}
    </div>}
    {!sources.length&&<p className="empty-state">没有匹配的来源</p>}
  </Dialog>
}

export function VaultUnlockDialog({ status, onUnlocked, onClose }) {
  const [key, setKey] = useState(''), [showKey, setShowKey] = useState(false), [unlocking, setUnlocking] = useState(null), [error, setError] = useState('')
  const inputRef = useRef()
  async function unlockBuiltin() {
    setUnlocking('builtin'); setError('')
    try {
      const result = await api('/vault/unlock', { method: 'POST', body: { mode: 'builtin' } })
      await onUnlocked(result)
    } catch (e) {
      setError(e.message)
    } finally {
      setUnlocking(null)
    }
  }
  async function unlockCustom(e) {
    e.preventDefault()
    const trimmed = key.trim()
    if (!trimmed) { setError('请输入解锁密钥'); inputRef.current?.focus(); return }
    setUnlocking('custom'); setError('')
    try {
      const result = await api('/vault/unlock', { method: 'POST', body: { key: trimmed, mode: 'custom' } })
      await onUnlocked(result)
    } catch (e) {
      setError(e.message)
    } finally {
      setUnlocking(null)
    }
  }
  return <Dialog title="解锁导师加密数据库" className="vault-unlock-modal" onClose={onClose}>
    <p className="modal-intro">仓库中的导师与评价数据集采用加密存储，请通过本开源项目内置解密或自定义密钥解锁后查看与检索。</p>
    <div className="vault-unlock-meta">
      <Lock size={14} aria-hidden="true"/>
      <span>{status?.cipher || 'AES-256-GCM+scrypt+Brotli'}</span>
      <span>·</span>
      <span>{status?.vaults || 6} 个加密数据集</span>
    </div>
    <div className="vault-unlock-builtin-card">
      <div>
        <strong>开源项目内置模式</strong>
        <p>使用北极星内置项目密钥直接解密随仓分发的开源加密库，无需额外配置密钥。</p>
      </div>
      <button type="button" className="primary-button" disabled={unlocking !== null} onClick={unlockBuiltin}>
        {unlocking === 'builtin' ? <><LoaderCircle className="spin" size={15}/>正在解锁…</> : '使用内置开源模式解锁'}
      </button>
    </div>
    <div className="vault-unlock-divider" aria-hidden="true"><span>或使用自定义密钥</span></div>
    <form className="settings-form" onSubmit={unlockCustom}>
      <label htmlFor="vault-unlock-key">自定义解锁密钥 (MENTOR_VAULT_KEY)</label>
      <div className="field-with-icon">
        <KeyRound size={15}/>
        <input ref={inputRef} id="vault-unlock-key" type={showKey ? 'text' : 'password'} value={key} onChange={e => setKey(e.target.value)} placeholder="输入至少 16 位自定义密钥" autoComplete="off" spellCheck={false}/>
        <button type="button" className="icon-button" aria-label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey(s => !s)}>{showKey ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
      </div>
      <small>适用于使用自定义 <code>MENTOR_VAULT_KEY</code> 封装的私有数据仓。</small>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="secondary-button" disabled={unlocking !== null} onClick={onClose}>暂不解锁</button>
        <button type="submit" className="secondary-button vault-unlock-submit" disabled={unlocking !== null || !key.trim()}>
          {unlocking === 'custom' ? <><LoaderCircle className="spin" size={15}/>验证中…</> : '验证密钥并解锁'}
        </button>
      </div>
    </form>
  </Dialog>
}

export function ShortcutHelp({ isMac = false, onClose }) {
  const mod = isMac ? '⌘' : 'Ctrl'
  const groups = [
    {
      title: '全局导航',
      items: [
        [[mod, 'K'], '切换到查看导师并聚焦搜索'],
        [[mod, 'N'], '开启新对话并聚焦输入框'],
        [[mod, 'B'], '折叠或展开左侧对话栏'],
        [[mod, ','], '打开模型与连接设置'],
        [['/'], '聚焦底部提问输入框'],
        [[mod, '/'], '打开或关闭快捷键说明'],
        [['?'], '快速查看快捷键说明（非输入状态）'],
        [['Esc'], '停止当前生成，或关闭弹窗/侧栏'],
      ],
    },
    {
      title: '对话与提问',
      items: [
        [['Enter'], '发送问题（生成中则加入发送队列）'],
        [[mod, 'Enter'], '生成中实时引导纠偏当前回答（Steer）'],
        [['Shift', 'Enter'], '在输入框中换行'],
        [['↑'], '空输入框时快速唤回上一条提问'],
        [['End'], '浏览长回答时跳回底部继续跟随'],
      ],
    },
    {
      title: '查看导师与档案',
      items: [
        [['↑', '↓'], '在速查结果列表中上下选择', '/'],
        [['Enter'], '打开当前高亮导师的完整档案'],
        [['Shift', 'Enter'], '直接向北极星提问当前导师'],
        [['←', '→'], '图表数据点与（聚焦分隔线后）侧栏宽度键盘调节', '/'],
      ],
    },
  ]
  return (
    <Dialog title="键盘快捷键" className="shortcuts-modal" onClose={onClose}>
      <div className="shortcut-groups">
        {groups.map(group => (
          <section className="shortcut-group" key={group.title}>
            <h3>{group.title}</h3>
            <ul>
              {group.items.map(([keys, desc, sep = '+']) => (
                <li key={desc}>
                  <span>{desc}</span>
                  <span className="shortcut-keys" aria-label={keys.join(sep === '/' ? ' 或 ' : ' 加 ')}>
                    {keys.map((k, idx) => (
                      <React.Fragment key={`${k}-${idx}`}>
                        {idx > 0 && <small aria-hidden="true">{sep}</small>}
                        <kbd>{k}</kbd>
                      </React.Fragment>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
