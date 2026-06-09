import React from 'react'
import {
  AtSign,
  ChevronRight,
  Hash,
  LandPlot,
  MessageCircle,
  MoveRight,
  Phone,
  TrendingUp,
  Users,
  Video
} from 'lucide-react'

import './WelcomePage.css'

function WelcomePage ({ username, stats, onRoomSelect, rooms }) {
  if (!stats || !rooms) {
    return (
      <div className='welcome-page'>
        <div className='welcome-loading'>
          <div className='spinner'></div>
          <p>Loading your activity...</p>
        </div>
      </div>
    )
  }

  // Find rooms with unread messages
  const unreadRooms = (rooms || []).filter(room => room.unread_count > 0)

  return (
    <div className='welcome-page'>
      <div className='welcome-page-main-container'>
        <div className='welcome-header'>
          <h1>Welcome back, {username}! </h1>
          <LandPlot size={50} />
          <p className='welcome-subtitle'>
            Here's what happened while you were away
          </p>
        </div>

        {/* Additional Stats */}
        <div className='activity-section'>
          <h2>Your Activity</h2>
          <div className='activity-stats'>
            <div className='activity-item'>
              <TrendingUp size={20} />
              <span>
                You sent <strong>{stats.messages_sent_today}</strong> messages
                today
              </span>
            </div>
            <div className='activity-item'>
              <Users size={20} />
              <span>
                <strong>{stats.online_users}</strong> family members online
              </span>
            </div>
            <div className='activity-item'>
              <Video size={20} />
              <span>
                <strong>{stats.total_call_time}</strong> minutes in calls this
                week
              </span>
            </div>
          </div>
        </div>

        <div className='stats-grid'>
          {/* Total Messages */}
          <div className='stat-card'>
            <div className='stat-icon'>
              <MessageCircle size={32} />
            </div>
            <div className='stat-content'>
              <div className='stat-value'>{stats.unread_messages}</div>
              <div className='stat-label'>Unread Messages</div>
            </div>
          </div>

          {/* Mentions */}
          <div className='stat-card '>
            <div className='stat-icon'>
              <AtSign size={32} />
            </div>
            <div className='stat-content'>
              <div className='stat-value'>{stats.unread_mentions}</div>
              <div className='stat-label'>New Mentions</div>
            </div>
          </div>

          {/* Missed Calls */}
          <div className='stat-card'>
            <div className='stat-icon'>
              <Phone size={32} />
            </div>
            <div className='stat-content'>
              <div className='stat-value'>{stats.missed_calls}</div>
              <div className='stat-label'>Missed Calls</div>
            </div>
          </div>

          {/* Active Rooms */}
          <div className='stat-card'>
            <div className='stat-icon'>
              <Hash size={32} />
            </div>
            <div className='stat-content'>
              <div className='stat-value'>{stats.active_rooms}</div>
              <div className='stat-label'>Active Rooms</div>
            </div>
          </div>
        </div>

        {/* Unread Rooms */}
        {unreadRooms.length > 0 && (
          <div className='unread-rooms-section'>
            <h2>Rooms with unread messages</h2>
            <div className='unread-rooms-grid'>
              {unreadRooms.map(room => (
                <button
                  key={room.name}
                  className='unread-room-card'
                  onClick={() => onRoomSelect(room.name)}
                >
                  <div className='unread-room-info'>
                    <div className='unread-room-name'>
                      {room.room_type === 'dm' ? '💬' : '#'}{' '}
                      {room.display_name || room.name}
                    </div>
                    <div className='unread-room-preview'>
                      {room.last_message.preview}
                    </div>
                  </div>
                  <div className='unread-room-badge'>
                    {room.unread_count}
                    <ChevronRight size={16} />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Quick Actions */}
        <div className='quick-actions'>
          <h2>Quick Actions</h2>
          <div className='action-buttons'>
            <button
              onClick={() => onRoomSelect('general')}
              className='action-btn primary'
            >
              <Hash size={20} />
              Go to General
            </button>
            <button
              onClick={() => {
                if (unreadRooms.length > 0) {
                  onRoomSelect(unreadRooms[0].name)
                }
              }}
              className='action-btn secondary'
              disabled={unreadRooms.length === 0}
            >
              <MessageCircle size={20} />
              Jump to Unread
            </button>
          </div>
        </div>
        <button className='mobile-menu-btn mobile-only'>
          Swipe right
          <MoveRight size={35} />
        </button>
      </div>
    </div>
  )
}

export default WelcomePage
