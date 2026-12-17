import React, { memo, useId, useMemo, useRef, useState } from 'react'
import Artifact from './Charts.jsx'
import { resultTitle } from '../presentation.js'
import { useWorkspace } from '../workspace.jsx'
import { Bookmark } from 'lucide-react'
import { ShareCardButton } from './Polaris.jsx'
import { splitMentorColleges } from '../../lib/mentor-filters.js'
import ExportMenu from './ExportMenu.jsx'

export default memo(function Rankings({ artifacts, chatId, messageId, onSources }) {
  const workspace = useWorkspace()
  const [college, setCollege] = useState('')
  const [selected, setSelected] = useState(0)
  const id = useId()
  const tabs = useRef([])
  const active = Math.min(selected, artifacts.length - 1)
  const count = useMemo(
    () => new Set(artifacts.flatMap(table => table.rows.map(row => `${row.college || ''}:${row.name || row.mentor_name}`))).size,
    [artifacts],
  )
  const colleges = useMemo(
    () => [...new Set(artifacts.flatMap(table => table.rows.flatMap(row => splitMentorColleges(row.college))))],
    [artifacts],
  )
  const views = useMemo(
    () =>
      college
        ? artifacts.map(table => ({
            ...table,
            rows: table.rows.filter(row => row.college === college || splitMentorColleges(row.college).includes(college)),
          }))
        : artifacts,
    [artifacts, college],
  )
  const activeView = views[active]
  const activeStreaming = Boolean(activeView?.streaming)

  function navigate(event, index) {
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % artifacts.length
        : event.key === 'ArrowLeft'
          ? (index + artifacts.length - 1) % artifacts.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? artifacts.length - 1
              : null
    if (next != null) {
      event.preventDefault()
      setSelected(next)
      tabs.current[next]?.focus()
    }
  }

  return (
    <section className="recommendations" aria-label="导师推荐结果">
      {artifacts.length > 1 && (
        <div className="recommendations-heading">
          <h3>推荐名单</h3>
          <span>{count} 位导师 · {artifacts.length} 组结果</span>
        </div>
      )}
      <div className="recommendations-bar">
        {artifacts.length > 1 && (
          <div className="recommendation-tabs" role="tablist" aria-label="推荐类别">
            {artifacts.map((artifact, index) => (
              <button
                key={artifact.id}
                id={`${id}-tab-${index}`}
                ref={node => { tabs.current[index] = node }}
                role="tab"
                aria-label={`${resultTitle(artifact)}，${artifact.rows.length}位`}
                aria-selected={active === index}
                aria-controls={`${id}-panel-${index}`}
                tabIndex={active === index ? 0 : -1}
                title={artifact.title}
                onClick={() => setSelected(index)}
                onKeyDown={event => navigate(event, index)}
              >
                <span>{resultTitle(artifact)}</span>
                <small>{artifact.rows.length}</small>
              </button>
            ))}
          </div>
        )}
        <div className="recommendation-controls">
          {colleges.length > 1 && (
            <select aria-label="筛选推荐学院" value={college} onChange={event => setCollege(event.target.value)}>
              <option value="">全部学院</option>
              {colleges.map(value => <option key={value}>{value}</option>)}
            </select>
          )}
          {workspace?.state && (
            <button
              disabled={workspace.pending || !activeView?.rows.length || activeStreaming}
              onClick={() =>
                workspace
                  .mutate('/workbench/items', 'POST', {
                    mentors: activeView.rows.map(row => ({ name: row.name || row.mentor_name, college: row.college })),
                  })
                  .then(() => workspace.setMessage('已收藏本组导师'))
                  .catch(() => {})
              }
            >
              <Bookmark size={13} />收藏本组
            </button>
          )}
          <ExportMenu
            variant="compact"
            label="导出名单"
            ariaLabel="多格式导出推荐名单"
            disabled={!activeView?.rows.length || activeStreaming}
            getPayload={format =>
              !college && chatId && messageId && activeView?.id
                ? { kind: 'artifact', format, chatId, messageId, artifactId: activeView.id, title: activeView.title }
                : { kind: 'artifact', format, artifacts: [activeView], title: activeView?.title }
            }
            onSuccess={({ filename }) => workspace?.setMessage?.(`已导出 ${filename}`)}
            onError={err => workspace?.fail?.(err)}
          />
          {activeView?.rows.length > 0 && !activeStreaming && <ShareCardButton artifact={activeView} />}
        </div>
      </div>
      {artifacts.map((artifact, index) => (
        <div
          key={artifact.id}
          id={`${id}-panel-${index}`}
          role={artifacts.length > 1 ? 'tabpanel' : undefined}
          aria-labelledby={artifacts.length > 1 ? `${id}-tab-${index}` : undefined}
          hidden={active !== index}
        >
          {views[index].rows.length ? (
            <Artifact artifact={views[index]} chatId={chatId} messageId={messageId} filtered={Boolean(college)} hideMultiExport onSources={onSources} />
          ) : (
            <div className="table-empty">
              本分类没有该学院的候选。<button onClick={() => setCollege('')}>查看全部学院</button>
            </div>
          )}
        </div>
      ))}
    </section>
  )
})
