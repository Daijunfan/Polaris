import React from 'react'
import {Plus,SlidersHorizontal,X} from 'lucide-react'
import {useWorkspace} from '../workspace.jsx'
import {api} from '../api.js'
const operators={eq:'等于',contains:'文字包含',not_contains:'文字不包含',gte:'不低于',lte:'不高于',is_null:'无明确记录',not_null:'有记录'}
export function AnalysisViews({rules,setRules,onApply,onClear,onSave,namingView=false,viewName='',onViewNameChange,onSubmitViewName,onCancelViewName}){
  const w=useWorkspace(),options=w.state.filterOptions
  function change(index,input){setRules(rules.map((rule,i)=>i===index?{...rule,...input}:rule))}
  return <details className="analysis-rules"><summary><SlidersHorizontal size={14}/>联动分析<span>{rules.length?rules.length+'个条件':'叠加条件与动态视图'}</span></summary><div>
    {rules.map((rule,index)=>{const field=options.find(item=>item.key===rule.field);return <div className="analysis-rule" key={index}>
      <select aria-label={'筛选字段 '+(index+1)} value={rule.field} onChange={event=>{const next=options.find(item=>item.key===event.target.value);change(index,{field:next.key,op:next.options?'eq':next.type==='string'?'contains':'eq',value:next.options?.[0].value??(next.type==='number'?4:next.type==='boolean'?true:'')})}}>{options.map(item=><option value={item.key} key={item.key}>{item.label}</option>)}</select>
      <select aria-label={'筛选关系 '+(index+1)} value={rule.op} onChange={event=>change(index,{op:event.target.value})}>{(field?.options?['eq']:field?.type==='number'?['eq','gte','lte','is_null','not_null']:field?.type==='boolean'?['eq','is_null','not_null']:['eq','contains','not_contains','is_null','not_null']).map(op=><option value={op} key={op}>{operators[op]}</option>)}</select>
      {!['is_null','not_null'].includes(rule.op)&&(field?.options?<select aria-label={'筛选值 '+(index+1)} value={rule.value} onChange={event=>change(index,{value:event.target.value})}>{field.options.map(item=><option value={item.value} key={item.value}>{item.label}</option>)}</select>:field?.type==='boolean'?<select aria-label={'筛选值 '+(index+1)} value={String(rule.value)} onChange={event=>change(index,{value:event.target.value==='true'})}><option value="true">有明确资格</option><option value="false">明确否</option></select>:<input aria-label={'筛选值 '+(index+1)} list={rule.field==='college'?'workbench-college-options':undefined} type={field?.type==='number'?'number':'text'} value={rule.value??''} onChange={event=>change(index,{value:field?.type==='number'?(event.target.value===''?'':Number(event.target.value)):event.target.value})}/>)}
      <button aria-label={'删除条件 '+(index+1)} onClick={()=>setRules(rules.filter((_,i)=>i!==index))}><X size={14}/></button>
    </div>})}
    <datalist id="workbench-college-options">{(w.state.colleges||[]).map(c=><option key={c} value={c}/>)}</datalist>
    {(() => {
      const hasInvalidRule = !rules.length || rules.some(rule => {
        if (['is_null', 'not_null'].includes(rule.op)) return false
        const f = options.find(item => item.key === rule.field)
        if (!f) return true
        if (f.type === 'number') return rule.value === '' || rule.value == null || Number.isNaN(Number(rule.value))
        if (f.type === 'string' && !f.options) return typeof rule.value !== 'string' || !rule.value.trim()
        return false
      })
      return <div className="analysis-rule-actions"><button className="secondary-button" onClick={()=>setRules([...rules,{field:'rating',op:'gte',value:4}])}><Plus size={13}/>添加条件</button><button className="primary-button" disabled={w.pending||hasInvalidRule} onClick={()=>onApply(rules)}>应用联动</button><button className="secondary-button" onClick={onClear}>清除条件</button><button className="text-button" disabled={w.pending||hasInvalidRule} onClick={onSave}>保存为动态视图</button></div>
    })()}
    {namingView&&<form className="workspace-name-form is-inline-view" onSubmit={event=>{event.preventDefault();onSubmitViewName?.()}}><label htmlFor="workspace-object-name">视图名称</label><input id="workspace-object-name" autoFocus value={viewName} onChange={event=>onViewNameChange?.(event.target.value)} placeholder="例如：高分不打卡候选" maxLength={80}/><button className="primary-button" disabled={!viewName.trim()||w.pending}>保存</button><button type="button" className="secondary-button" onClick={onCancelViewName}>取消</button></form>}
    {w.state.views.length>0&&<div className="saved-analysis-views">{w.state.views.map(view=><span key={view.id}><button onClick={()=>api('/workbench/views/'+view.id).then(result=>onApply(result.filters,result)).catch(w.fail)}>{view.name}</button><button aria-label={'删除视图 '+view.name} onClick={()=>w.mutate('/workbench/views/'+view.id,'DELETE').catch(()=>{})}><X size={11}/></button></span>)}</div>}
  </div></details>
}
