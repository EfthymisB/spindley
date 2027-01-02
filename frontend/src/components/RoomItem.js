import React, { memo, useEffect, useState } from 'react'
import {
  AudioLines,
  BarChart3,
  BellOff,
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  MessageSquare,
  Phone,
  Trash2,
  Video
} from 'lucide-react'
import Avatar from './Avatar'
import { getRoomKeys } from '../services/api'
import cryptoService from '../services/crypto'
import Utils from './Utils'
import { useName } from '../utils/people'

// How long ago, such as 5m. Counts on by itself, as nothing else in the list may change
export function Ago ({ time }) {
  const [, tick] = useState(0)

  useEffect(() => {
    const update = () => tick(n => n + 1)
    const timer = setInterval(update, 60000)
    document.addEventListener('visibilitychange', update) // Phones stop the timer in the background
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  return Utils.formatTimestamp(time)
}

// What a chat looks like in the list and on the landing page
export function RoomSummary ({ room, userId }) {
  const [decryptedPreview, setDecryptedPreview] = useState('[Encrypted]')
  const name = useName()

  useEffect(() => {
    const message = room.last_message
    if (message?.type !== 'text') {
      setDecryptedPreview(message?.content || 'No messages yet')
      return
    }
    let outdated = false
    const decryptPreview = async () => {
      await cryptoService.ready
      let content = cryptoService.groupKeys[room.name] &&
        (await cryptoService.decryptGroupMessage(message)).content
      if (!content || content === '[Encrypted]') {
        // Opening the chat keeps its key, after checking the members. Until then it only reads this message
        const { data } = await getRoomKeys(room.name)
        if (data.encrypted_key) {
          const key = await cryptoService.decryptGroupKey(data.encrypted_key)
          content = await cryptoService.decryptConentFromMessage(message, key)
        }
      }
      return content || '[Encrypted]'
    }
    decryptPreview().catch(error => {
      console.error(`Failed to decrypt preview for ${room.name}:`, error)
      return '[Encrypted]'
    }).then(content => { if (!outdated) setDecryptedPreview(content) })
    return () => { outdated = true }
  }, [room.last_message?.id, room.last_message?.content, room.name])

  return (
    <>
      <div className='room-icon-wrapper'>
        <div className='room-avatar'>
          <Avatar
            avatarUrl={room.avatar_url}
            username={room.display_name || room.name}
            size='medium'
            className={room.room_type === 'dm' ? '' : 'group-avatar'}
          />
        </div>
        {room.has_online_members && (
          <div className='online-indicator' title='Members online'></div>
        )}
      </div>

      <div className='room-content'>
        <div className='room-header'>
          <span className='room-name'>{room.display_name}</span>
          {room.call && (
            <span className='room-call' title='Call in progress'>
              <Phone size={12} /> {room.call.user_ids.length}
            </span>
          )}
          {room.last_message?.time && (
            <span className='room-timestamp'>
              <Ago time={room.last_message.time} />
            </span>
          )}
        </div>

        <div className='room-preview'>
          {room.last_message?.content ? (
            <span className='preview-text'>
              {room.room_type === 'group' &&
                !room.last_message.type?.startsWith('system.') &&
                `${
                  room.last_message.sender_id === userId
                    ? 'You: '
                    : name(room.last_message.sender_username) + ': '
                }`}
              {room.last_message.type === 'deleted'
                ? 'Deleted message'
                : room.last_message.type === 'poll'
                ? 'Poll'
                : room.last_message.type === 'voice_memo'
                ? 'Voice memo'
                : decryptedPreview}
              {room.last_message.type === 'deleted' ? (
                <Trash2 size={18} />
              ) : room.last_message.type === 'voice_memo' ? (
                <AudioLines size={18} />
              ) : room.last_message.type === 'image' ? (
                <ImageIcon size={18} />
              ) : room.last_message.type === 'video' ? (
                <Video size={18} />
              ) : room.last_message.type === 'poll' ? (
                <BarChart3 size={18} />
              ) : null}
            </span>
          ) : (
            <span className='preview-text empty'>No messages yet</span>
          )}
          {room.notifications_muted ? (
            <BellOff
              size={16}
              className='mute-indicator'
              style={{ verticalAlign: 'middle' }}
            />
          ) : room.unread_count > 0 ? (
            <span className='unread-badge'>{room.unread_count}</span>
          ) : (
            room.last_message && room.last_message.sender_id === userId &&
            Utils.getMessageReceiptIcon(room.last_message)
          )}
        </div>
      </div>
    </>
  )
}

const RoomItem = memo(
  ({
    room,
    currentRoom,
    userId,
    onRoomChange,
    threads,
    isExpanded,
    onToggleThreads,
    onThreadClick,
    decryptedThreadPreviews
  }) => {
    const hasThreads = threads && threads.length > 0

    return (
      <div className='room-container'>
        <div
          className={`room-item ${currentRoom === room.name ? 'active' : ''} ${
            room.notifications_muted ? 'muted' : ''
          }`}
          role='button' tabIndex={0} aria-current={currentRoom === room.name ? 'true' : undefined}
          onKeyDown={event => {
            if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
              event.preventDefault()
              onRoomChange(room)
            }
          }}
          onClick={() => onRoomChange(room)}
        >
          <RoomSummary room={room} userId={userId} />
        </div>

        {/* Threads Section */}
        {hasThreads && (
          <div className='threads-section'>
            <div
              className='threads-header'
              onClick={e => {
                e.stopPropagation()
                onToggleThreads(room.name)
              }}
            >
              {isExpanded ? (
                <ChevronDown size={16} />
              ) : (
                <ChevronRight size={16} />
              )}
              <MessageSquare size={14} />
              <span className='threads-label'>
                {threads.length} {threads.length === 1 ? 'thread' : 'threads'}
              </span>
            </div>

            {isExpanded && (
              <div className='threads-list'>
                {threads.map(thread => (
                  <div
                    key={thread.id}
                    className='thread-item'
                    onClick={e => {
                      e.stopPropagation()
                      onThreadClick(thread)
                    }}
                  >
                    <MessageSquare size={12} />
                    <div className='thread-content'>
                      <div className='thread-preview'>
                        {(decryptedThreadPreviews[thread.id] || '').substring(
                          0,
                          50
                        )}
                        {(decryptedThreadPreviews[thread.id] || '').length >
                          50 && '...'}
                      </div>
                      <div className='thread-meta'>
                        <span className='thread-replies'>
                          {thread.thread_reply_count || 0}{' '}
                          {thread.thread_reply_count === 1
                            ? 'reply'
                            : 'replies'}
                        </span>
                        {thread.thread_last_reply_at && (
                          <span className='thread-time'>
                            <Ago time={thread.thread_last_reply_at} />
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )
  },
  (prevProps, nextProps) => {
    // Custom comparison function - only re-render if these specific properties change
    return (
      prevProps.room.id === nextProps.room.id &&
      prevProps.room.display_name === nextProps.room.display_name &&
      prevProps.room.avatar_url === nextProps.room.avatar_url &&
      prevProps.room.last_message?.id === nextProps.room.last_message?.id &&
      prevProps.room.last_message?.content ===
        nextProps.room.last_message?.content &&
      prevProps.room.last_message?.status === nextProps.room.last_message?.status &&
      prevProps.room.unread_count === nextProps.room.unread_count &&
      prevProps.room.call?.user_ids.length === nextProps.room.call?.user_ids.length &&
      prevProps.room.notifications_muted ===
        nextProps.room.notifications_muted &&
      prevProps.room.has_online_members === nextProps.room.has_online_members &&
      prevProps.currentRoom === nextProps.currentRoom &&
      prevProps.threads?.length === nextProps.threads?.length &&
      prevProps.isExpanded === nextProps.isExpanded &&
      JSON.stringify(prevProps.decryptedThreadPreviews) ===
        JSON.stringify(nextProps.decryptedThreadPreviews)
    )
  }
)

export default RoomItem
