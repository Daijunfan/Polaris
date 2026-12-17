import React,{memo,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowLeft,Bookmark,Check,ChevronRight,Columns3,ExternalLink,FileSpreadsheet,FolderPlus,LayoutGrid,Pencil,Plus,Search,Star,Table2,X} from 'lucide-react'
import DataTable from './DataTable.jsx'
import {DuelPanel,FlagChips} from './MentorInsight.jsx'
import DuelSnapshotModal,{cleanDirectionSummary} from './DuelSnapshotModal.jsx'
import {usePolaris} from '../insights.jsx'
import {AnalysisViews} from './AnalysisViews.jsx'
import {contactStatuses} from '../../lib/fields.js'
import {splitMentorColleges} from '../../lib/mentor-filters.js'
import {useWorkspace} from '../workspace.jsx'
import {api} from '../api.js'
import {display,formatAcademicSummary,formatDirectionLine,formatDisciplineText} from '../presentation.js'
import {Chart,pointColors} from './Charts.jsx'
import ExportMenu from './ExportMenu.jsx'
import { CORE_CS_COLLEGES } from '../utils/composer-tools.js'
import {WorkbenchDetailSkeleton,WorkbenchSkeleton} from './Skeleton.jsx'
import './workbench.css'

const statusNames=contactStatuses
const short=value=>{const str=String(value||'').replace(/\n/g,' ').trim();return str.length>240?str.slice(0,240)+'…':str}
const same=(a,b)=>a.key===b.key
const swallow=()=>{}

const WORKBENCH_TABLE_COLUMNS=[
  {key:'name',label:'导师'},
  {key:'college',label:'学院'},
  {key:'professional_title',label:'职称'},
  {key:'rating',label:'培养体验评分 / 5'},
  {key:'direction_summary',label:'研究方向'},
  {key:'internship',label:'实习情况'},
  {key:'stipend_text',label:'补助与支付条件'},
]

function CollegeChart({items,onCollege,active,linking,onLinkingChange}){
  const counts=useMemo(()=>{
    const allColleges=[...new Set(items.flatMap(item=>splitMentorColleges(item.college)))]
    return allColleges.map(college=>({college,count:items.filter(item=>splitMentorColleges(item.college).includes(college)).length})).sort((a,b)=>b.count-a.count)
  },[items])
  const max=Math.max(1,...counts.map(row=>row.count))
  return <section className="workspace-chart">
    <header>
      <h4>候选的学院分布</h4>
      <div className="workspace-chart-head-meta">
        <small>{items.length} 位已收藏导师</small>
        <label className="linking-toggle" title="勾选后点击学院同步写入联动分析条件">
          <input type="checkbox" checked={linking} onChange={event=>onLinkingChange(event.target.checked)}/>
          <span>联动名单</span>
        </label>
      </div>
    </header>
    {counts.map(row=><button key={row.college} title={row.college} className={'college-bar'+(active===row.college?' selected':'')} onClick={()=>onCollege(active===row.college?'':row.college)}><span>{row.college.replace(/学院$/,'')}</span><i><b style={{width:row.count/max*100+'%'}}/></i><strong>{row.count}</strong></button>)}
  </section>
}

function MentorCard({person,onDetail,list,activeList,inDuel,canAddDuel,onToggleDuel}){
  const w=useWorkspace(),polaris=usePolaris(),saved=w.state.items.some(item=>same(item,person))
  const fallbackSummary=formatAcademicSummary(person.academic_summary,person.professional_title)
  const rawDirections=person.personal_directions||person.research_areas||person.directions
  const directionText=(rawDirections?cleanDirectionSummary(formatDirectionLine(rawDirections)):'')||fallbackSummary
  const availableLists=saved?w.state.lists.filter(item=>!item.keys.includes(person.key)):[]
  return <article className={'mentor-tile'+(inDuel?' is-duel-selected':'')}>
    <header><div><button className="mentor-tile-name" onClick={()=>onDetail(person)}>{person.name}</button><small>{person.college}{person.group?' · '+person.group:''}</small></div><div className="tile-header-actions">{saved&&onToggleDuel&&<button type="button" className={'tile-duel-btn'+(inDuel?' is-on':'')} aria-pressed={inDuel} disabled={!inDuel&&!canAddDuel} title={inDuel?'移出雷达对决':canAddDuel?'加入雷达对决（最多5位）':'最多同时对决 5 位导师'} onClick={()=>onToggleDuel(person.key)}>{inDuel?<Check size={12} aria-hidden="true"/>:<Columns3 size={12} aria-hidden="true"/>}<span>{inDuel?'已选对决':'对决'}</span></button>}<button className={'tile-save'+(saved?' saved':'')} aria-label={(saved?'取消收藏 ':'收藏 ')+person.name} disabled={w.pending} onClick={()=>w.saveMentor(person).catch(swallow)}><Bookmark size={17} fill={saved?'currentColor':'none'}/></button></div></header>
    <div className="mentor-tile-tags">{person.rating!=null&&<span className="experience-score"><Star size={12}/>{person.rating} / 5<span>培养体验</span></span>}{person.professional_title&&<span className="mentor-degree">{person.professional_title}</span>}{person.can_supervise_doctoral&&<span className="mentor-degree is-doctoral">可指导博士</span>}{person.rating==null&&!person.professional_title&&!person.can_supervise_doctoral&&<span className="mentor-degree">官网档案</span>}{saved&&person.status&&<span className={'contact-state '+person.status}>{statusNames[person.status]}</span>}</div>
    <FlagChips insight={polaris.lookup(person)} tones={['bad','good']}/>
    {directionText&&<p className="mentor-directions" title={String(directionText)}>{short(directionText)}</p>}
    <dl className="mentor-tile-facts">{[['internship','实习'],['stipend_text','补助'],['management','管理']].filter(([key])=>person[key]).map(([key,label])=><div key={key}><dt>{label}</dt><dd title={String(person[key])}>{short(person[key])}</dd></div>)}</dl>
    {saved&&person.note&&<p className="mentor-note-preview">{person.note}</p>}
    <footer>{saved&&<button className="text-button" onClick={()=>onDetail(person)}>编辑备注与进度<ChevronRight size={13}/></button>}<button className="text-button" onClick={()=>polaris.openMentor(person)}>导师档案<ChevronRight size={13}/></button></footer>
    {saved&&list&&availableLists.length>0&&<select aria-label={'将'+person.name+'加入清单'} value="" disabled={w.pending} onChange={event=>{const id=event.target.value;if(id)w.mutate(now=>{const target=now.lists.find(item=>item.id===id);return {path:'/workbench/lists/'+id,method:'PATCH',body:{keys:[...new Set([...target.keys,person.key])]}}}).then(next=>w.setMessage('已加入'+next.lists.find(item=>item.id===id).name)).catch(swallow)}}><option value="">加入分类清单…</option>{availableLists.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>}
    {saved&&activeList&&<button className="remove-from-list" disabled={w.pending} onClick={()=>w.mutate(now=>({path:'/workbench/lists/'+activeList.id,method:'PATCH',body:{keys:now.lists.find(item=>item.id===activeList.id).keys.filter(key=>key!==person.key)}})).then(()=>w.setMessage('已移出'+activeList.name)).catch(swallow)}>移出这份清单</button>}
  </article>
}

function MentorDetail({person,onBack}){
  const w=useWorkspace(),polaris=usePolaris(),[detail,setDetail]=useState(null),[note,setNote]=useState(''),[loading,setLoading]=useState(true),[noteStatus,setNoteStatus]=useState('saved')
  const draft=useRef({note:'',dirty:false}),saving=useRef(null),mounted=useRef(true),draftKey='mentor-note-draft-'+person.key
  const saved=w.state.items.find(item=>same(item,person))
  const savedKey=saved?.key
  const savedKeyRef=useRef(savedKey)
  savedKeyRef.current=savedKey
  const saveNote=useCallback(async()=>{
    const key=savedKeyRef.current
    const text=draft.current.note
    if(!key||!draft.current.dirty||saving.current===text)return
    saving.current=text;if(mounted.current)setNoteStatus('saving')
    try{
      await w.mutate('/workbench/items/'+key,'PATCH',{note:text})
      if(draft.current.note===text){draft.current.dirty=false;sessionStorage.removeItem('mentor-note-draft-'+key);if(mounted.current)setNoteStatus('saved')}
    }catch{if(mounted.current)setNoteStatus('error')}
    finally{if(saving.current===text)saving.current=null}
  },[w.mutate])
  const saveNoteRef=useRef(saveNote)
  saveNoteRef.current=saveNote
  useEffect(()=>{let current=true;setLoading(true);api('/workbench/mentors/'+person.key).then(row=>{if(current){
    setDetail(row);const cached=sessionStorage.getItem(draftKey),text=cached??row.note,dirty=cached!==null&&cached!==row.note
    draft.current={note:text,dirty};setNote(text);setNoteStatus(dirty?'editing':'saved')
    if(cached!==null&&!dirty)sessionStorage.removeItem(draftKey)
  }}).catch(w.fail).finally(()=>{if(current)setLoading(false)});return()=>{current=false}},[person.key])
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(savedKeyRef.current)void saveNoteRef.current()}},[])
  useEffect(()=>{if(!draft.current.dirty||!savedKey)return;const timer=setTimeout(saveNote,650);return()=>clearTimeout(timer)},[note,savedKey,saveNote])
  return <div className="workspace-detail"><button className="workspace-back" onClick={onBack}><ArrowLeft size={15}/>返回候选</button><div className="detail-heading"><div><span className="section-eyebrow">{person.college}</span><h3>{person.name}</h3></div><div><ExportMenu variant="compact" label="导出档案" ariaLabel={`导出 ${person.name} 档案`} formats={['pdf','docx','xlsx','md','txt']} getPayload={format=>({kind:'dossier',format,key:person.key,name:person.name,college:person.college})} onSuccess={({filename})=>w.setMessage(`已导出 ${filename}`)} onError={w.fail}/><button className="secondary-button" disabled={w.pending} onClick={()=>w.saveMentor(person).catch(swallow)}><Bookmark size={15}/>{saved?'已收藏':'收藏导师'}</button><button className="primary-button" onClick={()=>polaris.openMentor(person)}>导师档案</button></div></div>
    {loading?<WorkbenchDetailSkeleton/>:detail&&<div className="detail-layout"><aside className="detail-notes"><h4>我的选择记录</h4>{saved?<><label htmlFor="mentor-contact-status">联系进度</label><select id="mentor-contact-status" value={saved.status} disabled={w.pending} onChange={event=>w.mutate('/workbench/items/'+person.key,'PATCH',{status:event.target.value}).catch(swallow)}>{Object.entries(statusNames).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select><label htmlFor="mentor-private-note">导师备注</label><textarea id="mentor-private-note" value={note} maxLength={2000} placeholder="记录你的方向、联系进展和需要比较的问题" onChange={event=>{const text=event.target.value;draft.current={note:text,dirty:true};sessionStorage.setItem(draftKey,text);setNote(text);setNoteStatus('editing')}} onBlur={saveNote}/><div className="detail-note-actions"><button className="primary-button" disabled={w.pending||!draft.current.dirty} onClick={saveNote}>{noteStatus==='error'?'重试保存':'保存备注'}</button><small role="status">{({saved:'已保存 · 自动保存',editing:'等待保存',saving:'保存中…',error:'尚未保存'})[noteStatus]}</small></div></>:<p>收藏这位导师后，可记录联系进度与个人备注。</p>}</aside><div className="detail-facts">{w.state.fieldOptions.filter(field=>detail[field.key]!=null&&detail[field.key]!=='').map(field=>{const value=['doctoral_evidence','profile_evidence','admissions','programs','research_evidence'].includes(field.key)?formatDisciplineText(display(detail[field.key],field)):['personal_directions','research_areas','directions'].includes(field.key)?cleanDirectionSummary(formatDirectionLine(display(detail[field.key],field))):field.key==='academic_summary'?formatAcademicSummary(detail[field.key],person.professional_title)||display(detail[field.key],field):display(detail[field.key],field);return <section key={field.key}><h4>{field.label}</h4><p>{value}</p></section>})}{person.student_count!=null&&<small>{w.state.rosterYear}年名册 · 全专业</small>}<section><h4>资料来源</h4><div className="detail-sources">{detail.sources.map(source=>source.url?<a href={source.url} target="_blank" rel="noopener noreferrer" key={source.id}>{source.title}<ExternalLink size={12}/></a>:<span key={source.id}>{source.title}{source.year?' · '+source.year:''}</span>)}</div></section></div></div>}
  </div>
}

export default memo(function WorkspaceLayer({active=true,onAsk,onOpenMentors,busy=false}){
  const w=useWorkspace(),[list,setList]=useState('all'),[query,setQuery]=useState(''),[college,setCollege]=useState(''),[status,setStatus]=useState(''),[sort,setSort]=useState('recent'),[discover,setDiscover]=useState(false),[directory,setDirectory]=useState({rows:[],total:0}),[finding,setFinding]=useState(false),[displayMode,setDisplayMode]=useState('cards'),[detail,setDetail]=useState(null),[name,setName]=useState(''),[naming,setNaming]=useState(null),[renamingList,setRenamingList]=useState(null),[dirPage,setDirPage]=useState(0),[visibleCount,setVisibleCount]=useState(36),[analysis,setAnalysis]=useState('ratings'),[rules,setRules]=useState([]),[matching,setMatching]=useState(null),[linking,setLinking]=useState(false),[chartCollege,setChartCollege]=useState('')
  const [duelKeys,setDuelKeys]=useState([]),[duelOpen,setDuelOpen]=useState(false)
  const body=useRef(null),cardsSentinel=useRef(null),positions=useRef(new Map()),scrollKey='library:'+(detail?.key||'')
  useLayoutEffect(()=>{if(body.current)body.current.scrollTop=positions.current.get(scrollKey)||0},[scrollKey,Boolean(w.state)])
  useEffect(()=>{if(!discover||!active)return;let current=true;setFinding(true);const timer=setTimeout(()=>api('/workbench/directory?q='+encodeURIComponent(query)+'&college='+encodeURIComponent(college)+'&offset='+dirPage+'&sort='+encodeURIComponent(sort)).then(result=>{if(current)setDirectory(result)}).catch(w.fail).finally(()=>{if(current)setFinding(false)}),180);return()=>{current=false;clearTimeout(timer)}},[discover,query,college,dirPage,sort,active])
  useEffect(()=>{if(!active){setDetail(null);setDiscover(false);setNaming(null);setRenamingList(null)}},[active])
  useEffect(()=>{setDirPage(0);setVisibleCount(36)},[query,college,status,list,sort])
  const state=w.state
  const all=state?.items||[]
  const activeList=state?.lists?.find(item=>item.id===list)
  const snapshots=state?.snapshots||[]

  const allByKey=useMemo(()=>new Map(all.map(item=>[item.key,item])),[all])
  const validDuelKeys=useMemo(()=>duelKeys.filter(k=>allByKey.has(k)),[duelKeys,allByKey])

  useEffect(()=>{
    if(validDuelKeys.length!==duelKeys.length)setDuelKeys(validDuelKeys)
  },[validDuelKeys,duelKeys.length])

  const shown=useMemo(()=>{
    if(discover)return directory.rows
    const rows=all.filter(item=>(!matching||matching.has(item.key))&&(list==='all'||activeList?.keys.includes(item.key))&&(!college||item.college===college||splitMentorColleges(item.college).includes(college))&&(!status||item.status===status)&&(!query||[item.name,item.college,item.personal_directions,item.research_areas,item.academic_summary,item.directions,item.professional_title,item.note].some(text=>text?.toLowerCase().includes(query.toLowerCase()))))
    return rows.toSorted((a,b)=>sort==='rating'?(b.rating??-1)-(a.rating??-1):sort==='stipend'?(b.stipend_monthly_min??-1)-(a.stipend_monthly_min??-1):sort==='name'?a.name.localeCompare(b.name,'zh-CN'):(b.addedAt||'').localeCompare(a.addedAt||''))
  },[all,directory,discover,list,activeList,college,status,query,sort,matching])

  const moneyRows=useMemo(
    ()=>shown.filter(row=>row.rating!=null&&Number.isFinite(row.stipend_monthly_min)).map(row=>({...row,stipend_record:row.stipend_monthly_min})),
    [shown],
  )
  const ratedRows=useMemo(()=>shown.filter(row=>row.rating!=null),[shown])
  const histogram=useMemo(()=>{
    const gradeTicks=ratedRows.length?[5,4,3,2,1].filter(g=>g<=Math.max(...ratedRows.map(r=>r.rating))&&g>=Math.min(...ratedRows.map(r=>r.rating))):[]
    return {type:'bar',title:'培养体验评分分布',x:'grade',y:['count'],rows:gradeTicks.map(rating=>({grade:rating+'分',count:ratedRows.filter(row=>row.rating===rating).length})),columns:[{key:'grade',label:'培养体验评分'},{key:'count',label:'导师人数'}]}
  },[ratedRows])
  const scatter=useMemo(
    ()=>({type:'scatter',title:'培养体验与月补助记录',x:'rating',y:['stipend_record'],color_by:'college',rows:moneyRows,columns:[{key:'name',label:'导师'},{key:'rating',label:'培养体验评分 / 5'},{key:'stipend_record',label:'月补助记录低值（元）'},{key:'college',label:'学院'},{key:'stipend_text',label:'补助与支付条件'}]}),
    [moneyRows],
  )
  const scatterColors=useMemo(()=>pointColors(scatter),[scatter])
  const tableRows=useMemo(()=>shown.map(row=>{
    const dir=row.personal_directions||row.research_areas||row.directions
    return {...row,direction_summary:(dir?cleanDirectionSummary(dir):'')||formatAcademicSummary(row.academic_summary,row.professional_title)||null}
  }),[shown])
  const distinctSavedColleges=useMemo(()=>new Set(all.flatMap(row=>splitMentorColleges(row.college))).size,[all])
  const inlineDuelRows=useMemo(()=>{
    const picked=validDuelKeys.map(k=>allByKey.get(k)).filter(Boolean)
    return picked.length>=2?picked:shown.slice(0,Math.min(5,shown.length))
  },[validDuelKeys,allByKey,shown])

  const toggleDuelKey=useCallback(key=>{
    setDuelKeys(prev=>{
      const clean=prev.filter(k=>allByKey.has(k))
      if(clean.includes(key))return clean.filter(k=>k!==key)
      if(clean.length>=5)return clean
      return [...clean,key]
    })
  },[allByKey])

  const hasMoreCards=Boolean(state)&&!discover&&displayMode==='cards'&&shown.length>visibleCount
  useEffect(()=>{
    if(!active||!hasMoreCards||!cardsSentinel.current||!body.current||typeof IntersectionObserver==='undefined')return
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting))setVisibleCount(value=>Math.min(shown.length,value+36))
    },{root:body.current,rootMargin:'480px 0px'})
    observer.observe(cardsSentinel.current)
    return()=>observer.disconnect()
  },[active,hasMoreCards,shown.length,visibleCount])

  if(!state)return <section className="app-page-panel library-page" aria-labelledby="library-page-title"><header className="page-header"><h2 id="library-page-title">候选库</h2></header><div className="workbench-body">{w.error?<><p className="workspace-error">{w.error}</p><button className="secondary-button" onClick={w.refresh}>重试</button></>:<WorkbenchSkeleton/>}</div></section>

  function startName(kind){setRenamingList(null);setName('');setNaming(kind)}
  function startRenameList(item){setRenamingList(item);setName(item.name);setNaming('rename-list')}
  function cancelNaming(){setNaming(null);setRenamingList(null);setName('')}
  function applyRules(filters,result){if(result){setMatching(new Set(result.keys));setRules(filters);return}api('/workbench/analyze',{method:'POST',body:{filters}}).then(result=>{setMatching(new Set(result.keys));setRules(filters)}).catch(w.fail)}
  function linkCollege(value){setChartCollege(value);if(linking){const next=rules.filter(rule=>rule.field!=='college');if(value)next.push({field:'college',op:'contains',value});applyRules(next)}else{setCollege(value)}}
  function saveName(){
    const trimmed=name.trim()
    if(!trimmed){w.fail(new Error('名称不能为空'));return}
    if(naming==='rename-list'&&renamingList){
      if(trimmed===renamingList.name){cancelNaming();return}
      if(state.lists.some(item=>item.id!==renamingList.id&&item.name===trimmed)){w.fail(new Error('已存在同名清单，请换一个名称'));return}
      w.mutate('/workbench/lists/'+renamingList.id,'PATCH',{name:trimmed}).then(()=>{cancelNaming();w.setMessage('已重命名清单')}).catch(swallow)
      return
    }
    const kind=naming;w.mutate('/workbench/'+kind,'POST',{name:trimmed,...(kind==='views'?{filters:rules}:{})}).then(()=>{cancelNaming();w.setMessage('已保存')}).catch(swallow)
  }
  function openDuelModal(){
    if(validDuelKeys.length<2){
      const initKeys=(shown.length>=2?shown:all).slice(0,Math.min(4,Math.max(shown.length,all.length))).map(item=>item.key)
      setDuelKeys(initKeys)
    }
    setDuelOpen(true)
  }
  async function exportLibraryHtml(){
    await w.exportReport('html',undefined,'library',shown.map(row=>row.key),{silentError:true,throwOnError:true})
    return {filename:'导师候选库.html'}
  }

  const effectiveAnalysis=analysis==='duel'&&shown.length<2?(ratedRows.length?'ratings':'money'):analysis==='ratings'&&!ratedRows.length&&shown.length>=2?'duel':analysis

  return <section className="app-page-panel library-page" aria-labelledby="library-page-title"><header className="page-header"><h2 id="library-page-title">候选库</h2></header><div className="workbench-body" ref={body} onScroll={event=>{const el=event.currentTarget;positions.current.set(scrollKey,el.scrollTop);if(hasMoreCards&&el.scrollHeight-el.scrollTop-el.clientHeight<480)setVisibleCount(value=>Math.min(shown.length,value+36))}}>
    {<>
      {w.error&&<div className="workspace-error" role="alert">{w.error}<button aria-label="关闭工作台提示" onClick={()=>w.setError('')}><X size={14}/></button></div>}
      {(naming==='lists'||naming==='rename-list')&&<form className="workspace-name-form" onSubmit={event=>{event.preventDefault();saveName()}}><label htmlFor="workspace-object-name">{naming==='rename-list'?'重命名清单':'清单名称'}</label><input id="workspace-object-name" autoFocus value={name} onChange={event=>setName(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();cancelNaming()}}} placeholder="输入清单名称" maxLength={80}/><button className="primary-button" disabled={!name.trim()||w.pending}>保存</button><button type="button" className="secondary-button" onClick={cancelNaming}>取消</button></form>}
      {(detail?<MentorDetail person={detail} onBack={()=>setDetail(null)}/>:<>
        <div className="workspace-summary"><div><span>已收藏候选</span><strong>{all.length}</strong></div><div><span>涉及学院</span><strong>{distinctSavedColleges}</strong></div><div><span>重点联系</span><strong>{all.filter(row=>row.status==='priority').length}</strong></div><div className="workspace-summary-actions">{all.length>=2&&<button type="button" className="secondary-button workspace-duel-trigger" onClick={openDuelModal}><Columns3 size={14}/>{validDuelKeys.length>=2?`雷达对决 (${validDuelKeys.length})`:'雷达对决 · 快照'}</button>}{onOpenMentors&&<button type="button" className="secondary-button" onClick={()=>onOpenMentors()}><Search size={14}/>多维查看导师</button>}<button className="primary-button" onClick={()=>{setDiscover(value=>!value);setQuery('');setStatus('')}}>{discover?<ArrowLeft size={15}/>:<Plus size={15}/>}{discover?'返回已收藏':'添加导师'}</button></div></div>
        <div className="workspace-library-layout"><aside className="workspace-lists"><button className={list==='all'?'selected':''} onClick={()=>{setList('all');setDiscover(false)}}><Bookmark size={14}/>全部候选<span>{all.length}</span></button>{state.lists.map(item=><div className="workspace-list-line" key={item.id}><button className={list===item.id?'selected':''} title="双击可重命名清单" onClick={()=>{setList(item.id);setDiscover(false)}} onDoubleClick={()=>startRenameList(item)}>{item.name}<span>{item.keys.length}</span></button><button type="button" className="list-rename" aria-label={'重命名清单 '+item.name} title="重命名清单" onClick={()=>startRenameList(item)}><Pencil size={12}/></button><button type="button" className="list-delete" aria-label={'删除清单 '+item.name} title="删除清单" onClick={()=>{w.mutate('/workbench/lists/'+item.id,'DELETE').then(()=>{if(renamingList?.id===item.id)cancelNaming();setList('all');w.setMessage(`已删除清单「${item.name}」`)}).catch(swallow)}}><X size={12}/></button></div>)}<button className="new-list-button" onClick={()=>startName('lists')}><FolderPlus size={14}/>新建清单</button></aside>
        <div className="workspace-library-main"><div className="workspace-toolbar"><label className="workspace-search"><Search size={15}/><input aria-label={discover?'查找要添加的导师':'搜索收藏导师'} placeholder={discover?'姓名、方向或学院':'搜索姓名、方向或备注'} value={query} onChange={event=>setQuery(event.target.value)}/></label><select aria-label="按学院筛选候选" value={college} onChange={event=>setCollege(event.target.value)}><option value="">全部学院</option>{CORE_CS_COLLEGES.map(value=><option key={value}>{value}</option>)}</select>{!discover&&<select aria-label="按联系状态筛选" value={status} onChange={event=>setStatus(event.target.value)}><option value="">全部进度</option>{Object.entries(statusNames).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select>}<select aria-label="候选排序" value={sort} onChange={event=>setSort(event.target.value)}><option value="recent">{discover?'综合排序':'最近收藏'}</option><option value="rating">培养体验评分</option><option value="stipend">补助记录低值</option><option value="name">姓名拼音</option></select>{!discover&&<ExportMenu variant="compact" label="导出报告" ariaLabel="多格式导出候选列表" disabled={!shown.length} showPresets={true} formats={['xlsx','pdf','docx','html','md','txt']} getPayload={format=>({kind:'mentors',format,keys:shown.map(row=>row.key),includeNotes:true,title:activeList?`${activeList.name} · 候选清单`:'我的候选库导师清单'})} onCustomFormat={fmt=>fmt==='html'?exportLibraryHtml():null} onSuccess={({filename})=>w.setMessage(`已导出 ${filename}`)} onError={w.fail}/>}{!discover&&<button type="button" className="workspace-export-data" aria-label="导出当前结果" title="快速下载当前筛选结果为 CSV 表格" disabled={!shown.length} onClick={()=>w.exportReport('csv',undefined,'library',shown.map(row=>row.key))}><FileSpreadsheet size={13}/><span>CSV</span></button>}<div className="view-switch" role="group" aria-label="候选展示模式"><button type="button" aria-label="候选卡片视图" aria-pressed={displayMode==='cards'} className={displayMode==='cards'?'selected':''} onClick={()=>setDisplayMode('cards')}><LayoutGrid size={14}/></button><button type="button" aria-label="候选表格视图" aria-pressed={displayMode==='table'} className={displayMode==='table'?'selected':''} onClick={()=>setDisplayMode('table')}><Table2 size={14}/></button></div></div>
        {!discover&&all.length>0&&<AnalysisViews rules={rules} setRules={setRules} onApply={applyRules} onClear={()=>{setRules([]);setMatching(null);setChartCollege('')}} onSave={()=>startName('views')} namingView={naming==='views'} viewName={name} onViewNameChange={setName} onSubmitViewName={saveName} onCancelViewName={cancelNaming}/>}
        {!discover&&validDuelKeys.length>0&&<div className="workbench-duel-bar" role="region" aria-label="已选雷达对决导师">
          <span>已选 <b>{validDuelKeys.length}</b> / 5 位参与对决：{validDuelKeys.map(k=>allByKey.get(k)?.name).filter(Boolean).join('、')}</span>
          <div className="workbench-duel-bar-actions">
            <button type="button" className="text-button" onClick={()=>setDuelKeys([])}>清空</button>
            <button type="button" className="primary-button" disabled={validDuelKeys.length<2} onClick={openDuelModal}><Columns3 size={13}/>开始雷达对决</button>
          </div>
        </div>}
        <div className="workspace-results-heading"><h4>{discover?'查找导师':activeList?.name||'全部候选'}</h4><span>{finding?'查找中…':discover?`${directory.total} 位匹配 · 本页 ${shown.length} 位`:`${shown.length} 位导师`}</span></div>
        {discover&&finding&&!shown.length?<WorkbenchSkeleton cards={6} withSummary={false}/>:!shown.length?<div className="workspace-empty"><Bookmark size={26}/><h4>{discover?'没有匹配的导师':query?`没有符合“${query}”的候选`:college||status||matching?'没有匹配的候选':activeList?'清单为空':'候选库为空'}</h4><p>{discover?'试试其他关键词。':query||college||status||matching?'可调整筛选条件或一键清空当前搜索。':activeList?'从全部候选中添加导师。':'从对话或查看导师收藏后展示在此。'}</p>{!discover&&(query||college||status||matching)?<button type="button" className="secondary-button" onClick={()=>{setQuery('');setCollege('');setStatus('');setMatching(null);setChartCollege('');setRules([])}}>清空搜索与筛选</button>:!discover&&<button className="primary-button" onClick={()=>activeList?setList('all'):setDiscover(true)}>{activeList?'查看全部候选':'查找导师'}<ChevronRight size={14}/></button>}</div>:displayMode==='table'?<DataTable rows={tableRows} columns={WORKBENCH_TABLE_COLUMNS} purpose="comparison" layout="table" pageSize={discover?30:12} caption="我的候选导师"/>:<div className="mentor-tile-grid">{shown.slice(0,discover?30:visibleCount).map(person=><MentorCard key={person.key} person={person} onDetail={setDetail} list={state.lists.length>0} activeList={activeList} inDuel={!discover&&validDuelKeys.includes(person.key)} canAddDuel={validDuelKeys.length<5} onToggleDuel={!discover?toggleDuelKey:undefined}/>)}</div>}
        {discover?<div className="workspace-pagination"><span>{directory.total?dirPage+1:0}–{Math.min(dirPage+30,directory.total)} / {directory.total}</span><button className="secondary-button" disabled={!dirPage||finding} onClick={()=>setDirPage(Math.max(0,dirPage-30))}>上一页导师</button><button className="secondary-button" disabled={directory.next_offset==null||finding} onClick={()=>setDirPage(directory.next_offset)}>下一页导师</button></div>:hasMoreCards&&<div ref={cardsSentinel} className="qs-sentinel" aria-hidden="true"/>}
        {!discover&&all.length>0&&<div className="workspace-analytics"><CollegeChart items={all} active={linking?chartCollege:college} onCollege={linkCollege} linking={linking} onLinkingChange={setLinking}/>{(ratedRows.length>0||shown.length>=2)&&<section className="workspace-chart"><header><h4>{effectiveAnalysis==='duel'?'多导师雷达对决':effectiveAnalysis==='ratings'?'培养体验评分分布':'评分与月补助记录'}</h4><div className="workspace-chart-head-meta"><select aria-label="候选分析图表" value={effectiveAnalysis} onChange={event=>setAnalysis(event.target.value)}>{ratedRows.length>0&&<option value="ratings">评分分布</option>}{shown.length>=2&&<option value="duel">多导师雷达对决</option>}{(moneyRows.length>=2||effectiveAnalysis==='money')&&<option value="money">评分与补助</option>}</select><small>{effectiveAnalysis==='duel'?`${inlineDuelRows.length} 位对决`:effectiveAnalysis==='ratings'?`${ratedRows.length} 位导师`:`${moneyRows.length} 位导师`}</small>{shown.length>=2&&<button type="button" className="text-button" onClick={openDuelModal}>全屏对决与快照 →</button>}</div></header>{effectiveAnalysis==='duel'?<DuelPanel rows={inlineDuelRows} compact/>:effectiveAnalysis==='ratings'?<Chart artifact={histogram}/>:moneyRows.length?<>{scatterColors?.entries?.length>1&&<div className="chart-legend"><b>{scatterColors.label}</b>{scatterColors.entries.map((e,i)=><span key={i}><i style={{background:e.color}}/>{e.label}</span>)}</div>}<Chart artifact={scatter} colors={scatterColors}/></>:<p className="workspace-chart-empty">当前筛选没有可绘制的数据。</p>}</section>}</div>}
        </div></div>
      </>)}
      {duelOpen&&<DuelSnapshotModal all={all} validDuelKeys={validDuelKeys} snapshots={snapshots} onToggleDuelKey={toggleDuelKey} onSetDuelKeys={setDuelKeys} onClose={()=>setDuelOpen(false)} w={w}/>}
    </>}
  </div></section>
})
