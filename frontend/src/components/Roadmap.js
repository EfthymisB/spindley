import React, { useState, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Map, X, CheckCircle, Circle, Wrench, Heart, Bug, Search } from 'lucide-react'
import yaml from 'js-yaml'
import { REPOSITORY } from '../config'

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

const TYPES = { all: 'All', features: 'Features', bugs: 'Bugs' }

// Every word has to be in the text as it is shown, or be the number of its issue
function matches (text, search, issue) {
  const shown = `${text.replace(/[*`]/g, '')} ${issue ? '#' + issue : ''}`.toLowerCase()
  return search.toLowerCase().split(/\s+/).every(word => shown.includes(word))
}

function Roadmap () {
  const [showRoadmap, setShowRoadmap] = useState(false)
  const [roadmapData, setRoadmapData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [type, setType] = useState('all')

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

    const roadmap = roadmapData.roadmap.map(({ date, entries }) => ({
      date,
      entries: entries.filter(({ feature, bug, issue }) =>
        (type === 'all' || (type === 'bugs') === Boolean(bug)) && matches(feature ?? bug, search, issue))
    })).filter(({ entries }) => entries.length)
    const wishlist = type === 'bugs' ? [] : (roadmapData.wishlist ?? []).filter(wish => matches(wish, search))
    const bugs = type === 'features' ? [] : (roadmapData.bugs ?? []).filter(bug => matches(bug, search))

    if (!roadmap.length && !wishlist.length && !bugs.length) {
      return <div className='roadmap-loading' role='status'>Nothing found.</div>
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
            {roadmap.map(({ date, entries }) => (
              <React.Fragment key={date}>
                <tr>
                  <td colSpan={2} className='roadmap-date'>{date}</td>
                </tr>
                {entries.map((entry, index) => (
                  <tr key={index}>
                    <td>
                      {renderMarkdown(entry.feature ?? entry.bug)}
                      {entry.issue && (
                        <a className='roadmap-issue' href={`${REPOSITORY}/issues/${entry.issue}`}
                          target='_blank' rel='noreferrer'>
                          Issue #{entry.issue}
                        </a>
                      )}
                    </td>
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
            {wishlist.length > 0 && (
              <>
                <tr>
                  <td colSpan={2} className='roadmap-wishlist'>
                    <Heart size={16} /> Wish list
                  </td>
                </tr>
                {wishlist.map((wish, wishIdx) => (
                  <tr key={`wish-${wishIdx}`}>
                    <td>{renderMarkdown(wish)}</td>
                    <td></td>
                  </tr>
                ))}
              </>
            )}

            {/* Bugs Section */}
            {bugs.length > 0 && (
              <>
                <tr>
                  <td colSpan={2} className='roadmap-buglist'>
                    <Bug size={16} /> Bugs
                  </td>
                </tr>
                {bugs.map((bug, bugIdx) => (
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
        <Map size={24} /> What’s new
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

            <div className='roadmap-filters'>
              <div className='search-bar'>
                <Search size={16} />
                <input type='text' aria-label='Search the roadmap' placeholder='Search the roadmap'
                  value={search} onChange={event => setSearch(event.target.value)} />
                {search && (
                  <button className='clear-search' aria-label='Clear search' onClick={() => setSearch('')}>
                    <X size={16} />
                  </button>
                )}
              </div>
              <div role='radiogroup' aria-label='Show'>
                {Object.entries(TYPES).map(([id, label]) => (
                  <label key={id}>
                    <input type='radio' name='roadmap-type' checked={type === id} onChange={() => setType(id)} />
                    {label}
                  </label>
                ))}
              </div>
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
