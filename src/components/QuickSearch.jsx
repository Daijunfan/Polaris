import React,{memo,useCallback,useDeferredValue,useEffect,useMemo,useRef,useState} from 'react'
import { isImeComposing } from '../utils/keyboard.js'
import {Bookmark,Check,ChevronDown,CornerDownLeft,GraduationCap,MessageCircleQuestion,RotateCcw,Search,Sparkles,X} from 'lucide-react'
import {Avatar,FlagChips,MatchRing,Stars} from './MentorInsight.jsx'
import ExportMenu from './ExportMenu.jsx'
import {usePolaris} from '../insights.jsx'
import {useWorkspace} from '../workspace.jsx'
import {nameVariants} from '../../lib/insights.js'
import {maskStudentName} from '../../lib/fields.js'
import {MENTOR_FILTER_GROUPS,MENTOR_FILTER_MAP,computeFacetCounts,filterMentors,shortCollegeName,splitMentorColleges} from '../../lib/mentor-filters.js'
import {formatDirectionLine} from '../presentation.js'
import {loadQuickSearchSessionFilters,saveQuickSearchSessionFilters} from '../quick-search-session.js'
import {QuickSearchSkeleton} from './Skeleton.jsx'

const PRIORITY_COLLEGES=['网络空间安全学院','计算机学院','人工智能学院','软件学院']
const HOT_FILTER_IDS=['internship_ok','no_clock','no_paper','doctoral','dir_llm','dir_6g']
const INITIAL_BATCH=48
const LOAD_BATCH=60

const QuickSearchRow=memo(function QuickSearchRow({item,idx,isActive,saved,match,matchedStudents,canSave,canAsk,busy,onHover,onOpen,onSave,onAsk}){
  const bad=item.flags?.some(f=>f.tone==='bad')
  const directionLine=item.directions?formatDirectionLine(String(item.directions)):''
  return <li data-qs-item className={'qs-item'+(isActive?' active':'')} onPointerEnter={()=>onHover(idx)}>
    <button type="button" className="qs-item-main" aria-current={isActive?'true':undefined} onClick={()=>onOpen(item,idx)}>
      <Avatar name={item.name} size={40} tone={bad?'risk':undefined}/>
      <div className="qs-item-body">
        <div className="qs-item-title">
          <strong>{item.name}</strong>
          {item.doctoral&&<span className="badge-doctoral"><GraduationCap size={11}/>博导</span>}
          {item.title&&<span className="qs-role">{item.title}</span>}
          <small>{item.college}{item.group?' · '+item.group:''}</small>
          <Stars value={item.rating}/>
        </div>
        {matchedStudents&&matchedStudents.length>0&&<span className="qs-student-match">2026名册学生：{matchedStudents.slice(0,4).join('、')}{matchedStudents.length>4?` 等${matchedStudents.length}人`:''}</span>}
        <FlagChips insight={item} tones={['bad','good']}/>
        {directionLine&&<p className="qs-directions" title={directionLine}>{directionLine}</p>}
      </div>
      {match&&<MatchRing match={match} size={36}/>}
    </button>
    <div className="qs-item-actions">
      {canSave&&<button type="button" className={'qs-save-btn'+(saved?' is-on':'')} title={saved?'移出候选库':'收藏到候选库'} aria-label={(saved?'取消收藏 ':'收藏 ')+item.name} onClick={()=>onSave(item)}><Bookmark size={13} fill={saved?'currentColor':'none'} aria-hidden="true"/><span aria-hidden="true">{saved?'已藏':'收藏'}</span></button>}
      {canAsk&&<button type="button" className="icon-button" disabled={busy} title={`向北极星提问 ${item.name}`} aria-label={`向北极星提问 ${item.name}`} onClick={()=>onAsk(item)}><MessageCircleQuestion size={14}/></button>}
      <button type="button" className="qs-open-btn" onClick={()=>onOpen(item,idx)}>档案<CornerDownLeft size={12}/></button>
    </div>
  </li>
})

export default memo(function QuickSearch({active=true,focusSignal=0,onAsk,busy=false}){
  const polaris=usePolaris(),w=useWorkspace()
  const sessionInit=useMemo(()=>loadQuickSearchSessionFilters(),[])
  const init=sessionInit||{}
  const [query,setQuery]=useState('')
  const deferredQuery=useDeferredValue(query)
  const [selectedColleges,setSelectedColleges]=useState(init.selectedColleges||[])
  const [selectedFilters,setSelectedFilters]=useState(init.selectedFilters||[])
  const [directionMode,setDirectionMode]=useState(init.directionMode||'and')
  const [openCategory,setOpenCategory]=useState(null)
  const [activeIndex,setActiveIndex]=useState(0)
  const [limitCount,setLimitCount]=useState(INITIAL_BATCH)
  const inputRef=useRef(null),listRef=useRef(null),sentinelRef=useRef(null),mountedRef=useRef(false),filterAreaRef=useRef(null),keyboardNavRef=useRef(false)
  useEffect(()=>{if(active && (typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(pointer: fine)').matches))inputRef.current?.focus({preventScroll:true})},[active])
  useEffect(()=>{if(focusSignal>0&&active){inputRef.current?.focus({preventScroll:true});inputRef.current?.select?.()}},[focusSignal,active])
  useEffect(()=>{
    if(!openCategory)return
    const onPointerDown=e=>{if(filterAreaRef.current&&!filterAreaRef.current.contains(e.target))setOpenCategory(null)}
    const onEsc=e=>{if(e.key==='Escape')setOpenCategory(null)}
    document.addEventListener('pointerdown',onPointerDown)
    document.addEventListener('keydown',onEsc)
    return()=>{document.removeEventListener('pointerdown',onPointerDown);document.removeEventListener('keydown',onEsc)}
  },[openCategory])
  useEffect(()=>{saveQuickSearchSessionFilters({selectedColleges,selectedFilters,directionMode})},[selectedColleges,selectedFilters,directionMode])

  const allMentors=useMemo(()=>Object.values(polaris.insights||{}),[polaris.insights])
  const colleges=useMemo(()=>{
    const totals=new Map()
    for(const item of allMentors){
      for(const clean of splitMentorColleges(item.college)){
        totals.set(clean,(totals.get(clean)||0)+1)
      }
    }
    return PRIORITY_COLLEGES.filter(c=>totals.has(c))
  },[allMentors])

  const toggleFilter=id=>setSelectedFilters(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id])
  const toggleCollege=c=>setSelectedColleges(prev=>prev.includes(c)?prev.filter(x=>x!==c):[...prev,c])
  const clearAllFilters=()=>{setSelectedFilters([]);setSelectedColleges([]);setDirectionMode('and');saveQuickSearchSessionFilters({selectedColleges:[],selectedFilters:[],directionMode:'and'})}

  const {filterCounts,collegeCounts}=useMemo(
    ()=>computeFacetCounts(allMentors,{query:deferredQuery,colleges:selectedColleges,filters:selectedFilters,directionMode,collegeList:colleges}),
    [allMentors,deferredQuery,selectedColleges,selectedFilters,directionMode,colleges]
  )

  const groupSelectedCounts=useMemo(()=>{
    const counts={conditions:0,qualifications:0,directions:0}
    for(const id of selectedFilters){
      const g=MENTOR_FILTER_MAP.get(id)?.group
      if(g&&counts[g]!=null)counts[g]++
    }
    return counts
  },[selectedFilters])

  const selectedDirectionCount=groupSelectedCounts.directions

  const orFallbackCount=useMemo(()=>{
    if(selectedDirectionCount<2||directionMode!=='and')return 0
    return filterMentors(allMentors,{query:deferredQuery,colleges:selectedColleges,filters:selectedFilters,directionMode:'or'}).length
  },[allMentors,deferredQuery,selectedColleges,selectedFilters,directionMode,selectedDirectionCount])

  const savedKeySig=useMemo(()=>(w?.state?.items||[]).map(item=>item.key).sort().join('\0'),[w?.state?.items])
  const savedKeys=useMemo(()=>new Set(savedKeySig?savedKeySig.split('\0'):[]),[savedKeySig])

  const matchMap=useMemo(()=>{
    const map=new Map()
    for(const item of allMentors){
      const m=polaris.match(item)
      if(m)map.set(item.key,m)
    }
    return map
  },[allMentors,polaris.match])

  const {sortedResults,totalMatches}=useMemo(()=>{
    const q=deferredQuery.trim().toLowerCase()
    const variants=q?nameVariants(deferredQuery.trim()).map(v=>v.toLowerCase()):[]
    const filtered=filterMentors(allMentors,{query:deferredQuery,colleges:selectedColleges,filters:selectedFilters,directionMode})
    const sorted=filtered.toSorted((a,b)=>{
      if(q){
        const aExact=a.name.toLowerCase()===q||variants.includes(a.name.toLowerCase())?2:a.name.toLowerCase().startsWith(q)?1:0
        const bExact=b.name.toLowerCase()===q||variants.includes(b.name.toLowerCase())?2:b.name.toLowerCase().startsWith(q)?1:0
        if(aExact!==bExact)return bExact-aExact
      }else{
        const aSaved=savedKeys.has(a.key)?1:0,bSaved=savedKeys.has(b.key)?1:0
        if(aSaved!==bSaved)return bSaved-aSaved
      }
      const ma=matchMap.get(a.key)?.score??-1,mb=matchMap.get(b.key)?.score??-1
      if(ma!==mb&&!q)return mb-ma
      return (b.rating??-1)-(a.rating??-1)||(b.doctoral?1:0)-(a.doctoral?1:0)||a.name.localeCompare(b.name,'zh-CN')
    })
    return {sortedResults:sorted,totalMatches:filtered.length}
  },[allMentors,selectedColleges,selectedFilters,directionMode,deferredQuery,matchMap,savedKeys])

  const results=useMemo(()=>sortedResults.slice(0,limitCount),[sortedResults,limitCount])
  const hasMore=totalMatches>results.length
  const sortedResultsRef=useRef(sortedResults)
  sortedResultsRef.current=sortedResults

  useEffect(()=>{
    if(!mountedRef.current){mountedRef.current=true;return}
    setActiveIndex(0)
    setLimitCount(INITIAL_BATCH)
    listRef.current?.scrollTo({top:0})
  },[deferredQuery,selectedColleges,selectedFilters,directionMode])

  const loadMore=useCallback(()=>{
    setLimitCount(c=>c>=totalMatches?c:Math.min(totalMatches,c+LOAD_BATCH))
  },[totalMatches])

  useEffect(()=>{
    if(!active||!hasMore)return
    const sentinel=sentinelRef.current
    const root=listRef.current
    if(!sentinel||!root)return
    if(typeof IntersectionObserver==='undefined')return
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting))loadMore()
    },{root,rootMargin:'600px 0px'})
    observer.observe(sentinel)
    return()=>observer.disconnect()
  },[active,hasMore,results.length,loadMore])

  const onListScroll=useCallback(event=>{
    if(!hasMore)return
    const el=event.currentTarget
    if(el.scrollHeight-el.scrollTop-el.clientHeight<600)loadMore()
  },[hasMore,loadMore])

  const safeIndex=Math.min(activeIndex,Math.max(0,results.length-1))

  const activeFilterItems=useMemo(()=>[
    ...selectedFilters.map(id=>{
      const def=MENTOR_FILTER_MAP.get(id)
      return def?{key:'f:'+id,label:def.label,remove:()=>toggleFilter(id)}:null
    }).filter(Boolean),
    ...selectedColleges.map(c=>({key:'c:'+c,label:shortCollegeName(c),remove:()=>toggleCollege(c)})),
  ],[selectedFilters,selectedColleges])

  const hasAnyCriteria=Boolean(query.trim()||activeFilterItems.length)
  const activeGroup=MENTOR_FILTER_GROUPS.find(g=>g.id===openCategory)
  const activeHotIds=HOT_FILTER_IDS
  const qTerms=useMemo(()=>deferredQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),[deferredQuery])

  const openDossier=useCallback((item,idx=0)=>{
    if(!item)return
    polaris.openMentor(item,{
      origin:{
        label:'返回查看导师',
        list:sortedResultsRef.current,
        index:idx,
        onStep:(nextIdx)=>{
          setLimitCount(c=>nextIdx+12>c?Math.min(sortedResultsRef.current.length,nextIdx+LOAD_BATCH):c)
          setActiveIndex(nextIdx)
        },
      },
    })
  },[polaris.openMentor])

  const askMentor=useCallback(item=>{
    if(!item||!onAsk)return
    onAsk(`详细分析${item.name}（${item.college}）的研究方向、培养风格与优缺点风险，结合评价归纳与公开档案说明。`)
  },[onAsk])

  const handleSave=useCallback(item=>{
    w?.saveMentor?.({key:item.key,name:item.name,college:item.college}).catch(w.fail)
  },[w?.saveMentor,w?.fail])

  const handleRowHover=useCallback(idx=>{
    if(!keyboardNavRef.current)setActiveIndex(idx)
  },[])

  function onKeyDown(event){
    if(isImeComposing(event))return
    if(event.key==='Escape'){
      if(openCategory){event.preventDefault();setOpenCategory(null);return}
      if(query){event.preventDefault();setQuery('')}
      return
    }
    if(!results.length)return
    if(event.key==='ArrowDown'){
      event.preventDefault()
      keyboardNavRef.current=true
      if(safeIndex+12>=results.length&&hasMore)loadMore()
      const next=safeIndex+1<results.length?safeIndex+1:(hasMore?safeIndex:0)
      setActiveIndex(next)
      listRef.current?.querySelectorAll('[data-qs-item]')[next]?.scrollIntoView({block:'nearest'})
    }else if(event.key==='ArrowUp'){
      event.preventDefault()
      keyboardNavRef.current=true
      const next=(safeIndex-1+results.length)%results.length
      setActiveIndex(next)
      listRef.current?.querySelectorAll('[data-qs-item]')[next]?.scrollIntoView({block:'nearest'})
    }else if(event.key==='Enter'){
      event.preventDefault()
      if(event.shiftKey&&!busy)askMentor(results[safeIndex])
      else openDossier(results[safeIndex],safeIndex)
    }
  }

  const headerActions=<div className="qs-header-tools">
    <span className="quick-search-meta">{hasAnyCriteria?`共 ${totalMatches} 位匹配`:`共 ${allMentors.length} 位导师`}</span>
    <ExportMenu
      variant="compact"
      label="导出结果"
      ariaLabel="导出当前筛选导师"
      showPresets={true}
      disabled={!sortedResults.length}
      getPayload={format => ({
        kind: 'mentors',
        format,
        keys: sortedResults.map(m => m.key),
        title: hasAnyCriteria ? '符合条件的导师名单' : '四院导师汇总名单',
        filtersApplied: [...activeFilterItems.map(i => i.label), ...(query.trim() ? [`关键词：${query.trim()}`] : [])],
      })}
      onSuccess={({ filename }) => w?.setMessage?.(`已导出 ${filename}`)}
      onError={err => w?.fail?.(err)}
    />
  </div>

  return <section className="app-page-panel mentors-page" aria-labelledby="mentors-page-title">
    <header className="page-header">
      <h2 id="mentors-page-title">查看导师</h2>
      {headerActions}
    </header>
    <div className="qs-top-shell" ref={filterAreaRef}>
      <div className="quick-search-box">
        <Search size={16} aria-hidden="true"/>
        <input ref={inputRef} aria-label="搜索导师姓名、方向或关键词" placeholder="搜索导师姓名、方向或关键词…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={onKeyDown}/>
        {query&&<button type="button" className="icon-button qs-clear" aria-label="清空搜索词" onClick={()=>{setQuery('');inputRef.current?.focus()}}><X size={15}/></button>}
      </div>

      <div className="qs-toolbar" aria-label="筛选条件栏">
        <div className="qs-cat-tabs">
          {MENTOR_FILTER_GROUPS.map(g=>{
            const isOpen=openCategory===g.id
            const cnt=groupSelectedCounts[g.id]||0
            return <button type="button" key={g.id} aria-expanded={isOpen} className={'qs-cat-btn'+(isOpen?' is-open':'')+(cnt>0?' has-val':'')} onClick={()=>setOpenCategory(cur=>cur===g.id?null:g.id)}>
              {g.label}
              {cnt>0&&<b aria-hidden="true">{cnt}</b>}
              <ChevronDown size={12} aria-hidden="true" className="qs-cat-caret"/>
            </button>
          })}
          <button type="button" aria-expanded={openCategory==='colleges'} className={'qs-cat-btn'+(openCategory==='colleges'?' is-open':'')+(selectedColleges.length>0?' has-val':'')} onClick={()=>setOpenCategory(cur=>cur==='colleges'?null:'colleges')}>
            所属学院
            {selectedColleges.length>0&&<b aria-hidden="true">{selectedColleges.length}</b>}
            <ChevronDown size={12} aria-hidden="true" className="qs-cat-caret"/>
          </button>
        </div>
        {activeHotIds.length>0&&<span className="qs-bar-sep" aria-hidden="true"/>}
        <div className="qs-hot-pills" role="group" aria-label="高频筛选">
          {activeHotIds.map(id=>{
            const def=MENTOR_FILTER_MAP.get(id)
            if(!def)return null
            const selected=selectedFilters.includes(id)
            const count=filterCounts[id]??0
            return <button type="button" key={id} aria-pressed={selected} className={'qs-chip'+(selected?' selected':'')+(count===0&&!selected?' is-zero':'')} onClick={()=>toggleFilter(id)}>
              {selected&&<Check size={11} aria-hidden="true" className="qs-chip-check"/>}
              {def.label}
              <span className="qs-chip-count" aria-hidden="true">{count}</span>
            </button>
          })}
        </div>
      </div>

      {activeGroup&&<div className="qs-drawer" role="group" aria-label={activeGroup.label+'筛选'}>
        {activeGroup.filters.map(f=>{
          const selected=selectedFilters.includes(f.id)
          const count=filterCounts[f.id]??0
          return <button type="button" key={f.id} aria-pressed={selected} className={'qs-chip'+(selected?' selected':'')+(count===0&&!selected?' is-zero':'')} onClick={()=>toggleFilter(f.id)}>
            {selected&&<Check size={11} aria-hidden="true" className="qs-chip-check"/>}
            {f.label}
            <span className="qs-chip-count" aria-hidden="true">{count}</span>
          </button>
        })}
      </div>}

      {openCategory==='colleges'&&colleges.length>0&&<div className="qs-drawer" role="group" aria-label="所属学院筛选">
        {colleges.map(c=>{
          const selected=selectedColleges.includes(c)
          const count=collegeCounts[c]??0
          const shortLabel=shortCollegeName(c)
          return <button type="button" key={c} title={c} aria-pressed={selected} className={'qs-chip'+(selected?' selected':'')+(count===0&&!selected?' is-zero':'')} onClick={()=>toggleCollege(c)}>
            {selected&&<Check size={11} aria-hidden="true" className="qs-chip-check"/>}
            {shortLabel}
            <span className="qs-chip-count" aria-hidden="true">{count}</span>
          </button>
        })}
      </div>}

      {activeFilterItems.length>0&&<div className="qs-active-bar" role="region" aria-label="已选筛选条件">
        <span className="qs-active-count">已选 {activeFilterItems.length} 项筛选</span>
        <div className="qs-active-pills">
          {activeFilterItems.map(item=><button type="button" key={item.key} className="qs-active-pill" aria-label={`移除筛选：${item.label}`} onClick={item.remove}>
            {item.label}
            <X size={11} aria-hidden="true"/>
          </button>)}
        </div>
        <div className="qs-active-actions">
          {selectedDirectionCount>=2&&<button type="button" className="qs-dir-mode" onClick={()=>setDirectionMode(m=>m==='and'?'or':'and')} title="切换多个研究方向之间的匹配关系">
            方向匹配：{directionMode==='and'?'同时满足':'任一方向'}
          </button>}
          <button type="button" className="qs-reset-btn" onClick={clearAllFilters}><RotateCcw size={11} aria-hidden="true"/>清空筛选</button>
        </div>
      </div>}
    </div>

    {results[safeIndex]&&<span className="sr-only" aria-live="polite">当前选中：{results[safeIndex].name}，{results[safeIndex].college}，第 {safeIndex+1} 位，共 {totalMatches} 位</span>}
    {polaris.loading&&!allMentors.length?<QuickSearchSkeleton/>:polaris.error&&!allMentors.length?<div className="quick-search-empty"><p role="alert">{polaris.error}</p><button type="button" className="secondary-button" onClick={polaris.reload}>重试加载</button></div>:!results.length?<div className="quick-search-empty">
      <Sparkles size={24}/>
      <p title={query.trim().length>40?query.trim():undefined}>没有同时满足当前{activeFilterItems.length?` ${activeFilterItems.length} 项筛选条件`:''}{query.trim()?`${activeFilterItems.length?'与':''}关键词“${query.trim().length>40?query.trim().slice(0,40)+'…':query.trim()}”`:''}的导师。</p>
      <div className="qs-empty-actions">
        {orFallbackCount>0&&<button type="button" className="secondary-button" onClick={()=>setDirectionMode('or')}>切换为满足任一研究方向（共 {orFallbackCount} 位）</button>}
        {hasAnyCriteria&&<button type="button" className="secondary-button" onClick={()=>{setQuery('');clearAllFilters()}}>清空全部筛选与搜索词</button>}
      </div>
    </div>:<ul className="quick-search-list" ref={listRef} aria-label="导师速查结果" onScroll={onListScroll} onPointerMove={()=>{keyboardNavRef.current=false}}>
      {results.map((item,idx)=>{
        const matchedStudents=qTerms.length&&Array.isArray(item.studentNames)?item.studentNames.filter(name=>qTerms.some(term=>{const low=name.toLowerCase();const masked=String(maskStudentName(term)||'').toLowerCase();return (qTerms.length===1||term.length>=2)&&(low.includes(term)||(masked&&low.includes(masked)))})):null
        return <QuickSearchRow
          key={item.key}
          item={item}
          idx={idx}
          isActive={idx===safeIndex}
          saved={savedKeys.has(item.key)}
          match={matchMap.get(item.key)||null}
          matchedStudents={matchedStudents}
          canSave={Boolean(w?.state)}
          canAsk={Boolean(onAsk)}
          busy={busy}
          onHover={handleRowHover}
          onOpen={openDossier}
          onSave={handleSave}
          onAsk={askMentor}
        />
      })}
      {hasMore?<li ref={sentinelRef} className="qs-sentinel" aria-hidden="true"/>:totalMatches>INITIAL_BATCH&&<li className="qs-list-end" aria-hidden="true">已展示全部 {totalMatches} 位导师</li>}
    </ul>}
    {results.length>0&&<footer className="qs-kbd-legend" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开档案</span><span><kbd>Shift</kbd>+<kbd>Enter</kbd> 向北极星提问</span></footer>}
  </section>
})
