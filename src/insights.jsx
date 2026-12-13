import React,{createContext,useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react'
import {api} from './api.js'
import {matchScore} from '../lib/match.js'
import {nameVariants} from '../lib/insights.js'
import {splitMentorColleges} from '../lib/mentor-filters.js'
export {matchScore}

const Context=createContext(null)
export const usePolaris=()=>useContext(Context)||{insights:{},loading:false,error:'',reload:()=>{},profile:null,options:null,lookup:()=>null,openMentor:()=>{},closeMentor:()=>{},dismissMentorAll:()=>{},stepMentor:()=>{},match:()=>null}

export function PolarisProvider({children}){
  const [insights,setInsights]=useState({}),[loading,setLoading]=useState(true),[error,setError]=useState(''),[profile,setProfile]=useState(null),[options,setOptions]=useState(null)
  const [dossierStack,setDossierStack]=useState([])
  const [dossierOrigin,setDossierOrigin]=useState(null)
  const stackRef=useRef([]),originRef=useRef(null)

  const syncStack=next=>{stackRef.current=next;setDossierStack(next)}
  const syncOrigin=next=>{originRef.current=next;setDossierOrigin(next)}

  const reload=useCallback(()=>{
    setLoading(true);setError('')
    return Promise.all([
      api('/insights').then(result=>setInsights(result.mentors)),
      api('/profile').then(result=>{setProfile(result.profile);setOptions(result.options)}).catch(()=>{}),
    ]).catch(e=>setError(e.message||'导师资料暂未加载')).finally(()=>setLoading(false))
  },[])
  useEffect(()=>{reload()},[reload])

  const insightIndex = useMemo(() => {
    const byKey = new Map()
    const byName = new Map()
    for (const item of Object.values(insights)) {
      if (!item) continue
      if (item.key) byKey.set(item.key, item)
      if (item.name) {
        let bucket = byName.get(item.name)
        if (!bucket) {
          bucket = []
          byName.set(item.name, bucket)
        }
        bucket.push(item)
      }
    }
    return { byKey, byName }
  }, [insights])

  const lookup = useCallback(row => {
    if (!row || typeof row !== 'object') return null
    if (row.key && insightIndex.byKey.has(row.key)) return insightIndex.byKey.get(row.key)
    const raw = row.rawName || row.name || row.mentor_name
    if (typeof raw !== 'string' || !raw) return null
    const name = row.college && raw.endsWith(' · ' + row.college) ? raw.slice(0, -(' · ' + row.college).length) : raw
    if (row.college && Object.hasOwn(insights, `${row.college}:${name}`)) return insights[`${row.college}:${name}`]
    const hasCollege = (item, target) => !target || item.college === target || splitMentorColleges(item.college).includes(target.replace(/[（(].*$/, '').trim())
    const byNameHits = insightIndex.byName.get(name)
    if (byNameHits) {
      if (!row.college) {
        if (byNameHits.length === 1) return byNameHits[0]
      } else {
        const matches = byNameHits.filter(item => hasCollege(item, row.college))
        if (matches.length === 1) return matches[0]
      }
      return null
    }
    for (const alt of nameVariants(name)) {
      if (row.college && Object.hasOwn(insights, `${row.college}:${alt}`)) return insights[`${row.college}:${alt}`]
      const altBucket = insightIndex.byName.get(alt)
      if (!altBucket) continue
      const altMatches = row.college ? altBucket.filter(item => hasCollege(item, row.college)) : altBucket
      if (altMatches.length === 1) return altMatches[0]
    }
    return null
  }, [insights, insightIndex])

  const openMentor=useCallback((row,optionsArg)=>{
    if(!row){
      syncStack([])
      syncOrigin(null)
      return
    }
    const entry={key:row.key||null,name:row.rawName||row.name||row.mentor_name,college:row.college}
    if(optionsArg?.origin){
      syncOrigin(optionsArg.origin)
      syncStack([entry])
    }else if(optionsArg?.replace){
      const cur=stackRef.current
      syncStack(cur.length?[...cur.slice(0,-1),entry]:[entry])
    }else{
      const cur=stackRef.current
      syncStack(cur.length?[...cur,entry]:[entry])
    }
  },[])

  const closeMentor=useCallback(()=>{
    const cur=stackRef.current
    if(cur.length>1){
      syncStack(cur.slice(0,-1))
      return
    }
    const origin=originRef.current
    syncStack([])
    syncOrigin(null)
    if(origin?.onReturn)origin.onReturn()
  },[])

  const dismissMentorAll=useCallback(()=>{
    syncStack([])
    syncOrigin(null)
  },[])

  const stepMentor=useCallback(delta=>{
    const origin=originRef.current
    if(!origin?.list?.length)return
    const nextIdx=Math.max(0,Math.min(origin.list.length-1,(origin.index??0)+delta))
    if(nextIdx===origin.index)return
    const nextItem=origin.list[nextIdx]
    if(!nextItem)return
    syncOrigin({...origin,index:nextIdx})
    syncStack([{key:nextItem.key||null,name:nextItem.rawName||nextItem.name||nextItem.mentor_name,college:nextItem.college}])
    origin.onStep?.(nextIdx,nextItem)
  },[])

  const dossier=dossierStack.at(-1)||null
  const previousDossier=dossierStack.length>1?dossierStack.at(-2):null

  const saveProfile=useCallback(async changes=>{const result=await api('/profile',{method:'PUT',body:changes});setProfile(result.profile);return result.profile},[])
  const resetProfile=useCallback(async()=>{const result=await api('/profile',{method:'DELETE'});setProfile(result.profile);return result.profile},[])
  const match=useCallback(insight=>matchScore(insight,profile),[profile])

  const value=useMemo(()=>({
    insights,loading,error,reload,profile,options,lookup,saveProfile,resetProfile,setProfile,match,
    dossier,previousDossier,dossierOrigin,openMentor,closeMentor,dismissMentorAll,stepMentor,
  }),[insights,loading,error,reload,profile,options,lookup,saveProfile,resetProfile,match,dossier,previousDossier,dossierOrigin,openMentor,closeMentor,dismissMentorAll,stepMentor])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
