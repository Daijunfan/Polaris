import React, { useMemo, useState } from 'react'
import { Camera, Globe, Trash2, X } from 'lucide-react'
import { api } from '../api.js'
import DataTable from './DataTable.jsx'
import Dialog from './Dialog.jsx'
import ExportMenu from './ExportMenu.jsx'
import { formatAcademicSummary, formatDisciplineText } from '../presentation.js'

const DUEL_COMPARE_COLUMNS = [
  { key: 'name', label: '导师' },
  { key: 'college', label: '学院' },
  { key: 'professional_title', label: '职称' },
  { key: 'rating', label: '培养体验评分 / 5' },
  { key: 'direction_summary', label: '研究方向' },
  { key: 'internship', label: '实习情况' },
  { key: 'management', label: '管理与考勤' },
  { key: 'stipend_text', label: '补助与支付条件' },
  { key: 'graduation', label: '论文与毕业' },
]

export function cleanDirectionSummary(raw) {
  if (!raw) return ''
  return formatDisciplineText(String(raw))
    .replace(/([\u4e00-\u9fa5])\s*[&＆]\s*([\u4e00-\u9fa5])/gu, '$1、$2')
    .replace(/\s*[&＆]\s*/g, ' / ')
    .replace(/([\u4e00-\u9fa5]),(?=[\u4e00-\u9fa5])/gu, '$1、')
    .replace(/,([^\s,])/g, ', $1')
    .replace(/[,，、;；\s]+$/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function formatSnapshotSubtitle(snap) {
  const namesText = Array.isArray(snap.names) && snap.names.length
    ? snap.names.join('、')
    : Array.isArray(snap.rows) && snap.rows.length
      ? snap.rows.map(r => r.name).filter(Boolean).join('、')
      : Number.isFinite(snap.count) && snap.count > 0
        ? `${snap.count} 位导师`
        : ''
  const dateText = snap.createdAt ? new Date(snap.createdAt).toLocaleString('zh-CN') : ''
  return [namesText, dateText].filter(Boolean).join(' · ')
}

export default function DuelSnapshotModal({ all, validDuelKeys, snapshots, onToggleDuelKey, onSetDuelKeys, onClose, w }) {
  const [snapName, setSnapName] = useState('')
  const [snapConclusion, setSnapConclusion] = useState('')
  const [snapPick, setSnapPick] = useState([])
  const [scenarioDiff, setScenarioDiff] = useState(null)
  const [comparingSnap, setComparingSnap] = useState(false)

  const byKey = useMemo(() => new Map(all.map(item => [item.key, item])), [all])

  const modalDuelRows = useMemo(() => {
    return validDuelKeys
      .map(key => byKey.get(key))
      .filter(Boolean)
      .map(row => {
        const dir = row.personal_directions || row.research_areas || row.directions
        return {
          ...row,
          direction_summary: (dir ? cleanDirectionSummary(dir) : '') || formatAcademicSummary(row.academic_summary, row.professional_title) || null,
        }
      })
  }, [validDuelKeys, byKey])

  const canDuel = modalDuelRows.length >= 2

  async function saveDuelSnapshot(event) {
    event.preventDefault()
    if (!snapName.trim() || !canDuel) return
    try {
      await w.mutate('/workbench/comparison', 'PUT', {
        mentors: modalDuelRows.map(r => ({ key: r.key, name: r.name, college: r.college })),
      })
      await w.mutate('/workbench/snapshots', 'POST', {
        name: snapName.trim(),
        conclusion: snapConclusion.trim(),
      })
      setSnapName('')
      setSnapConclusion('')
      w.setMessage('已保存对决方案快照')
    } catch {}
  }

  async function loadSnapshot(snap) {
    let rawKeys = Array.isArray(snap.keys) && snap.keys.length
      ? snap.keys
      : Array.isArray(snap.rows) && snap.rows.length
        ? snap.rows.map(r => r.key)
        : null
    if (!rawKeys) {
      try {
        const full = await api(`/workbench/snapshots/${encodeURIComponent(snap.id)}`)
        rawKeys = (full.rows || []).map(r => r.key)
      } catch (err) {
        w.fail(err)
        return
      }
    }
    const resolved = rawKeys.filter(k => byKey.has(k)).slice(0, 5)
    if (!resolved.length) {
      w.fail(new Error('该方案中的导师已全部移出候选库，无法载入'))
      return
    }
    onSetDuelKeys(resolved)
    const missingCount = rawKeys.length - resolved.length
    w.setMessage(missingCount > 0 ? `已载入方案：${snap.name}（${missingCount} 位已移出候选库）` : `已载入方案：${snap.name}`)
  }

  async function runScenarioCompare() {
    if (snapPick.length !== 2) return
    setComparingSnap(true)
    try {
      const result = await api('/workbench/scenarios/compare', { method: 'POST', body: { ids: snapPick } })
      setScenarioDiff(result)
    } catch (err) {
      w.fail(err)
    } finally {
      setComparingSnap(false)
    }
  }

  async function handleHtmlExport() {
    await w.exportReport('html', undefined, 'comparison', modalDuelRows.map(r => r.key), { silentError: true, throwOnError: true })
    return { filename: '导师对比报告.html' }
  }

  return (
    <Dialog title="导师雷达对决与方案快照" className="expanded-table-modal comparison-modal workbench-duel-modal" onClose={onClose}>
      <div className="duel-modal-picker">
        <div className="duel-picker-head">
          <span>选择 2–5 位候选导师叠加对决（已选 {modalDuelRows.length} 位）</span>
          <div className="artifact-actions duel-picker-exports">
            <button
              type="button"
              className="secondary-button duel-html-btn"
              disabled={!canDuel}
              onClick={() => w.exportReport('html', undefined, 'comparison', modalDuelRows.map(r => r.key))}
            >
              <Globe size={14} />导出 HTML 报告
            </button>
            <ExportMenu
              variant="compact"
              label="多格式导出"
              ariaLabel="多格式导出对决报告"
              disabled={!canDuel}
              formats={['xlsx', 'pdf', 'docx', 'html', 'md', 'txt']}
              getPayload={format => ({
                kind: 'comparison',
                format,
                mentors: modalDuelRows.map(r => ({ key: r.key, name: r.name, college: r.college })),
                title: '候选导师雷达对决报告',
              })}
              onCustomFormat={fmt => (fmt === 'html' ? handleHtmlExport() : null)}
              onSuccess={({ filename }) => w.setMessage(`已导出 ${filename}`)}
              onError={w.fail}
            />
          </div>
        </div>
        <div className="duel-picker-chips" role="group" aria-label="选择参与对决的导师">
          {all.map(item => {
            const activeChip = validDuelKeys.includes(item.key)
            return (
              <button
                type="button"
                key={item.key}
                className={'choice-chip' + (activeChip ? ' selected' : '')}
                aria-pressed={activeChip}
                disabled={!activeChip && validDuelKeys.length >= 5}
                onClick={() => onToggleDuelKey(item.key)}
              >
                {item.name}
              </button>
            )
          })}
        </div>
      </div>

      <div className="comparison-modal-body">
        {canDuel ? (
          <DataTable rows={modalDuelRows} columns={DUEL_COMPARE_COLUMNS} caption="候选导师雷达对决" layout="comparison" pageSize={5} />
        ) : (
          <p className="empty-state">请至少选择 2 位候选导师进行雷达对决。</p>
        )}

        <section className="workbench-snapshots-box" aria-label="方案快照与对比">
          <div className="snapshots-head">
            <h4><Camera size={14} aria-hidden="true" />方案快照与历史对比</h4>
            <span>保存当前 {modalDuelRows.length} 人组合与备注快照，可跨方案比对差异</span>
          </div>
          <form className="snapshot-save-form" onSubmit={saveDuelSnapshot}>
            <input value={snapName} onChange={e => setSnapName(e.target.value)} maxLength={80} placeholder="方案名称，例如：就业优先组 / 冲刺读博组" aria-label="方案快照名称" />
            <input value={snapConclusion} onChange={e => setSnapConclusion(e.target.value)} maxLength={160} placeholder="简要结论或取舍备注（可选）" aria-label="方案结论" />
            <button type="submit" className="primary-button" disabled={!snapName.trim() || !canDuel || w.pending}>保存快照</button>
          </form>

          {snapshots.length > 0 && (
            <div className="snapshot-list-wrap">
              <div className="snapshot-list-actions">
                <small>已保存 {snapshots.length} 个方案{snapshots.length >= 2 ? ' · 勾选任意 2 个可做差异对比' : ''}</small>
                {snapshots.length >= 2 && (
                  <button type="button" className="secondary-button" disabled={snapPick.length !== 2 || comparingSnap} onClick={runScenarioCompare}>
                    {comparingSnap ? '比对中…' : `对比所选 2 个快照 (${snapPick.length}/2)`}
                  </button>
                )}
              </div>
              <ul className="snapshot-list">
                {snapshots.map(snap => {
                  const checked = snapPick.includes(snap.id)
                  const subtitle = formatSnapshotSubtitle(snap)
                  return (
                    <li key={snap.id} className={checked ? 'is-picked' : ''}>
                      <label className="snapshot-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && snapPick.length >= 2}
                          onChange={() => setSnapPick(prev => (checked ? prev.filter(id => id !== snap.id) : [...prev, snap.id]))}
                        />
                        <div>
                          <strong>{snap.name}</strong>
                          {subtitle && <small>{subtitle}</small>}
                          {snap.conclusion && <p>{snap.conclusion}</p>}
                        </div>
                      </label>
                      <div className="snapshot-row-actions">
                        <button type="button" className="text-button" onClick={() => loadSnapshot(snap)}>载入</button>
                        <button type="button" className="text-button" onClick={() => w.exportReport('html', snap.id, 'comparison')}>HTML</button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`删除快照 ${snap.name}`}
                          onClick={() => {
                            setSnapPick(prev => prev.filter(id => id !== snap.id))
                            w.mutate('/workbench/snapshots/' + snap.id, 'DELETE').catch(() => {})
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {scenarioDiff && (
            <div className="scenario-diff-card" role="region" aria-label="方案对比结果">
              <div className="scenario-diff-head">
                <strong>方案对比：{scenarioDiff.left.name} vs {scenarioDiff.right.name}</strong>
                <button type="button" className="icon-button" aria-label="关闭方案对比结果" onClick={() => setScenarioDiff(null)}><X size={14} /></button>
              </div>
              <div className="scenario-diff-grid">
                <div><b>共同导师（{scenarioDiff.shared.length}）</b><p>{scenarioDiff.shared.length ? scenarioDiff.shared.map(s => s.name + (s.changes?.length ? `（${s.changes.map(c => c.label).join('、')}有变化）` : '')).join('、') : '无共同导师'}</p></div>
                <div><b>仅在「{scenarioDiff.left.name}」（{scenarioDiff.onlyLeft.length}）</b><p>{scenarioDiff.onlyLeft.length ? scenarioDiff.onlyLeft.map(m => m.name).join('、') : '无'}</p></div>
                <div><b>仅在「{scenarioDiff.right.name}」（{scenarioDiff.onlyRight.length}）</b><p>{scenarioDiff.onlyRight.length ? scenarioDiff.onlyRight.map(m => m.name).join('、') : '无'}</p></div>
              </div>
            </div>
          )}
        </section>
      </div>
    </Dialog>
  )
}
