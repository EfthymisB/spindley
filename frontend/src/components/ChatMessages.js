import React, { useEffect } from 'react'
import {
  LoaderCircle,
  MessageCircle,
  MessageCircleOff,
  Upload
} from 'lucide-react'
import ChatMessageItem from './ChatMessageItem'

const ChatMessages = React.memo(
  ({
    messages,
    loadingMoreRef,
    hasMoreMessages,
    currentRoomData,
    userId,
    username,
    allUsers,
    lastReadMessageId,
    typingUsers,
    currentRoom,
    dragActive,
    onDragEnter,
    onDragLeave,
    onDragOver,
    onDrop,
    onEditMessage,
    onReplyToMessage,
    onDeleteMessage,
    onStartThread,
    onOpenThread,
    onScroll,
    messagesEndRef,
    messagesContainerRef
  }) => {
    const currentRoomTyping = (typingUsers[currentRoom] || []).filter(
      u => u !== username
    )

    // Filter out thread messages (messages with thread_id) from main chat
    const mainChatMessages = messages.filter(msg => !msg.thread_id)

    // Note: Scroll handler is managed by parent Chat component, not here
    // to avoid duplicate listeners on the same container

    return (
      <div
        className={`messages ${dragActive ? 'drag-active' : ''}`}
        ref={messagesContainerRef}
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {/* Drag and Drop overlay */}
        {dragActive && (
          <div className='drag-overlay'>
            <div className='drag-overlay-content'>
              <Upload size={48} />
              <p>Drop images or videos here</p>
            </div>
          </div>
        )}

        {/* Loading more indicator */}
        {loadingMoreRef.current && (
          <div className='loading-more'>
            <span className='loading-spinner'>
              <LoaderCircle size={26} />
            </span>
            Loading older messages...
          </div>
        )}

        {!hasMoreMessages && mainChatMessages.length > 0 && (
          <div className='no-more-messages'>
            <MessageCircle size={20} style={{ verticalAlign: 'middle' }} />
            <em> Beginning of conversation</em>
          </div>
        )}

        {mainChatMessages.length === 0 ? (
          <div className='no-messages'>
            <MessageCircleOff size={20} />
            <div> No messages yet. Start the conversation!</div>
          </div>
        ) : (
          mainChatMessages.map((msg, i) => (
            <ChatMessageItem
              key={msg.id || i}
              msg={msg}
              index={i}
              messages={mainChatMessages}
              currentRoomData={currentRoomData}
              userId={userId}
              username={username}
              allUsers={allUsers}
              lastReadMessageId={lastReadMessageId}
              onEdit={onEditMessage}
              onReply={onReplyToMessage}
              onDelete={onDeleteMessage}
              onStartThread={onStartThread}
              onOpenThread={onOpenThread}
            />
          ))
        )}

        {currentRoomTyping.length > 0 && (
          <div className='typing-indicator-message'>
            <div className='typing-dots'>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <span className='typing-text'>
              {currentRoomTyping.length === 1
                ? `${currentRoomTyping[0]} is typing`
                : currentRoomTyping.length === 2
                ? `${currentRoomTyping[0]} and ${currentRoomTyping[1]} are typing`
                : `${currentRoomTyping.length} people are typing`}
            </span>
          </div>
        )}

        <div ref={messagesEndRef} />
        <div id='media-preview-placeholder' />
      </div>
    )
  }
)

export default ChatMessages
