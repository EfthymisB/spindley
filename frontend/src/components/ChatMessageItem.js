import React, { useEffect, useRef, useState } from 'react'
import {
  FileDigit,
  FilePieChart,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  ImagePlus,
  Pencil,
  Phone,
  PhoneOff,
  ShieldCheck,
  UserMinus2,
  UserPlus2,
  MessageSquare,
  CornerDownRight
} from 'lucide-react'
import Avatar from './Avatar'
import MessageActions from './MessageActions'
import ProcessContent from './MentionUtils'
import VoiceMemoPlayer, { formatTime } from './VoiceMemoPlayer'
import MediaDisplay from './MediaDisplay'
import PhotoStack, { StackToggle } from './PhotoStack'
import PollMessage from './PollMessage'
import Utils from './Utils'
import { useName } from '../utils/people'
import { android } from '../utils/notifications'

const ChatMessageItem = React.memo(
  ({
    msg, // The first one of a stack of photos
    photos, // All of a closed stack
    opened, // How many photos, on the first one of an open stack
    onToggleStack,
    msg_user_color,
    index,
    messages,
    currentRoomData,
    userId,
    username,
    allUsers,
    lastReadMessageId,
    onEdit,
    onReply,
    onStartThread,
    onOpenThread,
    onViewImage,
    onShowPerson,
    setToast,
    socket,
    currentRoom
  }) => {
    const messageActionsRef = useRef(null)
    const rowRef = useRef(null)
    const name = useName()

    // On phones, the menu button only shows for the message that was tapped or held
    const [selected, setSelected] = useState(false)
    const holdRef = useRef(null)
    useEffect(() => {
      if (!selected) return
      const leave = event => { if (!rowRef.current.contains(event.target)) setSelected(false) }
      document.addEventListener('pointerdown', leave)
      return () => document.removeEventListener('pointerdown', leave)
    }, [selected])
    useEffect(() => () => clearTimeout(holdRef.current?.timer), [])

    const handleMouseLeave = () => {
      if (messageActionsRef.current) {
        messageActionsRef.current.closeMenus()
      }
    }

    // Emoji names, each with the people behind them. You come first
    const reacted = new Map()
    for (const { reactions } of photos ?? [msg]) {
      for (const [emoji, ids] of Object.entries(reactions ?? {})) {
        reacted.set(emoji, [...new Set([...(reacted.get(emoji) ?? []), ...ids])])
      }
    }
    const reactions = msg.message_type === 'deleted' ? [] : [...reacted].map(([emoji, ids]) => ({
      emoji,
      mine: ids.includes(userId),
      people: [
        ...(ids.includes(userId) ? ['You'] : []),
        ...ids.filter(id => id !== userId).map(id => allUsers.find(user => user.id === id)?.display_name ?? 'Someone')
      ]
    }))

    const isFirstInGroup = (messages, i) => {
      if (i === 0) return true
      return (
        messages[i - 1].sender_id !== messages[i].sender_id ||
        !Utils.isSameDay(messages[i - 1].timestamp, messages[i].timestamp) ||
        Utils.isSystemMessage(messages[i - 1])
      )
    }

    const isLastInGroup = (messages, i) => {
      if (i === messages.length - 1) return true
      return (
        messages[i + 1].sender_id !== messages[i].sender_id ||
        !Utils.isSameDay(messages[i + 1].timestamp, messages[i].timestamp) ||
        Utils.isSystemMessage(messages[i + 1])
      )
    }

    const getMessagePosition = (messages, i) => {
      const first = isFirstInGroup(messages, i)
      const last = isLastInGroup(messages, i)
      return first && last ? 'single' : first ? 'first' : last ? 'last' : ''
    }

    const shouldShowNewMessagesDivider = currentIndex => {
      if (!lastReadMessageId) return false

      const currentMsg = messages[currentIndex]
      const previousMsg = currentIndex > 0 ? messages[currentIndex - 1] : null

      return (
        currentMsg.id > lastReadMessageId &&
        currentMsg.sender_id !== userId &&
        (!previousMsg || previousMsg.id <= lastReadMessageId)
      )
    }

    const getSystemMessageSubType = message => {
      return message.message_type.split('.')[1]
    }

    // On phones, slide a message towards the middle to reply to it
    const swipeRef = useRef(null)
    const isOwn = msg.sender_id === userId
    const canReply =
      onReply && typeof msg.id === 'number' &&
      msg.message_type !== 'deleted' && !Utils.isSystemMessage(msg)

    const handleTouchStart = e => {
      const { clientX, clientY } = e.touches[0]
      clearTimeout(holdRef.current?.timer)
      // The Android app opens the actions as well. Android itself counts half a second as a hold
      const onMessage = android && e.touches.length === 1 && e.target.closest('.message')
      holdRef.current = {
        x: clientX,
        y: clientY,
        timer: setTimeout(() => {
          setSelected(true)
          if (!onMessage) return
          swipeRef.current = null
          holdRef.current.opened = true
          messageActionsRef.current?.open()
        }, onMessage ? 500 : 350)
      }
      // Letting go is not also a tap, which would close the actions or press one of them.
      // Listens on the element itself, because opening the actions can replace it
      if (onMessage) {
        e.target.addEventListener('touchend', event => {
          if (holdRef.current?.opened) event.preventDefault()
        }, { once: true })
      }
      // Swipes from the edge of the screen open the side menu
      swipeRef.current =
        canReply && e.touches.length === 1 && clientX > 30 && !e.target.closest('dialog')
          ? { x: clientX, y: clientY, distance: 0, active: false }
          : null
    }

    const handleTouchMove = e => {
      const { clientX, clientY } = e.touches[0]
      const { x, y, timer } = holdRef.current
      if (Math.hypot(clientX - x, clientY - y) > 10) clearTimeout(timer)
      const swipe = swipeRef.current
      if (!swipe) return
      const distance = isOwn ? swipe.x - clientX : clientX - swipe.x
      if (!swipe.active) {
        // Scrolling, or the other way
        if (Math.abs(clientY - swipe.y) > 10 || distance < -10) swipeRef.current = null
        if (!swipeRef.current || distance < 10) return
        swipe.active = true
      }
      e.stopPropagation()
      swipe.distance = Math.min(Math.max(distance, 0), 80)
      const row = e.currentTarget
      row.style.setProperty('--swipe', `${isOwn ? -swipe.distance : swipe.distance}px`)
      row.classList.add('swiping')
      row.classList.toggle('swipe-ready', swipe.distance >= 60)
    }

    const handleTouchEnd = e => {
      clearTimeout(holdRef.current?.timer)
      const swipe = swipeRef.current
      swipeRef.current = null
      if (!swipe?.active) return
      e.currentTarget.classList.remove('swiping', 'swipe-ready')
      if (e.type !== 'touchend') return
      // Not also a swipe for the side menu
      e.stopPropagation()
      if (swipe.distance >= 60) onReply(msg)
    }

    let mediaFileFormat
    let replyToMediaFileFormat
    if (msg.media_url) {
      mediaFileFormat = msg.media_url.split('.').reverse()[1]
    }
    if (msg.reply_to?.media_url) {
      replyToMediaFileFormat = msg.reply_to.media_url.split('.').reverse()[1]
    }

    const clock = Utils.formatTime(new Date(msg.timestamp)) + (msg.is_edited ? ' (edited)' : '')
    // Photos and videos show it themselves, on top of them
    const onMedia = ['image', 'video', 'gif'].includes(msg.message_type)
    const time = <span className='message-timestamp'>{clock}</span>
    return (
      <React.Fragment>
        {shouldShowNewMessagesDivider(index) && (
          <div className='new-messages-divider'>
            <span className='divider-line left'></span>
            <span className='divider-text'>New Messages</span>
            <span className='divider-line right'></span>
          </div>
        )}

        {currentRoomData.member_count > 2 &&
        !Utils.isSystemMessage(msg) &&
        isFirstInGroup(messages, index) ? (
          <div
            className={`message-header ${
              msg.sender_id === userId ? 'own-message' : ''
            }`}
          ></div>
        ) : null}

        <div
          className={[
            'message-container',
            msg.sender_id === userId ? 'own-message' : '',
            Utils.isSystemMessage(msg) && msg.message_type.split('.').join(' '),
            msg.is_thread_parent && 'thread-parent',
            selected && 'selected'
          ]
            .filter(Boolean)
            .join(' ')}
          ref={rowRef}
          onClick={() => setSelected(true)}
          onMouseLeave={handleMouseLeave}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          data-message-id={msg.id}
          data-photo-ids={photos?.map(({ id }) => id).join(' ')}
        >
          {msg.sender_id !== userId && !Utils.isSystemMessage(msg) ? (
            <div className={`message-avatar ${currentRoomData.room_type}`}>
              {isLastInGroup(messages, index) ? (
                <button type='button' className='person-button' title={`About ${name(msg.sender_username)}`}
                  aria-label={`About ${name(msg.sender_username)}`} onClick={() => onShowPerson(msg.sender_id)}>
                  <Avatar
                    avatarUrl={msg.sender_avatar_url}
                    username={msg.sender_username}
                    size='small'
                  />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* <div className='message-and-reactions'> */}
          <div
            className={[
              'message',
              msg.sender_id === userId && 'own-message',
              getMessagePosition(messages, index),
              msg.message_type === 'deleted' && 'deleted-message',
              ['image', 'video', 'gif', 'voice_memo'].includes(msg.message_type) && 'bare',
              reacted.size > 0 && 'with-reactions',
              msg.is_thread_parent && 'thread-parent',
              msg.is_starred && 'starred'
            ]
              .filter(Boolean)
              .join(' ')}
            id={`message-${msg.id}`}
          >
            <div className='message-wrapper'>
              {/* The last line of a text keeps room for the time */}
              <div className='message-content' style={{ '--clock': `"${clock}"` }}>
                {/* Message is a reply to another message */}
                {msg.reply_to && msg.message_type !== 'deleted' && (
                  <div
                    className='message-reply-to'
                    onClick={() => Utils.handleMessageClick(msg.reply_to.id)}
                  >
                    <div className='message-reply-to-header'>
                      {msg.reply_to.sender_username === username ? 'You' : name(msg.reply_to.sender_username)}
                    </div>
                    <div className='message-reply-to-content'>
                      {msg.reply_to.message_type === 'voice_memo' ? (
                        <>🎤 Voice memo · {formatTime(msg.reply_to.voice_memo_duration || 0)}</>
                      ) : ['image', 'video', 'gif'].includes(
                          msg.reply_to.message_type
                        ) ? (
                        <MediaDisplay
                          mediaUrl={msg.reply_to.media_url}
                          mediaType={msg.reply_to.message_type}
                          thumbnailUrl={msg.reply_to.media_thumbnail_url}
                          filename={msg.reply_to.media_filename}
                          isReply={true}
                          roomName={msg.room.name}
                        />
                      ) : msg.reply_to.message_type === 'document' ? (
                        ['xls', 'xlsx'].includes(replyToMediaFileFormat) ? (
                          <FileSpreadsheet />
                        ) : ['doc', 'docx', 'txt'].includes(
                            replyToMediaFileFormat
                          ) ? (
                          <FileText />
                        ) : replyToMediaFileFormat === 'pdf' ? (
                          <FilePieChart />
                        ) : replyToMediaFileFormat === 'zip' ? (
                          <FolderArchive />
                        ) : (
                          <FileDigit />
                        )
                      ) : (
                        msg.reply_to.content
                      )}
                    </div>
                  </div>
                )}
                {/* Message content rendering */}
                {msg.message_type === 'deleted' ? (
                  <div className='deleted-message-content'>
                    <span>This message was deleted</span>
                  </div>
                ) : Utils.isSystemMessage(msg) ? (
                  <div
                    className={`system-message-content ${getSystemMessageSubType(
                      msg
                    )}`}
                  >
                    {getSystemMessageSubType(msg) === 'member_removed' ? (
                      <UserMinus2 size={20} />
                    ) : getSystemMessageSubType(msg) === 'member_added' ? (
                      <UserPlus2 size={20} />
                    ) : getSystemMessageSubType(msg) === 'avatar_changed' ? (
                      <ImagePlus size={20} />
                    ) : getSystemMessageSubType(msg) === 'name_changed' ? (
                      <Pencil size={20} />
                    ) : getSystemMessageSubType(msg) === 'room_keys_rotated' ? (
                      <ShieldCheck size={20} />
                    ) : getSystemMessageSubType(msg) === 'call_joined' ? (
                      <Phone size={20} />
                    ) : getSystemMessageSubType(msg) === 'call_ended' ? (
                      <PhoneOff size={20} />
                    ) : null}
                    <em>{msg.content}</em>
                  </div>
                ) : msg.message_type === 'poll' ? (
                  <PollMessage
                    poll={{
                      ...JSON.parse(msg.content),
                      votes: msg.poll_data?.votes || {},
                      allowMultipleAnswers:
                        msg.poll_data?.allow_multiple || false,
                      expiresAt: msg.poll_data?.expires_at,
                      id: msg.id
                    }}
                    userId={userId}
                    socket={socket}
                    currentRoom={currentRoom}
                    allUsers={allUsers}
                  />
                ) : msg.message_type === 'voice_memo' ? (
                  <VoiceMemoPlayer
                    voiceMemoUrl={msg.voice_memo_url}
                    duration={msg.voice_memo_duration}
                    isOwnMessage={msg.sender_id === userId}
                    roomName={msg.room.name}
                  />
                ) : photos ? (
                  <PhotoStack photos={photos} time={time} onOpen={() => onViewImage(msg.id)} />
                ) : ['image', 'video', 'gif', 'document'].includes(
                    msg.message_type
                  ) ? (
                  <MediaDisplay
                    mediaUrl={msg.media_url}
                    mediaType={msg.message_type}
                    thumbnailUrl={msg.media_thumbnail_url}
                    pages={msg.media_pages}
                    mediaSize={msg.media_size}
                    filename={msg.media_filename}
                    compressed={msg.media_compressed}
                    roomName={msg.room.name}
                    onOpen={() => onViewImage(msg.id)}
                    time={onMedia && time}
                  />
                ) : (
                  <>
                    {isFirstInGroup(messages, index) &&
                    msg.sender_id !== userId ? (
                      <button
                        type='button'
                        className='person-button message-username'
                        style={{ color: msg_user_color }}
                        onClick={() => onShowPerson(msg.sender_id)}
                      >
                        {name(msg.sender_username)}
                      </button>
                    ) : null}
                    <ProcessContent
                      content={msg.content}
                      currentUser={username}
                      mentionedUsers={allUsers
                        .filter(user => msg.mentioned_user_ids?.includes(user.id))
                        .map(user => user.username)}
                      taggedRoom={msg.mentioned_user_ids?.length > 0}
                      mentionsMe={msg.mentioned_user_ids?.includes(userId)}
                    />
                  </>
                )}
                {!onMedia && !Utils.isSystemMessage(msg) && time}
                {(photos || opened > 0) && (
                  <StackToggle count={photos?.length ?? opened} open={!photos} onToggle={() => onToggleStack(msg.album_id)} />
                )}
                {/* Message reactions */}
                {reactions.length > 0 && (
                    <div
                      className={`message-reactions ${
                        msg.sender_id === userId ? 'own-message' : ''
                      }`}
                    >
                      {reactions.map(({ emoji, mine, people }) => (
                        <button
                          key={emoji}
                          className={`reaction ${mine ? 'reacted' : ''}`}
                          title={people.join(', ')}
                          aria-label={`${emoji.replaceAll('_', ' ')}: ${people.join(', ')}`}
                          aria-pressed={mine}
                          // Taken back from the photo of the stack that has it
                          onClick={() => messageActionsRef.current.react(emoji, photos?.find(photo => photo.reactions?.[emoji]?.includes(userId))?.id)}
                        >
                          <span>{Utils.reactions[emoji]}</span>
                          <span>{people.length}</span>
                        </button>
                      ))}
                    </div>
                  )}
              </div>
              {/* Thread indicator */}
              {msg.is_thread_parent &&
                msg.thread_reply_count > 0 &&
                onOpenThread && (
                  <button
                    className='thread-indicator'
                    onClick={() => onOpenThread(msg)}
                    title='View thread'
                  >
                    <CornerDownRight size={16} />
                    <MessageSquare size={16} />
                    <span>
                      {`${msg.thread_reply_count} ${
                        msg.thread_reply_count === 1 ? 'reply' : 'replies'
                      }`}
                    </span>
                  </button>
                )}
            </div>
          </div>

          <div className='message-info-container'>
            {msg.sender_id === userId && (
              <span className='message-status' title={msg.status}>
                {Utils.getMessageReceiptIcon(msg)}
              </span>
            )}
            {!Utils.isSystemMessage(msg) && (
              <MessageActions
                ref={messageActionsRef}
                reactedBy={reactions}
                message={msg}
                photos={photos}
                currentUserId={userId}
                onEdit={onEdit}
                onReply={onReply}
                onStartThread={onStartThread}
                setToast={setToast}
              />
            )}
            {Utils.isSystemMessage(msg) && time}
          </div>
        </div>
      </React.Fragment>
    )
  },
  (prevProps, nextProps) => {
    // Custom comparison - only re-render if message actually changed
    return (
      prevProps.msg.id === nextProps.msg.id &&
      prevProps.msg_user_color === nextProps.msg_user_color &&
      prevProps.photos === nextProps.photos && // A new list each time, so stacks always render
      prevProps.opened === nextProps.opened &&
      prevProps.msg.content === nextProps.msg.content &&
      prevProps.msg.status === nextProps.msg.status &&
      prevProps.msg.is_edited === nextProps.msg.is_edited &&
      prevProps.msg.reactions === nextProps.msg.reactions &&
      prevProps.msg.is_starred === nextProps.msg.is_starred &&
      prevProps.msg.is_thread_parent === nextProps.msg.is_thread_parent &&
      prevProps.msg.thread_reply_count === nextProps.msg.thread_reply_count &&
      prevProps.index === nextProps.index &&
      prevProps.index !== prevProps.messages.length - 1 && // Always re-render if it's the second to last message
      JSON.stringify(prevProps.msg.poll_data) ===
        JSON.stringify(nextProps.msg.poll_data)
    )
  }
)

export default ChatMessageItem
