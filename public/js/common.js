// Shared helpers, constants, categories & toast utilities

export const CATEGORIES = [
  'Literature',
  'History',
  'Science',
  'Mythology',
  'Fine Arts',
  'Philosophy',
  'Geography',
  'Social Science',
  'Current Events',
  'Film',
  'Music',
  'Television',
  'Pop Culture',
  'Sports',
  'Video Games',
  'Food & Drink',
  'History & Geo',
  'Lit & Myth',
  'General Knowledge',
];

export const TEAM_PALETTE = [
  { color: '#d13820', emoji: 'A' },
  { color: '#1f4d8c', emoji: 'B' },
  { color: '#1d6a49', emoji: 'C' },
  { color: '#a97410', emoji: 'D' },
  { color: '#6b446e', emoji: 'E' },
  { color: '#b85d19', emoji: 'F' },
  { color: '#226a6f', emoji: 'G' },
  { color: '#8b304b', emoji: 'H' },
];

export const MODE_LABELS = {
  classic: 'Classic Buzzer',
  quizbowl: 'Quiz Bowl',
  jeopardy: 'Jeopardy Board',
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

// Accepts "83", "83.5", "1:23", "01:23.5", "1:02:03", "1m23s", etc.
export function parseTimeInput(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  // Pure numeric seconds
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  // Colon format: mm:ss or hh:mm:ss
  if (/^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(raw)) {
    const parts = raw.split(':').map(Number);
    if (parts.some((p) => !Number.isFinite(p) || p < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  // YouTube h/m/s format: 1h2m3s, 2m15s, 45s
  const hms = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/i);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const hours = Number(hms[1] || 0);
    const mins = Number(hms[2] || 0);
    const secs = Number(hms[3] || 0);
    return hours * 3600 + mins * 60 + secs;
  }

  return null;
}

export function formatTimeInput(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return '';
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return '';
  const rounded = Math.round(n * 10) / 10;
  const whole = Math.floor(rounded);
  const frac = Math.round((rounded - whole) * 10);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const secStr = `${String(secs).padStart(2, '0')}${frac ? `.${frac}` : ''}`;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${secStr}`;
  return `${mins}:${secStr}`;
}

export function parseYouTubeId(url) {
  if (!url) return null;
  const raw = String(url).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  const patterns = [
    /(?:music\.youtube\.com|youtube\.com|youtube-nocookie\.com)\/(?:watch\?v=|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /[?&]v=([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
}

export function parseYouTubeUrlInfo(url) {
  const videoId = parseYouTubeId(url);
  if (!videoId) return null;
  let startTime = null;
  let endTime = null;
  try {
    const raw = String(url).trim();
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(withProto);
    const tParam = parsed.searchParams.get('t') || parsed.searchParams.get('start');
    if (tParam) startTime = parseTimeInput(tParam);
    if (startTime === null && parsed.hash) {
      const hm = parsed.hash.match(/t=([^&]+)/i);
      if (hm) startTime = parseTimeInput(hm[1]);
    }
    const endParam = parsed.searchParams.get('end');
    if (endParam) endTime = parseTimeInput(endParam);
  } catch (_err) {
    // Fallback regex parsing if URL constructor rejects unusual input
    const sm = String(url).match(/[?&#](?:t|start)=([0-9hms.:]+)/i);
    if (sm) startTime = parseTimeInput(sm[1]);
    const em = String(url).match(/[?&#]end=([0-9hms.:]+)/i);
    if (em) endTime = parseTimeInput(em[1]);
  }
  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    startTime: startTime !== null && startTime >= 0 ? startTime : null,
    endTime: endTime !== null && endTime >= 0 ? endTime : null,
  };
}

export function detectUrlMediaKind(url) {
  if (parseYouTubeId(url)) return 'youtube';
  const clean = String(url || '').split('?')[0].split('#')[0].toLowerCase();
  if (/\.(mp3|wav|m4a|ogg|oga|flac|aac|opus)$/.test(clean)) return 'audio';
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(clean)) return 'video';
  if (/\.(jpg|jpeg|png|gif|webp|svg|avif)$/.test(clean)) return 'image';
  return 'audio';
}

export function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

export function getQueryParam(key) {
  return new URLSearchParams(window.location.search).get(key);
}

export function toast(message, type = 'info', duration = 2600) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 200ms ease, transform 200ms ease';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

export async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(url, { ...options, headers, body });
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    if (isJson && data?.error) throw new Error(data.error);
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error('Server is waking up on Render. Please wait a moment and try again.');
    }
    throw new Error(`Request failed (${res.status})`);
  }
  return data;
}

export function monitorServerStatus({ socket = null, onReady = null, onOffline = null } = {}) {
  const GRACE_MS = 900;
  const CHECK_TIMEOUT_MS = 4000;
  const POLL_MS = 3000;

  let banner = null;
  let msgEl = null;
  let metaEl = null;
  let retryBtn = null;

  let status = 'checking'; // 'checking' | 'offline' | 'online'
  let wasVisible = false;
  let downSince = null;
  let inFlight = false;
  let pollTimer = null;
  let elapsedTimer = null;
  let hideTimer = null;
  let graceTimer = null;
  let isReadyNotified = true;
  let hasConnectedOnce = false;

  function getOfflineMessage(manual = false) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'You appear to be offline — waiting for your internet connection…';
    }
    if (hasConnectedOnce) {
      return manual
        ? 'Still trying to reconnect to the server…'
        : 'Connection lost — reconnecting to server…';
    }
    return manual
      ? 'Still waiting for Render server to respond…'
      : 'Render server isn’t up yet — waiting for it to spin up…';
  }

  function ensureBanner() {
    if (banner) return;
    banner = document.createElement('div');
    banner.id = 'server-status-banner';
    banner.className = 'server-status-banner hidden';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    banner.innerHTML = `
      <div class="server-status-inner">
        <div class="server-status-copy">
          <span class="server-status-dot" aria-hidden="true"></span>
          <span class="server-status-msg">Waking up server…</span>
          <span class="server-status-meta mono"></span>
        </div>
        <button type="button" class="btn btn-sm btn-outline server-status-retry">Retry</button>
      </div>
    `;
    document.body.prepend(banner);
    msgEl = banner.querySelector('.server-status-msg');
    metaEl = banner.querySelector('.server-status-meta');
    retryBtn = banner.querySelector('.server-status-retry');
    retryBtn.addEventListener('click', () => {
      checkHealth({ manual: true });
    });
  }

  function updateElapsed() {
    if (!metaEl || !downSince || status === 'online') return;
    const secs = Math.max(1, Math.floor((Date.now() - downSince) / 1000));
    metaEl.textContent = `${secs}s elapsed · retrying automatically`;
  }

  function showState(nextStatus, message) {
    ensureBanner();
    clearTimeout(hideTimer);
    status = nextStatus;
    banner.classList.remove('hidden', 'is-online', 'is-offline', 'is-checking');

    if (nextStatus === 'online') {
      banner.classList.add('is-online');
      msgEl.textContent = message || 'Server is online!';
      metaEl.textContent = '';
      retryBtn.classList.add('hidden');
      clearInterval(elapsedTimer);
      elapsedTimer = null;
      downSince = null;
      hideTimer = setTimeout(() => {
        banner?.classList.add('hidden');
        wasVisible = false;
      }, 2400);
      return;
    }

    wasVisible = true;
    if (!downSince) downSince = Date.now();
    retryBtn.classList.remove('hidden');
    if (nextStatus === 'offline') {
      banner.classList.add('is-offline');
      msgEl.textContent = message || getOfflineMessage(false);
    } else {
      banner.classList.add('is-checking');
      msgEl.textContent = message || 'Waking up server — Render may take up to a minute…';
    }
    updateElapsed();
    if (!elapsedTimer) {
      elapsedTimer = setInterval(updateElapsed, 1000);
    }
  }

  function markOffline(message = getOfflineMessage(false)) {
    clearTimeout(graceTimer);
    graceTimer = null;
    const firstDrop = isReadyNotified;
    isReadyNotified = false;
    showState('offline', message);
    if (firstDrop && typeof onOffline === 'function') {
      onOffline();
    }
    schedulePoll();
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => checkHealth(), POLL_MS);
  }

  async function checkHealth({ manual = false } = {}) {
    if (inFlight) return;
    inFlight = true;
    if (retryBtn) retryBtn.disabled = true;

    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

    try {
      const res = await fetch('/api/status', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => null);
      if (!data || data.ok !== true) throw new Error('Health check did not return ok');

      clearTimeout(graceTimer);
      graceTimer = null;
      clearTimeout(pollTimer);
      pollTimer = null;

      const cameBack = !isReadyNotified || wasVisible;
      const reconnected = hasConnectedOnce;
      hasConnectedOnce = true;
      isReadyNotified = true;
      status = 'online';

      if (wasVisible) {
        showState('online', reconnected ? 'Back online!' : 'Server is back online!');
      }
      if (cameBack && typeof onReady === 'function') {
        onReady();
      }
    } catch (_err) {
      markOffline(getOfflineMessage(manual));
    } finally {
      clearTimeout(abortTimer);
      inFlight = false;
      if (retryBtn) retryBtn.disabled = false;
    }
  }

  function handleBrowserOffline() {
    markOffline(getOfflineMessage(false));
  }

  function handleBrowserOnline() {
    checkHealth();
  }

  // Show the banner only if the initial health check takes longer than GRACE_MS
  graceTimer = setTimeout(() => {
    if (status !== 'online') {
      isReadyNotified = false;
      showState(
        'checking',
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'You appear to be offline — waiting for your internet connection…'
          : 'Waking up server — Render may take up to a minute…'
      );
      if (typeof onOffline === 'function') onOffline();
    }
  }, GRACE_MS);

  checkHealth();

  if (typeof window !== 'undefined') {
    window.addEventListener('offline', handleBrowserOffline);
    window.addEventListener('online', handleBrowserOnline);
  }

  if (socket) {
    socket.on('connect_error', () => {
      if (!pollTimer) checkHealth();
    });
    socket.on('disconnect', (reason) => {
      // Ignore intentional client disconnects
      if (reason === 'io client disconnect') return;
      if (!pollTimer) checkHealth();
    });
    socket.on('connect', () => {
      hasConnectedOnce = true;
      if (wasVisible) checkHealth();
    });
  }

  return {
    checkNow: () => checkHealth({ manual: true }),
    isOnline: () => status === 'online',
    destroy: () => {
      clearTimeout(graceTimer);
      clearTimeout(pollTimer);
      clearTimeout(hideTimer);
      clearInterval(elapsedTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', handleBrowserOffline);
        window.removeEventListener('online', handleBrowserOnline);
      }
    },
  };
}

export function mediaIcon(kind) {
  if (kind === 'audio') return 'AUDIO';
  if (kind === 'video') return 'VIDEO';
  if (kind === 'youtube') return 'YT';
  if (kind === 'image') return 'IMG';
  return 'CLIP';
}

export function teamMarkerHtml(team, size = 24) {
  const color = escapeHtml(team?.color || '#1f4d8c');
  const mark = escapeHtml((team?.emoji || team?.name?.[0] || 'T').slice(0, 2));
  return `<span style="display:inline-grid;place-items:center;width:${size}px;height:${size}px;border-radius:4px;background:${color};color:#fff;font-family:var(--font-mono);font-size:${Math.max(10, Math.round(size * 0.48))}px;font-weight:700;flex-shrink:0;border:1px solid rgba(0,0,0,0.28);">${mark}</span>`;
}
