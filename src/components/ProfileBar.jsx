import React,{useRef,useState} from 'react'
import {Pencil,RotateCcw,UserRound} from 'lucide-react'
import {profileChips,hasProfile} from '../../lib/profile.js'
import {usePolaris} from '../insights.jsx'
import Dialog from './Dialog.jsx'

function validateProfileScore(raw){
  const text=String(raw??'').trim()
  if(!text)return {valid:true,value:null,error:''}
  if(!/^\d+$/.test(text))return {valid:false,value:null,error:'请输入 0–500 之间的整数分数'}
  const num=Number(text)
  if(!Number.isFinite(num)||num<0||num>500)return {valid:false,value:null,error:'初试分数须在 0–500 之间'}
  return {valid:true,value:num,error:''}
}

function Choice({options,value,onChange,multiple=false,label}){
  const list=multiple?(Array.isArray(value)?value:[]):value
  const selected=item=>multiple?list.includes(item):list===item
  return <div className={'choice-row'+(options.length===8?' is-grid-4':'')} role="group" aria-label={label}>{options.map(option=><button type="button" key={option.value} className={'choice-chip'+(selected(option.value)?' selected':'')} aria-pressed={selected(option.value)} onClick={()=>onChange(multiple?(selected(option.value)?list.filter(item=>item!==option.value):[...list,option.value]):(selected(option.value)?null:option.value))}>{option.label}</button>)}</div>
}

export function ProfileEditor({onClose,colleges=[]}){
  const {profile,options,saveProfile,resetProfile}=usePolaris()
  const [draft,setDraft]=useState(()=>({stage:null,goal:null,score:'',program:'',colleges:[],musts:[],interests:'',notes:'',...profile,score:profile?.score!=null?String(profile.score):'',program:profile?.program||''}))
  const [error,setError]=useState(''),[scoreError,setScoreError]=useState(''),[saving,setSaving]=useState(false),[confirmReset,setConfirmReset]=useState(false)
  const scoreInputRef=useRef(null)
  const set=(key,value)=>setDraft(current=>({...current,[key]:value}))
  if(!options)return null
  function onScoreChange(raw){
    set('score',raw)
    const check=validateProfileScore(raw)
    setScoreError(check.error)
    if(error)setError('')
  }
  async function save(event){
    event.preventDefault()
    const check=validateProfileScore(draft.score)
    if(!check.valid){
      setScoreError(check.error)
      scoreInputRef.current?.focus()
      return
    }
    setScoreError('')
    setError('')
    setSaving(true)
    try{await saveProfile({...draft,score:check.value});onClose()}catch(e){setError(e.message)}finally{setSaving(false)}
  }
  return <Dialog title="我的择导画像" className="profile-modal" onClose={onClose}>
    <form className="profile-form" onSubmit={save} noValidate>
      <div className="profile-scroll-wrap">
        <div className="profile-scroll">
          <p className="modal-intro">对话默认参考以下偏好，可随时调整。</p>
          <label className="profile-label">报考方式</label><Choice label="报考方式" options={options.stage} value={draft.stage} onChange={value=>set('stage',value)}/>
          <label className="profile-label">读研目标</label><Choice label="读研目标" options={options.goal} value={draft.goal} onChange={value=>set('goal',value)}/>
          <div className="profile-inline">
            <label>初试分数<input ref={scoreInputRef} inputMode="numeric" maxLength={12} className={scoreError?'is-invalid':''} aria-invalid={Boolean(scoreError)} aria-describedby={scoreError?'profile-score-error':undefined} value={draft.score} onChange={event=>onScoreChange(event.target.value)} placeholder="可不填（0–500）"/>{scoreError&&<span id="profile-score-error" className="profile-field-error" role="alert">{scoreError}</span>}</label>
            <label>目标专业或代码<input value={draft.program} maxLength={120} onChange={event=>set('program',event.target.value)} placeholder="例如 085412"/></label>
          </div>
          <label className="profile-label">我看重</label><Choice label="我看重" multiple options={options.musts} value={draft.musts} onChange={value=>set('musts',value)}/>
          {colleges.length>0&&<><label className="profile-label">关注学院 <small>不选即全部</small></label><Choice label="关注学院" multiple options={colleges.map(value=>({value,label:value.replace('学院','')}))} value={draft.colleges} onChange={value=>set('colleges',value)}/></>}
          <label className="profile-label" htmlFor="profile-interests">感兴趣的方向</label>
          <input id="profile-interests" value={draft.interests} maxLength={120} onChange={event=>set('interests',event.target.value)} placeholder="例如 大模型安全、漏洞挖掘"/>
          <label className="profile-label" htmlFor="profile-notes">补充说明</label>
          <textarea id="profile-notes" value={draft.notes} maxLength={600} onChange={event=>set('notes',event.target.value)} placeholder="如：本科专业、实习或科研经历"/>
          {error&&<p className="form-error" role="alert">{error}</p>}
        </div>
      </div>
      <div className="profile-actions">
        {hasProfile(profile)&&<button type="button" className={'profile-reset-btn'+(confirmReset?' is-confirm':'')} disabled={saving} onClick={async()=>{if(!confirmReset){setConfirmReset(true);setTimeout(()=>setConfirmReset(false),4000);return}setSaving(true);try{await resetProfile();onClose()}catch(e){setError(e.message)}finally{setSaving(false)}}}><RotateCcw size={13}/>{confirmReset?'确认清空全部偏好？':'清空画像'}</button>}
        <button type="button" className="secondary-button" onClick={onClose}>取消</button>
        <button className="primary-button" disabled={saving||Boolean(scoreError)}>保存画像</button>
      </div>
    </form>
  </Dialog>
}

export function ProfileBar({colleges, inline=false, compact=false}){
  const {profile}=usePolaris(),[editing,setEditing]=useState(false)
  const chips=profileChips(profile)
  if(inline){
    return <>
      <button type="button" className={'profile-inline-trigger'+(chips.length?' has-profile':'')} onClick={()=>setEditing(true)} aria-label={chips.length?'编辑我的择导画像':'设置我的择导画像'} title={chips.length?'编辑我的择导画像':'设置我的择导画像（可选）'}>
        <UserRound size={12} aria-hidden="true"/><span>{chips.length?`画像 · ${chips.length}项`:'择导画像'}</span>
      </button>
      {editing&&<ProfileEditor colleges={colleges} onClose={()=>setEditing(false)}/>}
    </>
  }
  return <>
    <div className={'profile-bar'+(compact?' is-compact':'')}>
      <button type="button" className={'profile-pill'+(chips.length?'':' empty')} onClick={()=>setEditing(true)} aria-label={chips.length?'编辑我的择导画像':'设置我的择导画像'}>
        <UserRound size={13}/>{chips.length?<span className="profile-pill-chips">{chips.slice(0,5).map(chip=><i key={chip.key}>{chip.text}</i>)}{chips.length>5&&<i className="profile-chip-more">+{chips.length-5}</i>}</span>:<span>择导画像</span>}<Pencil size={11} className="profile-edit-icon"/>
      </button>
    </div>
    {editing&&<ProfileEditor colleges={colleges} onClose={()=>setEditing(false)}/>}
  </>
}
