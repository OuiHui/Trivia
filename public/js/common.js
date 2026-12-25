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

export function parseYouTubeId(url) {
  if (!url) return null;
  const raw = String(url).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /[?&]v=([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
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
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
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
