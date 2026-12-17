import React,{createContext,useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react'
import {api,downloadFile} from './api.js'
import {sanitizeFilename} from '../lib/formatting.js'
import {useToast} from './toast.jsx'
import {isElectronDesktop} from './utils/keyboard.js'

const Context=createContext(null)
export const useWorkspace=()=>useContext(Context)
export function WorkspaceProvider({children}){
  const toast=useToast()
  const [state,setState]=useState(null),[pending,setPending]=useState(0),[error,setError]=useState(''),[view,setView]=useState(null)
  const queue=useRef(Promise.resolve()),current=useRef(null),mutationEpoch=useRef(0),activeMutations=useRef(0),needsRefresh=useRef(false)
  const accept=useCallback(next=>{current.current=next;setState(next)},[])
  const refresh=useCallback(()=>{
    if(activeMutations.current){needsRefresh.current=true;return Promise.resolve()}
    const epoch=mutationEpoch.current
    return api('/workbench').then(next=>{if(epoch===mutationEpoch.current&&!activeMutations.current)accept(next);else needsRefresh.current=true}).catch(e=>setError(e.message))
  },[accept])
  useEffect(()=>{refresh()},[refresh])
  const setMessage=useCallback(text=>{
    if(!text)return
    toast.success(text)
  },[toast])
  const open=useCallback((next='library')=>{setError('');setView(next)},[])
  const fail=useCallback(e=>{toast.error(e.message)},[toast])
  const mutate=useCallback((path,method='POST',body)=>{
    mutationEpoch.current++;activeMutations.current++
    setPending(value=>value+1)
    const task=queue.current.catch(()=>{}).then(async()=>{
      const request=typeof path==='function'?path(current.current):{path,method,body}
      const next=await api(request.path,{method:request.method||'POST',body:request.body})
      accept(next);setError('');return next
    }).catch(e=>{fail(e);throw e}).finally(()=>{setPending(value=>value-1);activeMutations.current--;if(!activeMutations.current&&needsRefresh.current){needsRefresh.current=false;refresh()}})
    queue.current=task;return task
  },[accept,fail,refresh])
  const saveMentor=useCallback(person=>{let removed=false;return mutate(now=>{
    const saved=now.items.find(item=>person.key?item.key===person.key:item.name===(person.name||person.mentor_name)&&(!person.college||item.college===person.college))
    removed=Boolean(saved)
    return saved?{path:'/workbench/items/'+saved.key,method:'DELETE'}:{path:'/workbench/items',body:{mentors:[person]}}
  }).then(next=>{
    if(removed&&next?.removedKey){
      toast.info('已移出候选',{actionLabel:'撤销',durationMs:6000,onAction:()=>mutate('/workbench/items/'+next.removedKey+'/restore','POST',{}).then(()=>toast.success('已恢复候选及备注')).catch(()=>{})})
    }else{
      toast.success(removed?'已移出候选':'已收藏'+(person.name||person.mentor_name))
    }
    return next
  })},[mutate,toast])
  const exportReport=useCallback(async(format='html',snapshot,scope,keys,{silentError=false,throwOnError=false}={})=>{
    try{
      await queue.current.catch(()=>{})
      const response=await fetch('/api/workbench/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({format,snapshot,scope,keys})})
      if(!response.ok){const body=await response.json();throw Object.assign(new Error(body.error),body)}
      const blob=await response.blob();downloadFile(sanitizeFilename(scope==='library'?'导师候选库':snapshot?current.current?.snapshots.find(item=>item.id===snapshot)?.name||'导师对比报告':'导师对比报告','导师对比报告')+'.'+format,blob,response.headers.get('content-type')||blob.type);if(!isElectronDesktop())setMessage('报告已下载')
      return true
    }catch(e){
      if(!silentError)fail(e)
      if(throwOnError)throw e
      return false
    }
  },[fail,setMessage])
  const close=useCallback(()=>setView(null),[])
  const value=useMemo(()=>({state,pending:Boolean(pending),error,view,open,close,setView,setError,setMessage,refresh,mutate,saveMentor,exportReport,fail}),[state,pending,error,view,open,close,setMessage,refresh,mutate,saveMentor,exportReport,fail])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
