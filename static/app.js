// PicoClaw UI - Frontend Application

(function() {
  'use strict';

  // State
  let currentView = 'chat';
  let currentSession = 'web:default';
  let isLoading = false;
  let chatHistory = []; // local copy for display

  // DOM refs
  const chatMessages = document.getElementById('chat-messages');
  const chatInput = document.getElementById('chat-input');
  const sendBtn = document.getElementById('send-btn');
  const sessionLabel = document.getElementById('current-session-label');
  const newSessionBtn = document.getElementById('new-session-btn');
  const gatewayStatus = document.getElementById('gateway-status');

  // Navigation
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      switchView(view);
    });
  });

  function switchView(view) {
    currentView = view;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelector(`.nav-btn[data-view="${view}"]`).classList.add('active');
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(`view-${view}`).classList.add('active');

    if (view === 'dashboard') loadDashboard();
    if (view === 'sessions') loadSessions();
    if (view === 'config') loadConfig();
  }

  // Chat
  chatInput.addEventListener('input', () => {
    sendBtn.disabled = !chatInput.value.trim() || isLoading;
    autoResize(chatInput);
  });

  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sendBtn.disabled) sendMessage();
    }
  });

  sendBtn.addEventListener('click', sendMessage);

  newSessionBtn.addEventListener('click', () => {
    const name = prompt('Session name (e.g., web:research):');
    if (name && name.trim()) {
      setSession(name.trim());
      chatHistory = [];
      renderChat();
    }
  });

  function autoResize(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }

  function setSession(key) {
    currentSession = key;
    sessionLabel.textContent = key;
    // Update sidebar
    updateSessionSidebar();
  }

  function updateSessionSidebar() {
    const container = document.getElementById('session-list');
    const existing = container.querySelectorAll('.session-btn');
    let found = false;
    existing.forEach(btn => {
      btn.classList.remove('active-session');
      if (btn.dataset.session === currentSession) {
        btn.classList.add('active-session');
        found = true;
      }
    });
    if (!found) {
      const btn = document.createElement('button');
      btn.className = 'session-btn active-session';
      btn.dataset.session = currentSession;
      btn.innerHTML = `<span class="session-dot"></span>${escapeHtml(currentSession)}`;
      btn.addEventListener('click', () => {
        setSession(currentSession);
        loadSessionHistory(currentSession);
      });
      container.appendChild(btn);
    }
  }

  async function sendMessage() {
    const message = chatInput.value.trim();
    if (!message || isLoading) return;

    isLoading = true;
    sendBtn.disabled = true;
    chatInput.value = '';
    chatInput.style.height = 'auto';

    // Remove welcome message
    const welcome = chatMessages.querySelector('.welcome-message');
    if (welcome) welcome.remove();

    // Add user message
    chatHistory.push({ role: 'user', content: message });
    appendMessage('user', message);

    // Add typing indicator
    const typingEl = appendTyping();

    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, session_key: currentSession }),
      });

      const data = await resp.json();

      // Remove typing
      typingEl.remove();

      if (data.error) {
        appendMessage('assistant', `⚠️ Error: ${data.error}`);
      } else {
        chatHistory.push({ role: 'assistant', content: data.response });
        appendMessage('assistant', data.response);
      }
    } catch (err) {
      typingEl.remove();
      appendMessage('assistant', `⚠️ Network error: ${err.message}`);
    }

    isLoading = false;
    sendBtn.disabled = !chatInput.value.trim();
    scrollToBottom();
  }

  function appendMessage(role, content) {
    const div = document.createElement('div');
    div.className = `message ${role}`;

    const avatar = role === 'user' ? '👤' : '🦞';
    div.innerHTML = `
      <div class="message-avatar">${avatar}</div>
      <div class="message-content">${formatContent(content)}</div>
    `;
    chatMessages.appendChild(div);
    scrollToBottom();
  }

  function appendTyping() {
    const div = document.createElement('div');
    div.className = 'message assistant';
    div.innerHTML = `
      <div class="message-avatar">🦞</div>
      <div class="message-content">
        <div class="typing-indicator">
          <span></span><span></span><span></span>
        </div>
      </div>
    `;
    chatMessages.appendChild(div);
    scrollToBottom();
    return div;
  }

  function formatContent(text) {
    if (!text) return '';
    // Basic markdown-ish formatting
    let html = escapeHtml(text);
    // Code blocks
    html = html.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');
    // Inline code
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    // Bold
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return html;
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      chatMessages.scrollTop = chatMessages.scrollHeight;
    });
  }

  function renderChat() {
    chatMessages.innerHTML = '';
    if (chatHistory.length === 0) {
      chatMessages.innerHTML = `
        <div class="welcome-message">
          <div class="welcome-emoji">🦞</div>
          <h3>Welcome to PicoClaw</h3>
          <p>Ultra-lightweight AI assistant. Type a message to get started.</p>
        </div>
      `;
      return;
    }
    chatHistory.forEach(msg => appendMessage(msg.role, msg.content));
  }

  // Dashboard
  async function loadDashboard() {
    const container = document.getElementById('dashboard-content');
    container.innerHTML = '<div class="card loading-card">Loading...</div>';

    try {
      const resp = await fetch('/api/status');
      const data = await resp.json();
      renderDashboard(data, container);
    } catch (err) {
      container.innerHTML = `<div class="card"><div class="card-body">Error loading status: ${escapeHtml(err.message)}</div></div>`;
    }
  }

  function renderDashboard(data, container) {
    let html = '';

    // Gateway Status
    const gwStatus = data.gateway_up;
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">🌐 Gateway</span>
          <span class="card-badge ${gwStatus ? 'badge-green' : 'badge-red'}">${gwStatus ? 'Online' : 'Offline'}</span>
        </div>
        <div class="card-body">
          <div class="stat-row"><span class="stat-label">Port</span><span class="stat-value">${data.config?.gateway?.port || 18790}</span></div>
          <div class="stat-row"><span class="stat-label">Host</span><span class="stat-value">${data.config?.gateway?.host || '0.0.0.0'}</span></div>
        </div>
      </div>
    `;

    // Model Info
    const model = data.config?.agents?.defaults?.model || 'unknown';
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">🤖 Model</span>
          <span class="card-badge badge-blue">${escapeHtml(model)}</span>
        </div>
        <div class="card-body">
          <div class="stat-row"><span class="stat-label">Max Tokens</span><span class="stat-value">${data.config?.agents?.defaults?.max_tokens || '-'}</span></div>
          <div class="stat-row"><span class="stat-label">Temperature</span><span class="stat-value">${data.config?.agents?.defaults?.temperature || '-'}</span></div>
          <div class="stat-row"><span class="stat-label">Max Tool Iters</span><span class="stat-value">${data.config?.agents?.defaults?.max_tool_iterations || '-'}</span></div>
        </div>
      </div>
    `;

    // Skills
    const skills = data.skills || [];
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">🧩 Skills</span>
          <span class="card-badge badge-orange">${skills.length}</span>
        </div>
        <div class="card-body">
          ${skills.length ? skills.map(s => `<span class="skill-tag">${escapeHtml(s)}</span>`).join('') : '<span style="color: var(--text-muted)">No skills installed</span>'}
        </div>
      </div>
    `;

    // Channels
    const channels = data.config?.channels || {};
    const enabledChannels = Object.entries(channels).filter(([, v]) => v.enabled);
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">📡 Channels</span>
          <span class="card-badge badge-purple">${enabledChannels.length} active</span>
        </div>
        <div class="card-body">
          ${Object.entries(channels).map(([name, cfg]) => `
            <div class="stat-row">
              <span class="stat-label">${escapeHtml(name)}</span>
              <span class="stat-value" style="color: ${cfg.enabled ? 'var(--green)' : 'var(--text-muted)'}">${cfg.enabled ? '✓ enabled' : '✗ disabled'}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    // Sessions
    const sessions = data.sessions || [];
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">💬 Sessions</span>
          <span class="card-badge badge-blue">${sessions.length}</span>
        </div>
        <div class="card-body">
          ${sessions.map(s => `
            <div class="stat-row">
              <span class="stat-label" style="font-family: var(--font-mono); font-size: 12px">${escapeHtml(s.key || '(unnamed)')}</span>
              <span class="stat-value">${s.message_count} msgs</span>
            </div>
          `).join('') || '<span style="color: var(--text-muted)">No sessions</span>'}
        </div>
      </div>
    `;

    // Memory
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">🧠 Memory</span>
        </div>
        <div class="card-body">
          <div class="markdown-content">${escapeHtml(data.memory || '(empty)')}</div>
        </div>
      </div>
    `;

    // Providers
    const providers = data.config?.providers || {};
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">🔑 Providers</span>
        </div>
        <div class="card-body">
          ${Object.entries(providers).map(([name, cfg]) => {
            const hasKey = cfg.api_key && cfg.api_key.length > 7;
            return `
              <div class="stat-row">
                <span class="stat-label">${escapeHtml(name)}</span>
                <span class="stat-value" style="color: ${hasKey ? 'var(--green)' : 'var(--text-muted)'}">${hasKey ? '✓ configured' : '✗ not set'}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // Identity
    html += `
      <div class="card">
        <div class="card-header">
          <span class="card-title">🦞 Identity</span>
        </div>
        <div class="card-body">
          <div class="markdown-content">${escapeHtml(data.identity || '(not set)')}</div>
        </div>
      </div>
    `;

    container.innerHTML = html;
  }

  // Sessions View
  async function loadSessions() {
    const container = document.getElementById('sessions-content');
    container.innerHTML = '<div class="card loading-card">Loading...</div>';

    try {
      const resp = await fetch('/api/sessions');
      const sessions = await resp.json();
      renderSessions(sessions, container);
    } catch (err) {
      container.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderSessions(sessions, container) {
    if (!sessions || sessions.length === 0) {
      container.innerHTML = '<div class="card" style="text-align: center; color: var(--text-muted); padding: 40px">No sessions found</div>';
      return;
    }

    container.innerHTML = sessions.map(s => `
      <div class="session-card" data-key="${escapeHtml(s.key)}">
        <div class="session-card-info">
          <div class="session-card-key">${escapeHtml(s.key || '(unnamed)')}</div>
          <div class="session-card-meta">
            ${s.created ? `Created: ${formatDate(s.created)}` : ''}
            ${s.updated ? ` · Updated: ${formatDate(s.updated)}` : ''}
          </div>
        </div>
        <div class="session-card-count">${s.message_count}</div>
      </div>
    `).join('');

    // Click to view session detail
    container.querySelectorAll('.session-card').forEach(card => {
      card.addEventListener('click', () => loadSessionDetail(card.dataset.key));
    });
  }

  async function loadSessionDetail(key) {
    try {
      const resp = await fetch(`/api/sessions/${encodeURIComponent(key)}`);
      const session = await resp.json();
      if (session.error) {
        console.error(session.error);
        return;
      }
      showSessionDetail(session);
    } catch (err) {
      console.error(`Error loading session: ${err.message}`);
    }
  }

  function showSessionDetail(session) {
    const container = document.getElementById('sessions-content');
    let html = `
      <div style="margin-bottom: 16px">
        <button class="btn-small" id="back-to-sessions">← Back</button>
        <span style="margin-left: 12px; font-family: var(--font-mono); font-size: 14px; color: var(--accent)">${escapeHtml(session.key || '(unnamed)')}</span>
        <span style="margin-left: 8px; font-size: 12px; color: var(--text-muted)">${(session.messages || []).length} messages</span>
      </div>
      <div class="session-detail-messages">
    `;

    (session.messages || []).forEach(msg => {
      html += `
        <div class="session-msg role-${msg.role}">
          <div class="msg-role">${msg.role}</div>
          <div class="msg-text">${escapeHtml(msg.content)}</div>
        </div>
      `;
    });

    html += '</div>';
    container.innerHTML = html;

    document.getElementById('back-to-sessions').addEventListener('click', loadSessions);
  }

  // Config View
  async function loadConfig() {
    const container = document.getElementById('config-content');
    container.innerHTML = '<div class="card loading-card">Loading...</div>';

    try {
      const resp = await fetch('/api/config');
      const config = await resp.json();
      renderConfig(config, container);
    } catch (err) {
      container.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderConfig(config, container) {
    container.innerHTML = `
      <div class="config-section">
        <div class="config-section-title">Configuration (API keys masked)</div>
        <div class="config-tree">${syntaxHighlight(JSON.stringify(config, null, 2))}</div>
      </div>
    `;
  }

  function syntaxHighlight(json) {
    json = escapeHtml(json);
    return json.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, function (match) {
      let cls = 'config-num';
      if (/^"/.test(match)) {
        if (/:$/.test(match)) {
          cls = 'config-key';
        } else {
          cls = 'config-str';
        }
      } else if (/true|false/.test(match)) {
        cls = 'config-bool';
      } else if (/null/.test(match)) {
        cls = 'config-null';
      }
      return '<span class="' + cls + '">' + match + '</span>';
    });
  }

  // Load session history into chat when switching sessions
  async function loadSessionHistory(key) {
    try {
      const resp = await fetch(`/api/sessions/${encodeURIComponent(key)}`);
      const session = await resp.json();
      if (!session.error && session.messages) {
        chatHistory = session.messages;
        renderChat();
      }
    } catch (e) {
      // Session might not exist yet, that's ok
      chatHistory = [];
      renderChat();
    }
  }

  // Utils
  function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function formatDate(dateStr) {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return dateStr;
    }
  }

  // Poll gateway status
  async function pollGatewayStatus() {
    try {
      const resp = await fetch('/api/status');
      const data = await resp.json();
      const dot = gatewayStatus.querySelector('.status-dot');
      if (data.gateway_up) {
        dot.className = 'status-dot online';
      } else {
        dot.className = 'status-dot offline';
      }

      // Update session list in sidebar
      if (data.sessions) {
        const sessionList = document.getElementById('session-list');
        // Keep title + existing sessions, add any new ones
        const existing = new Set();
        sessionList.querySelectorAll('.session-btn').forEach(b => existing.add(b.dataset.session));
        data.sessions.forEach(s => {
          if (!existing.has(s.key) && s.key) {
            const btn = document.createElement('button');
            btn.className = 'session-btn' + (s.key === currentSession ? ' active-session' : '');
            btn.dataset.session = s.key;
            btn.innerHTML = `<span class="session-dot"></span>${escapeHtml(s.key)}`;
            btn.addEventListener('click', () => {
              setSession(s.key);
              loadSessionHistory(s.key);
              switchView('chat');
            });
            sessionList.appendChild(btn);
          }
        });
      }
    } catch (e) {
      // ignore
    }
  }

  // Initialize sidebar session clicks
  document.querySelectorAll('.session-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      setSession(btn.dataset.session);
      loadSessionHistory(btn.dataset.session);
      switchView('chat');
    });
  });

  // Periodic status poll
  pollGatewayStatus();
  setInterval(pollGatewayStatus, 15000);

})();
