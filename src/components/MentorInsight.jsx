import React,{useCallback,useEffect,useRef,useState} from 'react'
import {AlertTriangle,ArrowLeft,BadgeCheck,BookOpen,Bookmark,Check,ChevronLeft,ChevronRight,Copy,ExternalLink,FileCheck2,GraduationCap,Info,Mail,MessageCircleQuestion,PenLine,Quote,ShieldAlert,Sparkles,Star,UserRoundSearch,Users} from 'lucide-react'
import {fingerprintAxes} from '../../lib/insights.js'
import {contactStatuses,maskStudentName} from '../../lib/fields.js'
import {usePolaris} from '../insights.jsx'
import {useWorkspace} from '../workspace.jsx'
import {useToast} from '../toast.jsx'
import {api} from '../api.js'
import {display,formatAcademicSummary,formatDisciplineText} from '../presentation.js'
import {copyTextToClipboard} from '../utils/clipboard.js'
import Dialog from './Dialog.jsx'
import ExportMenu from './ExportMenu.jsx'
import {DossierDetailSkeleton} from './Skeleton.jsx'

const toneIcon={good:BadgeCheck,bad:AlertTriangle,note:Info}
const SHORT_AXIS={reputation:'口碑',freedom:'自由',internship:'实习',funding:'经费',guidance:'指导',research:'科研'}

export function FlagChips({insight,limit=Infinity,tones=['bad','good','note'],skip=[],className=''}){
  const [expanded,setExpanded]=useState(false)
  if(!insight)return null
  const flags=insight.flags.filter(flag=>tones.includes(flag.tone)&&!skip.includes(flag.id)).toSorted((a,b)=>tones.indexOf(a.tone)-tones.indexOf(b.tone)||(a.scope==='团队')-(b.scope==='团队'))
  if(!flags.length)return null
  const shown=expanded||!Number.isFinite(limit)?flags:flags.slice(0,limit),rest=flags.length-shown.length
  const hiddenNames=rest>0?flags.slice(shown.length).map(f=>f.label).join('、'):''
  return <span className={'flag-chips '+className}>{shown.map(flag=>{const Icon=toneIcon[flag.tone];return <span key={flag.id} className={'flag-chip tone-'+flag.tone+(flag.scope==='团队'?' scope-team':'')} title={(flag.scope==='团队'?'来自所在团队的共同评价：':'')+flag.evidence.join('；')}><Icon size={11} aria-hidden="true"/>{flag.label}{flag.scope==='团队'&&<sup>组</sup>}</span>})}{rest>0&&<button type="button" className="flag-chip tone-more" aria-expanded={expanded} aria-label={`展开其余 ${rest} 项标签：${hiddenNames}`} title={`点击展开其余 ${rest} 项：${hiddenNames}`} onClick={event=>{event.preventDefault();event.stopPropagation();setExpanded(true)}}>展开 +{rest} 项</button>}</span>
}

export function MatchRing({match,size=44}){
  if(!match)return null
  const r=size/2-4,c=2*Math.PI*r,level=match.score>=75?'high':match.score>=55?'mid':'low'
  return <span className={'match-ring level-'+level} title={`画像契合度 ${match.score}%（据评价标签估算）${match.hits.length?'\n满足：'+match.hits.join('、'):''}${match.misses.length?'\n冲突：'+match.misses.join('、'):''}${match.unknown.length?'\n无记录：'+match.unknown.join('、'):''}`} style={{width:size,height:size}}>
    <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true"><circle cx={size/2} cy={size/2} r={r} className="ring-track"/><circle cx={size/2} cy={size/2} r={r} className="ring-value" strokeDasharray={`${c*match.score/100} ${c}`} transform={`rotate(-90 ${size/2} ${size/2})`}/></svg>
    <b>{match.score}{size>=36&&<small>%</small>}</b><span className="sr-only">画像契合度{match.score}%</span>
  </span>
}

export const radarColors=['var(--chart-primary, #1d4b8f)','#d97706','#0d9488','#7c3aed','#e11d48']
export function Radar({series,size=244,showLabels=true,active,onAxis}){
  const padX=showLabels?48:0,vbW=size+padX*2,cx=vbW/2,cy=size/2,radius=size/2-(showLabels?44:10),count=fingerprintAxes.length
  const point=(index,value)=>{const angle=-Math.PI/2+index*2*Math.PI/count,d=radius*value/5;return [cx+d*Math.cos(angle),cy+d*Math.sin(angle)]}
  const dashPatterns=[undefined,'6 3','2.5 2.5','8 3 2 3','4 2']
  return <svg className="radar" viewBox={`0 0 ${vbW} ${size}`} role="img" aria-label={'培养画像：'+series.map(item=>(item.name?item.name+' ':'')+fingerprintAxes.map(axis=>axis.label+(item.fingerprint[axis.key]?item.fingerprint[axis.key].value:'无记录')).join('，')).join('；')}>
    {[1,2,3,4,5].map(level=><polygon key={level} className={'radar-grid'+(level===5?' outer':'')} points={fingerprintAxes.map((_,index)=>point(index,level).join(',')).join(' ')}/>)}
    {fingerprintAxes.map((axis,index)=>{const [x,y]=point(index,5),[lx,ly]=point(index,5.95);return <g key={axis.key}><line className="radar-axis" x1={cx} y1={cy} x2={x} y2={y}/>{showLabels&&<text className={'radar-label'+(active===axis.key?' active':'')+(series.every(item=>!item.fingerprint[axis.key])?' empty':'')+(onAxis?' is-interactive':'')} x={lx} y={ly} textAnchor={Math.abs(lx-cx)<4?'middle':lx>cx?'start':'end'} dominantBaseline="middle" onClick={onAxis?()=>onAxis(axis.key):undefined}>{axis.label}</text>}</g>})}
    {series.map((item,seriesIndex)=>{
      const color=item.color||radarColors[seriesIndex%radarColors.length]
      const rawVals=fingerprintAxes.map(axis=>item.fingerprint[axis.key]?.value??null)
      const knownIndices=rawVals.map((v,i)=>v!=null?i:-1).filter(i=>i>=0)
      const knownPts=knownIndices.map(i=>point(i,rawVals[i]).join(',')).join(' ')
      const dash=series.length>1?dashPatterns[seriesIndex%dashPatterns.length]:undefined
      const fillOpacity=series.length>2?.06:series.length>1?.09:.16
      return <g key={seriesIndex} className="radar-series">
        {knownIndices.length>=3&&<polygon points={knownPts} fill={color} fillOpacity={fillOpacity} stroke={color} strokeWidth={series.length>1?'2.2':'2'} strokeDasharray={dash} strokeLinejoin="round"/>}
        {knownIndices.length===2&&<line x1={point(knownIndices[0],rawVals[knownIndices[0]])[0]} y1={point(knownIndices[0],rawVals[knownIndices[0]])[1]} x2={point(knownIndices[1],rawVals[knownIndices[1]])[0]} y2={point(knownIndices[1],rawVals[knownIndices[1]])[1]} stroke={color} strokeWidth="2.2" strokeDasharray={dash}/>}
        {rawVals.map((value,index)=>{
          if(value!=null){
            const [px,py]=point(index,value)
            return <circle key={index} cx={px} cy={py} r="3.6" style={{ fill: 'var(--surface, #fff)' }} stroke={color} strokeWidth="2"/>
          }
          if(series.length===1){
            const [mx,my]=point(index,0.6)
            return <circle key={`m-${index}`} cx={mx} cy={my} r="2.5" fill="none" stroke="var(--subtle, #94a3b8)" strokeWidth="1.2" strokeDasharray="2 1.5"/>
          }
          return null
        })}
      </g>
    })}
  </svg>
}

export function Stars({value}){
  if(value==null)return <span className="stars empty">暂无评分</span>
  return <span className={'stars rating-'+value} aria-label={`培养体验评分 ${value} / 5`}>{[1,2,3,4,5].map(n=><Star key={n} size={13} fill={n<=value?'currentColor':'none'} aria-hidden="true"/>)}<b>{value}</b></span>
}

export function Avatar({name,size=52,tone}){
  const palette=[['#5b6ee1','#4338ca'],['#6366f1','#4f46e5'],['#7c6ee6','#5b21b6'],['#3b82c4','#2b548f'],['#5279a8','#36537a'],['#6d72c3','#474b94']]
  const [top,bottom]=palette[[...name].reduce((sum,char)=>sum+char.charCodeAt(0),0)%palette.length]
  return <span className={'mentor-avatar'+(tone?' tone-'+tone:'')} style={{width:size,height:size,fontSize:size*.4,background:`linear-gradient(140deg,${top},${bottom})`}} aria-hidden="true">{name.slice(0,1)}</span>
}

function splitDirectionTags(str){
  return formatDisciplineText(str).split(/[、,，；;|\n]+/).map(s=>s.trim()).filter(Boolean)
}

export function MentorDossier({onAsk,busy}){
  const polaris=usePolaris(),w=useWorkspace(),toast=useToast(),target=polaris.dossier
  const insight=target?polaris.lookup(target):null
  const [detail,setDetail]=useState(null),[detailError,setDetailError]=useState(''),[axis,setAxis]=useState(null),[emailCopied,setEmailCopied]=useState(false)
  const [noteText,setNoteText]=useState(''),[noteState,setNoteState]=useState('idle')
  const noteDraftRef=useRef({text:'',dirty:false,key:null}),noteSavingRef=useRef(null),mountedRef=useRef(true)
  const emailTimer=useRef(null)
  const mutateFn=w?.mutate
  const savedItem=insight?w?.state?.items?.find(item=>item.key===insight.key):null
  const savedKey=savedItem?.key||null
  const savedKeyRef=useRef(savedKey)
  savedKeyRef.current=savedKey
  const flushDossierNote=useCallback(async(overrideDraft)=>{
    if(!mutateFn)return
    const draft=overrideDraft||noteDraftRef.current
    const key=overrideDraft?overrideDraft.key:(savedKeyRef.current&&draft.key===savedKeyRef.current?savedKeyRef.current:null)
    if(!key||!draft?.dirty)return
    const text=draft.text
    const sig=`${key}\0${text}`
    if(noteSavingRef.current===sig)return
    noteSavingRef.current=sig
    if(!overrideDraft&&mountedRef.current)setNoteState('saving')
    try{
      await mutateFn('/workbench/items/'+key,'PATCH',{note:text})
      if(!overrideDraft&&noteDraftRef.current.key===key&&noteDraftRef.current.text===text){
        noteDraftRef.current.dirty=false
        if(mountedRef.current)setNoteState('saved')
      }
    }catch{
      if(!overrideDraft&&mountedRef.current)setNoteState('error')
    }finally{
      if(noteSavingRef.current===sig)noteSavingRef.current=null
    }
  },[mutateFn])
  const flushNoteRef=useRef(flushDossierNote)
  flushNoteRef.current=flushDossierNote
  useEffect(()=>{
    mountedRef.current=true
    return()=>{
      mountedRef.current=false
      clearTimeout(emailTimer.current)
      if(noteDraftRef.current.dirty&&noteDraftRef.current.key&&savedKeyRef.current===noteDraftRef.current.key){
        void flushNoteRef.current({...noteDraftRef.current})
      }
    }
  },[])
  useEffect(()=>{
    if(noteDraftRef.current.dirty&&noteDraftRef.current.key&&noteDraftRef.current.key!==insight?.key){
      void flushNoteRef.current({...noteDraftRef.current})
    }
    setDetail(null);setDetailError('');setAxis(null);setEmailCopied(false)
    const initialNote=savedItem?.note||''
    noteDraftRef.current={text:initialNote,dirty:false,key:insight?.key||null}
    setNoteText(initialNote)
    setNoteState('saved')
    if(!insight?.key)return
    let current=true
    api('/workbench/mentors/'+insight.key).then(row=>{if(current){
      setDetail(row)
      if(!noteDraftRef.current.dirty&&row.note!=null&&noteDraftRef.current.key===insight.key){
        noteDraftRef.current={text:row.note,dirty:false,key:insight.key}
        setNoteText(row.note)
      }
    }}).catch(err=>{if(current)setDetailError(err?.message||'档案详情加载失败')})
    return()=>{current=false}
  },[insight?.key])
  useEffect(()=>{
    if(!savedItem||noteDraftRef.current.dirty||noteDraftRef.current.key!==savedItem.key)return
    if(savedItem.note!==noteDraftRef.current.text){
      noteDraftRef.current={text:savedItem.note||'',dirty:false,key:savedItem.key}
      setNoteText(savedItem.note||'')
      setNoteState('saved')
    }
  },[savedItem?.key, savedItem?.note])
  useEffect(()=>{
    if(!savedKey||!noteDraftRef.current.dirty)return
    const timer=setTimeout(()=>void flushDossierNote(),650)
    return()=>clearTimeout(timer)
  },[noteText, savedKey, flushDossierNote])
  async function copyEmail(){
    if(!insight?.email)return
    const ok=await copyTextToClipboard(insight.email)
    if(ok){
      setEmailCopied(true)
      clearTimeout(emailTimer.current)
      emailTimer.current=setTimeout(()=>setEmailCopied(false),1800)
      toast.success('邮箱已复制')
    }else{
      toast.error('复制邮箱失败，请手动复制')
    }
  }
  if(!target)return null
  const close=polaris.closeMentor
  const backLabel=polaris.previousDossier?`返回${polaris.previousDossier.name}`:polaris.dossierOrigin?.label||(w?.view?'返回候选库':'返回对话')
  const backBtn=<button type="button" className="dossier-back-btn" onClick={close}><ArrowLeft size={14} aria-hidden="true"/><span>{backLabel}</span></button>
  const originList=!polaris.previousDossier&&polaris.dossierOrigin?.list?.length>1?polaris.dossierOrigin:null
  const stepControls=originList?<div className="dossier-step-nav" role="group" aria-label="切换前后导师">
    <span className="dossier-step-pos" aria-hidden="true">{originList.index+1} / {originList.list.length}</span>
    <button type="button" className="icon-button dossier-step-btn" disabled={originList.index<=0} aria-label="上一位导师" title="上一位导师" onClick={()=>polaris.stepMentor(-1)}><ChevronLeft size={16}/></button>
    <button type="button" className="icon-button dossier-step-btn" disabled={originList.index>=originList.list.length-1} aria-label="下一位导师" title="下一位导师" onClick={()=>polaris.stepMentor(1)}><ChevronRight size={16}/></button>
  </div>:null
  if(!insight)return <Dialog title="导师档案" leading={backBtn} headerActions={stepControls} onClose={close}><p className="dossier-missing">暂未收录 {target.name} 的资料。</p></Dialog>

  const match=polaris.match(insight),saved=Boolean(savedItem)
  const bad=insight.flags.filter(flag=>flag.tone==='bad')
  const good=insight.flags.filter(flag=>flag.tone==='good')
  const notes=insight.flags.filter(flag=>flag.tone==='note'&&flag.id!=='doctoral'&&flag.label!=='可带博士')
  const visibleFlagCount=bad.length+good.length+notes.length
  const ask=text=>{polaris.dismissMentorAll();w?.close?.();onAsk?.(text)}
  const who=`${insight.name}（${insight.college}）`
  const axisInfo=axis&&insight.fingerprint[axis]
  const meaningfulAcademic=formatAcademicSummary(insight.academicSummary,insight.title)
  const facts=detail&&w?.state?w.state.fieldOptions.filter(field=>!['rating','green_flags','red_flags','actual_supervisor'].includes(field.key)&&detail[field.key]!=null&&detail[field.key]!==''):[]
  const hasStudentReviews=Boolean(insight.evidence.personal||insight.evidence.team||insight.rating!=null||(insight.evidence.sources>0&&insight.evidence.level!=='暂无评价')||bad.length||good.length)
  const officialOnly=!hasStudentReviews
  const supervisors=(()=>{
    const list=[]
    const seen=new Set()
    const push=(name,evidence)=>{
      const clean=String(name||'').trim()
      if(!clean||clean===insight.name||seen.has(clean))return
      seen.add(clean)
      list.push({name:clean,evidence:evidence||''})
    }
    if(Array.isArray(insight.supervisors)&&insight.supervisors.length){
      for(const s of insight.supervisors)push(s?.name,s?.evidence)
    }else if(insight.supervisor){
      const names=Array.isArray(insight.supervisor.names)&&insight.supervisor.names.length
        ? insight.supervisor.names
        : String(insight.supervisor.name||'').split(/[、,，/&\s]+/).filter(Boolean)
      for(const n of names)push(n,insight.supervisor.evidence)
    }
    return list
  })()
  const supervisorEvidence=insight.supervisor?.evidence||supervisors[0]?.evidence||''
  const admissionsText=[insight.doctoralPrograms,insight.admissions].filter(Boolean).map(formatDisciplineText).join('\n')
  const formatFactValue=field=>{
    if(['doctoral_evidence','profile_evidence','admissions','programs','research_evidence','research_areas'].includes(field.key))return formatDisciplineText(display(detail[field.key],field))
    if(field.key==='academic_summary')return formatAcademicSummary(detail[field.key],insight.title)||display(detail[field.key],field)
    return display(detail[field.key],field)
  }
  const bioText=formatDisciplineText(insight.biography)
  const projectsText=formatDisciplineText(insight.projects)
  const achievementsText=formatDisciplineText(insight.achievements)
  const officialCards=[
    bioText&&['个人简介',bioText],
    admissionsText&&['指导学科与招生',admissionsText],
    projectsText&&['主持科研项目',projectsText],
    achievementsText&&['代表性成果与奖项',achievementsText],
  ].filter(Boolean)

  const directionTags=splitDirectionTags(insight.directions)
  const keyTrainFacts=[
    detail?.internship&&['实习安排',detail.internship],
    detail?.stipend_text&&['补助标准',detail.stipend_text],
    detail?.management&&['日常管理',detail.management],
    detail?.graduation&&['毕业与去向',detail.graduation],
  ].filter(Boolean)

  const supplementCards=[
    admissionsText&&['指导学科与招生专业',admissionsText],
    meaningfulAcademic&&['学术与科研平台',meaningfulAcademic],
    insight.enrollmentSignal&&['生源与学生选择',insight.enrollmentSignal],
    bioText&&['教师简介',bioText],
    projectsText&&['科研项目',projectsText],
    achievementsText&&['代表性成果',achievementsText],
  ].filter(Boolean)

  const hasRichReviewFlags=bad.length+good.length>=4

  return <Dialog title="导师档案" leading={backBtn} headerActions={stepControls} className="dossier-modal" onClose={close}>
    <div className="dossier">
      <header className="dossier-hero">
        <div className="dossier-hero-top">
          <Avatar name={insight.name} size={56} tone={bad.length?'risk':undefined}/>
          <div className="dossier-identity">
            <div className="dossier-name-line">
              <h3>{insight.name}</h3>
              {insight.doctoral&&<span className="badge-doctoral"><GraduationCap size={12}/>博导</span>}
              {insight.title&&<span className="dossier-role-pill">{insight.title}</span>}
              <Stars value={insight.rating}/>
            </div>
            <p className="dossier-affil">
              <span>{[insight.college,insight.group].filter(Boolean).join(' · ')}</span>
              <span className={'evidence-level level-'+(officialOnly?'none':insight.evidence.level==='详实'?'rich':'some')}>
                <Sparkles size={11} aria-hidden="true"/>{officialOnly?'暂无学生评价 · 仅官网档案':`依据${insight.evidence.level} · ${insight.evidence.sources}个来源${insight.evidence.personal?' · 含个人评价':''}`}
              </span>
              {insight.students!=null&&<span className="dossier-roster-pill">2026名册 {insight.students}人（研{insight.exam??0} / 保{insight.recommended??0}）</span>}
            </p>
          </div>
          <div className="dossier-hero-side">
            {match&&<div className="dossier-match"><MatchRing match={match} size={46}/><small>契合度</small></div>}
            <ExportMenu variant="compact" label="导出档案" ariaLabel={`导出 ${insight.name} 导师档案`} formats={['pdf','docx','xlsx','md','txt']} getPayload={format => ({ kind: 'dossier', format, key: insight.key, name: insight.name, college: insight.college })} onSuccess={({ filename }) => w?.setMessage?.(`已导出 ${filename}`)} onError={err => w?.fail?.(err)} />
            {w?.state&&<button type="button" className={'dossier-save-btn'+(saved?' is-on':'')} disabled={w.pending} onClick={()=>w.saveMentor({key:insight.key,name:insight.name,college:insight.college}).catch(()=>{})}>
              <Bookmark size={14} fill={saved?'currentColor':'none'} aria-hidden="true"/>
              {saved?'已在候选库':'加入候选库'}
            </button>}
          </div>
        </div>
        {(directionTags.length>0||insight.email||insight.homepage)&&<div className="dossier-hero-bar">
          {directionTags.length>0&&<div className="dossier-dir-row">
            <b>研究方向</b>
            <div className="dossier-dir-tags">{directionTags.map(tag=><span key={tag} className="dossier-dir-tag">{tag}</span>)}</div>
          </div>}
          {(insight.email||insight.homepage)&&<div className="dossier-contact-links">
            {insight.email&&<span className="dossier-email-group"><a href={'mailto:'+insight.email} className="dossier-link-pill"><Mail size={12} aria-hidden="true"/>{insight.email}</a><button type="button" className={'dossier-copy-email'+(emailCopied?' is-copied':'')} aria-label="复制邮箱" title={`复制邮箱 ${insight.email}`} onClick={copyEmail}>{emailCopied?<Check size={12} aria-hidden="true"/>:<Copy size={12} aria-hidden="true"/>}</button></span>}
            {insight.homepage&&<a href={insight.homepage} target="_blank" rel="noopener noreferrer" className="dossier-link-pill"><ExternalLink size={12} aria-hidden="true"/>官网主页</a>}
          </div>}
        </div>}
      </header>

      {supervisors.length>0&&<div className="dossier-supervisor" role="note"><Users size={16}/><div><b>实际带教：{supervisors.map(s=>s.name).join('、')}</b>{supervisorEvidence&&<span>{supervisorEvidence}</span>}</div><div className="dossier-supervisor-links">{supervisors.map(sup=><button key={sup.name} type="button" className="text-button" onClick={()=>polaris.openMentor({name:sup.name,college:insight.college})}>看{sup.name}的档案</button>)}</div></div>}
      {insight.quote&&<blockquote className="dossier-quote"><Quote size={15} aria-hidden="true"/><p>{insight.quote}</p><cite>学生评价归纳</cite></blockquote>}

      {savedItem&&<section className="dossier-my-notes" aria-label="我的候选备注与联系进度">
        <div className="dossier-my-notes-head">
          <h4><Bookmark size={14} aria-hidden="true"/>我的候选记录</h4>
          <label className="dossier-status-select">
            <span>联系进度</span>
            <select aria-label="档案页联系进度" value={savedItem.status||'considering'} disabled={w.pending} onChange={event=>w.mutate('/workbench/items/'+insight.key,'PATCH',{status:event.target.value}).catch(()=>{})}>
              {Object.entries(contactStatuses).map(([key,label])=><option value={key} key={key}>{label}</option>)}
            </select>
          </label>
          {noteState!=='idle'&&<small className="dossier-note-status" role="status">{({saved:'已自动保存',editing:'编辑中…',saving:'保存中…',error:'保存失败'})[noteState]}</small>}
        </div>
        <textarea aria-label="档案页私人备注" rows={2} maxLength={2000} value={noteText} placeholder="顺手记下这位导师的套磁进展、面谈问题或个人判断…" onChange={event=>{const val=event.target.value;noteDraftRef.current={text:val,dirty:true,key:insight.key};setNoteText(val);setNoteState('editing')}} onBlur={flushDossierNote}/>
      </section>}

      {officialOnly?<section className="dossier-official" aria-label="学校官网学术档案">
        <div className="dossier-official-head"><h4><GraduationCap size={15}/>学校官网学术档案</h4><span>暂无学生匿名评价 · 提取自北邮教师主页</span></div>
        {officialCards.length>0?<div className="dossier-official-grid">{officialCards.map(([title,body])=><div key={title} className="dossier-official-card"><b>{title}</b><p>{body}</p></div>)}</div>:<div className="dossier-official-grid">
          <div className="dossier-official-card"><b>基础任职与资格</b><p>{[insight.college,insight.group,insight.title,insight.doctoral?'博士生导师':null].filter(Boolean).join(' · ')||'已收录官网基础档案'}</p></div>
          {(meaningfulAcademic||insight.directions)&&<div className="dossier-official-card"><b>学术与研究概况</b><p>{meaningfulAcademic||formatDisciplineText(insight.directions)}</p></div>}
          {insight.students!=null&&<div className="dossier-official-card"><b>2026 级招生名册</b><p>共 {insight.students} 人（统考 {insight.exam??0} 人 / 推免 {insight.recommended??0} 人）</p></div>}
          <div className="dossier-official-card"><b>进一步了解建议</b><p>该导师暂未收录学生匿名评价，建议点击下方按钮让北极星结合研究方向与同课题组资料做交叉分析，或查看官网主页与近期论文。</p></div>
        </div>}
      </section>:<div className="dossier-grid">
        <section className="dossier-radar">
          <div className="dossier-card-head"><h4>培养画像</h4><small>{Object.values(insight.fingerprint).filter(Boolean).length} / 6 维有记录</small></div>
          <Radar series={[{fingerprint:insight.fingerprint}]} size={208} active={axis} onAxis={key=>setAxis(axis===key?null:key)}/>
          <div className="radar-mini-pills" role="group" aria-label="六维分值速览">
            {fingerprintAxes.map(a=>{
              const val=insight.fingerprint[a.key]?.value
              return <button type="button" key={a.key} className={'radar-mini-pill'+(axis===a.key?' is-on':'')+(val==null?' is-empty':'')} onClick={()=>setAxis(axis===a.key?null:a.key)}>
                <span>{SHORT_AXIS[a.key]||a.label.slice(0,2)}</span>
                <strong>{val!=null?val:'—'}</strong>
              </button>
            })}
          </div>
          <p className="radar-hint">{axisInfo?<><b>{axisInfo.value} / 5 · </b>{axisInfo.evidence.join('；')||'依据评分'}</>:axis?'这一项暂无评价记录':'点击维度查看归纳依据；缺失项代表暂无评价记录。'}</p>
        </section>

        <div className="dossier-right-col">
          {visibleFlagCount>0&&<section className="dossier-flags">
            {bad.length>0&&<div className="flag-group tone-bad"><h4><ShieldAlert size={15}/>需要看清的风险 · {bad.length}</h4><ul>{bad.map(flag=><li key={flag.id}><b>{flag.label}</b>{flag.scope==='团队'&&<small>团队资料</small>}<span>{flag.evidence.map(text=>'“'+text+'”').join(' ')}</span></li>)}</ul></div>}
            {good.length>0&&<div className="flag-group tone-good"><h4><BadgeCheck size={15}/>学生认可的地方 · {good.length}</h4><ul>{good.map(flag=><li key={flag.id}><b>{flag.label}</b>{flag.scope==='团队'&&<small>团队资料</small>}<span>{flag.evidence.map(text=>'“'+text+'”').join(' ')}</span></li>)}</ul></div>}
            {notes.length>0&&<div className="flag-group tone-note"><h4><Info size={15}/>值得留意</h4><div className="flag-chips">{notes.map(flag=><span key={flag.id} className="flag-chip tone-note" title={flag.evidence.join('；')}>{flag.label}</span>)}</div></div>}
          </section>}

          {!hasRichReviewFlags&&keyTrainFacts.length>0&&<section className="dossier-bento-card">
            <h4><FileCheck2 size={14} aria-hidden="true"/>培养细节记录</h4>
            <dl className="dossier-kv-grid">{keyTrainFacts.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </section>}

          {!hasRichReviewFlags&&supplementCards.length>0&&<section className="dossier-bento-card dossier-bento-fill">
            <h4><BookOpen size={14} aria-hidden="true"/>学术背景与招生学科</h4>
            <div className="dossier-supp-list">
              {supplementCards.slice(0,4).map(([title,body])=><div key={title} className="dossier-supp-item"><b>{title}</b><p>{body}</p></div>)}
            </div>
          </section>}

          {!supplementCards.length&&!hasRichReviewFlags&&<section className="dossier-bento-card dossier-bento-fill">
            <h4><FileCheck2 size={14} aria-hidden="true"/>档案核验概览</h4>
            <div className="dossier-supp-list">
              <div className="dossier-supp-item">
                <b>数据交叉核验</b>
                <p>已汇总 {insight.evidence.sources} 份公开资料与评价记录{insight.group?`（所属团队：${insight.group}）`:''}。{insight.evidence.personal?'包含针对导师本人的培养体验反馈。':insight.evidence.team?'当前评价主要来自所在教研室/课题组整体反馈，建议面谈时进一步确认个人带教细节。':'可通过下方按钮让北极星深度检索对比同方向导师。'}</p>
              </div>
            </div>
          </section>}
        </div>
      </div>}

      {!officialOnly&&hasRichReviewFlags&&supplementCards.length>0&&<section className="dossier-bento-card">
        <h4><BookOpen size={14} aria-hidden="true"/>学术背景与招生学科</h4>
        <div className="dossier-supp-grid">
          {supplementCards.slice(0,4).map(([title,body])=><div key={title} className="dossier-supp-item"><b>{title}</b><p>{body}</p></div>)}
        </div>
      </section>}

      {detail?.roster_students?.length>0&&<section className="dossier-bento-card dossier-roster-card" aria-label="2026级名册学生">
        <div className="dossier-card-head">
          <h4><Users size={14} aria-hidden="true"/>2026级名册学生 · {detail.roster_students.length}人</h4>
          <small>研{insight.exam??0} / 保{insight.recommended??0}</small>
        </div>
        <ul className="dossier-roster-list">
          {detail.roster_students.map((student,idx)=><li key={`${student.student_name||'student'}-${idx}`} className="dossier-roster-item">
            <span className="roster-student-name">{maskStudentName(student.student_name)||'未具名学生'}</span>
            {student.program&&<span className="roster-student-prog">{student.program}</span>}
            <span className={`roster-type-badge ${student.admission_type==='exam'?'is-exam':'is-rec'}`}>{student.admission_type==='exam'?'考研':'保研'}</span>
            {student.score_first!=null&&<span className="roster-student-score">初试 {student.score_first}{student.score_total!=null?` · 总 ${display(student.score_total,{key:'score_total'})}`:''}</span>}
          </li>)}
        </ul>
      </section>}

      {onAsk&&<div className="dossier-ask" aria-label="让北极星继续">
        <button disabled={busy} onClick={()=>ask(`详细分析${who}适不适合我，结合我的画像，把优点和风险都讲清楚并列出评价依据。`)}><UserRoundSearch size={15}/>适合我吗？</button>
        <button disabled={busy} onClick={()=>ask(`${who}有哪些坑？把评价里的负面记录和限制条件都列出来，给出评价依据。`)}><ShieldAlert size={15}/>有什么坑？</button>
        <button disabled={busy} onClick={()=>ask(`找3–5位和${who}风格相似、但风险更少的导师，和他放在一起对比。`)}><MessageCircleQuestion size={15}/>找相似导师</button>
        <button disabled={busy} onClick={()=>ask(`帮我给${who}写一封套磁邮件，结合他的研究方向和我的画像，未提供的个人信息留空。`)}><PenLine size={15}/>写套磁信</button>
      </div>}

      {insight.key&&!detail&&!detailError&&<DossierDetailSkeleton/>}
      {detailError&&<p className="dossier-detail-error" role="status">{detailError}</p>}
      {facts.length>0&&<details className="dossier-facts" open={officialOnly&&!officialCards.length?true:undefined}><summary>查看原始档案字段与核验来源（{detail?.sources?.length||insight.evidence.sources} 项来源）</summary><dl>{facts.map(field=><div key={field.key}><dt>{field.label}</dt><dd>{formatFactValue(field)}</dd></div>)}</dl>{detail.sources?.length>0&&<p className="dossier-sources">来源：{detail.sources.map(source=>source.url?<a key={source.id} href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`查看来源：${source.title}（新标签页打开）`}>{source.title}</a>:<span key={source.id}>{source.title}</span>)}</p>}</details>}
    </div>
  </Dialog>
}

/** Side-by-side duel: overlaid fingerprints, per-axis winners and every risk in plain sight. */
export function DuelPanel({rows,compact=false}){
  const polaris=usePolaris()
  const people=rows.map(row=>({row,insight:polaris.lookup(row)})).filter(item=>item.insight)
  if(people.length<2)return null
  const isDup=insight=>people.filter(p=>p.insight.name===insight.name).length>1
  const series=people.map((item,index)=>({name:isDup(item.insight)?`${item.insight.name}（${item.insight.college.replace(/学院$/,'')}）`:item.insight.name,fingerprint:item.insight.fingerprint,color:radarColors[index%radarColors.length]}))
  const radarSeries=series.slice(0,5)
  const winners=fingerprintAxes.map(axis=>{
    const scored=people.map((item,index)=>({index,value:item.insight.fingerprint[axis.key]?.value})).filter(item=>item.value!=null)
    if(scored.length<2)return null
    const best=Math.max(...scored.map(item=>item.value)),top=scored.filter(item=>item.value===best)
    return top.length===1?{axis:axis.label,winnerKey:people[top[0].index].insight.key,value:best}:null
  }).filter(Boolean)
  const actualAdvisorNames=insight=>{
    if(Array.isArray(insight.supervisors)&&insight.supervisors.length)return insight.supervisors.map(s=>s?.name).filter(Boolean)
    if(Array.isArray(insight.supervisor?.names)&&insight.supervisor.names.length)return insight.supervisor.names.filter(Boolean)
    if(insight.supervisor?.name)return [insight.supervisor.name]
    return []
  }
  return <section className={'duel-panel'+(compact?' is-compact':'')} aria-label="导师对决">
    <div className="duel-radar"><Radar series={radarSeries} size={compact?224:252}/>
      <div className="duel-legend">{radarSeries.map((item,index)=><span key={index}><i style={{background:item.color}}/>{item.name}</span>)}</div>
      {series.length>radarSeries.length&&<p className="duel-cap-note">雷达图展示前 {radarSeries.length} 位，右侧列出全部 {series.length} 位对比</p>}
    </div>
    <div className="duel-people">{people.map(({insight},index)=>{
      const color=radarColors[index%radarColors.length]
      const won=winners.filter(item=>item.winnerKey===insight.key)
      const dup=isDup(insight)
      const supNames=actualAdvisorNames(insight)
      const hasReviewFlags=insight.flags.some(f=>f.tone==='bad'||f.tone==='good')
      const hasStudentReviews=Boolean(insight.evidence?.personal||insight.evidence?.team||insight.rating!=null||(insight.evidence?.sources>0&&insight.evidence?.level!=='暂无评价')||hasReviewFlags)
      const hasDuelHighlights=won.length>0||hasReviewFlags||supNames.length>0
      return <article className="duel-person" key={insight.key} style={{'--duel-color':color}}>
        <header><div className="duel-person-title"><button className="duel-name" onClick={()=>polaris.openMentor(insight)}>{insight.name}</button>{dup&&<small className="duel-college">{insight.college}</small>}</div><Stars value={insight.rating}/></header>
        {won.length>0&&<p className="duel-wins">胜出：{won.map(item=>item.axis).join('、')}</p>}
        <FlagChips insight={insight} tones={['bad']}/>
        <FlagChips insight={insight} tones={['good']}/>
        {supNames.length>0&&<p className="duel-supervisor">实际带教：{supNames.join('、')}</p>}
        {!hasStudentReviews?<p className="duel-empty-note">暂无学生评价 · 仅收录官网档案</p>:!hasDuelHighlights&&<p className="duel-empty-note">暂无突出优缺点标签，可点击姓名查看完整档案</p>}
      </article>
    })}</div>
  </section>
}
