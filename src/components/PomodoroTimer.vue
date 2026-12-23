<template>
  <div>
    <div class="pomodoro-floating-ui">
      <div 
        class="countdown-clock" 
        :class="{ 'settings-open': showSettings, 'hidden': hidePomodoroOnIdle && !props.showControls }"
        @click="toggleSettings"
        @mouseenter="onUIMouseEnter"
        @mouseleave="onUIMouseLeave"
        @touchstart="onUITouchStart"
        @touchend="onUITouchEnd"
      >
        <span v-if="hasNewUpdate || hasNewPlaylist || hasNewCalendar" class="clock-update-dot"></span>
        <div class="clock-row">
          <div class="online-indicator">
            <span class="online-dot" :class="{ connected: isConnected }"></span>
            <span class="online-text">{{ onlineCount }}</span>
            <span v-if="adminOnline" class="admin-online">站长在线</span>
          </div>
          <div class="clock-display">
            <span class="minutes">{{ formattedMinutes }}</span>
            <span class="separator">:</span>
            <span class="seconds">{{ formattedSeconds }}</span>
          </div>
          <div v-if="statusText" class="status-badge" :class="statusClass">{{ statusText }}</div>
          <div class="system-time">{{ systemTime }}</div>
        </div>
        <transition name="slide-fade">
          <div v-if="currentTodo" class="current-todo">
            <span class="todo-label">当前任务:</span>
            <span class="todo-content">{{ currentTodo.text }}</span>
          </div>
        </transition>
      </div>
      <transition name="fade">
        <div v-if="showHitokoto && showHitokotoAnimation" :key="currentHitokoto.text" class="hitokoto-container">
          {{ currentHitokoto.text }}
          <span v-if="currentHitokoto.source" class="hitokoto-source">{{ currentHitokoto.source }}</span>
        </div>
      </transition>
    </div>
    <transition name="fade">
      <div v-if="showSettings" class="settings-overlay" @click.self="closeSettings" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave" @touchstart="onUITouchStart" @touchend="onUITouchEnd">
        <div class="settings-panel">
          <div class="settings-header">
            <h3>设置</h3>
            <button class="close-btn" @click="closeSettings">×</button>
          </div>
          <div class="settings-body">
            <div class="settings-nav">
              <button class="nav-item" :class="{ active: currentTab === 'pomodoro' }" @click="currentTab = 'pomodoro'">
                <Timer :size="16" class="nav-icon" />番茄钟
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'todos' }" @click="currentTab = 'todos'">
                <CheckSquare :size="16" class="nav-icon" />待办列表
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'playlist' }" @click="openPlaylistTab">
                <Music :size="16" class="nav-icon" />音乐设置<span v-if="hasNewPlaylist" class="update-dot"></span>
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'chat' }" @click="currentTab = 'chat'">
                <MessageSquare :size="16" class="nav-icon" />聊天室
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'calendar' }" @click="openCalendarTab">
                <Calendar :size="16" class="nav-icon" />学习日历<span v-if="hasNewCalendar" class="update-dot"></span>
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'sync' }" @click="currentTab = 'sync'">
                <CloudUpload :size="16" class="nav-icon" />云同步
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'updates' }" @click="openUpdatesTab">
                <History :size="16" class="nav-icon" />更新日志<span v-if="hasNewUpdate" class="update-dot"></span>
              </button>
              <button class="nav-item" :class="{ active: currentTab === 'about' }" @click="currentTab = 'about'">
                <Info :size="16" class="nav-icon" />关于
              </button>
            </div>
            <div class="settings-content">
              <transition name="tab-fade" mode="out-in">
                <div v-if="currentTab === 'todos'" key="todos" class="todos-container">
                  <div class="todo-input-group">
                    <input type="text" v-model="newTodoText" @keyup.enter="addTodo" placeholder="添加待办事项..." maxlength="200" class="todo-input"/>
                    <button @click="addTodo" class="action-btn add-todo-btn">添加</button>
                    <button type="button" class="action-btn todo-popout-toggle" title="独立窗口显示待办" aria-label="独立窗口显示待办" @click="openTodoPopout">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M15 3h6v6"></path>
                        <path d="M10 14 21 3"></path>
                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                      </svg>
                    </button>
                  </div>
                  <div class="todo-display-control">
                    <label class="toggle-switch">
                      <input type="checkbox" v-model="showTodoOnClock" @change="saveShowTodoOnClock"/>
                      <span class="toggle-slider"></span>
                    </label>
                    <span class="control-label">在番茄钟上显示当前任务</span>
                  </div>
                  <p v-if="todoTip" class="todo-tip">{{ todoTip }}</p>
                  <transition-group name="todo-list" tag="div" class="todo-list">
                    <div v-for="todo in sortedTodos" :key="todo.id" class="todo-item" :class="{ completed: todo.completed, pinned: todo.pinned }">
                      <input type="checkbox" :checked="todo.completed" @change="toggleTodo(todo.id)" class="todo-checkbox"/>
                      <span class="todo-text">{{ todo.text }}</span>
                      <button @click="togglePin(todo.id)" class="pin-todo-btn" :class="{ active: todo.pinned }" :title="todo.pinned ? '取消外显' : '设为外显'">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12Z"/>
                        </svg>
                      </button>
                      <button @click="deleteTodo(todo.id)" class="delete-todo-btn">×</button>
                    </div>
                  </transition-group>
                  <div v-if="todos.length === 0" class="empty-todos">暂无待办事项</div>
                </div>

                <div v-else-if="currentTab === 'pomodoro'" key="pomodoro" class="timer-container">
                <div class="mode-switcher">
                  <div class="mode-indicator" :class="timerMode"></div>
                  <button class="mode-btn" :class="{ active: timerMode === 'pomodoro' }" @click="switchMode('pomodoro')">番茄钟</button>
                  <button class="mode-btn" :class="{ active: timerMode === 'countdown' }" @click="switchMode('countdown')">倒计时</button>
                  <button class="mode-btn" :class="{ active: timerMode === 'stopwatch' }" @click="switchMode('stopwatch')">计时器</button>
                </div>
                <div class="timer-main-row">
                  <div class="timer-clock-side">
                    <div class="time-circle">
                      <svg class="progress-ring" viewBox="0 0 120 120">
                        <circle class="progress-ring-background" cx="60" cy="60" r="54" stroke="rgba(255, 255, 255, 0.2)" stroke-width="5" fill="transparent"/>
                        <circle v-if="timerMode !== 'stopwatch'" class="progress-ring-fill" :class="statusClass" cx="60" cy="60" r="54" stroke="currentColor" stroke-width="5" fill="transparent" :stroke-dasharray="circumference" :stroke-dashoffset="strokeDashoffset" transform="rotate(-90 60 60)"/>
                      </svg>
                      <transition name="time-pop">
                        <div class="time-text" :key="timerMode">
                          <span class="minutes">{{ formattedMinutes }}</span>
                          <span class="separator">:</span>
                          <span class="seconds">{{ formattedSeconds }}</span>
                        </div>
                      </transition>
                    </div>
                  </div>
                  <div class="timer-info-side">
                    <div class="status-slot">
                      <transition name="status-fade">
                        <div v-if="statusText" :key="statusText" class="status-badge-lg" :class="statusClass">{{ statusText }}</div>
                      </transition>
                    </div>
                    <div class="timer-controls">
                      <button v-if="!isRunning" class="control-btn start-btn" @click="startTimer" :disabled="timerMode !== 'stopwatch' && timeLeft <= 0"><span class="btn-icon">▶</span></button>
                      <button v-else class="control-btn pause-btn" @click="pauseTimer"><span class="btn-icon">⏸</span></button>
                      <button class="control-btn reset-btn" @click="resetTimer"><span class="btn-icon">↺</span></button>
                    </div>
                  </div>
                </div>
                <transition name="settings-slide">
                  <div v-if="timerMode === 'pomodoro'" key="pomodoro-settings" class="timer-settings">
                    <div class="setting-group">
                      <label>专注时间(分钟)</label>
                      <input type="number" v-model.number="focusDuration" min="0.1" max="100" step="0.1" :disabled="isRunning" @blur="onBlurFocusDuration"/>
                    </div>
                    <div class="setting-group">
                      <label>休息时间(分钟)</label>
                      <input type="number" v-model.number="breakDuration" min="0.1" max="100" step="0.1" :disabled="isRunning" @blur="onBlurBreakDuration"/>
                    </div>
                    <div class="setting-group">
                      <label>番茄个数</label>
                      <input type="number" v-model.number="pomodoroCount" min="1" max="20" :disabled="isRunning" @blur="onBlurPomodoroCount"/>
                    </div>
                    <div class="pomodoro-count">
                      <span class="count-label">已完成番茄:</span>
                      <div class="count-display">
                        <span v-for="i in pomodoroCount" :key="i" class="pomodoro-dot" :class="{ filled: completedPomodoros % pomodoroCount >= i }"></span>
                      </div>
                    </div>
                  </div>
                  <div v-else-if="timerMode === 'countdown'" key="countdown-settings" class="timer-settings">
                    <div class="setting-group">
                      <label>倒计时(分钟)</label>
                      <input type="number" v-model.number="countdownDuration" min="0.1" max="600" step="0.1" :disabled="isRunning" @blur="onBlurCountdownDuration"/>
                    </div>
                  </div>
                </transition>
                <div class="toggle-grid">
                    <div class="toggle-item">
                      <label>休息时暂停音乐(测试)</label>
                      <label class="toggle-switch">
                        <input type="checkbox" v-model="pauseMusicDuringBreak" @change="saveMusicPauseSettings(pauseMusicDuringBreak, hidePomodoroOnIdle, showHitokoto)"/>
                        <span class="toggle-slider"></span>
                      </label>
                    </div>
                    <div class="toggle-item">
                      <label>无操作隐藏番茄钟</label>
                      <label class="toggle-switch">
                        <input type="checkbox" v-model="hidePomodoroOnIdle" @change="saveMusicPauseSettings(pauseMusicDuringBreak, hidePomodoroOnIdle, showHitokoto)"/>
                        <span class="toggle-slider"></span>
                      </label>
                    </div>
                    <div class="toggle-item">
                      <label>显示一言</label>
                      <label class="toggle-switch">
                        <input type="checkbox" v-model="showHitokoto" @change="saveMusicPauseSettings(pauseMusicDuringBreak, hidePomodoroOnIdle, showHitokoto)"/>
                        <span class="toggle-slider"></span>
                      </label>
                    </div>
                    <div class="toggle-item">
                      <label>歌曲平滑过渡</label>
                      <label class="toggle-switch">
                        <input type="checkbox" v-model="crossfadeEnabled" @change="toggleCrossfade(crossfadeEnabled)"/>
                        <span class="toggle-slider"></span>
                      </label>
                    </div>
                  </div>
                <div v-if="timerMode !== 'stopwatch'" class="notification-volume-row">
                  <label>铃声大小</label>
                  <input type="range" min="0" max="1" step="0.05" v-model.number="notificationVolume" />
                  <span class="volume-value">{{ Math.round(notificationVolume * 100) }}%</span>
                </div>
                </div>

              <div v-else-if="currentTab === 'playlist'" class="playlist-container">
                <div class="setting-group setting-group-row">
                  <label>平台</label>
                  <select v-model="selectedPlatform" class="platform-select">
                    <option v-for="p in PLATFORMS" :key="p.value" :value="p.value">{{ p.label }}</option>
                  </select>
                  <label>音质</label>
                  <select v-model="selectedBitrate" class="platform-select">
                    <option v-for="b in BITRATE_OPTIONS" :key="b.value" :value="b.value">{{ b.label }}</option>
                  </select>
                </div>
                <div class="setting-group setting-group-row">
                  <label>歌单ID</label>
                  <input type="text" v-model="inputPlaylistId" placeholder="歌单ID 或分享链接" class="playlist-id-input" @keyup.enter="applyPlaylist"/>
                  <button class="action-btn apply-btn" :disabled="musicLoading" @click="applyPlaylist">获取</button>
                </div>
                <div v-if="importProgress" class="import-progress">匹配中 {{ importProgress.done }}/{{ importProgress.total }}</div>
                <div class="playlist-actions">
                  <button class="action-btn song-send-btn" @click="shareCurrentSong" :disabled="!isAuthenticated" title="分享当前正在播放的歌曲到聊天室">分享当前歌曲</button>
                  <button class="action-btn reset-playlist-btn" @click="resetPlaylist">默认歌单</button>
                  <a class="action-btn help-btn" href="https://www.bilibili.com/opus/1144256090307821590" target="_blank">歌单ID怎么获取?</a>
                </div>
                <div class="playlist-recommend">
                  <div class="recommend-title">我的歌单</div>
                  <div v-if="customPlaylists.length === 0" class="custom-empty">还没有歌单＞﹏＜</div>
                  <div class="recommend-list custom-list">
                    <div v-for="item in customPlaylists" :key="keyOf(item)" class="recommend-item custom-item" :class="{ 'item-active': item.platform === platform && item.playlistId === playlistId }">
                      <button type="button" class="custom-main" @click="applyCustomItem(item)">
                        <span class="custom-title-row">
                          <span class="recommend-name">{{ item.name }}</span>
                          <span class="custom-platform">{{ PLATFORMS.find(p => p.value === item.platform)?.label }}</span>
                        </span>
                        <span class="recommend-id-text">ID: {{ item.playlistId }}</span>
                      </button>
                      <button v-if="isImportPlatform(item.platform)" class="rematch-btn" :disabled="musicLoading" @click.stop="rematchCustomItem(item)">重新匹配</button>
                      <button class="remove-btn" :class="{ confirming: confirmingKey === keyOf(item) }" @click.stop="removeCustomItem(item)">{{ confirmingKey === keyOf(item) ? '确认删除' : '删除' }}</button>
                    </div>
                  </div>
                </div>
                <div class="playlist-recommend">
                  <div class="recommend-title">推荐歌单</div>
                  <div class="recommend-list">
                    <div v-for="item in recommendPlaylists" :key="item.id" class="recommend-item">
                      <div class="recommend-header" @click="applyRecommendPlaylist(item)">
                        <span class="recommend-name">{{ item.name }}</span>
                        <span class="recommend-desc">{{ item.desc }}</span>
                      </div>
                      <div class="recommend-meta">
                        <div class="recommend-tags">
                          <span v-for="tag in item.tags" :key="tag" class="tag-badge" :class="getTagClass(tag)">{{ tag }}</span>
                        </div>
                        <span class="recommend-platform">{{ PLATFORMS.find(p => p.value === item.platform)?.label }}</span>
                        <a class="recommend-id" :href="getPlaylistUrl(item.platform, item.playlistId)" target="_blank" rel="noopener noreferrer" title="点击跳转">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/>
                          </svg>
                          ID: {{ item.playlistId }}
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div v-else-if="currentTab === 'sync'" class="sync-container">
                <div class="login-section">
                  <template v-if="!isLoggedIn">
                    <p class="login-hint">登录MikuMod账号后可云端同步学习数据</p>
                    <button class="action-btn login-btn" @click="login">登录</button>
                  </template>
                  <template v-else>
                    <div class="user-info">
                      <div class="user-profile-row">
                        <img class="user-avatar" :src="currentUserAvatar" alt="头像" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="(e) => e.target.src = '/favicon.svg'" />
                        <div class="user-profile-text">
                          <span class="user-display-name">{{ currentDisplayName }}</span>
                          <a class="user-edit-link" href="https://mikumod.com/settings" target="_blank" rel="noopener noreferrer">修改</a>
                        </div>
                      </div>
                      <div class="sync-status">
                        <span class="status-dot" :class="syncStatus"></span>
                        <span class="sync-status-text">{{ syncStatusText }}</span>
                      </div>
                    </div>
                    <p class="user-profile-hint">修改后需要一定时间才显示</p>
                    <div class="sync-actions">
                      <button class="action-btn sync-btn" @click="manualSync" :disabled="syncStatus === 'syncing'">数据同步</button>
                      <button class="action-btn logout-btn" @click="handleLogout">退出登录</button>
                    </div>
                  </template>
                </div>
                <div class="main-stats-grid sync-stats-grid">
                  <div class="stat-item"><span class="stat-label">总学习时长</span><span class="stat-value">{{ formatStudyTime(studyStats.totalStudyTime) }}</span></div>
                  <div class="stat-item"><span class="stat-label">完成番茄数</span><span class="stat-value">{{ studyStats.totalPomodoros }}</span></div>
                  <div class="stat-item"><span class="stat-label">今日学习</span><span class="stat-value">{{ formatStudyTime(studyStats.todayStudyTime) }}</span></div>
                  <div class="stat-item"><span class="stat-label">今日番茄</span><span class="stat-value">{{ studyStats.todayPomodoros }}</span></div>
                </div>
                <div class="sync-features">
                  <p class="features-title">下面是可同步至云端的数据哦＞﹏＜</p>
                  <div class="features-grid">
                    <div class="feature-item"><span class="check-icon">✓</span>学习日历</div>
                    <div class="feature-item"><span class="check-icon">✓</span>待办列表</div>
                    <div class="feature-item"><span class="check-icon">✓</span>统计数据</div>
                    <div class="feature-item"><span class="check-icon">✓</span>番茄钟设置</div>
                  </div>
                </div>
              </div>

              <div v-else-if="currentTab === 'chat'" key="chat" class="chat-tab-wrapper">
                <div v-if="isChatPopped" class="chat-popout-placeholder">
                  <div class="chat-popout-placeholder-icon" aria-hidden="true">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M15 3h6v6"></path>
                      <path d="M10 14 21 3"></path>
                      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                    </svg>
                  </div>
                  <div class="chat-popout-placeholder-title">聊天已在独立窗口中显示</div>
                  <div class="chat-popout-placeholder-desc">可以在悬浮窗口里自由拖动位置、调整大小。</div>
                  <button type="button" class="action-btn chat-popout-restore-btn" @click="closeChatPopout">收回到设置面板</button>
                </div>
                <ChatPanel
                  v-else
                  :messages="messages"
                  :online-count="onlineCount"
                  :is-connected="isConnected"
                  :is-authenticated="isAuthenticated"
                  :is-logged-in="isLoggedIn"
                  :chat-error="chatError"
                  :pending-messages="pendingMessages"
                  :failed-drafts="failedDrafts"
                  :dismiss-failed="dismissFailed"
                  :retry-failed="retryFailed"
                  :current-user-id="getCurrentStudyUserId()"
                  :current-username="username"
                  :send-message="sendChatMessage"
                  :profiles="userProfiles"
                  :on-play-shared-song="playSharedSong"
                  :show-popout="true"
                  :popout-active="false"
                  :has-more="hasMoreHistory"
                  :is-loading-more="isLoadingHistory"
                  :load-more="loadMoreMessages"
                  @popout="openChatPopout"
                  @login="login"
                />
              </div>

              <div v-else-if="currentTab === 'updates'">
                <Updates />
              </div>

              <div v-else-if="currentTab === 'calendar'" key="calendar" class="calendar-data-container">
                <StudyCalendar @share-countdown="shareCountdownToChat" :stats="studyStats" :todos="todos" :site-days="runtimeDays" />
              </div>

              <div v-else-if="currentTab === 'about'" class="about-container">
                <div class="about-content">
                  <p>1.StudyWithMiku是一个基于STUDYWITHMIKU企划的免费开源沉浸式学习陪伴网站</p>
                  <p>2.项目代码在github开源，欢迎点上star！</p>
                  <p>3.项目部署网址：study.mikumod.com</p>
                  <p>4.希望你可以喜欢！在悠闲的音乐里和初音一起学习吧~</p>
                  <p>5.欢迎加入吹水聊天QQ群：<span class="qq-num" @click="copyQQGroup" title="点击复制">941108668</span>（点击复制）</p>
                </div>
                <div class="runtime-display">
                  <div class="runtime-label">网站已运行</div>
                  <div class="runtime-time">
                    <span class="runtime-value">{{ runtimeDays }}</span>
                    <span class="runtime-unit">天</span>
                    <span class="runtime-value">{{ runtimeHours }}</span>
                    <span class="runtime-unit">时</span>
                    <span class="runtime-value">{{ runtimeMinutes }}</span>
                    <span class="runtime-unit">分</span>
                    <span class="runtime-value">{{ runtimeSeconds }}</span>
                    <span class="runtime-unit">秒</span>
                  </div>
                </div>
                <div class="about-links">
                  <a href="https://github.com/shshouse/StudyWithMiku" target="_blank" rel="noopener noreferrer" class="about-link">
                    <svg class="icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
                    <span>GitHub仓库</span>
                  </a>
                  <a href="https://mikumod.com" target="_blank" rel="noopener noreferrer" class="about-link">
                    <img class="about-link-icon-img" src="https://mikumod.com/favicon.ico" alt="" loading="lazy" referrerpolicy="no-referrer" @error="(e) => e.target.style.visibility = 'hidden'" />
                    <span>MikuMod主站</span>
                  </a>
                  <a href="https://space.bilibili.com/309820452" target="_blank" rel="noopener noreferrer" class="about-link">
                    <svg class="icon" viewBox="0 0 24 24" fill="currentColor"><path d="M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373z"/></svg>
                    <span>站长B站！</span>
                  </a>
                  <a href="https://study.wenqi.icu" target="_blank" rel="noopener noreferrer" class="about-link">
                    <img class="about-link-icon-img" src="https://study.wenqi.icu/icon.png" alt="" loading="lazy" referrerpolicy="no-referrer" @error="(e) => e.target.style.visibility = 'hidden'" />
                    <span>闻柒的自习室!</span>
                  </a>
                </div>
              </div>
              </transition>
  </div>
</div>
</div>
</div>
</transition>
<transition name="fade">
  <div v-if="showSyncToast" class="sync-toast">
    <div class="sync-toast-icon">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    </div>
    <div class="sync-toast-body">
      <div class="sync-toast-title">{{ syncToastText }}</div>
      <div v-if="syncToastSubtitle" class="sync-toast-subtitle">{{ syncToastSubtitle }}</div>
    </div>
  </div>
</transition>
<transition name="fade">
  <div v-if="sessionExpired" class="sync-toast sync-toast-warning" role="alertdialog">
    <div class="sync-toast-icon warning">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="12" y1="8" x2="12" y2="13"></line>
        <line x1="12" y1="17" x2="12" y2="17"></line>
      </svg>
    </div>
    <div class="sync-toast-body">
      <div class="sync-toast-title">登录已过期</div>
      <div class="sync-toast-subtitle">请重新登录以继续同步学习数据</div>
    </div>
    <div class="sync-toast-actions">
      <button class="sync-toast-btn primary" @click="reLogin">重新登录</button>
      <button class="sync-toast-btn" @click="dismissSessionExpired">稍后</button>
    </div>
  </div>
</transition>
<transition name="fade">
  <FloatingChatWindow
    v-if="isChatPopped"
    :messages="messages"
    :online-count="onlineCount"
    :is-connected="isConnected"
    :is-authenticated="isAuthenticated"
    :is-logged-in="isLoggedIn"
    :chat-error="chatError"
    :pending-messages="pendingMessages"
    :failed-drafts="failedDrafts"
    :dismiss-failed="dismissFailed"
    :retry-failed="retryFailed"
    :current-user-id="getCurrentStudyUserId()"
    :current-username="username"
    :send-message="sendChatMessage"
    :profiles="userProfiles"
    :on-play-shared-song="playSharedSong"
    :has-more="hasMoreHistory"
    :is-loading-more="isLoadingHistory"
    :load-more="loadMoreMessages"
    :window-order="windowOrder.chat"
    @close="closeChatPopout"
    @login="login"
    @ui-enter="onUIMouseEnter"
    @ui-leave="onUIMouseLeave"
    @focus="focusWindow('chat')"
  />
</transition>
<transition name="fade">
  <FloatingTodoWindow
    v-if="isTodoPopped"
    :todos="todos"
    :window-order="windowOrder.todo"
    @close="closeTodoPopout"
    @toggle="toggleTodo"
    @ui-enter="onUIMouseEnter"
    @ui-leave="onUIMouseLeave"
    @focus="focusWindow('todo')"
  />
</transition>
</div>
</template>

<script setup>
  import { ref, computed, onMounted, onUnmounted, watch, reactive, nextTick } from 'vue'
  import { Timer, CheckSquare, Music, MessageSquare, Calendar, CloudUpload, History, Info } from 'lucide-vue-next'
  import { useOnlineCount } from '../composables/useOnlineCount.js'
  import { useGeoLocation } from '../composables/useGeoLocation.js'
  import { useMusic } from '../composables/useMusic.js'
  import { fetchPlaylistName } from '../services/meting.js'
  import { setHoveringUI, getAPlayerInstance } from '../utils/eventBus.js'
  import { useCrossfade } from '../composables/useCrossfade.js'
  import { useCountdown } from '../composables/useCountdown.js'
  import { getPomodoroSettings, getDefaultPomodoroSettings, savePomodoroSettings, saveMusicPauseSettings, saveTimerSettings, saveNotificationVolume } from '../utils/userSettings.js'
  import { recommendPlaylists, LATEST_PLAYLIST_VERSION } from '../data/playlists.js'
  import { buildMusicShareMessage, buildCountdownShareMessage } from '../data/musicShare.js'
  import { LATEST_UPDATE_VERSION } from '../data/updates.js'
  import { getRandomQuote, getRandomHitokotoFromApi } from '../data/quotes.js'
  import Updates from './Updates.vue'
  import StudyCalendar from './StudyCalendar.vue'
  import ChatPanel from './ChatPanel.vue'
  import FloatingChatWindow from './FloatingChatWindow.vue'
  import FloatingTodoWindow from './FloatingTodoWindow.vue'
  import { useStudyAuth, getTokenUserId } from '../composables/useStudyAuth.js'
  import { useStudySync } from '../composables/useStudySync.js'
  import { useCalendar } from '../composables/useCalendar.js'
  import { useUserProfiles } from '../composables/useUserProfiles.js'
import { extractPlaylistId } from '../utils/playlistId.js'
import { replaceAPlayerSongs } from '../utils/aplayerReset.js'
import { formatLocalDate, normalizeStudyDate, readStoredJson, writeStoredJson, removeStoredItem, isRecord } from '../utils/studyStorage.js'

const UPDATE_READ_KEY = 'last_read_update'
const PLAYLIST_READ_KEY = 'last_read_playlist'
const CALENDAR_READ_KEY = 'last_read_calendar'
const LATEST_CALENDAR_VERSION = '2026-12-2'
const hasNewUpdate = ref(localStorage.getItem(UPDATE_READ_KEY) !== LATEST_UPDATE_VERSION)
const hasNewPlaylist = ref(localStorage.getItem(PLAYLIST_READ_KEY) !== LATEST_PLAYLIST_VERSION)
const hasNewCalendar = ref(localStorage.getItem(CALENDAR_READ_KEY) !== LATEST_CALENDAR_VERSION)
const openUpdatesTab = () => {
  currentTab.value = 'updates'
  hasNewUpdate.value = false
  localStorage.setItem(UPDATE_READ_KEY, LATEST_UPDATE_VERSION)
}
const openCalendarTab = () => {
  currentTab.value = 'calendar'
  hasNewCalendar.value = false
  localStorage.setItem(CALENDAR_READ_KEY, LATEST_CALENDAR_VERSION)
}
const openPlaylistTab = () => {
  currentTab.value = 'playlist'
  hasNewPlaylist.value = false
  localStorage.setItem(PLAYLIST_READ_KEY, LATEST_PLAYLIST_VERSION)
}

const props = defineProps({
  showControls: {
    type: Boolean,
    default: true
  }
})

const { token, username, userId, tokenUserChanged, previousTokenUserId, sessionExpired, isLoggedIn, login, logout, clearTokenUserChanged, clearSessionExpired, isTokenExpired } = useStudyAuth()
const { onlineCount, adminOnline, isConnected, isAuthenticated, messages, chatError, hasMoreHistory, isLoadingHistory, pendingMessages, failedDrafts, dismissFailed, retryFailed, sendChatMessage, loadMoreMessages } = useOnlineCount(import.meta.env.VITE_WS_URL, { username, token, userId })
const { location: geoLocation, detect: detectGeo } = useGeoLocation()
const { profiles: userProfiles, ensureProfiles } = useUserProfiles()
const { playlistId, platform, bitrate, loading: musicLoading, importProgress, lastImportStats, applyCustomPlaylist, refreshImportedPlaylist, resetToLocal, songs, customPlaylists, addCustomPlaylist, removeCustomPlaylist, isImportPlatform, DEFAULT_PLAYLIST_ID, PLATFORMS, BITRATE_OPTIONS, setBitrate } = useMusic()
const { syncStatus, lastSyncTime, resetBaseline, fetchRemoteData, syncOnLogin, fetchCalendar, syncCalendar, pushAll } = useStudySync({
  onDataMerged: (data) => applyRemoteData(data),
  onCalendarMerged: (data) => setCalendarData(data),
})
const { countdowns, addCountdown, deleteCountdown, setCountdowns } = useCountdown()
const { crossfadeEnabled, toggleCrossfade, fadeMusicOut, fadeMusicIn, duckMusicForNotification } = useCrossfade()
const { recordStudyTime: calendarRecordStudy, recordPomodoro: calendarRecordPomodoro, getCalendarData, setCalendarData } = useCalendar()

const showSyncToast = ref(false)
const syncToastText = ref('学习数据自动同步完成')
const CHAT_POPOUT_KEY = 'study_floating_chat_enabled'
const isChatPopped = ref(localStorage.getItem(CHAT_POPOUT_KEY) !== '0')
const openChatPopout = () => {
  isChatPopped.value = true
  localStorage.setItem(CHAT_POPOUT_KEY, '1')
}
const closeChatPopout = () => {
  isChatPopped.value = false
  localStorage.setItem(CHAT_POPOUT_KEY, '0')
}
const TODO_POPOUT_KEY = 'study_floating_todo_enabled'
const isTodoPopped = ref(localStorage.getItem(TODO_POPOUT_KEY) === '1')
const openTodoPopout = () => {
  isTodoPopped.value = true
  localStorage.setItem(TODO_POPOUT_KEY, '1')
}
const closeTodoPopout = () => {
  isTodoPopped.value = false
  localStorage.setItem(TODO_POPOUT_KEY, '0')
}

// 浮窗点击置顶：最新被点击的浮窗在上层（设置页 1700 恒高于浮窗）
const windowOrder = reactive({ chat: 1600, todo: 1599 })
const focusWindow = (name) => {
  windowOrder.chat = name === 'chat' ? 1600 : 1599
  windowOrder.todo = name === 'todo' ? 1600 : 1599
}
let syncToastTimer = null
const syncToastSubtitle = ref('欢迎回来！Miku 等你许久了 >﹏<')
const triggerSyncToast = () => triggerSyncToastText('学习数据自动同步完成')
const triggerSyncToastText = (text, subtitle = '欢迎回来！Miku 等你许久了 >﹏<') => {
  syncToastText.value = text
  syncToastSubtitle.value = subtitle
  showSyncToast.value = true
  if (syncToastTimer) clearTimeout(syncToastTimer)
  syncToastTimer = setTimeout(() => { showSyncToast.value = false }, 2500)
}

const copyQQGroup = async () => {
  try {
    await navigator.clipboard.writeText('941108668')
    triggerSyncToastText('QQ群号已复制！', '941108668 欢迎来吹水~')
  } catch {
    triggerSyncToastText('复制失败，请手动添加群号：941108668')
  }
}

const syncStatusText = computed(() => {
  if (syncStatus.value === 'syncing') return '同步中...'
  if (syncStatus.value === 'error') return '同步失败'
  if (syncStatus.value === 'done') {
    return lastSyncTime.value 
      ? `已同步 (${lastSyncTime.value.getHours().toString().padStart(2, '0')}:${lastSyncTime.value.getMinutes().toString().padStart(2, '0')})` 
      : '已同步'
  }
  return '未同步'
})

const currentUserProfile = computed(() => {
  if (!isLoggedIn.value || !userId.value) return null
  return userProfiles[userId.value] || null
})
const currentUserAvatar = computed(() => {
  const p = currentUserProfile.value
  return p?.avatar_url || '/favicon.svg'
})
const currentDisplayName = computed(() => {
  const p = currentUserProfile.value
  return (p?.username || username.value || '').trim() || '游客'
})

watch([isLoggedIn, userId], ([loggedIn, uid]) => {
  if (loggedIn && uid) ensureProfiles([uid])
}, { immediate: true })
const dismissSessionExpired = () => {
  clearSessionExpired()
}
const reLogin = () => {
  clearSessionExpired()
  login()
}

let pushTimeout = null
let pendingSync = false
const accountDataReady = ref(true)
let applyingRemote = false
const withCountdownsSettings = () => ({ ...getPomodoroSettings(), countdowns: countdowns.value })
const triggerSync = () => {
  if (!isLoggedIn.value || applyingRemote) return
  if (!accountDataReady.value) {
    pendingSync = true
    return
  }
  if (isLocalStudyOwnerMismatch()) return
  pendingSync = false
  if (pushTimeout) clearTimeout(pushTimeout)
  const owner = getCurrentStudyUserId()
  pushTimeout = setTimeout(() => {
    if (!accountDataReady.value || owner !== getCurrentStudyUserId()) return
    pushAll(studyStats, todos.value, withCountdownsSettings(), getCalendarData())
  }, 2000)
}

const manualSync = async () => {
  if (!isLoggedIn.value || applyingRemote) return
  if (!accountDataReady.value || isLocalStudyOwnerMismatch()) {
    await loadAccountData()
    return
  }
  await pushAll(studyStats, todos.value, withCountdownsSettings(), getCalendarData())
}

const applyRemoteData = (remote, { markOwner = true } = {}) => {
  if (!remote) return
  applyingRemote = true
  if (remote.stats) { Object.assign(studyStats, createDefaultStats(), remote.stats); rollStudyDay(); saveStats(false, { markOwner: false }) }
  if (remote.todos) { todos.value = remote.todos; saveTodos(false, { markOwner: false }) }
  if (remote.settings) {
    const defaults = getDefaultPomodoroSettings()
    const settings = { ...defaults, ...remote.settings }
    savePomodoroSettings(settings.focusDuration, settings.breakDuration, settings.pauseMusicDuringBreak, settings.hidePomodoroOnIdle, settings.showHitokoto)
    focusDuration.value = settings.focusDuration
    breakDuration.value = settings.breakDuration
    pauseMusicDuringBreak.value = settings.pauseMusicDuringBreak
    hidePomodoroOnIdle.value = settings.hidePomodoroOnIdle
    showHitokoto.value = settings.showHitokoto
    const nextMode = settings.timerMode || 'pomodoro'
    if (isRunning.value && timerMode.value !== nextMode) pauseTimer()
    timerMode.value = nextMode
    pomodoroCount.value = clampPomodoroCount(settings.pomodoroCount)
    countdownDuration.value = settings.countdownDuration || 10
    setCountdowns(Array.isArray(settings.countdowns) ? settings.countdowns : [])
    notificationVolume.value = settings.notificationVolume ?? 0.6
    saveNotificationVolume(notificationVolume.value)
    saveTimerSettings(timerMode.value, pomodoroCount.value, countdownDuration.value)
    if (!isRunning.value) timeLeft.value = timerMode.value === 'countdown' ? minToSec(countdownDuration.value) : getPhaseDuration(currentStatus.value)
  }
  if (markOwner) markLocalStudyOwner()
  nextTick(() => { applyingRemote = false })
}
const resetPomodoroSettings = ({ persist = true } = {}) => {
  const prevApplying = applyingRemote
  applyingRemote = true
  const defaults = getDefaultPomodoroSettings()
  if (persist) {
    savePomodoroSettings(defaults.focusDuration, defaults.breakDuration, defaults.pauseMusicDuringBreak, defaults.hidePomodoroOnIdle, defaults.showHitokoto)
  }
  focusDuration.value = defaults.focusDuration
  breakDuration.value = defaults.breakDuration
  pauseMusicDuringBreak.value = defaults.pauseMusicDuringBreak
  hidePomodoroOnIdle.value = defaults.hidePomodoroOnIdle
  showHitokoto.value = defaults.showHitokoto
  timerMode.value = defaults.timerMode
  pomodoroCount.value = defaults.pomodoroCount
  countdownDuration.value = defaults.countdownDuration
  notificationVolume.value = defaults.notificationVolume
  setCountdowns([], { persist })
  if (persist) {
    saveNotificationVolume(notificationVolume.value)
    saveTimerSettings(timerMode.value, pomodoroCount.value, countdownDuration.value)
  }
  if (!isRunning.value) timeLeft.value = minToSec(focusDuration.value)
  if (!prevApplying) nextTick(() => { applyingRemote = false })
}

const inputPlaylistId = ref('')
const selectedPlatform = ref(platform.value)
const selectedBitrate = ref(bitrate.value)

watch(selectedBitrate, async (newVal) => {
  const ok = await setBitrate(newVal)
  if (ok !== true) return
  const ap = getAPlayerInstance()
  if (!ap || songs.value.length === 0) return
  const currentIndex = ap.list?.index ?? -1
  const wasPlaying = !ap.paused
  replaceAPlayerSongs(ap, songs.value, {
    switchIndex: currentIndex >= 0 && currentIndex < songs.value.length ? currentIndex : 0,
    autoPlay: wasPlaying,
  })
})
const currentTab = ref('pomodoro')
const currentHitokoto = ref({ text: '', source: '' })
const showHitokotoAnimation = ref(false)
const currentTabTitle = computed(() => ({ pomodoro: '番茄钟设置', calendar: '学习数据', todos: '待办列表', playlist: '歌单设置', sync: '同步', chat: '聊天室', updates: '更新日志', about: '关于' }[currentTab.value]))

watch(
  messages,
  (list) => {
    if (!Array.isArray(list) || list.length === 0) return
    const ids = []
    const seen = new Set()
    for (const message of list) {
      const id = message && message.userId
      if (typeof id === 'string' && id && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }
    if (ids.length) ensureProfiles(ids)
  },
  { immediate: true, deep: true }
)

const STUDY_DATA_OWNER_KEY = 'study_data_owner_id'
const memoryUserStashes = new Map()
let activeMemoryOwnerId = ''
const clonePlain = (value) => JSON.parse(JSON.stringify(value))
const userStashKey = (uid) => `study_user_stash_v1:${encodeURIComponent(uid)}`
const getCurrentStudyUserId = () => userId.value || getTokenUserId(token.value)
const getLocalStudyOwnerId = () => {
  try { return localStorage.getItem(STUDY_DATA_OWNER_KEY) || activeMemoryOwnerId } catch { return activeMemoryOwnerId }
}
const markLocalStudyOwner = () => {
  const currentUserId = getCurrentStudyUserId()
  if (currentUserId) {
    activeMemoryOwnerId = currentUserId
    try { localStorage.setItem(STUDY_DATA_OWNER_KEY, currentUserId) } catch (error) { console.warn('保存学习数据归属失败', error) }
  }
}
const clearLocalStudyOwner = () => {
  activeMemoryOwnerId = ''
  removeStoredItem(STUDY_DATA_OWNER_KEY)
}
const canAutoMarkOwner = () => isLoggedIn.value && accountDataReady.value && !isLocalStudyOwnerMismatch()
const isLocalStudyOwnerMismatch = () => {
  const currentUserId = getCurrentStudyUserId()
  const localOwnerId = getLocalStudyOwnerId()
  return tokenUserChanged.value || (!!currentUserId && !!localOwnerId && currentUserId !== localOwnerId)
}

const TODOS_KEY = 'study_todos'
const SHOW_TODO_KEY = 'show_todo_on_clock'
const loadTodos = () => {
  try {
    const saved = localStorage.getItem(TODOS_KEY)
    return saved ? JSON.parse(saved) : []
  } catch {
    return []
  }
}
const loadShowTodoOnClock = () => {
  try {
    const saved = localStorage.getItem(SHOW_TODO_KEY)
    return saved === null ? true : saved === 'true'
  } catch {
    return true
  }
}
const todos = ref(loadTodos())
const newTodoText = ref('')
const showTodoOnClock = ref(loadShowTodoOnClock())
const currentTodo = computed(() => {
  if (!showTodoOnClock.value) return null
  const pinned = todos.value.find(t => !t.completed && t.pinned)
  if (pinned) return pinned
  const uncompletedTodos = todos.value.filter(t => !t.completed)
  return uncompletedTodos[uncompletedTodos.length - 1]
})
const sortedTodos = computed(() => [
  ...todos.value.filter(t => !t.completed),
  ...todos.value.filter(t => t.completed),
])
const saveTodos = (sync = true, { markOwner = true } = {}) => {
  if (markOwner && canAutoMarkOwner()) markLocalStudyOwner()
  try { localStorage.setItem(TODOS_KEY, JSON.stringify(todos.value)) } catch (e) { console.warn('保存待办失败', e) }
  if (sync) triggerSync()
}
const saveShowTodoOnClock = () => localStorage.setItem(SHOW_TODO_KEY, showTodoOnClock.value.toString())
const MAX_TODOS = 200
const todoTip = ref('')
let todoTipTimer = null
const showTodoTip = (text) => {
  todoTip.value = text
  clearTimeout(todoTipTimer)
  todoTipTimer = setTimeout(() => { todoTip.value = '' }, 2500)
}
const addTodo = () => {
  const text = newTodoText.value.trim().slice(0, 200)
  if (!text) return
  if (todos.value.length >= MAX_TODOS) {
    showTodoTip(`最多添加 ${MAX_TODOS} 条待办`)
    return
  }
  todos.value.unshift({ id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`, text, completed: false, pinned: false })
  newTodoText.value = ''
  saveTodos()
}
const toggleTodo = (id) => {
  const todo = todos.value.find(t => t.id === id)
  if (todo) {
    todo.completed = !todo.completed
    saveTodos()
  }
}
const togglePin = (id) => {
  todos.value.forEach(t => {
    if (t.id === id) {
      t.pinned = !t.pinned
    } else {
      t.pinned = false
    }
  })
  saveTodos()
}
const deleteTodo = (id) => {
  todos.value = todos.value.filter(t => t.id !== id)
  saveTodos()
}

const STATS_KEY = 'study_stats'
const getToday = () => formatLocalDate(new Date())
const createDefaultStats = () => ({ totalStudyTime: 0, totalPomodoros: 0, todayStudyTime: 0, todayPomodoros: 0, lastDate: getToday() })
const loadStats = () => {
  try {
    const saved = localStorage.getItem(STATS_KEY)
    if (saved) {
      const data = JSON.parse(saved)
      data.lastDate = normalizeStudyDate(data.lastDate)
      if (data.lastDate !== getToday()) { data.todayStudyTime = 0; data.todayPomodoros = 0; data.lastDate = getToday(); localStorage.setItem(STATS_KEY, JSON.stringify(data)) }
      return data
    }
  } catch {}
  return createDefaultStats()
}
const studyStats = reactive(loadStats())
const saveStats = (sync = true, { markOwner = true } = {}) => {
  if (markOwner && canAutoMarkOwner()) markLocalStudyOwner()
  try { localStorage.setItem(STATS_KEY, JSON.stringify(studyStats)) } catch (error) { console.warn('保存学习统计失败', error) }
  if (sync) triggerSync()
}
const resetLocalStudyData = ({ persist = true } = {}) => {
  Object.assign(studyStats, createDefaultStats())
  todos.value = []
  if (persist) {
    saveStats(false, { markOwner: false })
    saveTodos(false, { markOwner: false })
  }
}
const stashUserStudyData = (targetOwner) => {
  if (!targetOwner) return false
  const snapshot = clonePlain({
    stats: { ...studyStats },
    todos: todos.value,
    settings: withCountdownsSettings(),
    calendar: getCalendarData(),
  })
  memoryUserStashes.set(targetOwner, snapshot)
  return writeStoredJson(userStashKey(targetOwner), snapshot)
}
const readUserStudyStash = (targetOwner) => {
  if (!targetOwner) return null
  if (memoryUserStashes.has(targetOwner)) return clonePlain(memoryUserStashes.get(targetOwner))
  return readStoredJson(userStashKey(targetOwner), null, isRecord)
}
const clearUserStudyStash = (targetOwner) => {
  if (!targetOwner) return
  memoryUserStashes.delete(targetOwner)
  removeStoredItem(userStashKey(targetOwner))
}
const restoreUserStudyStash = (targetOwner, stash, { mergeGuest = false } = {}) => {
  const guestStats = mergeGuest ? { ...studyStats } : null
  const guestTodos = mergeGuest ? [...todos.value] : []
  const guestCalendar = mergeGuest ? getCalendarData() : null

  applyRemoteData({
    stats: isRecord(stash.stats) ? stash.stats : createDefaultStats(),
    todos: Array.isArray(stash.todos) ? stash.todos : [],
    settings: isRecord(stash.settings) ? stash.settings : undefined,
  }, { markOwner: false })

  const nextLog = { ...(stash.calendar?.dailyLog || {}) }
  const nextPlans = { ...(stash.calendar?.plans || {}) }

  if (guestStats && (guestStats.totalStudyTime > 0 || guestStats.totalPomodoros > 0)) {
    studyStats.totalStudyTime += guestStats.totalStudyTime || 0
    studyStats.totalPomodoros += guestStats.totalPomodoros || 0
    if (normalizeStudyDate(guestStats.lastDate) === studyStats.lastDate) {
      studyStats.todayStudyTime += guestStats.todayStudyTime || 0
      studyStats.todayPomodoros += guestStats.todayPomodoros || 0
    }
    saveStats(false, { markOwner: false })
  }
  if (guestTodos.length > 0) {
    const existingIds = new Set(todos.value.map(item => item.id))
    const extras = guestTodos.filter(item => item && !existingIds.has(item.id))
    if (extras.length > 0) {
      todos.value = [...extras, ...todos.value]
      saveTodos(false, { markOwner: false })
    }
  }
  if (guestCalendar) {
    for (const [date, log] of Object.entries(guestCalendar.dailyLog || {})) {
      if ((log?.studyTime || 0) > 0 || (log?.pomodoros || 0) > 0) {
        const cur = nextLog[date] || { studyTime: 0, pomodoros: 0 }
        nextLog[date] = {
          studyTime: (cur.studyTime || 0) + (log.studyTime || 0),
          pomodoros: (cur.pomodoros || 0) + (log.pomodoros || 0),
        }
      }
    }
    for (const [date, list] of Object.entries(guestCalendar.plans || {})) {
      if (Array.isArray(list) && list.length > 0) {
        const cur = Array.isArray(nextPlans[date]) ? nextPlans[date] : []
        const seen = new Set(cur.map(item => item?.id))
        const extras = list.filter(item => item && !seen.has(item.id))
        if (extras.length > 0) nextPlans[date] = [...cur, ...extras]
      }
    }
  }
  setCalendarData({ dailyLog: nextLog, plans: nextPlans })
  if (targetOwner) {
    activeMemoryOwnerId = targetOwner
    let ownerPersisted = false
    try {
      localStorage.setItem(STUDY_DATA_OWNER_KEY, targetOwner)
      ownerPersisted = localStorage.getItem(STUDY_DATA_OWNER_KEY) === targetOwner
    } catch {
      ownerPersisted = false
    }
    if (ownerPersisted) {
      clearUserStudyStash(targetOwner)
    }
  }
}
const clearActiveWorkspace = ({ clearStorage = true } = {}) => {
  activeMemoryOwnerId = ''
  if (clearStorage) clearLocalStudyOwner()
  resetLocalStudyData({ persist: clearStorage })
  resetPomodoroSettings({ persist: clearStorage })
  setCalendarData({ dailyLog: {}, plans: {} }, { persist: clearStorage })
}
const handleLogout = async () => {
  accountLoad++
  inFlightLoadPromise = null
  inFlightLoadOwner = ''
  pendingSync = false
  if (pushTimeout) {
    clearTimeout(pushTimeout)
    pushTimeout = null
  }
  if (isRunning.value) pauseTimer()
  const previousOwner = getLocalStudyOwnerId()
  accountDataReady.value = false
  if (previousOwner) {
    const persisted = stashUserStudyData(previousOwner)
    clearActiveWorkspace({ clearStorage: persisted })
  }
  await logout()
}
// 页面常驻跨过午夜时，本地“今日”不会自己归零；每次累加前按真实日期校正一次
const rollStudyDay = () => {
  const today = getToday()
  if (studyStats.lastDate === today) return
  studyStats.todayStudyTime = 0
  studyStats.todayPomodoros = 0
  studyStats.lastDate = today
}
const addStudyTime = (seconds) => { rollStudyDay(); studyStats.totalStudyTime += seconds; studyStats.todayStudyTime += seconds; saveStats(); calendarRecordStudy(seconds) }
const addPomodoro = () => { rollStudyDay(); studyStats.totalPomodoros++; studyStats.todayPomodoros++; saveStats(); calendarRecordPomodoro() }
const resetStats = () => { studyStats.totalStudyTime = 0; studyStats.totalPomodoros = 0; studyStats.todayStudyTime = 0; studyStats.todayPomodoros = 0; studyStats.lastDate = getToday(); saveStats() }
const formatStudyTime = (seconds) => { const h = Math.floor(seconds / 3600); const m = Math.floor((seconds % 3600) / 60); return h > 0 ? `${h}小时${m}分钟` : `${m}分钟` }

const refreshPlayerList = () => {
  replaceAPlayerSongs(getAPlayerInstance(), songs.value)
}

const showImportFailureToast = (err) => {
  if (err === 'bili_unavailable') {
    triggerSyncToastText('收藏夹无法访问', '请确认收藏夹已设为公开')
  } else if (err === 'not_found') {
    triggerSyncToastText('未找到该歌单', '请确认链接有效且已公开')
  } else if (err === 'meting_unavailable' || err === 'service_unavailable') {
    triggerSyncToastText('歌单暂时无法加载', '请稍后重试')
  } else {
    triggerSyncToastText('未找到可播放的歌曲', '')
  }
}

const showImportSuccessToast = (stats) => {
  if (!stats) return
  triggerSyncToastText(
    `已导入 ${stats.matched}/${stats.total} 首`,
    stats.truncated ? `最多导入前 ${stats.total} 首` : ''
  )
}

const applyPlaylist = async () => {
  const raw = inputPlaylistId.value.trim()
  if (!raw) return

  const parsed = extractPlaylistId(raw)
  if (!parsed.id) {
    if (parsed.platform === 'bilibili') {
      triggerSyncToastText('请粘贴收藏夹完整链接', '不支持 b23.tv 短链')
    } else {
      triggerSyncToastText('没找到歌单ID', '试试只填纯数字，或粘贴整条分享链接')
    }
    return
  }
  if (parsed.platform && parsed.platform !== selectedPlatform.value) {
    selectedPlatform.value = parsed.platform
  }
  inputPlaylistId.value = parsed.id

  const id = parsed.id
  const p = selectedPlatform.value
  const isImported = isImportPlatform(p)

  const ok = await applyCustomPlaylist(p, id, { syncTracks: isImported })
  if (ok === null) return
  if (!ok) {
    if (isImported) {
      showImportFailureToast(lastImportStats.value?.error || '')
    } else {
      triggerSyncToastText('歌单加载失败', '检查一下歌单ID是否正确')
    }
    return
  }
  refreshPlayerList()
  const existing = customPlaylists.value.find(x => x.platform === p && x.playlistId === id)
  if (isImported) {
    const stats = lastImportStats.value
    showImportSuccessToast(stats)
    addCustomPlaylist(p, id, stats?.name || '')
  } else {
    addCustomPlaylist(p, id, existing ? '' : await fetchPlaylistName(p, id))
  }
}
const resetPlaylist = async () => { inputPlaylistId.value = ''; if (await resetToLocal()) refreshPlayerList() }
const applyRecommendPlaylist = async (item) => {
  const ok = await applyCustomPlaylist(item.platform, item.playlistId)
  if (ok === null) return
  if (!ok) {
    triggerSyncToastText('歌单加载失败', '')
    return
  }
  refreshPlayerList()
}
const applyCustomItem = (item) => {
  selectedPlatform.value = item.platform; inputPlaylistId.value = item.playlistId
  return applyRecommendPlaylist(item)
}
const rematchCustomItem = async (item) => {
  selectedPlatform.value = item.platform
  inputPlaylistId.value = item.playlistId
  const ok = await refreshImportedPlaylist(item.platform, item.playlistId)
  if (ok === null) return
  if (!ok) {
    showImportFailureToast(lastImportStats.value?.error || '')
    return
  }
  refreshPlayerList()
  const stats = lastImportStats.value
  showImportSuccessToast(stats)
  if (stats?.name) addCustomPlaylist(item.platform, item.playlistId, stats.name)
}

const keyOf = (item) => item.platform + '_' + item.playlistId

const confirmingKey = ref('')
let confirmTimer = null
const removeCustomItem = (item) => {
  const key = keyOf(item)
  if (confirmingKey.value !== key) {
    confirmingKey.value = key
    clearTimeout(confirmTimer)
    confirmTimer = setTimeout(() => { confirmingKey.value = '' }, 3000)
    return
  }
  clearTimeout(confirmTimer)
  confirmingKey.value = ''
  removeCustomPlaylist(item.platform, item.playlistId)
}

const shareCurrentSong = () => {
  if (isImportPlatform(platform.value)) {
    triggerSyncToastText('该歌单暂不支持分享', '')
    return
  }
  const ap = getAPlayerInstance()
  if (!ap) return
  const index = ap.list?.index ?? 0
  const song = songs.value[index]
  if (!song) return
  const pn = playlistId.value === DEFAULT_PLAYLIST_ID
    ? '默认歌单'
    : (recommendPlaylists.find(r => r.platform === platform.value && r.playlistId === playlistId.value)?.name || '自定义歌单')
  const payload = buildMusicShareMessage({
    platform: platform.value,
    playlistId: playlistId.value,
    songIndex: index,
    name: song.name || '',
    cover: song.cover || '',
    playlistName: pn,
  })
  if (sendChatMessage(payload, geoLocation.value)) {
    triggerSyncToastText('已分享到聊天室', '')
  }
}

const shareCountdownToChat = (c) => {
  if (!c || !c.title || !c.date) return
  const payload = buildCountdownShareMessage({ title: c.title, date: c.date })
  if (payload && sendChatMessage(payload, geoLocation.value)) {
    triggerSyncToastText('已分享到聊天室', '')
  }
}

const findSongIndex = (list, songIndex, songName) => {
  if (songIndex >= 0 && songIndex < list.length) {
    if (!songName || list[songIndex].name === songName) return songIndex
  }
  if (songName) {
    const match = list.findIndex(s => s.name === songName)
    if (match >= 0) return match
  }
  return songIndex >= 0 && songIndex < list.length ? songIndex : 0
}

const playSharedSong = async ({ platform: targetPlatform, playlistId: targetId, songIndex, name } = {}) => {
  if (!targetPlatform || !targetId || !Number.isFinite(songIndex)) return
  if (isImportPlatform(targetPlatform)) {
    triggerSyncToastText('该歌单暂不支持分享', '')
    return
  }
  if (!PLATFORMS.some(p => p.value === targetPlatform)) {
    triggerSyncToastText('不支持的音乐平台', '')
    return
  }
  const ap = getAPlayerInstance()
  if (!ap) return

  if (platform.value === targetPlatform && playlistId.value === targetId && songs.value.length > 0) {
    ap.list.switch(findSongIndex(songs.value, songIndex, name))
    ap.play()
    return
  }

  const ok = await applyCustomPlaylist(targetPlatform, targetId)
  if (ok === null) return
  if (!ok || songs.value.length === 0) {
    triggerSyncToastText('歌单不可用', '')
    return
  }
  replaceAPlayerSongs(ap, songs.value, {
    switchIndex: findSongIndex(songs.value, songIndex, name),
    autoPlay: true,
  })
}
const getPlaylistUrl = (platform, id) => {
  const urls = {
    netease: `https://music.163.com/#/playlist?id=${id}`,
    tencent: `https://y.qq.com/n/ryqq/playlist/${id}`,
    spotify: `https://open.spotify.com/playlist/${id}`,
    kugou: `https://www.kugou.com/yy/special/single/${id}.html`,
    kuwo: `http://www.kuwo.cn/playlist_detail/${id}`,
    bilibili: `https://www.bilibili.com/medialist/detail/ml${id}`
  }
  return urls[platform] || '#'
}
const getTagClass = (tag) => {
  if (tag === '站长推荐') return 'tag-study'
  return ''
}

const STATUS = { FOCUS: 'focus', BREAK: 'break', LONG_BREAK: 'longBreak' }
const savedPomodoro = getPomodoroSettings()
const focusDuration = ref(savedPomodoro.focusDuration)
const breakDuration = ref(savedPomodoro.breakDuration)
const pauseMusicDuringBreak = ref(savedPomodoro.pauseMusicDuringBreak ?? false)
const hidePomodoroOnIdle = ref(savedPomodoro.hidePomodoroOnIdle || false)
const showHitokoto = ref(savedPomodoro.showHitokoto || false)
const timerMode = ref(savedPomodoro.timerMode || 'pomodoro')
const clampPomodoroCount = (n) => {
  const v = Math.floor(Number(n))
  if (!Number.isFinite(v) || v < 1) return 4
  return Math.min(v, 20)
}
const pomodoroCount = ref(clampPomodoroCount(savedPomodoro.pomodoroCount))
const normalizeOnBlur = (field, fallback, min, max, round = Math.floor) => () => {
  const v = round(Number(field.value))
  field.value = Number.isFinite(v) ? Math.min(Math.max(v, min), max) : fallback
}
const roundTo01 = (v) => Math.round(v * 10) / 10
const onBlurFocusDuration = normalizeOnBlur(focusDuration, 25, 0.1, 100, roundTo01)
const onBlurBreakDuration = normalizeOnBlur(breakDuration, 5, 0.1, 100, roundTo01)
const onBlurPomodoroCount = normalizeOnBlur(pomodoroCount, 4, 1, 20)
const countdownDuration = ref(savedPomodoro.countdownDuration || 10)
const onBlurCountdownDuration = normalizeOnBlur(countdownDuration, 10, 0.1, 600, roundTo01)
const notificationVolume = ref(savedPomodoro.notificationVolume ?? 0.6)
const stopwatchElapsed = ref(0)
let stopwatchBase = 0
const minToSec = (minutes) => Math.round(minutes * 60)
const timeLeft = ref(timerMode.value === 'countdown' ? minToSec(countdownDuration.value) : minToSec(focusDuration.value))
const isRunning = ref(false)
const currentStatus = ref(STATUS.FOCUS)
const completedPomodoros = ref(0)
const showSettings = ref(false)
let preloadedAudio = null
const currentTime = ref(new Date())
const systemTime = computed(() => `${currentTime.value.getHours().toString().padStart(2, '0')}:${currentTime.value.getMinutes().toString().padStart(2, '0')}`)
const startDate = new Date('2025-12-02T00:00:00')
const runtimeDays = computed(() => Math.floor((currentTime.value - startDate) / (1000 * 60 * 60 * 24)))
const runtimeHours = computed(() => Math.floor((currentTime.value - startDate) % (1000 * 60 * 60 * 24) / (1000 * 60 * 60)))
const runtimeMinutes = computed(() => Math.floor((currentTime.value - startDate) % (1000 * 60 * 60) / (1000 * 60)))
const runtimeSeconds = computed(() => Math.floor((currentTime.value - startDate) % (1000 * 60) / 1000))
let timeInterval = null
let timer = null
let studyTimeCounter = 0
let phaseEndTime = null
let lastRecordedTimeLeft = 0
let hitokotoInterval = null
let wasMusicPlayingBeforeBreak = false
let resumingVisibility = false
let hiddenSince = document.visibilityState === 'hidden' ? Date.now() : null
const isPageVisible = () => typeof document==='undefined'||document.visibilityState==='visible'
const getPhaseDuration = (status = currentStatus.value) => {
  if (status === STATUS.FOCUS) return minToSec(focusDuration.value)
  if (status === STATUS.LONG_BREAK) return minToSec(breakDuration.value * 2)
  return minToSec(breakDuration.value)
}
const saveCurrentMusicPauseSettings = () => saveMusicPauseSettings(pauseMusicDuringBreak.value, hidePomodoroOnIdle.value, showHitokoto.value)
const recordFocusElapsed = (seconds) => {
  if (seconds <= 0) return
  studyTimeCounter += seconds
  if (studyTimeCounter >= 60) {
    addStudyTime(Math.floor(studyTimeCounter / 60) * 60)
    studyTimeCounter = studyTimeCounter % 60
  }
}
const flushStudyTimeCounter = () => {
  if (studyTimeCounter > 0) {
    addStudyTime(studyTimeCounter)
    studyTimeCounter = 0
  }
}
const shouldRecordFocus = () => timerMode.value === 'countdown' || (timerMode.value === 'pomodoro' && currentStatus.value === STATUS.FOCUS)
const clearScheduledTick = () => {
  if (timer) { clearTimeout(timer); timer = null }
}
const shouldApplyImmediateAudioTransition = (completedAt) => resumingVisibility || !isPageVisible() || !!(completedAt && Date.now() - completedAt > 1500)
const updateMusicForPhaseTransition = (completedStatus, completedAt) => {
  const ap = getAPlayerInstance()
  const immediate = shouldApplyImmediateAudioTransition(completedAt)
  if (completedStatus === STATUS.FOCUS) {
    if (!pauseMusicDuringBreak.value) {
      wasMusicPlayingBeforeBreak = false
      return
    }
    wasMusicPlayingBeforeBreak = !!(ap && !ap.audio.paused)
    if (ap) fadeMusicOut(ap, 2, { immediate })
    return
  }
  if (pauseMusicDuringBreak.value && wasMusicPlayingBeforeBreak && ap) {
    fadeMusicIn(ap, null, 2, { immediate, resumeFromBreak: true })
  }
  wasMusicPlayingBeforeBreak = false
}
const notifyPhaseComplete = (completedStatus, completedAt) => {
  if (resumingVisibility && completedAt < Date.now()) return
  playNotificationSound()
  const statusTextMap = { [STATUS.FOCUS]: '专注', [STATUS.BREAK]: '休息', [STATUS.LONG_BREAK]: '长休' }
  const alertMsg = `${statusTextMap[completedStatus]}已完成！`
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification('番茄钟', { body: alertMsg, icon: '/favicon.ico' }) } catch(e) {}
}
const notifyCountdownComplete = (completedAt) => {
  if (resumingVisibility && completedAt < Date.now()) return
  playNotificationSound()
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification('倒计时', { body: '倒计时结束了！', icon: '/favicon.ico' }) } catch(e) {}
}
const moveToNextPhase = (completedStatus, completedAt) => {
  if (completedStatus === STATUS.FOCUS) {
    completedPomodoros.value++
    addPomodoro()
    if (completedPomodoros.value % pomodoroCount.value === 0) {
      currentStatus.value = STATUS.LONG_BREAK
    } else {
      currentStatus.value = STATUS.BREAK
    }
  } else {
    currentStatus.value = STATUS.FOCUS
  }
  timeLeft.value = getPhaseDuration(currentStatus.value)
  lastRecordedTimeLeft = timeLeft.value
  phaseEndTime = completedAt + timeLeft.value * 1000
}


watch(focusDuration, (newVal) => { if (timerMode.value === 'pomodoro' && currentStatus.value === STATUS.FOCUS && !isRunning.value) timeLeft.value = getPhaseDuration(STATUS.FOCUS); savePomodoroSettings(newVal, breakDuration.value, pauseMusicDuringBreak.value, hidePomodoroOnIdle.value, showHitokoto.value); triggerSync() })
watch(breakDuration, (newVal) => { if (timerMode.value === 'pomodoro' && currentStatus.value !== STATUS.FOCUS && !isRunning.value) timeLeft.value = getPhaseDuration(currentStatus.value); savePomodoroSettings(focusDuration.value, newVal, pauseMusicDuringBreak.value, hidePomodoroOnIdle.value, showHitokoto.value); triggerSync() })
watch([pauseMusicDuringBreak], () => { saveCurrentMusicPauseSettings(); triggerSync() })
watch(hidePomodoroOnIdle, () => {
  saveCurrentMusicPauseSettings()
  triggerSync()
})
watch(showHitokoto, () => {
  saveCurrentMusicPauseSettings()
  triggerSync()
  if (showHitokoto.value) {
    showHitokotoAnimation.value = true
  }
})
watch(pomodoroCount, (v) => {
  if (v === '' || v === null) return
  const c = clampPomodoroCount(v)
  if (c !== v) { pomodoroCount.value = c; return }
  saveTimerSettings(timerMode.value, c)
  triggerSync()
})
watch(countdownDuration, (v) => {
  if (v === '' || v === null) return
  if (timerMode.value === 'countdown' && !isRunning.value) timeLeft.value = minToSec(v)
  saveTimerSettings(timerMode.value, pomodoroCount.value, v)
  triggerSync()
})
watch(notificationVolume, () => { saveNotificationVolume(notificationVolume.value); triggerSync() })
watch(countdowns, () => { triggerSync() })

const setHitokoto = async () => {
  currentHitokoto.value = getRandomQuote()
  if (Math.random() < 0.5) return
  const quote = await getRandomHitokotoFromApi()
  if (quote) currentHitokoto.value = quote
}

const rotateHitokoto = () => {
  showHitokotoAnimation.value = false
  setTimeout(() => {
    setHitokoto()
    showHitokotoAnimation.value = true
  }, 300)
}

const formattedMinutes = computed(() => {
  const total = timerMode.value === 'stopwatch' ? stopwatchElapsed.value : timeLeft.value
  return Math.floor(total / 60).toString().padStart(2, '0')
})
const formattedSeconds = computed(() => {
  const total = timerMode.value === 'stopwatch' ? stopwatchElapsed.value : timeLeft.value
  return (total % 60).toString().padStart(2, '0')
})
const statusText = computed(() => {
  if (timerMode.value === 'stopwatch') return isRunning.value ? '计时中' : ''
  if (timerMode.value === 'countdown') return isRunning.value ? '倒计时' : ''
  return { [STATUS.FOCUS]: '专注', [STATUS.BREAK]: '休息', [STATUS.LONG_BREAK]: '长休' }[currentStatus.value] || '专注'
})
const statusClass = computed(() => {
  if (timerMode.value === 'stopwatch') return 'stopwatch'
  if (timerMode.value === 'countdown') return 'countdown'
  return { [STATUS.FOCUS]: 'focus', [STATUS.BREAK]: 'break', [STATUS.LONG_BREAK]: 'long-break' }[currentStatus.value] || 'focus'
})
const circumference = computed(() => 2 * Math.PI * 54)
const strokeDashoffset = computed(() => {
  if (timerMode.value === 'stopwatch') return 0
  const totalTime = timerMode.value === 'countdown' ? minToSec(countdownDuration.value) : getPhaseDuration(currentStatus.value)
  return circumference.value * (1 - (totalTime - timeLeft.value) / totalTime)
})
const toggleSettings = () => { showSettings.value = !showSettings.value }
const closeSettings = () => { showSettings.value = false }

const scheduleNextTick = () => {
  clearScheduledTick()
  if (!isRunning.value || !phaseEndTime) return
  if (timerMode.value === 'stopwatch') {
    timer = setTimeout(timerUpdate, 1000)
    return
  }
  const msRemaining = phaseEndTime - Date.now()
  const delay = msRemaining <= 0 ? 0 : (msRemaining % 1000 || 1000)
  timer = setTimeout(timerUpdate, delay)
}
const timerUpdate = () => {
  if (!isRunning.value || !phaseEndTime) return
  clearScheduledTick()

  if (timerMode.value === 'stopwatch') {
    const now = Date.now()
    const sessionElapsed = Math.floor((now - phaseEndTime) / 1000)
    const elapsedTotal = sessionElapsed + stopwatchBase
    stopwatchElapsed.value = elapsedTotal
    const delta = elapsedTotal - lastRecordedTimeLeft
    if (delta > 0) {
      recordFocusElapsed(delta)
      flushStudyTimeCounter()
    }
    lastRecordedTimeLeft = elapsedTotal
    scheduleNextTick()
    return
  }

  if (timerMode.value === 'countdown') {
    const now = Date.now()
    if (now >= phaseEndTime) {
      const completedAt = phaseEndTime
      if (lastRecordedTimeLeft > 0) {
        recordFocusElapsed(lastRecordedTimeLeft)
        flushStudyTimeCounter()
      }
      timeLeft.value = 0
      lastRecordedTimeLeft = 0
      isRunning.value = false
      phaseEndTime = null
      notifyCountdownComplete(completedAt)
      return
    }
    const remaining = Math.max(0, Math.ceil((phaseEndTime - now) / 1000))
    const elapsed = Math.max(0, lastRecordedTimeLeft - remaining)
    if (elapsed > 0) recordFocusElapsed(elapsed)
    timeLeft.value = remaining
    lastRecordedTimeLeft = remaining
    scheduleNextTick()
    return
  }

  const now = Date.now()
  const statusBefore = currentStatus.value
  const completedPhases = []
  let guard = 0

  while (isRunning.value && phaseEndTime && now >= phaseEndTime && guard < 100) {
    const completedStatus = currentStatus.value
    const completedAt = phaseEndTime
    if (completedStatus === STATUS.FOCUS && lastRecordedTimeLeft > 0) {
      recordFocusElapsed(lastRecordedTimeLeft)
      flushStudyTimeCounter()
    }
    completedPhases.push({ completedStatus, completedAt })
    moveToNextPhase(completedStatus, completedAt)
    guard++
  }

  if (completedPhases.length > 0) {
    const lastCompletion = completedPhases[completedPhases.length - 1]
    const wasFocus = statusBefore === STATUS.FOCUS
    const isFocus = currentStatus.value === STATUS.FOCUS
    if (wasFocus !== isFocus) {
      updateMusicForPhaseTransition(wasFocus ? STATUS.FOCUS : STATUS.BREAK, lastCompletion.completedAt)
    }
    const shouldNotify = !resumingVisibility && completedPhases.length === 1
    if (shouldNotify) notifyPhaseComplete(lastCompletion.completedStatus, lastCompletion.completedAt)
  }

  if (!isRunning.value || !phaseEndTime) return

  const remaining = Math.max(0, Math.ceil((phaseEndTime - now) / 1000))
  const elapsed = Math.max(0, lastRecordedTimeLeft - remaining)
  if (currentStatus.value === STATUS.FOCUS && elapsed > 0) recordFocusElapsed(elapsed)
  timeLeft.value = remaining
  lastRecordedTimeLeft = remaining
  scheduleNextTick()
}
const preloadNotificationAudio = () => {
  try {
    if (!preloadedAudio) {
      preloadedAudio = new Audio('/BreakOrWork.mp3')
      preloadedAudio.preload = 'auto'
    }
    preloadedAudio.volume = 0
    preloadedAudio.currentTime = 0
    const p = preloadedAudio.play()
    if (p) p.then(() => { preloadedAudio.pause(); preloadedAudio.currentTime = 0; preloadedAudio.volume = notificationVolume.value }).catch(() => {})
  } catch (e) {}
}
const startTimer = () => {
  if (timerMode.value === 'stopwatch') {
    preloadNotificationAudio()
    stopwatchBase = stopwatchElapsed.value
    isRunning.value = true
    lastRecordedTimeLeft = stopwatchElapsed.value
    phaseEndTime = Date.now()
    scheduleNextTick()
    return
  }
  if (timeLeft.value <= 0) return
  preloadNotificationAudio()
  isRunning.value = true
  studyTimeCounter = 0
  lastRecordedTimeLeft = timeLeft.value
  phaseEndTime = Date.now() + timeLeft.value * 1000
  scheduleNextTick()
}
const pauseTimer = () => {
  if (timerMode.value === 'stopwatch') {
    isRunning.value = false
    if (phaseEndTime) {
      const now = Date.now()
      const sessionElapsed = Math.floor((now - phaseEndTime) / 1000)
      const elapsedTotal = sessionElapsed + stopwatchBase
      stopwatchElapsed.value = elapsedTotal
      stopwatchBase = elapsedTotal
      const delta = elapsedTotal - lastRecordedTimeLeft
      if (delta > 0) {
        recordFocusElapsed(delta)
        flushStudyTimeCounter()
      }
      phaseEndTime = null
    }
    clearScheduledTick()
    return
  }
  isRunning.value = false
  if (phaseEndTime) {
    const remaining = Math.max(0, Math.ceil((phaseEndTime - Date.now()) / 1000))
    const elapsed = Math.max(0, lastRecordedTimeLeft - remaining)
    if (shouldRecordFocus() && elapsed > 0) recordFocusElapsed(elapsed)
    timeLeft.value = remaining
    lastRecordedTimeLeft = remaining
  }
  if (shouldRecordFocus()) flushStudyTimeCounter()
  if (phaseEndTime) {
    phaseEndTime = null
  }
  clearScheduledTick()
}
const resetTimer = () => {
  pauseTimer()
  if (timerMode.value === 'stopwatch') {
    stopwatchElapsed.value = 0
    stopwatchBase = 0
    lastRecordedTimeLeft = 0
    return
  }
  if (timerMode.value === 'countdown') {
    timeLeft.value = minToSec(countdownDuration.value)
    lastRecordedTimeLeft = 0
    return
  }
  timeLeft.value = minToSec(focusDuration.value)
  lastRecordedTimeLeft = 0
  currentStatus.value = STATUS.FOCUS
}
const switchMode = (mode) => {
  if (isRunning.value) pauseTimer()
  timerMode.value = mode
  saveTimerSettings(mode, pomodoroCount.value)
  triggerSync()
  if (mode === 'stopwatch') {
    stopwatchElapsed.value = 0
    stopwatchBase = 0
    lastRecordedTimeLeft = 0
  } else if (mode === 'countdown') {
    timeLeft.value = minToSec(countdownDuration.value)
    lastRecordedTimeLeft = 0
  } else {
    timeLeft.value = minToSec(focusDuration.value)
    lastRecordedTimeLeft = 0
    currentStatus.value = STATUS.FOCUS
    completedPomodoros.value = 0
  }
}
const playNotificationSound = () => {
  const volume = notificationVolume.value
  const playAt = (audio) => {
    audio.currentTime = 0
    audio.volume = volume
    audio.play().catch(() => {})
  }
  if (!isPageVisible()) {
    try {
      if (preloadedAudio) {
        playAt(preloadedAudio)
      } else {
        const audio = new Audio('/BreakOrWork.mp3')
        playAt(audio)
      }
    } catch (e) {}
    return
  }
  if (!pauseMusicDuringBreak.value) {
    duckMusicForNotification(3000)
  }
  setTimeout(() => {
    try {
      if (preloadedAudio) {
        playAt(preloadedAudio)
      } else {
        const audio = new Audio('/BreakOrWork.mp3')
        playAt(audio)
      }
    } catch (e) {}
  }, 200)
}
const onUIMouseEnter = () => { setHoveringUI(true) }
const onUIMouseLeave = () => { setHoveringUI(false) }
const onUITouchStart = () => { setHoveringUI(true) }
const onUITouchEnd = () => { setHoveringUI(false) }

onMounted(() => {
  detectGeo()
})

let accountLoad = 0
let inFlightLoadOwner = ''
let inFlightLoadPromise = null
const loadAccountData = () => {
  if (!isLoggedIn.value || isTokenExpired()) return Promise.resolve()
  const owner = getCurrentStudyUserId()
  if (inFlightLoadPromise && inFlightLoadOwner === owner && !isLocalStudyOwnerMismatch()) {
    return inFlightLoadPromise
  }
  const request = ++accountLoad
  inFlightLoadOwner = owner
  const stillCurrent = () => request === accountLoad && owner === getCurrentStudyUserId() && isLoggedIn.value
  const task = (async () => {
    try {
      accountDataReady.value = false
      if (isLocalStudyOwnerMismatch()) {
        if (pushTimeout) {
          clearTimeout(pushTimeout)
          pushTimeout = null
        }
        if (isRunning.value) pauseTimer()
        const previousOwner = getLocalStudyOwnerId() || previousTokenUserId.value
        let stashPersisted = true
        if (previousOwner && previousOwner !== owner) {
          stashPersisted = stashUserStudyData(previousOwner)
        } else if (!previousOwner && (studyStats.totalStudyTime > 0 || studyStats.totalPomodoros > 0 || todos.value.length > 0)) {
          stashPersisted = writeStoredJson('study_unowned_mismatch_backup_v1', clonePlain({
            stats: { ...studyStats },
            todos: todos.value,
            settings: withCountdownsSettings(),
            calendar: getCalendarData(),
          }))
        }
        clearActiveWorkspace({ clearStorage: stashPersisted })
        clearTokenUserChanged()
      }

      const localOwner = getLocalStudyOwnerId()
      const stash = readUserStudyStash(owner)
      if (stash) {
        restoreUserStudyStash(owner, stash, { mergeGuest: !localOwner })
      } else if (!localOwner) {
        resetBaseline?.()
      }

      const { autoMerged, applyRemote } = await syncOnLogin(studyStats, todos.value, withCountdownsSettings())
      if (!stillCurrent()) return
      if (applyRemote) applyRemoteData(applyRemote, { markOwner: false })
      if (autoMerged) triggerSyncToast()
      const mergedCalendar = await syncCalendar(getCalendarData())
      if (!stillCurrent()) return
      setCalendarData(mergedCalendar)
      markLocalStudyOwner()
      clearUserStudyStash(owner)
      clearTokenUserChanged()
      accountDataReady.value = true
      await nextTick()
      if (pendingSync && stillCurrent() && accountDataReady.value) {
        pendingSync = false
        triggerSync()
      }
    } catch (error) {
      console.error('Study sync skipped:', error)
    } finally {
      if (inFlightLoadPromise === task) {
        inFlightLoadPromise = null
        inFlightLoadOwner = ''
      }
    }
  })()
  inFlightLoadPromise = task
  return task
}
watch(userId, () => {
  if (isLoggedIn.value) loadAccountData()
  else { accountLoad++; inFlightLoadPromise = null; inFlightLoadOwner = ''; pendingSync = false; accountDataReady.value = false; clearTimeout(pushTimeout) }
}, { flush: 'sync' })
onMounted(async () => {
  setHitokoto()
  showHitokotoAnimation.value = true
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission()
  timeInterval = setInterval(() => { currentTime.value = new Date() }, 1000)
  hitokotoInterval = setInterval(rotateHitokoto, 5 * 60 * 1000)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  await loadAccountData()
})
onUnmounted(() => {
  clearScheduledTick()
  if (timeInterval) clearInterval(timeInterval)
  if (hitokotoInterval) clearInterval(hitokotoInterval)
  if (syncToastTimer) { clearTimeout(syncToastTimer); syncToastTimer = null }
  if (todoTipTimer) clearTimeout(todoTipTimer)
  clearTimeout(pushTimeout)
  accountLoad++
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
const handleVisibilityChange = () => {
  if (document.visibilityState === 'hidden') {
    hiddenSince = Date.now()
    return
  }
  if (isRunning.value) {
    resumingVisibility = hiddenSince !== null
    try { timerUpdate() } finally { resumingVisibility = false }
  }
  hiddenSince = null
}
</script>

<style scoped>
.pomodoro-floating-ui {
  position: fixed; top: 20px; left: 50%; transform: translateX(-50%); z-index: 1001;
  display: flex; flex-direction: column; align-items: center; gap: 0.75rem;
  max-width: calc(100vw - 2rem);
}
.countdown-clock {
  position: relative; cursor: pointer;
  transition: all 0.3s ease; background: rgba(255, 255, 255, 0.1); backdrop-filter: blur(20px);
  border-radius: 10px; padding: 0.8rem 1.2rem; border: 1px solid rgba(255, 255, 255, 0.2);
  display: flex; flex-direction: column; align-items: center; gap: 0.6rem; color: white; font-family: 'Courier New', monospace;
  width: fit-content; max-width: calc(100vw - 2rem); box-sizing: border-box;
}
.clock-update-dot {
  position: absolute; top: -3px; right: -3px; width: 10px; height: 10px;
  background: #ff4444; border-radius: 50%; box-shadow: 0 0 8px rgba(255, 68, 68, 0.7);
}
.clock-row {
  display: flex; align-items: center; gap: clamp(0.6rem, 2.5vw, 1rem);
}
.current-todo {
  display: flex; align-items: center; gap: 0.5rem; padding-top: 0.6rem; border-top: 1px solid rgba(255, 255, 255, 0.1); font-size: 0.85rem; width: 100%;
}
.todo-label { opacity: 0.7; white-space: nowrap; }
.todo-content { opacity: 0.9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
.slide-fade-enter-active { transition: all 0.3s ease; }
.slide-fade-leave-active { transition: all 0.3s ease; }
.slide-fade-enter-from { transform: translateY(-10px); opacity: 0; }
.slide-fade-leave-to { transform: translateY(-10px); opacity: 0; }
.countdown-clock.hidden {
  opacity: 0;
  pointer-events: none;
  transform: translateY(-10px);
}
.system-time { font-size: 0.9rem; font-weight: 500; opacity: 0.8; padding-left: clamp(0.6rem, 2vw, 1rem); border-left: 1px solid rgba(255, 255, 255, 0.2); flex-shrink: 0; white-space: nowrap; }
.online-indicator { display: flex; align-items: center; gap: 0.5rem; padding-right: clamp(0.6rem, 2vw, 1rem); border-right: 1px solid rgba(255, 255, 255, 0.2); flex-shrink: 0; min-width: 0; }
.online-dot { width: 8px; height: 8px; border-radius: 50%; background: #666; transition: background 0.3s ease; }
.online-dot.connected { background: #4caf50; box-shadow: 0 0 8px rgba(76, 175, 80, 0.6); }
.online-text { font-size: 0.9rem; font-weight: 500; opacity: 0.9; white-space: nowrap; }
.admin-online { margin-left: 0.35rem; display: inline-flex; align-items: center; flex-shrink: 0; white-space: nowrap; writing-mode: horizontal-tb; font-size: 0.6rem; line-height: 1; color: #4caf50; background: rgba(76, 175, 80, 0.1); padding: 0.18rem 0.35rem; border-radius: 999px; border: 1px solid rgba(76, 175, 80, 0.3); }
.hitokoto-container {
  width: min(600px, calc(100vw - 2rem)); max-width: 100%; padding: 0 0.5rem;
  color: white; font-size: 0.95rem; line-height: 1.6; text-align: center;
  word-break: break-word; transition: all 0.3s ease; opacity: 0.9;
}
.hitokoto-source {
  display: block; margin-top: 0.3em; font-size: 0.8em; opacity: 0.6;
}
@media (max-width: 768px) {
  .pomodoro-floating-ui {
    top: 16px; max-width: calc(100vw - 1rem); gap: 0.5rem;
  }
  .countdown-clock {
    max-width: calc(100vw - 1rem); padding: 0.75rem 0.9rem;
  }
  .clock-row {
    gap: 0.65rem;
  }
  .online-indicator {
    gap: 0.35rem;
  }
  .online-text,
  .system-time {
    font-size: 0.85rem;
  }
  .status-badge {
    padding: 0.25rem 0.65rem; font-size: 0.75rem;
  }
  .hitokoto-container {
    width: calc(100vw - 1rem); padding: 0 0.25rem; font-size: 0.85rem;
  }
}
.countdown-clock:hover { background: rgba(255, 255, 255, 0.15); transform: translateY(-2px); }
.countdown-clock.settings-open { background: rgba(255, 255, 255, 0.2); border-color: rgba(255, 255, 255, 0.4); }
.clock-display { font-size: clamp(0.8rem, 3vw, 1.5rem); font-weight: 600; }
.status-badge { padding: 0.3rem 0.8rem; border-radius: 15px; font-size: 0.8rem; font-weight: 500; background: rgba(255, 255, 255, 0.1); }
.status-badge.focus { color: #ff6b6b; }
.status-badge.countdown { color: #ff9f43; }
.status-badge.break { color: #4ecdc4; }
.status-badge.long-break { color: #45b7d1; }
@media (hover: none) and (pointer: coarse) and (orientation: landscape) and (max-width: 1024px) {
  .pomodoro-floating-ui {
    top: 16px;
    top: calc(16px + env(safe-area-inset-top));
    right: 20px;
    right: calc(20px + env(safe-area-inset-right));
    left: auto;
    transform: none;
    align-items: flex-end;
    gap: 0;
    max-width: calc(100vw - 1rem);
  }

  .countdown-clock {
    width: clamp(132px, 18vw, 152px);
    max-width: calc(100vw - 1rem);
    aspect-ratio: 1 / 1;
    padding: 0.72rem 0.72rem 0.65rem;
    gap: 0.5rem;
    align-items: stretch;
    justify-content: space-between;
    border-radius: 22px;
    background: rgba(24, 24, 24, 0.44);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 16px 36px rgba(0, 0, 0, 0.22);
    overflow: hidden;
  }

  .clock-update-dot {
    top: 10px;
    right: 10px;
    width: 6px;
    height: 6px;
  }

  .clock-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "online status"
      "time time"
      "system system";
    align-content: start;
    align-items: center;
    gap: 0.42rem;
    width: 100%;
    flex: 1;
  }

  .online-indicator {
    grid-area: online;
    justify-self: start;
    gap: 0.3rem;
    padding: 0.14rem 0.38rem;
    border-right: none;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.04);
    max-width: 100%;
  }

  .online-dot {
    width: 6px;
    height: 6px;
  }

  .online-text {
    font-size: 0.68rem;
    line-height: 1;
  }

  .admin-online {
    display: none;
  }

  .clock-display {
    grid-area: time;
    justify-self: center;
    align-self: center;
    font-size: clamp(1.6rem, 4.6vw, 1.95rem);
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.08em;
  }

  .status-badge {
    grid-area: status;
    justify-self: end;
    padding: 0.18rem 0.46rem;
    border-radius: 999px;
    font-size: 0.64rem;
    white-space: nowrap;
    background: rgba(255, 255, 255, 0.08);
  }

  .system-time {
    grid-area: system;
    justify-self: center;
    padding-left: 0;
    border-left: none;
    font-size: 0.7rem;
    letter-spacing: 0.04em;
    opacity: 0.7;
  }

  .current-todo {
    justify-content: center;
    align-items: center;
    gap: 0;
    margin-top: auto;
    padding-top: 0.42rem;
    font-size: 0.62rem;
    text-align: center;
  }

  .todo-label {
    display: none;
  }

  .todo-content {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.2;
    opacity: 0.82;
  }

  .hitokoto-container {
    display: none;
  }
}
.settings-overlay { position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.7); display: flex; justify-content: center; align-items: center; z-index: 1700; }
.settings-panel { background: rgba(255, 255, 255, 0.1); backdrop-filter: blur(30px); border-radius: 20px; border: 1px solid rgba(255, 255, 255, 0.2); width: 90%; max-width: 550px; height: 70vh; max-height: 90vh; overflow: hidden; display: flex; flex-direction: column; }

@media (max-width: 768px) {
  .settings-panel { width: 95%; max-width: none; height: 80vh; height: 80dvh; max-height: calc(100% - 2rem); border-radius: 15px; }
}
.settings-header { display: flex; justify-content: space-between; align-items: center; padding: 1.2rem 1.5rem; border-bottom: 1px solid rgba(255, 255, 255, 0.1); flex-shrink: 0; }
.settings-header h3 { color: white; margin: 0; font-size: 1.1rem; }
.close-btn { background: none; border: none; color: white; font-size: 1.5rem; cursor: pointer; padding: 0.2rem; border-radius: 50%; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; transition: background 0.3s ease; flex-shrink: 0; }
.close-btn:hover { background: rgba(255, 255, 255, 0.1); }
.settings-body { display: flex; flex: 1; overflow: hidden; }
.settings-nav { display: flex; flex-direction: column; padding: 1rem 0; border-right: 1px solid rgba(255, 255, 255, 0.1); min-width: 100px; overflow-y: auto; flex-shrink: 0; }
.nav-item { background: none; border: none; color: rgba(255, 255, 255, 0.6); padding: 0.8rem 1.2rem; text-align: left; cursor: pointer; transition: all 0.3s ease; font-size: 0.85rem; white-space: nowrap; display: flex; align-items: center; gap: 0.5rem; }
.nav-item:hover { color: white; background: rgba(255, 255, 255, 0.05); }
.nav-item.active { color: white; background: rgba(255, 255, 255, 0.1); border-left: 2px solid #ff6b6b; }
.nav-item { position: relative; }
.update-dot { display: inline-block; width: 6px; height: 6px; background: #ff4444; border-radius: 50%; margin-left: 4px; vertical-align: top; }
.nav-icon { flex-shrink: 0; opacity: 0.85; }
.nav-item:hover .nav-icon, .nav-item.active .nav-icon { opacity: 1; }

@media (max-width: 768px) and (orientation: portrait) {
  .settings-body { flex-direction: column; }
  .settings-nav { flex-direction: row; border-right: none; border-bottom: 1px solid rgba(255, 255, 255, 0.1); padding: 0.5rem; min-width: auto; overflow-x: auto; overflow-y: hidden; }
  .nav-item { padding: 0.6rem 1rem; font-size: 0.8rem; }
  .nav-item.active { border-left: none; border-bottom: 2px solid #ff6b6b; }
}
@media (max-height: 500px) {
  .settings-panel { width: 95%; max-width: none; height: 92%; max-height: none; border-radius: 10px; }
  .settings-header { padding: 0.6rem 1rem; }
  .settings-header h3 { font-size: 0.95rem; }
  .settings-nav { min-width: 80px; padding: 0.3rem 0; }
  .nav-item { padding: 0.4rem 0.8rem; font-size: 0.75rem; }
  .settings-content { padding: 0.6rem 1rem; }
}
.settings-content { flex: 1; overflow-y: auto; padding: 1rem 1.5rem; min-height: 0; }

.settings-content::-webkit-scrollbar {
  width: 6px;
}

.settings-content::-webkit-scrollbar-track {
  background: rgba(255, 255, 255, 0.05);
  border-radius: 3px;
}

.settings-content::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 3px;
}

.settings-content::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.3);
}

.timer-container { text-align: center; color: white; }
.mode-switcher { position: relative; display: flex; gap: 0; justify-content: center; margin-bottom: 1rem; max-width: 320px; margin-left: auto; margin-right: auto; background: rgba(0, 0, 0, 0.25); border-radius: 22px; padding: 3px; border: 1px solid rgba(255, 255, 255, 0.1); }
.mode-indicator { position: absolute; left: 3px; top: 3px; bottom: 3px; width: calc((100% - 18px) / 3); box-sizing: border-box; border-radius: 20px; background: rgba(255, 255, 255, 0.15); border: 1px solid rgba(255, 255, 255, 0.4); transition: transform 0.35s cubic-bezier(0.4, 0, 0.2, 1); z-index: 0; }
.mode-indicator.countdown { transform: translateX(calc(100% + 6px)); }
.mode-indicator.stopwatch { transform: translateX(calc(200% + 12px)); }
.mode-btn { position: relative; z-index: 1; flex: 1; padding: 0.4rem 0.7rem; border-radius: 20px; border: none; background: transparent; color: rgba(255, 255, 255, 0.5); font-size: 0.85rem; cursor: pointer; transition: color 0.3s ease; white-space: nowrap; min-width: 0; }
.mode-btn:hover { color: rgba(255, 255, 255, 0.85); }
.mode-btn.active { color: white; }

/* Timer main row: clock on left, status+controls on right */
.timer-main-row { display: flex; align-items: center; gap: 1.5rem; justify-content: center; margin-bottom: 1.2rem; }
.timer-clock-side { width: 120px; height: 120px; flex-shrink: 0; }
.timer-info-side { display: flex; flex-direction: column; align-items: center; gap: 0.8rem; min-width: 100px; }

/* Fixed-height status slot so appearing/disappearing badge doesn't shift buttons */
.status-slot { position: relative; height: 34px; display: flex; align-items: center; justify-content: center; }

.status-badge-lg { font-size: 0.85rem; font-weight: 600; padding: 0.3rem 1rem; border-radius: 20px; background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(8px); border: 1px solid rgba(255, 255, 255, 0.15); white-space: nowrap; }
.status-badge-lg.focus { color: #ff6b6b; border-color: rgba(255, 107, 107, 0.3); background: rgba(255, 107, 107, 0.1); }
.status-badge-lg.break { color: #4ecdc4; border-color: rgba(78, 205, 196, 0.3); background: rgba(78, 205, 196, 0.1); }
.status-badge-lg.long-break { color: #45b7d1; border-color: rgba(69, 183, 209, 0.3); background: rgba(69, 183, 209, 0.1); }
.status-badge-lg.stopwatch { color: #f9ca24; border-color: rgba(249, 202, 36, 0.3); background: rgba(249, 202, 36, 0.1); }
.status-badge-lg.countdown { color: #ff9f43; border-color: rgba(255, 159, 67, 0.3); background: rgba(255, 159, 67, 0.1); }

.time-circle { position: relative; width: 120px; height: 120px; }
.progress-ring { display: block; width: 100%; height: 100%; filter: drop-shadow(0 0 8px rgba(255, 255, 255, 0.08)); }
.progress-ring-fill { transition: opacity 0.3s ease, stroke-dashoffset 0.3s ease; }
.progress-ring-fill.focus { color: #ff6b6b; }
.progress-ring-fill.break { color: #4ecdc4; }
.progress-ring-fill.long-break { color: #45b7d1; }
.progress-ring-fill.stopwatch { color: #f9ca24; }
.progress-ring-fill.countdown { color: #ff9f43; }
.time-text { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); font-size: clamp(1.2rem, 3.5vw, 1.8rem); font-weight: 300; font-family: 'Courier New', monospace; white-space: nowrap; }

.timer-controls { display: flex; flex-direction: row; gap: 0.5rem; }
.control-btn { background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 12px; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center; color: white; cursor: pointer; transition: background 0.3s ease, border-color 0.3s ease, box-shadow 0.3s ease, transform 0.15s ease; backdrop-filter: blur(8px); }
.control-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.18); transform: translateY(-2px); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2); }
.control-btn:active:not(:disabled) { transform: translateY(0); }
.control-btn:disabled { opacity: 0.35; cursor: not-allowed; }
.start-btn { background: rgba(76, 175, 80, 0.25); border-color: rgba(76, 175, 80, 0.4); }
.start-btn:hover:not(:disabled) { background: rgba(76, 175, 80, 0.4); border-color: rgba(76, 175, 80, 0.6); box-shadow: 0 4px 14px rgba(76, 175, 80, 0.25); }
.pause-btn { background: rgba(255, 193, 7, 0.25); border-color: rgba(255, 193, 7, 0.4); }
.pause-btn:hover:not(:disabled) { background: rgba(255, 193, 7, 0.4); border-color: rgba(255, 193, 7, 0.6); box-shadow: 0 4px 14px rgba(255, 193, 7, 0.25); }
.reset-btn { background: rgba(244, 67, 54, 0.2); border-color: rgba(244, 67, 54, 0.35); }
.reset-btn:hover:not(:disabled) { background: rgba(244, 67, 54, 0.35); border-color: rgba(244, 67, 54, 0.55); box-shadow: 0 4px 14px rgba(244, 67, 54, 0.2); }
.btn-icon { font-size: 1.1rem; }

@media (max-width: 768px) {
  .timer-main-row { gap: 1rem; }
  .timer-clock-side, .time-circle { width: 100px; height: 100px; }
  .time-text { font-size: clamp(1rem, 4vw, 1.4rem); }
  .control-btn { width: 42px; height: 42px; }
  .btn-icon { font-size: 0.95rem; }
  .mode-switcher { max-width: 200px; }
}

@media (max-width: 480px) {
  .timer-main-row { gap: 0.8rem; margin-bottom: 0.8rem; }
  .timer-clock-side, .time-circle { width: 90px; height: 90px; }
  .status-slot { height: 28px; }
  .status-badge-lg { font-size: 0.75rem; padding: 0.2rem 0.7rem; }
  .control-btn { width: 38px; height: 38px; border-radius: 10px; }
  .btn-icon { font-size: 0.85rem; }
  .mode-switcher { max-width: 180px; margin-bottom: 0.6rem; }
  .mode-btn { padding: 0.35rem 0.8rem; font-size: 0.78rem; }
}

@media (max-height: 500px) and (orientation: landscape) {
  .timer-main-row { gap: 0.8rem; margin-bottom: 0.6rem; }
  .timer-clock-side, .time-circle { width: 80px; height: 80px; }
  .time-text { font-size: 0.95rem; }
  .timer-info-side { gap: 0.4rem; min-width: 80px; }
  .status-slot { height: 26px; }
  .status-badge-lg { font-size: 0.7rem; padding: 0.15rem 0.6rem; }
  .control-btn { width: 36px; height: 36px; border-radius: 9px; }
  .btn-icon { font-size: 0.8rem; }
  .mode-switcher { max-width: 180px; margin-bottom: 0.5rem; }
  .mode-btn { padding: 0.3rem 0.8rem; font-size: 0.75rem; }
  .timer-settings { margin-bottom: 0.4rem; }
  .setting-group { margin-bottom: 0.4rem; font-size: 0.72rem; }
  .setting-group input[type="number"] { width: 42px; padding: 0.15rem 0.3rem; }
  .pomodoro-count { font-size: 0.72rem; }
  .toggle-grid { gap: 0.2rem 0.6rem; margin-top: 0.3rem; }
  .toggle-item { font-size: 0.68rem; padding: 0.15rem 0; }
}

.timer-settings { position: relative; margin-bottom: 1rem; }
.notification-volume-row { display: flex; align-items: center; gap: 0.6rem; font-size: 0.8rem; padding: 0.4rem 0; color: rgba(255, 255, 255, 0.85); }
.notification-volume-row input[type="range"] { flex: 1; min-width: 0; accent-color: #ff6b6b; cursor: pointer; }
.volume-value { width: 40px; text-align: right; font-size: 0.78rem; color: rgba(255, 255, 255, 0.7); flex-shrink: 0; }
.toggle-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.4rem 1rem; margin-top: 0.5rem; }
.toggle-item { display: flex; justify-content: space-between; align-items: center; font-size: 0.75rem; padding: 0.3rem 0; }
.toggle-item label:first-child { opacity: 0.8; white-space: nowrap; }
.setting-group { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.8rem; font-size: 0.8rem; }
.setting-group label { opacity: 0.8; }
.setting-group input[type="number"] { background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px; padding: 0.2rem 0.4rem; color: white; width: 50px; text-align: center; }
.setting-group input[type="number"]::-webkit-inner-spin-button { opacity: 1; }
.setting-group input[type="number"]:focus { outline: none; border-color: rgba(255, 255, 255, 0.6); }
.setting-group input[type="number"]:disabled { opacity: 0.5; }
.toggle-switch { position: relative; display: inline-block; width: 44px; height: 24px; margin: 0; }
.toggle-switch input { opacity: 0; width: 0; height: 0; }
.toggle-slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background: rgba(255, 255, 255, 0.1); backdrop-filter: blur(10px); border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 24px; transition: all 0.3s ease; }
.toggle-slider:before { position: absolute; content: ""; height: 18px; width: 18px; left: 3px; bottom: 2.5px; background: rgba(255, 255, 255, 0.8); border-radius: 50%; transition: all 0.3s ease; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2); }
.toggle-switch input:checked + .toggle-slider { background: rgba(255, 107, 107, 0.3); border-color: rgba(255, 107, 107, 0.5); }
.toggle-switch input:checked + .toggle-slider:before { transform: translateX(20px); background: #ff6b6b; }
.toggle-switch:hover .toggle-slider { background: rgba(255, 255, 255, 0.15); border-color: rgba(255, 255, 255, 0.4); }
.toggle-switch input:checked:hover + .toggle-slider { background: rgba(255, 107, 107, 0.4); border-color: rgba(255, 107, 107, 0.6); }
.pomodoro-count { display: flex; justify-content: space-between; align-items: center; font-size: 0.8rem; opacity: 0.8; }
.count-display { display: flex; gap: 0.2rem; }
.pomodoro-dot { width: 6px; height: 6px; border-radius: 50%; background: rgba(255, 255, 255, 0.2); transition: background 0.3s ease; }
.pomodoro-dot.filled { background: #ff6b6b; }
.playlist-settings { margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid rgba(255, 255, 255, 0.1); }
.playlist-container { padding: 2rem 0; display: flex; flex-direction: column; align-items: center; }
.playlist-container .setting-group { margin-bottom: 1.5rem; width: 100%; display: flex; align-items: center; gap: 0.75rem; }
.playlist-container .setting-group:not(.setting-group-row) { max-width: 400px; }
.playlist-container .setting-group-row { max-width: 480px; }
.playlist-container .setting-group-row > * { min-width: 0; }
.playlist-container .setting-group-row > select { flex: 1; }
.playlist-container .setting-group-row > label:first-child, .playlist-container .setting-group-row > label:nth-child(3) { flex: 0 0 auto; min-width: 42px; }
.playlist-container .setting-group label { display: inline-block; margin-bottom: 0; font-size: 0.95rem; color: rgba(255, 255, 255, 0.9); min-width: 42px; flex-shrink: 0; }
.playlist-container .setting-group input { flex: 1; text-align: left; padding: 0.6rem 1rem; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 8px; color: white; font-size: 0.95rem; transition: all 0.3s ease; }

@media (max-width: 768px) {
  .playlist-container { padding: 1rem 0; }
  .playlist-container .setting-group { flex-direction: column; align-items: stretch; gap: 0.5rem; }
  .playlist-container .setting-group label { min-width: auto; }
}
.playlist-container .setting-group input:focus { outline: none; border-color: rgba(41, 128, 185, 0.6); background: rgba(255, 255, 255, 0.12); }
.playlist-container .setting-group input::placeholder { color: rgba(255, 255, 255, 0.4); }
.playlist-settings .setting-group input { width: 140px; text-align: left; padding: 0.3rem 0.5rem; }
.platform-select { background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 4px; padding: 0.6rem 1rem; color: white; flex: 1; cursor: pointer; text-overflow: ellipsis; min-width: 0; }
.playlist-container .platform-select { background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 8px; }
.playlist-container .platform-select:focus { outline: none; border-color: rgba(41, 128, 185, 0.6); background: rgba(255, 255, 255, 0.12); }
.platform-select option { background: #333; color: white; }
.playlist-actions { display: flex; gap: 0.5rem; margin-top: 1.5rem; justify-content: center; flex-wrap: wrap; }
.playlist-container .action-btn { padding: 0.5rem 0.8rem; border-radius: 8px; font-size: 0.85rem; white-space: nowrap; }

@media (max-width: 768px) {
  .playlist-actions { gap: 0.5rem; }
  .playlist-container .action-btn { flex: 1; min-width: 0; padding: 0.6rem 0.5rem; font-size: 0.75rem; }
}
.playlist-container .help-link { margin-top: 1.5rem; font-size: 0.85rem; padding: 0.6rem 1rem; background: rgba(255, 255, 255, 0.05); border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.1); transition: all 0.3s ease; }
.playlist-container .help-link:hover { background: rgba(255, 255, 255, 0.1); border-color: rgba(255, 255, 255, 0.2); }
.action-btn { padding: 0.4rem 0.8rem; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.3); background: rgba(255, 255, 255, 0.1); color: white; font-size: 0.75rem; cursor: pointer; transition: all 0.3s ease; }
.action-btn:hover { background: rgba(255, 255, 255, 0.2); }
.apply-btn { background: rgba(76, 175, 80, 0.3); border-color: rgba(76, 175, 80, 0.5); }
.reset-playlist-btn { background: rgba(255, 152, 0, 0.3); border-color: rgba(255, 152, 0, 0.5); }
.song-send-btn { background: rgba(65, 128, 209, 0.3); border-color: rgba(65, 128, 209, 0.5); }
.song-send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.custom-empty { font-size: 0.8rem; color: rgba(255, 255, 255, 0.4); text-align: left; padding: 0.2rem 0; }
.recommend-item.item-active { border-color: rgba(41, 128, 185, 0.7); background: rgba(41, 128, 185, 0.12); }
.remove-btn { flex-shrink: 0; background: none; border: none; color: rgba(255, 255, 255, 0.4); font-size: 0.75rem; cursor: pointer; padding: 0.2rem 0.4rem; border-radius: 4px; transition: all 0.2s ease; }
.remove-btn:hover { color: rgba(255, 120, 120, 0.9); background: rgba(255, 80, 80, 0.12); }
.remove-btn.confirming { color: rgba(255, 140, 140, 0.95); background: rgba(255, 80, 80, 0.2); }
.rematch-btn { flex-shrink: 0; background: none; border: none; color: rgba(57, 197, 187, 0.75); font-size: 0.75rem; cursor: pointer; padding: 0.2rem 0.4rem; border-radius: 4px; transition: all 0.2s ease; }
.rematch-btn:hover { color: rgba(57, 197, 187, 1); background: rgba(57, 197, 187, 0.12); }
.import-progress { font-size: 0.8rem; color: rgba(57, 197, 187, 0.9); margin: -0.4rem 0 0.8rem; text-align: left; font-variant-numeric: tabular-nums; }
.recommend-id-text { font-size: 0.75rem; color: rgba(255, 255, 255, 0.5); font-variant-numeric: tabular-nums; }
/* 我的歌单：单列行，窄面板下 ID 与删除不再换行 */
.recommend-list.custom-list { display: flex; flex-direction: column; gap: 0.6rem; }
.recommend-list.custom-list .custom-item { flex-direction: row; align-items: center; gap: 0.75rem; padding: 0.65rem 0.9rem; }
.custom-main { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 0.15rem; padding: 0; background: none; border: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 4px; }
.custom-main:hover { opacity: 0.82; }
.custom-main:focus-visible { outline: 2px solid rgba(57, 197, 187, 0.8); outline-offset: 2px; }
.custom-title-row { display: flex; align-items: center; gap: 0.5rem; width: 100%; min-width: 0; }
.custom-title-row .recommend-name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.custom-platform { flex-shrink: 0; font-size: 0.75rem; line-height: 1.5; color: rgba(255, 255, 255, 0.62); padding: 0 0.5rem; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 999px; }
.playlist-id-input { min-width: 0; }
.help-btn { text-decoration: none; display: inline-flex; align-items: center; justify-content: center; }
.playlist-recommend { margin-top: 2rem; padding-top: 2rem; border-top: 1px solid rgba(255, 255, 255, 0.1); width: 100%; max-width: 400px; }
.recommend-title { font-size: 0.9rem; color: rgba(255, 255, 255, 0.7); margin-bottom: 1rem; text-align: left; }
.recommend-list { display: flex; flex-direction: column; gap: 0.8rem; }
.recommend-item { background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 0.8rem 1rem; color: white; transition: all 0.3s ease; display: flex; flex-direction: column; gap: 0.5rem; text-align: left; }
.recommend-header { cursor: pointer; display: flex; flex-direction: column; gap: 0.3rem; }
.recommend-header:hover { opacity: 0.8; }
.recommend-name { font-size: 0.9rem; font-weight: 500; }
.recommend-desc { font-size: 0.75rem; color: rgba(255, 255, 255, 0.6); }
.recommend-meta { display: flex; flex-wrap: wrap; gap: 0.8rem; font-size: 0.7rem; color: rgba(255, 255, 255, 0.5); padding-top: 0.3rem; border-top: 1px solid rgba(255, 255, 255, 0.05); align-items: center; }
.recommend-tags { display: flex; gap: 0.4rem; flex-wrap: wrap; }
.tag-badge { padding: 0.2rem 0.5rem; background: rgba(57, 197, 187, 0.2); border: 1px solid rgba(57, 197, 187, 0.3); border-radius: 10px; font-size: 0.65rem; color: rgba(255, 255, 255, 0.8); }
.tag-badge.tag-study { background: rgba(76, 175, 80, 0.2); border-color: rgba(76, 175, 80, 0.4); color: rgba(144, 238, 144, 0.9); }
.tag-badge.tag-not-study { background: rgba(244, 67, 54, 0.2); border-color: rgba(244, 67, 54, 0.4); color: rgba(255, 99, 71, 0.9); }
.recommend-platform { opacity: 0.7; }
.recommend-id { cursor: pointer; padding: 0.2rem 0.5rem; background: rgba(255, 255, 255, 0.05); border-radius: 4px; transition: all 0.2s ease; display: flex; align-items: center; gap: 0.3rem; text-decoration: none; color: inherit; }
.recommend-id:hover { background: rgba(255, 255, 255, 0.15); color: rgba(255, 255, 255, 0.9); }
.recommend-id svg { flex-shrink: 0; }

@media (max-width: 768px) {
  .playlist-recommend { max-width: none; padding: 1rem; margin-top: 1.5rem; }
}


.stats-container, .sync-container { color: white; padding: 1rem 0; }
.login-section { text-align: center; padding: 1rem; margin-bottom: 1rem; background: rgba(255, 255, 255, 0.05); border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.1); }
.login-hint { font-size: 0.85rem; color: rgba(255, 255, 255, 0.7); margin: 0 0 0.8rem 0; }
.login-btn { background: rgba(57, 197, 187, 0.3); border-color: rgba(57, 197, 187, 0.5); width: auto; padding: 0.5rem 1.5rem; }
.login-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.sync-btn { background: rgba(57, 197, 187, 0.3); border-color: rgba(57, 197, 187, 0.5); color: white !important; }
.sync-btn:hover { background: rgba(57, 197, 187, 0.5); }
.sync-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.logout-btn { background: rgba(244, 67, 54, 0.3); border-color: rgba(244, 67, 54, 0.5); color: white !important; }
.logout-btn:hover { background: rgba(244, 67, 54, 0.5); }
.stat-item { display: flex; justify-content: space-between; align-items: center; padding: 1rem; margin-bottom: 0.8rem; background: rgba(255, 255, 255, 0.05); border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.1); }
.stat-label { font-size: 0.9rem; opacity: 0.8; }
.stat-value { font-size: 1.1rem; font-weight: 600; color: #ff6b6b; }

.calendar-data-container { padding: 1rem 0; color: white; }
.main-stats-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.8rem; margin-bottom: 1.5rem; }
.main-stats-grid .stat-item { margin-bottom: 0; padding: 0.8rem; flex-direction: column; align-items: flex-start; gap: 0.5rem; }
.sync-stats-grid { margin-bottom: 1rem; }

.sync-features { padding: 1rem; background: rgba(255, 255, 255, 0.05); border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.1); }
.features-title { font-size: 0.85rem; color: rgba(255, 255, 255, 0.7); margin: 0 0 0.8rem 0; }
.features-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.6rem; }
.feature-item { font-size: 0.85rem; color: rgba(255, 255, 255, 0.9); display: flex; align-items: center; gap: 0.4rem; }
.check-icon { color: #4ecdc4; font-weight: bold; }

.chat-tab-wrapper { display: flex; flex-direction: column; min-height: 420px; height: 100%; }
.chat-tab-wrapper :deep(.chat-container) { min-height: 0; }
.chat-tab-wrapper :deep(.chat-messages-wrapper) { max-height: none; flex: 1; min-height: 0; }
.chat-popout-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
  padding: 2.5rem 1.5rem;
  min-height: 320px;
  text-align: center;
  background: rgba(255, 255, 255, 0.04);
  border: 1px dashed rgba(255, 255, 255, 0.18);
  border-radius: 14px;
  color: rgba(255, 255, 255, 0.75);
}
.chat-popout-placeholder-icon { color: rgba(57, 197, 187, 0.85); }
.chat-popout-placeholder-title { font-size: 0.95rem; font-weight: 600; color: rgba(255, 255, 255, 0.92); }
.chat-popout-placeholder-desc { font-size: 0.8rem; color: rgba(255, 255, 255, 0.55); max-width: 260px; }
.chat-popout-restore-btn {
  margin-top: 0.5rem;
  padding: 0.5rem 1.1rem;
  background: rgba(57, 197, 187, 0.3);
  border-color: rgba(57, 197, 187, 0.5);
}

.reset-stats-btn { margin-top: 1rem; width: 100%; background: rgba(244, 67, 54, 0.3); border-color: rgba(244, 67, 54, 0.5); }

@media (max-width: 768px) {
  .stat-item { padding: 0.8rem; }
  .stat-label { font-size: 0.85rem; }
  .stat-value { font-size: 1rem; }
  .chat-tab-wrapper { min-height: 360px; }
  .chat-popout-placeholder { min-height: 260px; padding: 2rem 1rem; }
}
.fade-enter-active, .fade-leave-active { transition: opacity 0.3s ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

.tab-fade-enter-active { transition: all 0.3s ease; }
.tab-fade-leave-active { transition: all 0.2s ease; }
.tab-fade-enter-from { opacity: 0; transform: translateX(10px); }
.tab-fade-leave-to { opacity: 0; transform: translateX(-10px); }

/* Mode switch transitions */
.status-fade-enter-active { transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1); }
.status-fade-leave-active { transition: all 0.25s ease; position: absolute; }
.status-fade-enter-from { opacity: 0; transform: scale(0.8); }
.status-fade-leave-to { opacity: 0; transform: scale(0.9); }

.time-pop-enter-active { transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1); }
.time-pop-leave-active { transition: all 0.2s ease; position: absolute; }
.time-pop-enter-from { opacity: 0; transform: translate(-50%, -50%) scale(0.85); }
.time-pop-leave-to { opacity: 0; transform: translate(-50%, -50%) scale(1.1); }

.settings-slide-enter-active { transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1); }
.settings-slide-leave-active { transition: all 0.2s ease; position: absolute; width: 100%; }
.settings-slide-enter-from { opacity: 0; transform: scale(0.97); }
.settings-slide-leave-to { opacity: 0; transform: scale(1.02); }

.todos-container { color: white; padding: 1rem 0; }
.todo-popout-toggle { display: inline-flex; align-items: center; justify-content: center; padding: 0.6rem 0.7rem; }
.todo-input-group { display: flex; gap: 0.8rem; margin-bottom: 1.5rem; }
.todo-tip { margin: -1rem 0 1rem; font-size: 0.75rem; color: rgba(255, 193, 7, 0.9); }
.todo-display-control { display: flex; align-items: center; gap: 0.8rem; margin-bottom: 1.5rem; padding: 0.8rem 1rem; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; }
.control-label { font-size: 0.9rem; color: rgba(255, 255, 255, 0.9); }
.todo-input { flex: 1; padding: 0.6rem 1rem; background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 8px; color: white; font-size: 0.9rem; transition: all 0.3s ease; }

@media (max-width: 768px) {
  .todo-input-group { flex-direction: column; gap: 0.6rem; }
  .add-todo-btn { width: 100%; }
  .todo-popout-toggle { width: 100%; }
  .todo-display-control { flex-direction: column; align-items: flex-start; gap: 0.6rem; }
}
.todo-input:focus { outline: none; border-color: rgba(41, 128, 185, 0.6); background: rgba(255, 255, 255, 0.12); box-shadow: 0 0 0 3px rgba(41, 128, 185, 0.1); }
.todo-input::placeholder { color: rgba(255, 255, 255, 0.4); }
.add-todo-btn { background: rgba(76, 175, 80, 0.3); border-color: rgba(76, 175, 80, 0.5); padding: 0.6rem 1.2rem; white-space: nowrap; }
.add-todo-btn:hover { background: rgba(76, 175, 80, 0.5); transform: translateY(-1px); }
.todo-list { display: flex; flex-direction: column; gap: 0.6rem; }
.todo-item { display: flex; align-items: center; gap: 0.8rem; padding: 0.8rem 1rem; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; transition: all 0.3s ease; }
.todo-item:hover { background: rgba(255, 255, 255, 0.08); transform: translateX(4px); }
.todo-item.completed { opacity: 0.6; }
.todo-item.completed .todo-text { text-decoration: line-through; color: rgba(255, 255, 255, 0.5); }
.todo-item.pinned { background: rgba(255, 193, 7, 0.1); border-color: rgba(255, 193, 7, 0.3); }
.todo-checkbox { width: 18px; height: 18px; cursor: pointer; accent-color: #4ecdc4; border-radius: 4px; }
.todo-text { flex: 1; font-size: 0.9rem; transition: all 0.3s ease; }
.pin-todo-btn { background: rgba(255, 193, 7, 0.2); border: 1px solid rgba(255, 193, 7, 0.3); color: rgba(255, 193, 7, 0.7); width: 28px; height: 28px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.3s ease; }
.pin-todo-btn:hover { background: rgba(255, 193, 7, 0.3); color: rgba(255, 193, 7, 1); transform: scale(1.1); }
.pin-todo-btn.active { background: rgba(255, 193, 7, 0.4); color: #ffc107; border-color: rgba(255, 193, 7, 0.6); }
.delete-todo-btn { background: rgba(244, 67, 54, 0.3); border: 1px solid rgba(244, 67, 54, 0.5); color: white; width: 28px; height: 28px; border-radius: 50%; cursor: pointer; font-size: 1.2rem; display: flex; align-items: center; justify-content: center; transition: all 0.3s ease; line-height: 1; }
.delete-todo-btn:hover { background: rgba(244, 67, 54, 0.5); transform: scale(1.1); }
.empty-todos { text-align: center; padding: 2rem; opacity: 0.5; font-size: 0.9rem; }
.todo-list-enter-active { transition: all 0.3s ease; }
.todo-list-leave-active { transition: all 0.3s ease; position: absolute; }
.todo-list-enter-from { opacity: 0; transform: translateY(-10px); }
.todo-list-leave-to { opacity: 0; transform: translateX(20px); }
.todo-list-move { transition: transform 0.3s ease; }

.about-container { color: white; padding: 2rem 0; text-align: center; }
.about-content { margin-bottom: 2rem; text-align: left; max-width: 500px; margin: 0 auto 2rem; }
.about-content p { margin-bottom: 1rem; font-size: 0.9rem; line-height: 1.5; opacity: 0.9; }
.about-content .qq-num { color: #4ecdc4; font-weight: 600; cursor: pointer; border-bottom: 1px solid rgba(78, 205, 196, 0.6); }
.about-content .qq-num:hover { color: #6fe0d8; }
.runtime-display { margin-bottom: 2rem; padding: 1.5rem; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; }
.runtime-label { font-size: 0.9rem; opacity: 0.8; margin-bottom: 0.8rem; }
.runtime-time { display: flex; justify-content: center; align-items: baseline; gap: 0.3rem; font-family: 'Courier New', monospace; }
.runtime-value { font-size: 1.5rem; font-weight: 600; color: #4ecdc4; }
.runtime-unit { font-size: 0.9rem; opacity: 0.7; }
.about-links { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.8rem; }
.about-link { display: flex; align-items: center; gap: 0.8rem; padding: 0.9rem 0.6rem; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; color: white; text-decoration: none; transition: all 0.3s ease; justify-content: center; }
.about-link:hover { background: rgba(255, 255, 255, 0.15); transform: translateY(-2px); }
.about-link .icon { width: 24px; height: 24px; flex-shrink: 0; }
.about-link-icon-img { width: 24px; height: 24px; flex-shrink: 0; object-fit: contain; }
.about-link span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

@media (max-width: 768px) {
  .about-container { padding: 1rem 0; }
  .about-content { padding: 0 0.5rem; }
  .runtime-display { padding: 1rem; }
  .runtime-time { flex-wrap: wrap; gap: 0.5rem; }
  .runtime-value { font-size: 1.2rem; }
  .about-link { padding: 0.7rem 0.4rem; gap: 0.5rem; }
  .about-link span { font-size: 0.8rem; }
}



.user-info { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem; }
.user-profile-row { display: flex; align-items: center; gap: 0.6rem; min-width: 0; }
.user-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0; border: 1px solid rgba(255, 255, 255, 0.18); }
.user-profile-text { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
.user-display-name { font-size: 0.9rem; font-weight: 600; color: rgba(255, 255, 255, 0.92); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.user-edit-link { font-size: 0.72rem; color: rgba(57, 197, 187, 0.9); text-decoration: none; width: fit-content; padding: 0.15rem 0.6rem; border-radius: 6px; border: 1px solid rgba(57, 197, 187, 0.4); background: rgba(57, 197, 187, 0.12); transition: all 0.2s ease; }
.user-edit-link:hover { color: #fff; background: rgba(57, 197, 187, 0.3); border-color: rgba(57, 197, 187, 0.6); }
.user-profile-hint { font-size: 0.7rem; color: rgba(255, 255, 255, 0.4); margin: 0 0 0.8rem 0; }
.sync-status { display: flex; align-items: center; gap: 0.4rem; padding: 0.3rem 0.6rem; border-radius: 12px; background: rgba(0, 0, 0, 0.2); font-size: 0.8rem; }
.status-dot { width: 8px; height: 8px; border-radius: 50%; background: #ccc; }
.status-dot.idle { background: #95a5a6; }
.status-dot.syncing { background: #f39c12; animation: blink 1s infinite alternate; }
.status-dot.done { background: #2ecc71; }
.status-dot.error { background: #e74c3c; }
.sync-status-text { opacity: 0.8; }
.sync-actions { display: flex; gap: 0.5rem; justify-content: center; }
.logout-btn { background: rgba(231, 76, 60, 0.3); border-color: rgba(231, 76, 60, 0.5); }
@keyframes blink { from { opacity: 0.5; } to { opacity: 1; } }

.sync-toast {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  text-align: center;
  padding: 0.85rem 1.2rem;
  min-width: 260px;
  max-width: calc(100vw - 2rem);
  box-sizing: border-box;
  color: white;
  font-family: inherit;
  background: rgba(20, 24, 30, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 10px;
  -webkit-backdrop-filter: blur(20px);
  backdrop-filter: blur(20px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  pointer-events: none;
  transform: translate(-50%, -50%);
  animation: sync-toast-pop 0.35s cubic-bezier(0.22, 1.3, 0.36, 1);
}
.sync-toast-icon {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: white;
  background: linear-gradient(135deg, #4ecdc4, #2ecc71);
  box-shadow: 0 4px 12px rgba(46, 204, 113, 0.35);
}
.sync-toast-icon.warning {
  background: linear-gradient(135deg, #ffb74d, #ff7043);
  box-shadow: 0 4px 12px rgba(255, 112, 67, 0.35);
}
.sync-toast-warning {
  pointer-events: auto;
  border-color: rgba(255, 183, 77, 0.32);
}
.sync-toast-actions {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
  margin-left: 0.4rem;
}
.sync-toast-btn {
  font-family: inherit;
  font-size: 0.78rem;
  padding: 0.35rem 0.7rem;
  border-radius: 8px;
  cursor: pointer;
  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.18);
  transition: all 0.2s ease;
  white-space: nowrap;
}
.sync-toast-btn:hover {
  background: rgba(255, 255, 255, 0.15);
  color: white;
}
.sync-toast-btn.primary {
  background: rgba(57, 197, 187, 0.32);
  border-color: rgba(57, 197, 187, 0.5);
  color: white;
}
.sync-toast-btn.primary:hover {
  background: rgba(57, 197, 187, 0.5);
}
.sync-toast-body {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}
.sync-toast-title {
  font-size: 0.92rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.35;
}
.sync-toast-subtitle {
  font-size: 0.8rem;
  line-height: 1.4;
  color: rgba(255, 255, 255, 0.72);
}
@keyframes sync-toast-pop {
  0% { opacity: 0; transform: translate(-50%, calc(-50% + 8px)) scale(0.96); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}
@media (max-width: 480px) {
  .sync-toast {
    min-width: 0;
    padding: 0.75rem 1rem;
    gap: 0.6rem;
  }
  .sync-toast-icon { width: 24px; height: 24px; }
  .sync-toast-title { font-size: 0.88rem; }
  .sync-toast-subtitle { font-size: 0.76rem; }
}
</style>