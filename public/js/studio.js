import { api, CATEGORIES, detectUrlMediaKind, escapeHtml, formatBytes, formatTime, mediaIcon, MODE_LABELS, parseYouTubeId, toast } from './common.js';
import { TriviaMediaPlayer } from './mediaPlayer.js';

let packs = [];
let selectedPackId = null;
let editingPackId = null;
let editingQuestionId = null;
let draftMedia = null;
let studioPreviewPlayer = null;
let lastCapturedTime = 0;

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

      <div class="row-between" style="padding-top:12px;border-top:1px solid var(--border);flex-wrap:wrap;">
        <div class="panel-title">Questions (${pack.questions.length})</div>
        <button id="btn-add-question" class="btn btn-cyan">Add Question</button>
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
                        ${q.media ? `<span class="badge badge-cyan" style="font-size:0.7rem;">${mediaIcon(q.media.kind)}${q.media.endTime ? ` ${formatTime(q.media.startTime || 0)}–${formatTime(q.media.endTime)}` : ''}</span>` : ''}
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

// Media Tabs inside Question Modal
document.querySelectorAll('[data-mtab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.mtab;
    document.querySelectorAll('[data-mtab]').forEach((b) => b.classList.toggle('active', b === btn));
    document.getElementById('mtab-upload').classList.toggle('hidden', tab !== 'upload');
    document.getElementById('mtab-url').classList.toggle('hidden', tab !== 'url');
    document.getElementById('mtab-library').classList.toggle('hidden', tab !== 'library');
    if (tab === 'library') loadUploadLibrary();
  });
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

// Paste YouTube / URL
document.getElementById('btn-apply-url').addEventListener('click', () => {
  const raw = document.getElementById('qm-media-url').value.trim();
  if (!raw) return toast('Paste a YouTube or media URL first.', 'error');
  const kind = detectUrlMediaKind(raw);
  if (kind === 'youtube' && !parseYouTubeId(raw)) {
    return toast('Could not parse YouTube video ID.', 'error');
  }
  setDraftMedia({
    kind,
    source: 'url',
    url: raw,
    label: kind === 'youtube' ? 'YouTube Clip' : `${kind.toUpperCase()} Clip`,
    startTime: 0,
    endTime: null,
    hideVideoInitially: false,
  });
});

function setDraftMedia(media) {
  draftMedia = media ? { ...media } : null;
  const cfg = document.getElementById('qm-media-config');
  if (!draftMedia) {
    cfg.classList.add('hidden');
    if (studioPreviewPlayer) {
      studioPreviewPlayer.destroy();
      studioPreviewPlayer = null;
    }
    return;
  }

  cfg.classList.remove('hidden');
  document.getElementById('qm-media-badge').textContent = `${mediaIcon(draftMedia.kind)} CLIP`;
  document.getElementById('qm-media-label').value = draftMedia.label || '';
  document.getElementById('qm-start').value = draftMedia.startTime ?? 0;
  document.getElementById('qm-end').value = draftMedia.endTime ?? '';
  document.getElementById('qm-blind-video').checked = Boolean(draftMedia.hideVideoInitially);

  const isTimeBased = draftMedia.kind !== 'image';
  const isVideoLike = draftMedia.kind === 'video' || draftMedia.kind === 'youtube';
  document.getElementById('qm-trim-row').classList.toggle('hidden', !isTimeBased);
  document.getElementById('qm-blind-row').classList.toggle('hidden', !isVideoLike);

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
  studioPreviewPlayer.render(
    {
      ...draftMedia,
      startTime: Number(document.getElementById('qm-start').value) || 0,
      endTime: document.getElementById('qm-end').value === '' ? null : Number(document.getElementById('qm-end').value),
    },
    { revealVideo: true, muted: false }
  );
}

document.getElementById('btn-clear-media').addEventListener('click', () => setDraftMedia(null));
document.getElementById('qm-start').addEventListener('change', renderMediaPreview);
document.getElementById('qm-end').addEventListener('change', renderMediaPreview);
document.getElementById('btn-set-start-now').addEventListener('click', () => {
  const val = Math.round(lastCapturedTime * 10) / 10;
  document.getElementById('qm-start').value = val;
  renderMediaPreview();
  toast(`Start set to ${formatTime(val)}`, 'info', 1400);
});
document.getElementById('btn-set-end-now').addEventListener('click', () => {
  const val = Math.round(lastCapturedTime * 10) / 10;
  document.getElementById('qm-end').value = val;
  renderMediaPreview();
  toast(`End set to ${formatTime(val)}`, 'info', 1400);
});

// Question Modal
function openQuestionModal(q = null) {
  const pack = getSelectedPack();
  if (!pack) return;
  editingQuestionId = q?.id || null;
  document.getElementById('q-modal-title').textContent = q ? 'Edit Question' : 'Add Question / Media Clip';

  const isQB = pack.mode === 'quizbowl';
  const isBoard = pack.mode === 'jeopardy';
  document.getElementById('qm-qb-options').classList.toggle('hidden', !isQB);
  document.getElementById('qm-clues-wrap').classList.toggle('hidden', !isQB);
  document.getElementById('qm-bonus-wrap').classList.toggle('hidden', !isQB);
  document.getElementById('qm-dd-row').classList.toggle('hidden', !isBoard);

  document.getElementById('qm-cat').value = q?.category || pack.category || 'General Knowledge';
  document.getElementById('qm-pts').value = q?.points ?? (isQB ? 10 : isBoard ? 200 : pack.settings?.tossupPoints ?? 100);
  document.getElementById('qm-diff').value = q?.difficulty || 'Medium';
  document.getElementById('qm-power').value = q?.powerPoints ?? pack.settings?.powerPoints ?? 15;
  document.getElementById('qm-neg').value = q?.negPoints ?? pack.settings?.negPoints ?? -5;
  document.getElementById('qm-dd').checked = Boolean(q?.dailyDouble);
  document.getElementById('qm-prompt').value = q?.prompt || '';
  document.getElementById('qm-clues').value = Array.isArray(q?.clueSegments) ? q.clueSegments.join('\n') : '';
  document.getElementById('qm-answer').value = q?.answer || '';
  document.getElementById('qm-notes').value = q?.acceptNotes || '';
  document.getElementById('qm-media-url').value = q?.media?.source === 'url' ? q.media.url : '';
  uploadStatus.classList.add('hidden');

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
  qModal.classList.remove('hidden');
}

function closeQuestionModal() {
  qModal.classList.add('hidden');
  if (studioPreviewPlayer) {
    studioPreviewPlayer.destroy();
    studioPreviewPlayer = null;
  }
}

document.getElementById('close-q-modal').addEventListener('click', closeQuestionModal);
document.getElementById('cancel-q-modal').addEventListener('click', closeQuestionModal);

document.getElementById('save-q-modal').addEventListener('click', async () => {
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
    mediaPayload = {
      ...draftMedia,
      label: document.getElementById('qm-media-label').value.trim(),
      startTime: Number(document.getElementById('qm-start').value) || 0,
      endTime: document.getElementById('qm-end').value === '' ? null : Number(document.getElementById('qm-end').value),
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
    } else {
      await api(`/api/packs/${encodeURIComponent(pack.id)}/questions`, {
        method: 'POST',
        body: qPayload,
      });
      toast('Question added!', 'success');
    }
    closeQuestionModal();
    loadPacks(pack.id);
  } catch (err) {
    toast(err.message, 'error');
  }
});

loadPacks().catch((err) => toast(err.message, 'error'));
