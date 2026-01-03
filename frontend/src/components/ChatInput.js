import React, { useRef, forwardRef, useImperativeHandle } from 'react'
import { Send, Plus, X, Pencil, Reply } from 'lucide-react'
import GifAndEmojiPicker from './GifAndEmpjiPicker'
import MediaUpload from './MediaUpload'
import MentionInput from './MentionInput'
import VoiceMemoRecorder from './VoiceMemoRecorder'

const ChatInput = React.memo(
  forwardRef(function ChatInput (
    {
      inputMessage,
      handleInputChange,
      onKeyPress,
      sendMessage,
      allUsers,
      userId,
      currentRoomDisplay,
      replyingTo,
      cancelReply,
      editingMessage,
      cancelEdit,
      handleGifSelect,
      handleSendMedia,
      socket,
      showInputActions,
      toggleShowInputActions,
      handleSendVoiceMemo
    },
    ref
  ) {
    const mentionInputRef = useRef(null)
    const mediaUploadRef = useRef(null)
    const inputActionsRef = useRef(null)

    const handleEmojiSelect = emoji => {
      if (mentionInputRef.current) {
        mentionInputRef.current.insertText(emoji)
      }
    }

    const handlePreviewMedia = () => {
      if (mentionInputRef.current) {
        mentionInputRef.current.focusInput()
      }
    }

    useImperativeHandle(ref, () => ({
      mediaUploadRef
    }))

    return (
      <div className='input-area-container'>
        {/* Edit preview */}
        {editingMessage && (
          <div className='reply-preview'>
            <div className='reply-preview-content'>
              <div className='reply-preview-header'>
                <Pencil size={16} />
                <em>Editing message</em>
              </div>
              <div className='reply-preview-text'>{editingMessage.content}</div>
            </div>
            <button className='reply-preview-close' onClick={cancelEdit}>
              <X size={16} />
            </button>
          </div>
        )}

        {/* Reply preview */}
        {replyingTo && (
          <div className='reply-preview'>
            <div className='reply-preview-content'>
              <div className='reply-preview-header'>
                <Reply size={18} style={{ transform: 'scaleX(-1)' }} />
                <em>Replying to {replyingTo.sender_username}</em>
              </div>
              <div className='reply-preview-text'>
                {replyingTo.message_type === 'voice_memo'
                  ? '🎤 Voice memo'
                  : replyingTo.message_type === 'image'
                  ? '📷 Image'
                  : replyingTo.message_type === 'video'
                  ? '🎥 Video'
                  : replyingTo.content}
              </div>
            </div>
            <button className='reply-preview-close' onClick={cancelReply}>
              <X size={16} />
            </button>
          </div>
        )}

        <div className='input-area'>
          <button
            className={`expand-input-actions-btn ${
              showInputActions ? 'expanded' : ''
            }`}
            onClick={toggleShowInputActions}
          >
            <Plus size={22} />
          </button>

          <div
            className={`input-extra-actions-container ${
              showInputActions ? 'expanded' : ''
            }`}
            ref={inputActionsRef}
          >
            <GifAndEmojiPicker
              onGifSelect={handleGifSelect}
              onEmojiSelect={handleEmojiSelect}
            />
            <MediaUpload
              ref={mediaUploadRef}
              onPreview={handlePreviewMedia}
              onSend={handleSendMedia}
              disabled={!socket}
            />
            <VoiceMemoRecorder
              onSend={handleSendVoiceMemo}
              disabled={!socket}
            />
          </div>

          <MentionInput
            ref={mentionInputRef}
            value={inputMessage}
            onChange={handleInputChange}
            onKeyPress={onKeyPress}
            placeholder={`Message ${currentRoomDisplay}...`}
            users={allUsers}
            currentUserId={userId}
          />

          <button
            className='send-button'
            onClick={sendMessage}
            disabled={!inputMessage.trim()}
          >
            <Send size={20} />
          </button>
        </div>
      </div>
    )
  })
)

export default ChatInput
