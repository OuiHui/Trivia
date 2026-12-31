import { api, CATEGORIES, detectUrlMediaKind, escapeHtml, formatBytes, formatTime, formatTimeInput, mediaIcon, MODE_LABELS, monitorServerStatus, parseTimeInput, parseYouTubeId, parseYouTubeUrlInfo, toast } from './common.js';
import { TriviaMediaPlayer } from './mediaPlayer.js';

let packs = [];
let selectedPackId = null;
let editingPackId = null;
let editingQuestionId = null;
let draftMedia = null;
let studioPreviewPlayer = null;
let lastCapturedTime = 0;
let lastYtMeta = null;
let ytMetaReqToken = 0;
let bulkItems = [];

// Populate category autocomplete datalist
document.getElementById('category-datalist').innerHTML = CATEGORIES.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');

const packListEl = document.getElementById('pack-list');
const studioMain = document.getElementById('studio-main');
const packModal = document.getElementById('pack-modal');
const qModal = document.getElementById('q-modal');

async function loadPacks(selectId = null) {
  packs = await api('/api/packs');
  document.getElementById('packs-count').textContent = packs.length;
  if (selectId) selectedPackId = selectId;
  else if (!selectedPackId || !packs.some((p) => p.id === selectedPackId)) selectedPackId = packs[0]?.id || null;
  renderPackList();
  renderSelectedPack();
}

function renderPackList() {
  packListEl.innerHTML = packs
    .map(
      (p) => `
        <button type="button" class="pack-card ${p.id === selectedPackId ? 'active' : ''}" data-pack-id="${escapeHtml(p.id)}" style="--pack-accent:${escapeHtml(p.accentColor || '#f5b942')};">
          <div class="row-between">
            <strong style="font-size:0.95rem;">${escapeHtml(p.title)}</strong>
            <span class="mono text-xs muted">${p.questions.length} Q</span>
          </div>
          <div class="row-wrap" style="gap:5px;">
            <span class="badge badge-violet" style="font-size:0.68rem;padding:2px 7px;">${escapeHtml(MODE_LABELS[p.mode] || p.mode)}</span>
            <span class="text-xs muted">${escapeHtml(p.category || 'Mixed')}</span>
          </div>
        </button>
      `
    )
    .join('') || `<div class="muted text-sm">No packs yet.</div>`;

  packListEl.querySelectorAll('.pack-card').forEach((card) => {
    card.addEventListener('click', () => {
      selectedPackId = card.dataset.packId;
      renderPackList();
      renderSelectedPack();
    });
  });
}

function getSelectedPack() {
  return packs.find((p) => p.id === selectedPackId) || null;
}

function renderSelectedPack() {
  const pack = getSelectedPack();
  if (!pack) {
    studioMain.innerHTML = `<div class="panel" style="text-align:center;padding:48px;">Select or create a trivia pack to start authoring questions.</div>`;
    return;
  }

  const mediaCount = pack.questions.filter((q) => q.media).length;

  studioMain.innerHTML = `
    <div class="panel col" style="gap:14px;">
      <div class="row-between" style="flex-wrap:wrap;gap:12px;">
        <div class="col" style="gap:5px;">
          <div class="row-wrap" style="gap:8px;">
            <h1 style="font-size:1.7rem;font-weight:900;">${escapeHtml(pack.title)}</h1>
            <span class="badge badge-violet">${escapeHtml(MODE_LABELS[pack.mode] || pack.mode)}</span>
            <span class="badge badge-cyan">${escapeHtml(pack.category)}</span>
            ${mediaCount ? `<span class="badge badge-gold">${mediaCount} clip${mediaCount === 1 ? '' : 's'}</span>` : ''}
          </div>
          <p class="text-sm muted">${escapeHtml(pack.description || 'No description.')}</p>
        </div>

        <div class="row-wrap" style="gap:6px;">
          <button id="btn-host-this" class="btn btn-gold">Host Pack</button>
          <button id="btn-edit-pack" class="btn btn-sm btn-outline">Edit Info</button>
          <button id="btn-dup-pack" class="btn btn-sm btn-outline">Duplicate</button>
          <a href="/api/packs/${encodeURIComponent(pack.id)}/export" class="btn btn-sm btn-outline">Export JSON</a>
          <button id="btn-del-pack" class="btn btn-sm btn-ghost" style="color:var(--red);">Delete</button>
        </div>
      </div>

      <div class="row-between" style="padding-top:12px;border-top:1px solid var(--border);flex-wrap:wrap;gap:8px;">
        <div class="panel-title">Questions (${pack.questions.length})</div>
        <div class="row-wrap" style="gap:6px;">
          <button id="btn-bulk-yt" class="btn btn-sm btn-outline">Bulk YouTube</button>
          <button id="btn-add-yt" class="btn btn-sm btn-cyan">+ YouTube Clip</button>
          <button id="btn-add-question" class="btn btn-gold">Add Question</button>
        </div>
      </div>

      <div class="col" style="gap:8px;" id="studio-questions-list">
        ${pack.questions.length
          ? pack.questions
              .map(
                (q, idx) => `
                  <div class="studio-q-item">
                    <div class="col" style="gap:6px;flex:1;min-width:0;">
                      <div class="row-wrap" style="gap:6px;">
                        <span class="badge mono" style="font-size:0.72rem;">#${idx + 1}</span>
                        <span class="badge badge-violet" style="font-size:0.72rem;">${escapeHtml(q.category)}</span>
                        <span class="badge badge-gold mono" style="font-size:0.72rem;">${q.points} pts</span>
                        ${q.dailyDouble ? `<span class="badge badge-amber" style="font-size:0.7rem;">DAILY DOUBLE</span>` : ''}
                        ${q.media ? `<span class="badge badge-cyan" style="font-size:0.7rem;">${mediaIcon(q.media.kind)}${q.media.endTime ? ` ${formatTime(q.media.startTime || 0)}–${formatTime(q.media.endTime)}` : q.media.startTime ? ` ${formatTime(q.media.startTime)}+` : ''}${q.media.hideVideoInitially ? ' · BLIND' : ''}</span>` : ''}
                        ${q.bonus?.parts?.length ? `<span class="badge badge-green" style="font-size:0.7rem;">BONUS (${q.bonus.parts.length})</span>` : ''}
                      </div>
                      <div style="font-size:0.95rem;line-height:1.45;color:var(--text-0);">${escapeHtml(q.prompt)}</div>
                      <div class="text-sm" style="color:var(--green);"><strong>A:</strong> ${escapeHtml(q.answer)}</div>
                    </div>

                    <div class="row" style="gap:5px;flex-shrink:0;">
                      <button type="button" class="btn btn-sm btn-ghost" data-move="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} title="Move up">↑</button>
                      <button type="button" class="btn btn-sm btn-ghost" data-move="${idx}" data-dir="1" ${idx === pack.questions.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
                      <button type="button" class="btn btn-sm btn-outline" data-edit-q="${escapeHtml(q.id)}">Edit</button>
                      <button type="button" class="btn btn-sm btn-ghost" data-del-q="${escapeHtml(q.id)}" style="color:var(--red);">✕</button>
                    </div>
                  </div>
                `
              )
              .join('')
          : `<div class="muted text-sm" style="text-align:center;padding:28px 0;">No questions yet. Click <strong>+ Add Question / Clip</strong> to get started!</div>`}
      </div>
    </div>
  `;

  document.getElementById('btn-host-this').addEventListener('click', async () => {
    const created = await api('/api/rooms', { method: 'POST', body: { packId: pack.id } });
    sessionStorage.setItem(`hostToken:${created.code}`, created.hostToken);
    window.location.href = `/host?room=${encodeURIComponent(created.code)}`;
  });

  document.getElementById('btn-edit-pack').addEventListener('click', () => openPackModal(pack));
  document.getElementById('btn-dup-pack').addEventListener('click', async () => {
    const copy = await api(`/api/packs/${encodeURIComponent(pack.id)}/duplicate`, { method: 'POST' });
    toast('Pack duplicated!', 'success');
    loadPacks(copy.id);
  });
  document.getElementById('btn-del-pack').addEventListener('click', async () => {
    if (!confirm(`Delete pack "${pack.title}" and all its questions?`)) return;
    await api(`/api/packs/${encodeURIComponent(pack.id)}`, { method: 'DELETE' });
    toast('Pack deleted', 'info');
    loadPacks();
  });
  document.getElementById('btn-add-question').addEventListener('click', () => openQuestionModal(null));
  document.getElementById('btn-add-yt').addEventListener('click', () => openQuestionModal(null, { youtubeQuick: true }));
  document.getElementById('btn-bulk-yt').addEventListener('click', openBulkYtModal);

  studioMain.querySelectorAll('[data-edit-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = pack.questions.find((item) => item.id === btn.dataset.editQ);
      if (q) openQuestionModal(q);
    });
  });

  studioMain.querySelectorAll('[data-del-q]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this question?')) return;
      await api(`/api/packs/${encodeURIComponent(pack.id)}/questions/${encodeURIComponent(btn.dataset.delQ)}`, { method: 'DELETE' });
      toast('Question removed', 'info');
      loadPacks(pack.id);
    });
  });

  studioMain.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.move);
      const dir = Number(btn.dataset.dir);
      const ids = pack.questions.map((q) => q.id);
      const target = idx + dir;
      if (target < 0 || target >= ids.length) return;
      [ids[idx], ids[target]] = [ids[target], ids[idx]];
      await api(`/api/packs/${encodeURIComponent(pack.id)}/reorder`, { method: 'POST', body: { questionIds: ids } });
      loadPacks(pack.id);
    });
  });
}

// Import JSON pack
document.getElementById('btn-import-pack').addEventListener('click', () => document.getElementById('import-file-input').click());
document.getElementById('import-file-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const json = JSON.parse(text);
    const created = await api('/api/packs/import', { method: 'POST', body: json });
    toast(`Imported "${created.title}"!`, 'success');
    loadPacks(created.id);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    e.target.value = '';
  }
});

// Pack Modal
function openPackModal(pack = null) {
  editingPackId = pack?.id || null;
  document.getElementById('pack-modal-title').textContent = pack ? 'Edit Trivia Pack' : 'New Trivia Pack';
  document.getElementById('pm-title').value = pack?.title || '';
  document.getElementById('pm-desc').value = pack?.description || '';
  document.getElementById('pm-mode').value = pack?.mode || 'classic';
  document.getElementById('pm-cat').value = pack?.category || 'General Knowledge';
  document.getElementById('pm-pts').value = pack?.settings?.tossupPoints ?? 100;
  document.getElementById('pm-neg').value = pack?.settings?.negPoints ?? 0;
  document.getElementById('pm-timer').value = pack?.settings?.timerSeconds ?? 12;
  packModal.classList.remove('hidden');
}

document.getElementById('btn-new-pack').addEventListener('click', () => openPackModal(null));
document.getElementById('close-pack-modal').addEventListener('click', () => packModal.classList.add('hidden'));
document.getElementById('cancel-pack-modal').addEventListener('click', () => packModal.classList.add('hidden'));
document.getElementById('save-pack-modal').addEventListener('click', async () => {
  const title = document.getElementById('pm-title').value.trim();
  if (!title) return toast('Enter a pack title', 'error');
  const payload = {
    title,
    description: document.getElementById('pm-desc').value.trim(),
    mode: document.getElementById('pm-mode').value,
    category: document.getElementById('pm-cat').value.trim() || 'General Knowledge',
    settings: {
      tossupPoints: Number(document.getElementById('pm-pts').value) || 100,
      negPoints: Number(document.getElementById('pm-neg').value) || 0,
      timerSeconds: Number(document.getElementById('pm-timer').value) || 12,
    },
  };
  try {
    if (editingPackId) {
      await api(`/api/packs/${encodeURIComponent(editingPackId)}`, { method: 'PUT', body: payload });
      toast('Pack updated!', 'success');
      packModal.classList.add('hidden');
      loadPacks(editingPackId);
    } else {
      const created = await api('/api/packs', { method: 'POST', body: payload });
      toast('Pack created!', 'success');
      packModal.classList.add('hidden');
      loadPacks(created.id);
    }
  } catch (err) {
    toast(err.message, 'error');
  }
});

function selectMediaTab(tab) {
  document.querySelectorAll('[data-mtab]').forEach((b) => b.classList.toggle('active', b.dataset.mtab === tab));
  document.getElementById('mtab-upload').classList.toggle('hidden', tab !== 'upload');
  document.getElementById('mtab-url').classList.toggle('hidden', tab !== 'url');
  document.getElementById('mtab-library').classList.toggle('hidden', tab !== 'library');
  if (tab === 'library') loadUploadLibrary();
}

// Media Tabs inside Question Modal
document.querySelectorAll('[data-mtab]').forEach((btn) => {
  btn.addEventListener('click', () => selectMediaTab(btn.dataset.mtab));
});

async function loadUploadLibrary() {
  const grid = document.getElementById('upload-library-grid');
  try {
    const files = await api('/api/uploads');
    grid.innerHTML = files.length
      ? files
          .map(
            (f) => `
              <button type="button" class="upload-lib-item" data-lib-url="${escapeHtml(f.url)}" data-lib-kind="${escapeHtml(f.kind)}" data-lib-name="${escapeHtml(f.filename)}">
                <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${mediaIcon(f.kind)} ${escapeHtml(f.filename)}</strong>
                <span class="muted">${f.kind.toUpperCase()} · ${formatBytes(f.size)}</span>
              </button>
            `
          )
          .join('')
      : `<div class="muted text-xs">No uploaded files yet.</div>`;

    grid.querySelectorAll('.upload-lib-item').forEach((item) => {
      item.addEventListener('click', () => {
        setDraftMedia({
          kind: item.dataset.libKind === 'other' ? 'audio' : item.dataset.libKind,
          source: 'upload',
          url: item.dataset.libUrl,
          label: item.dataset.libName,
          startTime: 0,
          endTime: null,
          hideVideoInitially: false,
        });
      });
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

// Drag & Drop File Upload
const dropzone = document.getElementById('media-dropzone');
const fileInput = document.getElementById('media-file-input');
const uploadStatus = document.getElementById('upload-status');

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) uploadMediaFile(file);
});
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) uploadMediaFile(file);
  fileInput.value = '';
});

async function uploadMediaFile(file) {
  uploadStatus.classList.remove('hidden');
  uploadStatus.textContent = `Uploading "${file.name}" (${formatBytes(file.size)})…`;
  try {
    const fd = new FormData();
    fd.append('file', file);
    const res = await api('/api/upload', { method: 'POST', body: fd });
    uploadStatus.textContent = `Uploaded "${file.name}"`;
    setDraftMedia({
      kind: res.kind === 'other' ? 'audio' : res.kind,
      source: 'upload',
      url: res.url,
      label: file.name,
      startTime: 0,
      endTime: null,
      hideVideoInitially: false,
    });
    toast('Clip uploaded!', 'success');
  } catch (err) {
    uploadStatus.textContent = `Error: ${err.message}`;
    toast(err.message, 'error');
  }
}

// Paste YouTube / URL with auto-timestamp extraction & title lookup
const ytMetaBar = document.getElementById('yt-meta-bar');
const mediaUrlInput = document.getElementById('qm-media-url');

function hideYtMeta() {
  lastYtMeta = null;
  ytMetaBar.classList.add('hidden');
}

async function fetchYtMeta(url) {
  const token = ++ytMetaReqToken;
  try {
    const info = await api(`/api/youtube/oembed?url=${encodeURIComponent(url)}`);
    if (token !== ytMetaReqToken) return;
    lastYtMeta = info;
    if (info.title) {
      document.getElementById('yt-meta-thumb').src = info.thumbnailUrl || '';
      document.getElementById('yt-meta-title').textContent = info.title;
      document.getElementById('yt-meta-author').textContent = info.authorName || 'YouTube';
      ytMetaBar.classList.remove('hidden');
      const labelEl = document.getElementById('qm-media-label');
      if (!labelEl.value.trim() || labelEl.value.trim() === 'YouTube Clip') {
        labelEl.value = info.title;
      }
    } else {
      ytMetaBar.classList.add('hidden');
    }
  } catch (_) {
    if (token === ytMetaReqToken) ytMetaBar.classList.add('hidden');
  }
}

document.getElementById('btn-yt-use-answer').addEventListener('click', () => {
  if (!lastYtMeta?.title) return;
  const answerEl = document.getElementById('qm-answer');
  answerEl.value = lastYtMeta.title;
  answerEl.focus();
  toast('Copied title to Answer', 'info', 1400);
});

function applyMediaUrl({ silentIfEmpty = false } = {}) {
  const raw = mediaUrlInput.value.trim();
  if (!raw) {
    if (!silentIfEmpty) toast('Paste a YouTube or media URL first.', 'error');
    return;
  }
  const kind = detectUrlMediaKind(raw);
  if (kind === 'youtube') {
    const ytInfo = parseYouTubeUrlInfo(raw);
    if (!ytInfo) {
      if (!silentIfEmpty) toast('Could not parse YouTube video ID.', 'error');
      return;
    }
    const startSec = ytInfo.startTime ?? 0;
    const endSec = ytInfo.endTime ?? null;
    const isSameVideo = draftMedia?.kind === 'youtube' && parseYouTubeId(draftMedia.url) === ytInfo.videoId;
    setDraftMedia({
      kind: 'youtube',
      source: 'url',
      url: ytInfo.canonicalUrl,
      label: isSameVideo && draftMedia?.label ? draftMedia.label : 'YouTube Clip',
      startTime: startSec,
      endTime: endSec,
      // Default YouTube audio trivia clips to blind mode (hide video & title on stage)
      hideVideoInitially: isSameVideo ? Boolean(draftMedia?.hideVideoInitially) : true,
    });
    if (ytInfo.startTime !== null || ytInfo.endTime !== null) {
      const rangeMsg = ytInfo.endTime !== null
        ? `${formatTime(startSec)} → ${formatTime(endSec)}`
        : `start ${formatTime(startSec)}`;
      toast(`Detected timestamp (${rangeMsg}) from URL`, 'info', 2000);
    }
    fetchYtMeta(ytInfo.canonicalUrl);
    return;
  }
  hideYtMeta();
  setDraftMedia({
    kind,
    source: 'url',
    url: raw,
    label: `${kind.toUpperCase()} Clip`,
    startTime: 0,
    endTime: null,
    hideVideoInitially: false,
  });
}

document.getElementById('btn-apply-url').addEventListener('click', () => applyMediaUrl());
mediaUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    applyMediaUrl();
  }
});
mediaUrlInput.addEventListener('paste', () => {
  setTimeout(() => {
    const val = mediaUrlInput.value.trim();
    if (parseYouTubeId(val) || /^https?:\/\//i.test(val)) {
      applyMediaUrl({ silentIfEmpty: true });
    }
  }, 40);
});

function readTrimValues() {
  const startRaw = document.getElementById('qm-start').value;
  const endRaw = document.getElementById('qm-end').value;
  const startParsed = parseTimeInput(startRaw);
  const endParsed = parseTimeInput(endRaw);
  return {
    startTime: startParsed !== null ? startParsed : 0,
    endTime: endRaw.trim() === '' ? null : endParsed,
  };
}

function setDraftMedia(media) {
  draftMedia = media ? { ...media } : null;
  const cfg = document.getElementById('qm-media-config');
  if (!draftMedia) {
    cfg.classList.add('hidden');
    hideYtMeta();
    if (studioPreviewPlayer) {
      studioPreviewPlayer.destroy();
      studioPreviewPlayer = null;
    }
    lastCapturedTime = 0;
    return;
  }

  cfg.classList.remove('hidden');
  document.getElementById('qm-media-badge').textContent = `${mediaIcon(draftMedia.kind)} CLIP`;
  document.getElementById('qm-media-label').value = draftMedia.label || '';
  document.getElementById('qm-start').value = formatTimeInput(draftMedia.startTime ?? 0) || '0:00';
  document.getElementById('qm-end').value = draftMedia.endTime !== null && draftMedia.endTime !== undefined && draftMedia.endTime !== '' ? formatTimeInput(draftMedia.endTime) : '';
  document.getElementById('qm-blind-video').checked = Boolean(draftMedia.hideVideoInitially);

  const isTimeBased = draftMedia.kind !== 'image';
  const isVideoLike = draftMedia.kind === 'video' || draftMedia.kind === 'youtube';
  document.getElementById('qm-trim-row').classList.toggle('hidden', !isTimeBased);
  document.getElementById('qm-clip-presets').classList.toggle('hidden', !isTimeBased);
  document.getElementById('qm-blind-row').classList.toggle('hidden', !isVideoLike);
  document.getElementById('btn-preview-clip').classList.toggle('hidden', !isTimeBased);

  renderMediaPreview();
}

function renderMediaPreview() {
  const slot = document.getElementById('qm-media-preview');
  if (!draftMedia) return;
  if (!studioPreviewPlayer) {
    studioPreviewPlayer = new TriviaMediaPlayer(slot, {
      isHost: true,
      onTimeUpdate: (t) => { lastCapturedTime = t; },
    });
  }
  const { startTime, endTime } = readTrimValues();
  studioPreviewPlayer.render(
    {
      ...draftMedia,
      startTime,
      endTime,
    },
    { revealVideo: true, muted: false }
  );
}

document.getElementById('btn-clear-media').addEventListener('click', () => setDraftMedia(null));
document.getElementById('qm-start').addEventListener('change', () => {
  const { startTime } = readTrimValues();
  document.getElementById('qm-start').value = formatTimeInput(startTime) || '0:00';
  renderMediaPreview();
});
document.getElementById('qm-end').addEventListener('change', () => {
  const raw = document.getElementById('qm-end').value.trim();
  if (raw) {
    const parsed = parseTimeInput(raw);
    if (parsed !== null) document.getElementById('qm-end').value = formatTimeInput(parsed);
  }
  renderMediaPreview();
});
document.getElementById('btn-set-start-now').addEventListener('click', () => {
  const live = studioPreviewPlayer ? studioPreviewPlayer.getCurrentTime() : lastCapturedTime;
  const val = Math.max(0, Math.round(live * 10) / 10);
  document.getElementById('qm-start').value = formatTimeInput(val) || '0:00';
  renderMediaPreview();
  toast(`Start set to ${formatTime(val)}`, 'info', 1400);
});
document.getElementById('btn-set-end-now').addEventListener('click', () => {
  const live = studioPreviewPlayer ? studioPreviewPlayer.getCurrentTime() : lastCapturedTime;
  const val = Math.max(0, Math.round(live * 10) / 10);
  document.getElementById('qm-end').value = formatTimeInput(val) || '0:00';
  renderMediaPreview();
  toast(`End set to ${formatTime(val)}`, 'info', 1400);
});
document.getElementById('btn-preview-clip').addEventListener('click', () => {
  renderMediaPreview();
  studioPreviewPlayer?.playSnippet();
});
document.querySelectorAll('[data-clip-len]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const len = btn.dataset.clipLen;
    if (len === 'clear') {
      document.getElementById('qm-end').value = '';
    } else {
      const { startTime } = readTrimValues();
      const targetEnd = startTime + Number(len);
      document.getElementById('qm-end').value = formatTimeInput(targetEnd);
    }
    renderMediaPreview();
  });
});

// Question Modal
function openQuestionModal(q = null, { youtubeQuick = false } = {}) {
  const pack = getSelectedPack();
  if (!pack) return;
  editingQuestionId = q?.id || null;
  document.getElementById('q-modal-title').textContent = q
    ? 'Edit Question'
    : youtubeQuick
      ? 'Add YouTube Audio Clip'
      : 'Add Question / Media Clip';
  document.getElementById('save-q-another').classList.toggle('hidden', Boolean(q));

  const isQB = pack.mode === 'quizbowl';
  const isBoard = pack.mode === 'jeopardy';
  document.getElementById('qm-qb-options').classList.toggle('hidden', !isQB);
  document.getElementById('qm-clues-wrap').classList.toggle('hidden', !isQB);
  document.getElementById('qm-bonus-wrap').classList.toggle('hidden', !isQB);
  document.getElementById('qm-dd-row').classList.toggle('hidden', !isBoard);

  document.getElementById('qm-cat').value = q?.category || (youtubeQuick ? 'Music' : pack.category || 'General Knowledge');
  document.getElementById('qm-pts').value = q?.points ?? (isQB ? 10 : isBoard ? 200 : pack.settings?.tossupPoints ?? 100);
  document.getElementById('qm-diff').value = q?.difficulty || 'Medium';
  document.getElementById('qm-power').value = q?.powerPoints ?? pack.settings?.powerPoints ?? 15;
  document.getElementById('qm-neg').value = q?.negPoints ?? pack.settings?.negPoints ?? -5;
  document.getElementById('qm-dd').checked = Boolean(q?.dailyDouble);
  document.getElementById('qm-prompt').value = q?.prompt || (youtubeQuick ? 'Listen to this clip and name the song and artist.' : '');
  document.getElementById('qm-clues').value = Array.isArray(q?.clueSegments) ? q.clueSegments.join('\n') : '';
  document.getElementById('qm-answer').value = q?.answer || '';
  document.getElementById('qm-notes').value = q?.acceptNotes || '';
  document.getElementById('qm-media-url').value = q?.media?.source === 'url' ? q.media.url : '';
  uploadStatus.classList.add('hidden');
  hideYtMeta();

  // Bonus 3-part inputs
  document.getElementById('qm-bonus-leadin').value = q?.bonus?.leadin || '';
  const parts = q?.bonus?.parts || [{ prompt: '', answer: '', points: 10 }, { prompt: '', answer: '', points: 10 }, { prompt: '', answer: '', points: 10 }];
  while (parts.length < 3) parts.push({ prompt: '', answer: '', points: 10 });
  document.getElementById('qm-bonus-parts').innerHTML = parts
    .slice(0, 3)
    .map(
      (pt, i) => `
        <div class="bonus-part-editor">
          <span class="text-xs muted">Bonus Part ${i + 1} (${pt.points || 10} pts)</span>
          <input class="input" data-bp-prompt="${i}" placeholder="Part ${i + 1} prompt" value="${escapeHtml(pt.prompt || '')}" />
          <input class="input" data-bp-answer="${i}" placeholder="Part ${i + 1} answer" value="${escapeHtml(pt.answer || '')}" />
        </div>
      `
    )
    .join('');

  setDraftMedia(q?.media || null);
  if (q?.media?.kind === 'youtube') {
    selectMediaTab('url');
    fetchYtMeta(q.media.url);
  } else if (youtubeQuick || q?.media?.source === 'url') {
    selectMediaTab('url');
  } else {
    selectMediaTab('upload');
  }

  qModal.classList.remove('hidden');
  if (youtubeQuick) {
    setTimeout(() => mediaUrlInput.focus(), 40);
  }
}

function closeQuestionModal() {
  qModal.classList.add('hidden');
  hideYtMeta();
  if (studioPreviewPlayer) {
    studioPreviewPlayer.destroy();
    studioPreviewPlayer = null;
  }
}

document.getElementById('close-q-modal').addEventListener('click', closeQuestionModal);
document.getElementById('cancel-q-modal').addEventListener('click', closeQuestionModal);

async function saveQuestionFromModal({ addAnother = false } = {}) {
  const pack = getSelectedPack();
  if (!pack) return;
  const prompt = document.getElementById('qm-prompt').value.trim();
  const answer = document.getElementById('qm-answer').value.trim();
  if (!prompt && !draftMedia) return toast('Enter a question prompt or attach a media clip.', 'error');
  if (!answer) return toast('Enter the correct answer.', 'error');

  const cluesRaw = document.getElementById('qm-clues').value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  let mediaPayload = null;
  if (draftMedia) {
    const { startTime, endTime } = readTrimValues();
    mediaPayload = {
      ...draftMedia,
      label: document.getElementById('qm-media-label').value.trim(),
      startTime,
      endTime,
      hideVideoInitially: document.getElementById('qm-blind-video').checked,
    };
  }

  let bonusPayload = null;
  if (pack.mode === 'quizbowl') {
    const bpParts = [0, 1, 2]
      .map((i) => ({
        prompt: qModal.querySelector(`[data-bp-prompt="${i}"]`)?.value.trim() || '',
        answer: qModal.querySelector(`[data-bp-answer="${i}"]`)?.value.trim() || '',
        points: 10,
      }))
      .filter((p) => p.prompt || p.answer);
    if (bpParts.length > 0) {
      bonusPayload = {
        leadin: document.getElementById('qm-bonus-leadin').value.trim() || 'Answer these bonus parts for 10 points each:',
        parts: bpParts,
      };
    }
  }

  const qPayload = {
    category: document.getElementById('qm-cat').value.trim() || 'General Knowledge',
    difficulty: document.getElementById('qm-diff').value,
    points: Number(document.getElementById('qm-pts').value) || 100,
    powerPoints: Number(document.getElementById('qm-power').value) || 15,
    negPoints: Number(document.getElementById('qm-neg').value) || 0,
    dailyDouble: document.getElementById('qm-dd').checked,
    prompt,
    answer,
    acceptNotes: document.getElementById('qm-notes').value.trim(),
    clueSegments: cluesRaw.length ? cluesRaw : undefined,
    bonus: bonusPayload,
    media: mediaPayload,
    type: mediaPayload ? mediaPayload.kind : pack.mode === 'quizbowl' ? 'tossup' : pack.mode === 'jeopardy' ? 'board' : 'classic',
  };

  try {
    if (editingQuestionId) {
      await api(`/api/packs/${encodeURIComponent(pack.id)}/questions/${encodeURIComponent(editingQuestionId)}`, {
        method: 'PUT',
        body: qPayload,
      });
      toast('Question updated!', 'success');
      closeQuestionModal();
      loadPacks(pack.id);
      return;
    }

    await api(`/api/packs/${encodeURIComponent(pack.id)}/questions`, {
      method: 'POST',
      body: qPayload,
    });
    toast(addAnother ? 'Saved! Paste the next YouTube clip.' : 'Question added!', 'success');
    await loadPacks(pack.id);

    if (addAnother) {
      document.getElementById('qm-answer').value = '';
      document.getElementById('qm-notes').value = '';
      document.getElementById('qm-media-url').value = '';
      document.getElementById('qm-clues').value = '';
      setDraftMedia(null);
      if (draftMedia === null && mediaPayload?.kind === 'youtube') {
        selectMediaTab('url');
      }
      mediaUrlInput.focus();
    } else {
      closeQuestionModal();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

document.getElementById('save-q-modal').addEventListener('click', () => saveQuestionFromModal({ addAnother: false }));
document.getElementById('save-q-another').addEventListener('click', () => saveQuestionFromModal({ addAnother: true }));

// Bulk Quick-Add YouTube Clips Modal
const ytBulkModal = document.getElementById('yt-bulk-modal');
const ytbRowsEl = document.getElementById('ytb-rows');
const ytbStatusEl = document.getElementById('ytb-status');
const ytbSaveBtn = document.getElementById('btn-ytb-save');

function openBulkYtModal() {
  const pack = getSelectedPack();
  if (!pack) return;
  bulkItems = [];
  document.getElementById('ytb-cat').value = pack.category && pack.category !== 'General Knowledge' ? pack.category : 'Music';
  document.getElementById('ytb-pts').value = pack.settings?.tossupPoints ?? 100;
  document.getElementById('ytb-input').value = '';
  ytbStatusEl.textContent = '';
  ytbRowsEl.innerHTML = '';
  ytbRowsEl.classList.add('hidden');
  updateBulkSaveBtn();
  ytBulkModal.classList.remove('hidden');
  setTimeout(() => document.getElementById('ytb-input').focus(), 40);
}

function closeBulkYtModal() {
  ytBulkModal.classList.add('hidden');
}

document.getElementById('close-yt-bulk').addEventListener('click', closeBulkYtModal);
document.getElementById('cancel-yt-bulk').addEventListener('click', closeBulkYtModal);

function updateBulkSaveBtn() {
  const validCount = bulkItems.filter((it) => it.valid).length;
  ytbSaveBtn.disabled = validCount === 0;
  ytbSaveBtn.textContent = `Add ${validCount} Clip${validCount === 1 ? '' : 's'}`;
}

function parseBulkLine(rawLine, defaultLenSec) {
  const parts = rawLine.split(/\s*\|\s*|\t+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const rawUrl = parts[0];
  const ytInfo = parseYouTubeUrlInfo(rawUrl);
  if (!ytInfo) {
    return { valid: false, rawLine, error: 'Not a recognized YouTube URL' };
  }

  let startTime = ytInfo.startTime ?? 0;
  let endTime = ytInfo.endTime ?? null;
  let answer = '';

  const rest = parts.slice(1);
  if (rest.length === 1) {
    const rm = rest[0].match(/^([0-9hms.:]+)\s*[-–—]\s*([0-9hms.:]+)$/i);
    if (rm && parseTimeInput(rm[1]) !== null && parseTimeInput(rm[2]) !== null) {
      startTime = parseTimeInput(rm[1]);
      endTime = parseTimeInput(rm[2]);
    } else {
      answer = rest[0];
    }
  } else if (rest.length >= 2) {
    const rm = rest[0].match(/^([0-9hms.:]+)\s*[-–—]\s*([0-9hms.:]+)$/i);
    if (rm && parseTimeInput(rm[1]) !== null && parseTimeInput(rm[2]) !== null) {
      startTime = parseTimeInput(rm[1]);
      endTime = parseTimeInput(rm[2]);
      answer = rest.slice(1).join(' | ');
    } else {
      answer = rest.join(' | ');
    }
  }

  if (endTime === null && defaultLenSec > 0) {
    endTime = startTime + defaultLenSec;
  }

  return {
    valid: true,
    videoId: ytInfo.videoId,
    url: ytInfo.canonicalUrl,
    thumbnailUrl: `https://i.ytimg.com/vi/${ytInfo.videoId}/hqdefault.jpg`,
    title: '',
    answer,
    startTime,
    endTime,
  };
}

function renderBulkRows() {
  if (!bulkItems.length) {
    ytbRowsEl.classList.add('hidden');
    ytbRowsEl.innerHTML = '';
    updateBulkSaveBtn();
    return;
  }
  ytbRowsEl.classList.remove('hidden');
  ytbRowsEl.innerHTML = bulkItems
    .map((it, idx) => {
      if (!it.valid) {
        return `
          <div class="yt-bulk-row invalid">
            <span class="badge badge-red">INVALID</span>
            <div class="text-xs" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.rawLine)} — ${escapeHtml(it.error)}</div>
            <button type="button" class="btn btn-sm btn-ghost" data-ytb-rm="${idx}">✕</button>
          </div>
        `;
      }
      return `
        <div class="yt-bulk-row">
          <img class="yt-bulk-thumb" src="${escapeHtml(it.thumbnailUrl)}" alt="" />
          <div class="col" style="gap:5px;min-width:0;">
            <div class="text-xs muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.title || it.url)}</div>
            <div class="yt-bulk-fields">
              <input class="input" style="padding:6px 9px;font-size:0.82rem;" data-ytb-answer="${idx}" placeholder="Answer (song / movie)" value="${escapeHtml(it.answer)}" />
              <input class="input mono" style="padding:6px 8px;font-size:0.8rem;" data-ytb-start="${idx}" placeholder="0:00" value="${escapeHtml(formatTimeInput(it.startTime) || '0:00')}" title="Start time" />
              <input class="input mono" style="padding:6px 8px;font-size:0.8rem;" data-ytb-end="${idx}" placeholder="Full" value="${escapeHtml(it.endTime !== null ? formatTimeInput(it.endTime) : '')}" title="End time" />
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" data-ytb-rm="${idx}" title="Remove">✕</button>
        </div>
      `;
    })
    .join('');

  ytbRowsEl.querySelectorAll('[data-ytb-rm]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bulkItems.splice(Number(btn.dataset.ytbRm), 1);
      renderBulkRows();
    });
  });
  ytbRowsEl.querySelectorAll('[data-ytb-answer]').forEach((inp) => {
    inp.addEventListener('input', () => {
      bulkItems[Number(inp.dataset.ytbAnswer)].answer = inp.value;
    });
  });
  ytbRowsEl.querySelectorAll('[data-ytb-start]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const parsed = parseTimeInput(inp.value);
      bulkItems[Number(inp.dataset.ytbStart)].startTime = parsed ?? 0;
      inp.value = formatTimeInput(parsed ?? 0) || '0:00';
    });
  });
  ytbRowsEl.querySelectorAll('[data-ytb-end]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const raw = inp.value.trim();
      const parsed = raw === '' ? null : parseTimeInput(raw);
      bulkItems[Number(inp.dataset.ytbEnd)].endTime = parsed;
      inp.value = parsed !== null ? formatTimeInput(parsed) : '';
    });
  });

  updateBulkSaveBtn();
}

document.getElementById('btn-ytb-parse').addEventListener('click', async () => {
  const lines = document.getElementById('ytb-input').value
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return toast('Paste at least one YouTube URL first.', 'error');

  const defaultLen = Number(document.getElementById('ytb-len').value) || 0;
  const autoFill = document.getElementById('ytb-autofill-title').checked;
  bulkItems = lines.map((l) => parseBulkLine(l, defaultLen)).filter(Boolean);
  renderBulkRows();

  const validItems = bulkItems.filter((it) => it.valid);
  if (!validItems.length) {
    ytbStatusEl.textContent = 'No valid YouTube URLs found.';
    return;
  }

  ytbStatusEl.textContent = `Fetching titles for ${validItems.length} clip${validItems.length === 1 ? '' : 's'}…`;
  await Promise.all(
    validItems.map(async (it) => {
      try {
        const info = await api(`/api/youtube/oembed?url=${encodeURIComponent(it.url)}`);
        if (info.title) {
          it.title = info.title;
          if (autoFill && !it.answer) it.answer = info.title;
        }
        if (info.thumbnailUrl) it.thumbnailUrl = info.thumbnailUrl;
      } catch (_) {}
    })
  );
  ytbStatusEl.textContent = `Ready — ${validItems.length} YouTube clip${validItems.length === 1 ? '' : 's'} loaded.`;
  renderBulkRows();
});

ytbSaveBtn.addEventListener('click', async () => {
  const pack = getSelectedPack();
  if (!pack) return;
  const validItems = bulkItems.filter((it) => it.valid);
  if (!validItems.length) return;

  const missingAnswer = validItems.findIndex((it) => !it.answer.trim());
  if (missingAnswer !== -1) {
    return toast('Every clip needs an answer before adding.', 'error');
  }

  const category = document.getElementById('ytb-cat').value.trim() || 'Music';
  const points = Number(document.getElementById('ytb-pts').value) || 100;
  const prompt = document.getElementById('ytb-prompt').value.trim() || 'Listen to this clip and name the song and artist.';
  const hideVideoInitially = document.getElementById('ytb-blind').checked;

  const questions = validItems.map((it) => ({
    category,
    difficulty: 'Medium',
    points,
    prompt,
    answer: it.answer.trim(),
    type: 'youtube',
    media: {
      kind: 'youtube',
      source: 'url',
      url: it.url,
      label: it.title || it.answer.trim(),
      startTime: Number(it.startTime) || 0,
      endTime: it.endTime !== null && it.endTime !== '' ? Number(it.endTime) : null,
      hideVideoInitially,
    },
  }));

  try {
    await api(`/api/packs/${encodeURIComponent(pack.id)}/questions/bulk`, {
      method: 'POST',
      body: { questions },
    });
    toast(`Added ${questions.length} YouTube clip${questions.length === 1 ? '' : 's'}!`, 'success');
    closeBulkYtModal();
    loadPacks(pack.id);
  } catch (err) {
    toast(err.message, 'error');
  }
});

let studioLoaded = false;
async function initStudio() {
  try {
    await loadPacks();
    studioLoaded = true;
  } catch (err) {
    toast(err.message, 'error');
  }
}

monitorServerStatus({
  onReady: () => {
    if (!studioLoaded) initStudio();
  },
});

initStudio();
