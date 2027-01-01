import { useEffect, useRef, useState } from 'react'
import { Check, Clock, ImagePlus, X } from 'lucide-react'
import { getFeedback, markFeedback, sendFeedback } from '../services/api'
import { getFullMediaUrl } from '../config'
import compressMedia from '../utils/compressMedia'
import Utils from './Utils'
import './Feedback.css'

const MAX_PICTURES = 3
const KINDS = { bug: 'Bug report', feature: 'Suggestion' }
const STATES = {
  todo: { label: 'To do', Icon: Clock },
  done: { label: 'Done', Icon: Check },
  discarded: { label: 'Discarded', Icon: X }
}

// A click on the space around the dialog, not on its own padding
const isOutside = ({ target, currentTarget, clientX: x, clientY: y }) => {
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect()
  return target === currentTarget && (x < left || x > right || y < top || y > bottom)
}

export function Dialog ({ title, onClose, children }) {
  const dialogRef = useRef(null)
  // Selecting text may end outside without closing the dialog
  const pressedOutside = useRef(false)
  useEffect(() => {
    dialogRef.current.showModal()
  }, [])
  return (
    <dialog ref={dialogRef} className='feedback-dialog' aria-label={title} onClose={onClose}
      onPointerDown={event => { pressedOutside.current = isOutside(event) }}
      onClick={event => { if (pressedOutside.current && isOutside(event)) dialogRef.current.close() }}>
      <header>
        <h2>{title}</h2>
        <button type='button' aria-label='Close' onClick={() => dialogRef.current.close()}><X size={22} /></button>
      </header>
      {children}
    </dialog>
  )
}

export function FeedbackForm ({ onClose, onSent }) {
  const [pictures, setPictures] = useState([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const addPictures = event => {
    const files = [...event.target.files].filter(file => file.type.startsWith('image/'))
    event.target.value = ''
    setError(pictures.length + files.length > MAX_PICTURES ? `Up to ${MAX_PICTURES} pictures` : '')
    setPictures([...pictures, ...files.map(file => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_PICTURES))
  }

  const submit = async event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSending(true)
    setError('')
    try {
      for (const { file } of pictures) {
        form.append('images', await compressMedia(file, null, new AbortController().signal) ?? file)
      }
      await sendFeedback(form)
      onSent()
    } catch (err) {
      const detail = err.response?.data?.detail
      setError(typeof detail === 'string' ? detail : 'Could not send this. Please try again.')
      setSending(false)
    }
  }

  return (
    <Dialog title='Send feedback' onClose={onClose}>
      <form onSubmit={submit}>
        <div className='feedback-kinds'>
          {Object.entries(KINDS).map(([kind, label]) => (
            <label key={kind}>
              <input type='radio' name='kind' value={kind} defaultChecked={kind === 'bug'} /> {label}
            </label>
          ))}
        </div>
        <textarea name='text' aria-label='Your feedback' rows={6} maxLength={5000} required
          placeholder='What happened, or what would you like to see?' />
        <div className='feedback-pictures'>
          {pictures.map(({ url }, index) => (
            <div key={url}>
              <img src={url} alt={`Picture ${index + 1}`} />
              <button type='button' aria-label={`Remove picture ${index + 1}`}
                onClick={() => {
                  setPictures(pictures.filter(picture => picture.url !== url))
                  setError('')
                }}>
                <X size={14} />
              </button>
            </div>
          ))}
          {pictures.length < MAX_PICTURES && (
            <label className='feedback-add'>
              <ImagePlus size={20} /> Add picture
              <input type='file' accept='image/jpeg,image/png,image/webp,image/gif' multiple onChange={addPictures} />
            </label>
          )}
        </div>
        <p>This goes to the person who runs this server. Unlike your messages, it is not end-to-end encrypted.</p>
        {error && <div role='alert'>{error}</div>}
        <button type='submit' className='settings-button primary' disabled={sending}>
          {sending ? 'Sending...' : 'Send'}
        </button>
      </form>
    </Dialog>
  )
}

export function FeedbackInbox ({ onClose }) {
  const [entries, setEntries] = useState(null)
  const [filter, setFilter] = useState(null) // One of STATES, or null for all
  const [error, setError] = useState('')
  const shown = entries?.filter(entry => !filter || entry.state === filter)
  useEffect(() => {
    getFeedback().then(({ data }) => setEntries(data)).catch(() => setError('Could not load the feedback.'))
  }, [])

  // In the full list it keeps its place until the list opens again
  const mark = async (id, state) => {
    setError('')
    try {
      await markFeedback(id, state)
      setEntries(entries => entries.map(entry => entry.id === id ? { ...entry, state } : entry))
    } catch {
      setError('Could not save this. Please try again.')
    }
  }

  return (
    <Dialog title='Received feedback' onClose={onClose}>
      {error && <div role='alert' className='feedback-error'>{error}</div>}
      {!entries && !error && <p role='status'>Loading...</p>}
      {entries?.length > 0 && (
        <div role='group' aria-label='Show' className='room-filters'>
          <button type='button' aria-pressed={!filter} onClick={() => setFilter(null)}>All</button>
          {Object.entries(STATES).map(([state, { label, Icon }]) => (
            <button key={state} type='button' aria-pressed={filter === state} onClick={() => setFilter(state)}>
              <Icon size={14} aria-hidden /> {label}
            </button>
          ))}
        </div>
      )}
      {shown?.length === 0 && <p>{filter ? 'Nothing here.' : 'Nothing yet.'}</p>}
      {shown?.map(entry => (
        <article key={entry.id} className={entry.state}>
          <div className='feedback-entry-header'>
            <div>
              <strong>{KINDS[entry.kind]}</strong>{' '}
              <small>{entry.username} · {Utils.formatDateTime(entry.created_at)}</small>
            </div>
            <div role='group' aria-label='State' className='feedback-state'>
              {Object.entries(STATES).map(([state, { label, Icon }]) => (
                <button key={state} type='button' title={label} aria-label={label} aria-pressed={entry.state === state}
                  onClick={() => mark(entry.id, state)}>
                  <Icon size={16} />
                </button>
              ))}
            </div>
          </div>
          <div className='feedback-text'>{entry.text}</div>
          <div className='feedback-pictures'>
            {Array.from({ length: entry.images }, (_, index) => {
              const url = getFullMediaUrl(`/api/feedback/${entry.id}/images/${index}`)
              return (
                <a key={index} href={url} target='_blank' rel='noreferrer'>
                  <img src={url} alt={`Picture ${index + 1}`} loading='lazy' />
                </a>
              )
            })}
          </div>
        </article>
      ))}
    </Dialog>
  )
}
