import { fetchAttachment, getStarredMessages } from '../services/api'
import React, { useState, useMemo, useRef, useEffect } from 'react'
import {
  Search,
  X,
  Image,
  Video,
  Link,
  File,
  FileText,
  Download,
  ExternalLink,
  Star
} from 'lucide-react'
import './RoomSidebar.css'
import { getFullMediaUrl } from '../config'
import cryptoService from '../services/crypto'
import Avatar from './Avatar'
import Utils from './Utils'
import fileHelpers from '../utils/fileHelpers'

const TYPE_LABELS = {
  voice_memo: '🎤 Voice memo',
  image: '📷 Image',
  video: '🎥 Video',
  poll: '📊 Poll',
  gif: 'GIF'
}

// Component to decrypt and display media thumbnail
const DecryptedThumbnail = ({ thumbnailUrl, roomName, messageType }) => {
  const [decryptedUrl, setDecryptedUrl] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)

  useEffect(() => {
    let isMounted = true
    let objectUrl = null

    const decryptThumbnail = async () => {
      if (!thumbnailUrl || !roomName) {
        if (isMounted) setIsLoading(false)
        return
      }

      try {
        const fullUrl = getFullMediaUrl(thumbnailUrl)

        const response = await fetchAttachment(fullUrl)
        if (!response.ok) {
          throw new Error('Failed to fetch thumbnail')
        }

        const encryptedBlob = await response.blob()

        const decryptedBlob = await cryptoService.decryptBlob(
          encryptedBlob,
          roomName,
          'image/jpeg'
        )

        objectUrl = URL.createObjectURL(decryptedBlob)

        if (isMounted) {
          setDecryptedUrl(objectUrl)
          setHasError(false)
        } else {
          // Component unmounted, clean up immediately
          URL.revokeObjectURL(objectUrl)
        }
      } catch (error) {
        console.debug('Failed to decrypt thumbnail:', error.message)
        if (isMounted) {
          setHasError(true)
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    decryptThumbnail()

    return () => {
      isMounted = false
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [thumbnailUrl, roomName])

  if (isLoading) {
    return <div className='thumbnail-loading'>Loading...</div>
  }

  if (hasError || !decryptedUrl) {
    // Show appropriate icon based on message type
    if (messageType === 'video') {
      return (
        <div className='video-thumbnail'>
          <Video size={32} />
        </div>
      )
    }
    return (
      <div className='thumbnail-placeholder'>
        <Image size={32} />
      </div>
    )
  }

  return (
    <img src={decryptedUrl} alt='Media thumbnail' className='media-thumbnail' />
  )
}

function RoomSidebar ({
  isOpen,
  onClose,
  messages,
  hasMoreMessages,
  loadingOlder,
  onLoadMoreMessages,
  onOpenThread,
  socket,
  currentRoom,
  allUsers
}) {
  const [activeTab, setActiveTab] = useState('search')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [isSearching, setIsSearching] = useState(false)
  const [fileTypeFilter, setFileTypeFilter] = useState('all') // all, pdf, word, excel, text, archive
  const [starredMessages, setStarredMessages] = useState([])
  const [starredFailed, setStarredFailed] = useState(false)
  const [wanted, setWanted] = useState(null) // starred message to show in the chat
  const searchTimeoutRef = useRef(null)

  // From the server, as starred messages can be older than the ones loaded in the chat
  useEffect(() => {
    let latest = 0
    const load = async () => {
      const request = ++latest
      try {
        const { data } = await getStarredMessages(currentRoom)
        const starred = await cryptoService.decryptGroupMessages(data.messages, true)
        if (request !== latest) return
        setStarredMessages(starred.reverse()) // Most recent first
        setStarredFailed(false)
      } catch (err) {
        if (request !== latest) return
        console.error('Failed to load starred messages:', err)
        setStarredFailed(true)
      }
    }
    setStarredMessages([])
    setWanted(null)
    load()
    const events = ['message_starred', 'message_edited', 'message_deleted']
    const reload = data => {
      if ((data.room.name ?? data.room) === currentRoom) load()
    }
    events.forEach(event => socket?.on(event, reload))
    return () => {
      latest = -1
      events.forEach(event => socket?.off(event, reload))
    }
  }, [currentRoom, socket])

  // Load older messages until the wanted one is in the chat
  useEffect(() => {
    if (!wanted || loadingOlder) return
    const found = messages.find(msg => msg.id === (wanted.thread_id ?? wanted.id))
    if (found) {
      setWanted(null)
      if (wanted.thread_id) onOpenThread(found)
      else {
        Utils.handleMessageClick(found.id)
        // On phones this panel covers the chat
        if (window.matchMedia('(max-width: 768px)').matches) onClose()
      }
    } else if (hasMoreMessages && messages.length) {
      onLoadMoreMessages(messages[0].id).then(loaded => { if (!loaded) setWanted(null) })
    } else setWanted(null)
  }, [wanted, messages, loadingOlder, hasMoreMessages])

  // Extract media, links, and files from messages
  const { mediaMessages, linkMessages, fileMessages } =
    useMemo(() => {
      const media = []
      const links = []
      const files = []

      messages.forEach(msg => {
        // Only process messages that belong to the current room
        if (msg.room.name !== currentRoom) {
          return
        }

        // Media (images and videos)
        if (msg.message_type === 'image' || msg.message_type === 'video') {
          media.push(msg)
        }

        // Files (documents)
        if (msg.message_type === 'document') {
          files.push(msg)
        }

        // Links (URLs in text messages)
        if (msg.message_type === 'text') {
          let decryptedContent = cryptoService.messageCache.get(msg) || ''
          const urlRegex = /^(?:https?:\/\/|www\.)\S+/

          const urls = decryptedContent.match(urlRegex)
          if (urls && urls.length > 0) {
            links.push({
              ...msg,
              extracted_urls: urls
            })
          }
        }
      })

      return {
        mediaMessages: media.reverse(), // Most recent first
        linkMessages: links.reverse(),
        fileMessages: files.reverse()
      }
    }, [messages, currentRoom])

  // Filter files by type
  const filteredFileMessages = useMemo(() => {
    if (fileTypeFilter === 'all') return fileMessages

    return fileMessages.filter(msg => {
      const fileCategory = fileHelpers.getFileCategory(msg.media_filename, '')
      return fileCategory === fileTypeFilter
    })
  }, [fileMessages, fileTypeFilter])

  // Search messages using cached decrypted content
  const handleSearch = async query => {
    if (!query.trim()) {
      setSearchResults([])
      return
    }

    setIsSearching(true)

    // Search through messages (use decrypted_content from cache if available)
    const results = messages
      .filter(msg => {
        if (msg.message_type !== 'text') return false
        const content = cryptoService.messageCache.get(msg) || ''
        return content.toLowerCase().includes(query.toLowerCase())
      })
      .slice(0, 50) // Limit to 50 results

    setSearchResults(results.reverse())
    setIsSearching(false)
  }

  // Reset search when room changes
  useEffect(() => {
    // setSearchQuery('')
    setSearchResults([])
  }, [currentRoom])

  // Debounced search
  useEffect(() => {
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current)
    }

    searchTimeoutRef.current = setTimeout(() => {
      handleSearch(searchQuery)
    }, 300)

    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current)
      }
    }
  }, [searchQuery, messages])

  const formatDate = timestamp => {
    const date = new Date(timestamp)
    const now = new Date()
    const diff = now - date

    if (diff < 86400000) {
      // Less than 24 hours
      return date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit'
      })
    } else if (diff < 604800000) {
      // Less than 7 days
      return date.toLocaleDateString([], {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit'
      })
    } else {
      return date.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      })
    }
  }

  const getSenderName = senderId => {
    const user = allUsers.find(u => u.id === senderId)
    return user ? user.display_name : 'Unknown'
  }

  // Don't render anything if sidebar is closed
  if (!isOpen) {
    return null
  }

  return (
    <div className={`room-sidebar ${isOpen ? 'room-sidebar-open' : ''}`}>
      <div className='room-sidebar-header'>
        <span>Room Info</span>
        <button className='room-sidebar-close-btn' aria-label='Close room details' onClick={onClose}>
          <X size={20} />
        </button>
      </div>

      <div className='room-sidebar-tabs'>
        <button
          className={`room-sidebar-tab ${
            activeTab === 'search' ? 'active' : ''
          }`}
          aria-pressed={activeTab === 'search'}
          onClick={() => setActiveTab('search')}
        >
          <Search size={16} />
          <span>Search</span>
        </button>
        <button
          className={`room-sidebar-tab ${
            activeTab === 'media' ? 'active' : ''
          }`}
          aria-pressed={activeTab === 'media'}
          onClick={() => setActiveTab('media')}
        >
          <Image size={16} />
          <span>Media</span>
          {mediaMessages.length > 0 && (
            <span className='tab-count' title={String(mediaMessages.length)}>{mediaMessages.length > 99 ? '99+' : mediaMessages.length}</span>
          )}
        </button>
        <button
          className={`room-sidebar-tab ${
            activeTab === 'links' ? 'active' : ''
          }`}
          aria-pressed={activeTab === 'links'}
          onClick={() => setActiveTab('links')}
        >
          <Link size={16} />
          <span>Links</span>
          {linkMessages.length > 0 && (
            <span className='tab-count' title={String(linkMessages.length)}>{linkMessages.length > 99 ? '99+' : linkMessages.length}</span>
          )}
        </button>
        <button
          className={`room-sidebar-tab ${
            activeTab === 'files' ? 'active' : ''
          }`}
          aria-pressed={activeTab === 'files'}
          onClick={() => setActiveTab('files')}
        >
          <File size={16} />
          <span>Files</span>
          {fileMessages.length > 0 && (
            <span className='tab-count' title={String(fileMessages.length)}>{fileMessages.length > 99 ? '99+' : fileMessages.length}</span>
          )}
        </button>
        <button
          className={`room-sidebar-tab ${
            activeTab === 'starred' ? 'active' : ''
          }`}
          aria-pressed={activeTab === 'starred'}
          onClick={() => setActiveTab('starred')}
        >
          <Star size={16} />
          <span>Starred</span>
          {starredMessages.length > 0 && (
            <span className='tab-count' title={String(starredMessages.length)}>{starredMessages.length > 99 ? '99+' : starredMessages.length}</span>
          )}
        </button>
      </div>

      <div className='room-sidebar-content'>
        {/* Search Tab */}
        {activeTab === 'search' && (
          <div className='room-sidebar-section'>
            <div className='room-sidebar-search'>
              <Search size={16} />
              <input
                type='text'
                placeholder='Search messages...'
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  className='search-clear-btn'
                  onClick={() => setSearchQuery('')}
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {isSearching && <div className='search-loading'>Searching...</div>}

            {!searchQuery && !isSearching && (
              <div className='search-empty'>
                <Search size={32} />
                <p>Search for messages in this room</p>
              </div>
            )}

            {searchQuery && !isSearching && searchResults.length === 0 && (
              <div className='search-empty'>
                <Search size={32} />
                <p>No messages found</p>
              </div>
            )}

            <div className='search-results'>
              {searchResults.map(msg => (
                <div
                  key={msg.id}
                  className='search-result-item'
                  onClick={() => Utils.handleMessageClick(msg.id)}
                >
                  <div className='search-result-header'>
                    <Avatar
                      avatarUrl={
                        allUsers.find(u => u.id === msg.sender_id)?.avatar_url
                      }
                      username={getSenderName(msg.sender_id)}
                      size='tiny'
                    />
                    <span className='search-result-sender'>
                      {getSenderName(msg.sender_id)}
                    </span>
                    <span className='search-result-date'>
                      {formatDate(msg.timestamp)}
                    </span>
                  </div>
                  <div className='search-result-content'>
                    {cryptoService.messageCache
                      .get(msg)
                      .split(new RegExp(`(${searchQuery})`, 'gi'))
                      .map((part, i) =>
                        part.toLowerCase() === searchQuery.toLowerCase() ? (
                          <span
                            className='search-result-content-highlighted'
                            key={i}
                          >
                            {part}
                          </span>
                        ) : (
                          part
                        )
                      )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Media Tab */}
        {activeTab === 'media' && (
          <div className='room-sidebar-section'>
            <h4>
              <Image size={16} /> Images & Videos ({mediaMessages.length})
            </h4>
            {mediaMessages.length === 0 ? (
              <div className='section-empty'>
                <Image size={32} />
                <p>No media shared yet</p>
              </div>
            ) : (
              <div className='media-grid'>
                {mediaMessages.map(msg => (
                  <div
                    key={msg.id}
                    className='media-item'
                    onClick={() => Utils.handleMessageClick(msg.id)}
                  >
                    <DecryptedThumbnail
                      thumbnailUrl={msg.media_thumbnail_url}
                      roomName={currentRoom}
                      messageType={msg.message_type}
                    />
                    <div className='media-item-info'>
                      <span className='media-sender'>
                        {getSenderName(msg.sender_id)}
                      </span>
                      <span className='media-date'>
                        {formatDate(msg.timestamp)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Links Tab */}
        {activeTab === 'links' && (
          <div className='room-sidebar-section'>
            <h4>
              <Link size={16} /> Shared Links ({linkMessages.length})
            </h4>
            {linkMessages.length === 0 ? (
              <div className='section-empty'>
                <Link size={32} />
                <p>No links shared yet</p>
              </div>
            ) : (
              <div className='links-list'>
                {linkMessages.map(msg => (
                  <div
                    key={msg.id}
                    className='link-item'
                    onClick={() => Utils.handleMessageClick(msg.id)}
                  >
                    <div className='link-header'>
                      <Avatar
                        avatarUrl={
                          allUsers.find(u => u.id === msg.sender_id)?.avatar_url
                        }
                        username={getSenderName(msg.sender_id)}
                        size='tiny'
                      />
                      <div className='link-meta'>
                        <span className='link-sender'>
                          {getSenderName(msg.sender_id)}
                        </span>
                        <span className='link-date'>
                          {formatDate(msg.timestamp)}
                        </span>
                      </div>
                    </div>
                    {msg.extracted_urls.map((url, idx) => (
                      <a
                        key={idx}
                        href={url}
                        target='_blank'
                        rel='noopener noreferrer'
                        className='link-url'
                      >
                        <ExternalLink size={14} />
                        {url}
                      </a>
                    ))}
                    {msg.decrypted_content && (
                      <div className='link-context'>
                        {msg.decrypted_content}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Files Tab */}
        {activeTab === 'files' && (
          <div className='room-sidebar-section'>
            <h4>
              <File size={16} /> Files ({filteredFileMessages.length})
            </h4>

            {/* File type filters */}
            <div className='file-type-filters'>
              <button
                className={`filter-btn ${
                  fileTypeFilter === 'all' ? 'active' : ''
                }`}
                onClick={() => setFileTypeFilter('all')}
              >
                All
              </button>
              <button
                className={`filter-btn ${
                  fileTypeFilter === 'pdf' ? 'active' : ''
                }`}
                onClick={() => setFileTypeFilter('pdf')}
              >
                PDF
              </button>
              <button
                className={`filter-btn ${
                  fileTypeFilter === 'word' ? 'active' : ''
                }`}
                onClick={() => setFileTypeFilter('word')}
              >
                Word
              </button>
              <button
                className={`filter-btn ${
                  fileTypeFilter === 'excel' ? 'active' : ''
                }`}
                onClick={() => setFileTypeFilter('excel')}
              >
                Excel
              </button>
              <button
                className={`filter-btn ${
                  fileTypeFilter === 'text' ? 'active' : ''
                }`}
                onClick={() => setFileTypeFilter('text')}
              >
                Text
              </button>
              <button
                className={`filter-btn ${
                  fileTypeFilter === 'archive' ? 'active' : ''
                }`}
                onClick={() => setFileTypeFilter('archive')}
              >
                ZIP/RAR
              </button>
            </div>

            {filteredFileMessages.length === 0 ? (
              <div className='section-empty'>
                <FileText size={32} />
                <p>
                  {fileTypeFilter === 'all'
                    ? 'No files shared yet'
                    : `No ${fileTypeFilter.toUpperCase()} files`}
                </p>
              </div>
            ) : (
              <div className='files-list'>
                {filteredFileMessages.map(msg => (
                  <div key={msg.id} className='file-item'>
                    <div className='file-icon'>
                      <FileText size={24} />
                    </div>
                    <div className='file-details'>
                      <div className='file-name'>
                        {msg.media_filename || 'Unknown file'}
                      </div>
                      <div className='file-meta'>
                        <span>{getSenderName(msg.sender_id)}</span>
                        <span>•</span>
                        <span>{formatDate(msg.timestamp)}</span>
                        {msg.media_size && (
                          <>
                            <span>•</span>
                            <span>
                              {fileHelpers.formatFileSize(msg.media_size)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      className='file-download-btn'
                      onClick={() => Utils.handleMessageClick(msg.id)}
                    >
                      <Download size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Starred Tab */}
        {activeTab === 'starred' && (
          <div className='room-sidebar-section'>
            <h4>
              <Star size={16} /> Starred by you ({starredMessages.length})
            </h4>
            {starredMessages.length === 0 ? (
              <div className='section-empty'>
                <Star size={32} />
                <p>
                  {starredFailed
                    ? 'Could not load starred messages'
                    : 'No starred messages yet. Use the star next to a message to save it for later.'}
                </p>
              </div>
            ) : (
              <div className='search-results'>
                {starredMessages.map(msg => (
                  <button
                    key={msg.id}
                    className='search-result-item starred-item'
                    disabled={Boolean(wanted)}
                    onClick={() => setWanted(msg)}
                  >
                    <span className='search-result-header'>
                      <Avatar
                        avatarUrl={msg.sender_avatar_url}
                        username={msg.sender_username}
                        size='tiny'
                      />
                      <span className='search-result-sender'>{getSenderName(msg.sender_id)}</span>
                      <span className='search-result-date'>{formatDate(msg.timestamp)}</span>
                    </span>
                    <span className='search-result-content'>
                      {msg.message_type === 'text'
                        ? msg.content
                        : msg.media_filename || TYPE_LABELS[msg.message_type] || 'Message'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div className='room-sidebar-footer'>
        {hasMoreMessages ? (
          <button
            disabled={loadingOlder || !messages.length}
            className='parse-more-btn'
            onClick={() => onLoadMoreMessages(messages[0].id)}
          >
            Load more messages
          </button>
        ) : (
          <span className='all-messages-parse'>
            All messages loaded
          </span>
        )}
      </div>
    </div>
  )
}

export default RoomSidebar
