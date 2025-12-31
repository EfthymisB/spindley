import React, { useState, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Map, X, CheckCircle, Circle, Wrench, Heart, Bug } from 'lucide-react'
import yaml from 'js-yaml'

import './Roadmap.css'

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
      const text = await response.text()
      const data = yaml.load(text)
      setRoadmapData(data)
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
              <th>Feature</th>
              <th>Completed At</th>
            </tr>
          </thead>
          <tbody>
            {roadmapData.roadmap?.map((dateGroup, idx) => (
              <React.Fragment key={idx}>
                {/* Date Row */}
                <tr>
                  <td colSpan={2} className='roadmap-date'>
                    {dateGroup.date}
                  </td>
                </tr>

                {/* Feature Items */}
                {dateGroup.items?.map((item, itemIdx) => (
                  <tr key={`item-${idx}-${itemIdx}`}>
                    <td>{renderMarkdown(item.feature)}</td>
                    <td>
                      <div className='roadmap-status'>
                        {item.completed ? (
                          <>
                            <CheckCircle size={16} className='icon-completed' />
                            <div>{item.time}</div>
                            {/* {item.time} */}
                          </>
                        ) : (
                          <Circle size={16} className='icon-pending' />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}

                {/* Bug Fixes Section */}
                {dateGroup.bugfixes && dateGroup.bugfixes.length > 0 && (
                  <>
                    <tr>
                      <td colSpan={2} className='roadmap-bugfix'>
                        Bug Fixes
                      </td>
                    </tr>
                    {dateGroup.bugfixes.map((bugfix, bugIdx) => (
                      <tr key={`bug-${idx}-${bugIdx}`}>
                        <td>{renderMarkdown(bugfix.bug)}</td>
                        <td>
                          <div className='roadmap-status'>
                            {bugfix.fixed && (
                              <>
                                <Wrench size={16} className='icon-bugfix' />
                                <div>{bugfix.time}</div>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </>
                )}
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
        <Map size={20} />
        Roadmap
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
