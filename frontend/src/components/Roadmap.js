import React, { useState, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Map, X, CheckCircle, Circle, Wrench, Heart, Bug } from 'lucide-react'
import yaml from 'js-yaml'

import './Roadmap.css'

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

function dateValue (date) {
  const [month, day, year] = date.split(' ')
  return Date.UTC(Number(year), months.indexOf(month), Number(day))
}

function newestFirst (groups) {
  return groups.map(({ date, items = [], bugfixes = [] }) => ({
    date,
    entries: [...items, ...bugfixes].sort((a, b) =>
      (b.time ?? '').localeCompare(a.time ?? '')
    )
  })).sort((a, b) => dateValue(b.date) - dateValue(a.date))
}

function Roadmap () {
  const [showRoadmap, setShowRoadmap] = useState(false)
  const [roadmapData, setRoadmapData] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (showRoadmap && !roadmapData) {
      loadRoadmap()
    }
  }, [showRoadmap])

  const loadRoadmap = async () => {
    setLoading(true)
    try {
      const response = await fetch('/system/roadmap.yaml')
      if (!response.ok) throw new Error('Roadmap unavailable')
      const text = await response.text()
      const data = yaml.load(text)
      setRoadmapData({ ...data, roadmap: newestFirst(data.roadmap) })
    } catch (err) {
      console.error('Failed to load roadmap:', err)
      setRoadmapData({ error: true })
    } finally {
      setLoading(false)
    }
  }

  const renderMarkdown = text => {
    return <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
  }

  const renderRoadmapContent = () => {
    if (!roadmapData || roadmapData.error) {
      return <div className='roadmap-error'>Failed to load roadmap.</div>
    }

    return (
      <>
        <table className='roadmap-table'>
          <thead>
            <tr>
              <th>Changes</th>
              <th>Status / time</th>
            </tr>
          </thead>
          <tbody>
            {roadmapData.roadmap.map(({ date, entries }) => (
              <React.Fragment key={date}>
                <tr>
                  <td colSpan={2} className='roadmap-date'>{date}</td>
                </tr>
                {entries.map((entry, index) => (
                  <tr key={index}>
                    <td>{renderMarkdown(entry.feature ?? entry.bug)}</td>
                    <td>
                      <div className='roadmap-status'>
                        {entry.fixed ? (
                          <Wrench size={16} className='icon-bugfix' aria-label='Bug fix' />
                        ) : entry.completed ? (
                          <CheckCircle size={16} className='icon-completed' aria-label='Completed' />
                        ) : (
                          <Circle size={16} className='icon-pending' aria-label='Pending' />
                        )}
                        {entry.time ?? (entry.fixed ? 'Fixed' : entry.completed ? 'Done' : 'Pending')}
                      </div>
                    </td>
                  </tr>
                ))}
              </React.Fragment>
            ))}

            {/* Wishlist Section */}
            {roadmapData.wishlist && roadmapData.wishlist.length > 0 && (
              <>
                <tr>
                  <td colSpan={2} className='roadmap-wishlist'>
                    <Heart size={16} /> Wish list
                  </td>
                </tr>
                {roadmapData.wishlist.map((wish, wishIdx) => (
                  <tr key={`wish-${wishIdx}`}>
                    <td>{renderMarkdown(wish)}</td>
                    <td></td>
                  </tr>
                ))}
              </>
            )}

            {/* Bugs Section */}
            {roadmapData.bugs && roadmapData.bugs.length > 0 && (
              <>
                <tr>
                  <td colSpan={2} className='roadmap-buglist'>
                    <Bug size={16} /> Bugs
                  </td>
                </tr>
                {roadmapData.bugs.map((bug, bugIdx) => (
                  <tr key={`bug-${bugIdx}`}>
                    <td>{renderMarkdown(bug)}</td>
                    <td></td>
                  </tr>
                ))}
              </>
            )}
          </tbody>
        </table>
      </>
    )
  }

  return (
    <>
      <button
        className='roadmap-button'
        onClick={() => setShowRoadmap(true)}
        title='View Roadmap'
      >
        <Map size={24} />
      </button>

      {showRoadmap && (
        <div
          className='roadmap-modal-overlay'
          onClick={() => setShowRoadmap(false)}
        >
          <div className='roadmap-modal' onClick={e => e.stopPropagation()}>
            <div className='roadmap-header'>
              <h2>
                <Map size={24} />
                App Roadmap
              </h2>
              <button
                className='roadmap-close'
                onClick={() => setShowRoadmap(false)}
              >
                <X size={24} />
              </button>
            </div>

            <div className='roadmap-content'>
              {loading ? (
                <div className='roadmap-loading'>Loading roadmap...</div>
              ) : (
                renderRoadmapContent()
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default Roadmap
