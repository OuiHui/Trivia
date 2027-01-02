import { api, escapeHtml, getQueryParam, MODE_LABELS, monitorServerStatus, teamMarkerHtml, toast } from './common.js';
import { sfx } from './sfx.js';
import { TriviaMediaPlayer } from './mediaPlayer.js';

const socket = io();
const stageMain = document.getElementById('stage-main');
const stageScoreboard = document.getElementById('stage-scoreboard');
const stageTimerEl = document.getElementById('stage-timer');
const enableAudioBtn = document.getElementById('btn-enable-audio');

let roomCode = (getQueryParam('room') || '').toUpperCase().trim();
let state = null;
let qrData = null;
let activeMediaPlayer = null;
let currentRenderPhaseKey = '';
let roomEnded = false;

enableAudioBtn.addEventListener('click', () => {
  sfx.unlock();
  sfx.play('arm');
  enableAudioBtn.style.background = '#2b2923';
  enableAudioBtn.style.color = '#f3eee4';
  enableAudioBtn.style.borderColor = '#4d483e';
  enableAudioBtn.textContent = 'Audio Ready';
});

async function loadQr(code) {
  try {
    qrData = await api(`/api/qr?room=${encodeURIComponent(code)}`);
    render();
  } catch (_) {}
}

async function showRoomPicker() {
  const picker = document.getElementById('stage-picker');
  const list = document.getElementById('stage-rooms-list');
  picker.classList.remove('hidden');
  try {
    const rooms = await api('/api/rooms');
    list.innerHTML = rooms.length
      ? rooms
          .map(
            (r) => `
              <a href="/stage?room=${encodeURIComponent(r.code)}" class="row-between panel-solid" style="padding:12px 14px;">
                <div>
                  <strong class="mono" style="color:var(--gold-bright);letter-spacing:0.12em;">${escapeHtml(r.code)}</strong>
                  <div class="text-xs muted">${escapeHtml(r.packTitle)} · ${r.teams} teams · ${r.players} players</div>
                </div>
                <span class="btn btn-sm btn-gold">Open →</span>
              </a>
            `
          )
          .join('')
      : `<div class="muted text-sm">No active rooms right now. Create one from the Host Console first.</div>`;
  } catch (_) {}
}

document.getElementById('stage-code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = document.getElementById('stage-code-input').value.trim().toUpperCase();
  if (c.length === 4) window.location.href = `/stage?room=${encodeURIComponent(c)}`;
});

function attachRoom(code) {
  socket.emit('stage:attach', { roomCode: code }, (res) => {
    if (!res?.ok) {
      toast(res?.error || 'Room not found', 'error');
      showRoomPicker();
      return;
    }
    state = res.state;
    document.getElementById('stage-room-code').textContent = state.code;
    loadQr(state.code);
    render();
  });
}

socket.on('connect', () => {
  if (roomCode.length === 4) attachRoom(roomCode);
  else showRoomPicker();
});

socket.on('state', (next) => {
  state = next;
  render();
});

socket.on('sfx', ({ name }) => {
  if (state?.settings?.soundEffects !== false) {
    sfx.play(name);
  }
});

socket.on('room:ended', (summary = {}) => {
  roomEnded = true;
  destroyMedia();
  stageTimerEl.classList.add('hidden');
  const teams = Array.isArray(summary.teams) ? summary.teams : [];
  const packTitle = summary.packTitle ? `“${summary.packTitle}”` : 'Trivia Night';
  stageMain.innerHTML = `
    <div style="text-align:center;" class="col">
      <div class="stage-pack-tag" style="margin:0 auto;">Game Ended by Host</div>
      <h1 style="font-size:clamp(2.3rem,4.6vw,3.6rem);font-weight:800;margin-top:8px;color:#f3eee4;">Thanks for Playing ${escapeHtml(packTitle)}!</h1>
      <p style="font-size:1.1rem;color:#c9c1b2;margin-top:6px;">This room has been closed by the host.</p>
      ${teams.length
        ? `<div class="podium-grid">
            ${teams
              .slice(0, 3)
              .map(
                (t, idx) => `
                  <div class="podium-step rank-${idx + 1}" style="--team-color:${escapeHtml(t.color)};">
                    <div class="mono" style="font-size:0.85rem;font-weight:700;letter-spacing:0.12em;color:#e0aa3a;">${idx === 0 ? '1ST PLACE' : idx === 1 ? '2ND PLACE' : '3RD PLACE'}</div>
                    <h2 style="font-size:1.5rem;font-weight:800;color:#f3eee4;">${escapeHtml(t.name)}</h2>
                    <div style="font-family:var(--font-display);font-size:2.6rem;font-weight:800;color:#e0aa3a;">${t.score}</div>
                  </div>
                `
              )
              .join('')}
          </div>`
        : ''}
      <div style="margin-top:18px;">
        <a href="/" class="btn btn-gold btn-lg">Back to Home</a>
      </div>
    </div>
  `;
  toast('The host ended the game.', 'gold', 4500);
});

monitorServerStatus({
  socket,
  onReady: () => {
    if (!state && !roomEnded) {
      if (roomCode.length === 4) attachRoom(roomCode);
      else showRoomPicker();
    }
  },
});

function updateTimerUI() {
  if (!state?.timer || (state.phase !== 'question' && state.phase !== 'bonus')) {
    stageTimerEl.classList.add('hidden');
    return;
  }
  const rem = state.timer.running && state.timer.endsAt
    ? Math.max(0, (state.timer.endsAt - Date.now()) / 1000)
    : state.timer.remaining;
  stageTimerEl.classList.remove('hidden');
  stageTimerEl.textContent = `${Math.ceil(rem)}s`;
  stageTimerEl.classList.toggle('urgent', state.timer.running && rem <= 4);
}
setInterval(updateTimerUI, 120);

function destroyMedia() {
  if (activeMediaPlayer) {
    activeMediaPlayer.destroy();
    activeMediaPlayer = null;
  }
}

function renderLobby() {
  destroyMedia();
  const teams = state.teams || [];
  const joinUrl = qrData?.url || `${window.location.origin}/play?room=${state.code}`;
  stageMain.innerHTML = `
    <div class="stage-lobby">
      <div class="col" style="gap:20px;">
        <div class="badge badge-gold" style="align-self:flex-start;font-size:0.86rem;padding:6px 14px;">
          ${escapeHtml(MODE_LABELS[state.mode] || state.mode)} · ${state.packMeta?.questionCount || 0} Questions
        </div>
        <h1 style="font-size:clamp(2.6rem,5vw,4.3rem);font-weight:800;line-height:1.03;color:#f3eee4;">
          ${escapeHtml(state.packMeta?.title || 'Trivia Night')}
        </h1>
        <p style="font-size:1.14rem;color:#c9c1b2;line-height:1.55;max-width:580px;">
          ${escapeHtml(state.packMeta?.description || 'Scan the QR code with your phone to join a team and buzz in live.')}
        </p>

        <div class="col" style="gap:10px;margin-top:8px;">
          <div class="panel-title" style="color:#aba395;">Teams Ready (${teams.length}) · ${state.connectedPlayersCount || 0} Online</div>
          <div class="row-wrap" style="gap:10px;">
            ${teams.length
              ? teams
                  .map(
                    (t) => `
                      <div style="padding:10px 14px;border-radius:4px;background:#21201b;border:1px solid #3a372f;border-left:4px solid ${escapeHtml(t.color)};display:flex;align-items:center;gap:10px;">
                        ${teamMarkerHtml(t, 28)}
                        <div>
                          <strong style="font-size:1rem;color:#f3eee4;">${escapeHtml(t.name)}</strong>
                          <div class="text-xs" style="color:#aba395;">${t.members.map((m) => escapeHtml(m.name)).join(', ') || 'Waiting for players'}</div>
                        </div>
                      </div>
                    `
                  )
                  .join('')
              : `<div class="muted text-sm">Waiting for teams to scan in…</div>`}
          </div>
        </div>
      </div>

      <div class="qr-card">
        <div class="panel-title">Scan to Join on Your Phone</div>
        ${qrData ? `<img src="${qrData.dataUrl}" alt="Join QR Code" />` : `<div style="width:240px;height:240px;display:grid;place-items:center;" class="muted">Loading QR…</div>`}
        <div class="stage-room-badge" style="font-size:1.6rem;padding:10px 26px;">${escapeHtml(state.code)}</div>
        <div class="join-url-pill">${escapeHtml(joinUrl)}</div>
      </div>
    </div>
  `;
}

function renderCategories() {
  destroyMedia();
  const cats = state.categories || [];
  const maxVotes = Math.max(0, ...cats.map((c) => c.votes || 0));
  stageMain.innerHTML = `
    <div class="col" style="gap:20px;max-width:1280px;width:100%;margin:0 auto;">
      <div style="text-align:center;" class="col">
        <div class="stage-pack-tag" style="margin:0 auto;">Vote on Your Phone</div>
        <h1 style="font-size:clamp(2.2rem,4.5vw,3.6rem);font-weight:800;margin-top:8px;color:#f3eee4;">Choose a Category</h1>
      </div>
      <div class="stage-cat-grid">
        ${cats
          .map(
            (c) => `
              <div class="stage-cat-card ${maxVotes > 0 && c.votes === maxVotes && c.remaining > 0 ? 'leading' : ''} ${c.remaining === 0 ? 'done' : ''}">
                <div class="row-between" style="gap:8px;">
                  <div class="stage-cat-title">${escapeHtml(c.category)}</div>
                  <span class="badge ${c.votes > 0 ? 'badge-gold' : ''}" style="font-size:0.86rem;padding:4px 10px;">${c.votes}</span>
                </div>
                <div class="text-sm" style="color:var(--stage-muted);">${c.remaining > 0 ? `${c.remaining} of ${c.total} clues left` : 'Completed'}</div>
                <div class="stage-cat-bar">
                  <div class="stage-cat-bar-fill" style="width:${maxVotes > 0 ? Math.round((c.votes / maxVotes) * 100) : 0}%;"></div>
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}

function renderBoard() {
  destroyMedia();
  const board = state.board || [];
  if (!board.length) {
    stageMain.innerHTML = `<div class="panel" style="text-align:center;">No board categories loaded.</div>`;
    return;
  }
  stageMain.innerHTML = `
    <div class="jeopardy-board" style="--cols:${board.length};">
      ${board
        .map(
          (col) => `
            <div class="board-col">
              <div class="board-cat-header">${escapeHtml(col.category)}</div>
              ${col.clues
                .map(
                  (c) => `
                    <div class="board-tile ${c.answered ? 'answered' : ''}">
                      ${c.answered ? '' : c.points}
                    </div>
                  `
                )
                .join('')}
            </div>
          `
        )
        .join('')}
    </div>
  `;
}

function renderBuzzBannerHtml() {
  const b = state.activeBuzz;
  if (!b) return '';
  return `
    <div class="stage-buzz-banner" style="--team-color:${escapeHtml(b.teamColor)};">
      ${teamMarkerHtml({ color: b.teamColor, emoji: b.teamEmoji, name: b.teamName }, 38)}
      <div>
        <div class="text-xs mono" style="text-transform:uppercase;letter-spacing:0.14em;opacity:0.9;font-weight:700;">Buzzed In First</div>
        <div style="font-family:var(--font-display);font-size:2rem;font-weight:800;line-height:1.1;">
          ${escapeHtml(b.teamName)} <span style="font-weight:500;opacity:0.88;font-size:1.35rem;">— ${escapeHtml(b.playerName)}</span>
        </div>
      </div>
    </div>
  `;
}

function renderQuestion() {
  const q = state.currentQuestion;
  if (!q) {
    renderLobby();
    return;
  }

  const phaseKey = `q:${q.id}:${state.phase}`;
  const isNewQuestion = currentRenderPhaseKey !== phaseKey;
  currentRenderPhaseKey = phaseKey;

  // Build skeleton once per question so active video/audio element isn't interrupted on buzzer/timer updates!
  if (isNewQuestion || !stageMain.querySelector('[data-stage-q-card]')) {
    destroyMedia();
    stageMain.innerHTML = `
      <div class="stage-question-card" data-stage-q-card>
        <div class="row-between" style="flex-wrap:wrap;">
          <div class="row-wrap">
            <span class="badge badge-violet" style="font-size:0.9rem;padding:6px 14px;" data-q-cat></span>
            <span class="badge badge-gold" style="font-size:0.9rem;padding:6px 14px;" data-q-pts></span>
            <span class="badge badge-cyan hidden" data-q-arm-badge></span>
          </div>
          <span class="mono muted" data-q-progress></span>
        </div>

        <div data-dd-banner></div>
        <div data-buzz-slot></div>
        <div data-media-slot></div>
        <div data-prompt-slot></div>
        <div data-answer-slot></div>
      </div>
    `;
    if (q.hasMedia && q.media) {
      const slot = stageMain.querySelector('[data-media-slot]');
      activeMediaPlayer = new TriviaMediaPlayer(slot, { isHost: false });
      activeMediaPlayer.render(q.media, {
        revealVideo: Boolean(state.mediaState?.revealVideo),
        muted: Boolean(state.mediaState?.muted),
      });
    }
  }

  stageMain.querySelector('[data-q-cat]').textContent = q.category;
  stageMain.querySelector('[data-q-pts]').textContent = `${q.points} PTS`;
  stageMain.querySelector('[data-q-progress]').textContent =
    state.mode === 'jeopardy' ? `${state.answeredCount}/${q.total} played` : `Q${q.index + 1} of ${q.total}`;

  const armBadge = stageMain.querySelector('[data-q-arm-badge]');
  if (state.buzzerArmed) {
    armBadge.classList.remove('hidden');
    armBadge.className = 'badge badge-green';
    armBadge.innerHTML = `<span class="dot armed"></span> Buzzers Open`;
  } else if (state.activeBuzz) {
    armBadge.classList.remove('hidden');
    armBadge.className = 'badge badge-gold';
    armBadge.textContent = 'Locked In';
  } else {
    armBadge.classList.add('hidden');
  }

  const ddBanner = stageMain.querySelector('[data-dd-banner]');
  if (q.dailyDouble && state.dailyDoubleWager === null && !state.answerRevealed) {
    ddBanner.innerHTML = `
      <div class="daily-double-splash">
        <div style="font-family:var(--font-display);font-size:clamp(2.4rem,5vw,4.2rem);font-weight:800;color:#e0aa3a;">DAILY DOUBLE</div>
        <p style="font-size:1.15rem;color:#c9c1b2;margin-top:8px;">Waiting for team wager</p>
      </div>
    `;
  } else if (q.dailyDouble && state.dailyDoubleWager !== null) {
    ddBanner.innerHTML = `<div class="badge badge-gold" style="font-size:0.9rem;padding:6px 12px;">Daily Double Wager: ${state.dailyDoubleWager} pts</div>`;
  } else {
    ddBanner.innerHTML = '';
  }

  stageMain.querySelector('[data-buzz-slot]').innerHTML = renderBuzzBannerHtml();

  // Prompt / Progressive Quiz Bowl clues
  const promptSlot = stageMain.querySelector('[data-prompt-slot]');
  if (q.dailyDouble && state.dailyDoubleWager === null && !state.answerRevealed) {
    promptSlot.innerHTML = '';
  } else if (Array.isArray(q.clueSegments) && q.clueSegments.length > 0) {
    promptSlot.innerHTML = `
      <div class="stage-clue-list">
        ${q.clueSegments
          .map(
            (seg) => `
              <div class="stage-clue-item ${seg.includes('(*)') ? 'power-mark' : ''}">
                ${escapeHtml(seg).replace('(*)', '<span style="color:var(--gold-bright);font-weight:900;">(*)</span>')}
              </div>
            `
          )
          .join('')}
      </div>
    `;
  } else if (q.prompt) {
    promptSlot.innerHTML = `<div class="stage-prompt">${escapeHtml(q.prompt)}</div>`;
  } else if (q.hasMedia) {
    promptSlot.innerHTML = `<div style="text-align:center;font-size:1.15rem;color:#aba395;">Listen or watch the clip, then buzz in to answer.</div>`;
  } else {
    promptSlot.innerHTML = `<div style="text-align:center;font-size:1.3rem;color:#aba395;">Listen to the host read the question.</div>`;
  }

  // Answer reveal
  const answerSlot = stageMain.querySelector('[data-answer-slot]');
  if (state.answerRevealed && q.answer) {
    answerSlot.innerHTML = `
      <div class="stage-answer-reveal">
        <div class="stage-answer-label">Correct Answer</div>
        <div class="stage-answer-text">${escapeHtml(q.answer)}</div>
      </div>
    `;
  } else {
    answerSlot.innerHTML = '';
  }

  // Apply live remote media playback commands
  if (activeMediaPlayer && state.mediaState) {
    activeMediaPlayer.applyRemoteState(state.mediaState);
  }
}

function renderBonus() {
  destroyMedia();
  const b = state.bonus;
  if (!b) return renderQuestion();
  stageMain.innerHTML = `
    <div class="stage-question-card">
      <div class="row-between">
        <span class="badge badge-gold" style="font-size:0.86rem;padding:6px 12px;">BONUS — ${escapeHtml(b.teamName)}</span>
        <span class="badge">3-Part Quiz Bowl Bonus</span>
      </div>
      <div class="stage-prompt" style="font-size:1.55rem;">${escapeHtml(b.leadin)}</div>
      <div class="stage-clue-list">
        ${b.parts
          .map(
            (pt, idx) => `
              <div class="stage-clue-item" style="border-left-color:${pt.awarded === true ? '#3c9b70' : pt.awarded === false ? '#d13820' : '#6b6456'};">
                <div class="row-between">
                  <span class="badge ${pt.awarded === true ? 'badge-green' : pt.awarded === false ? 'badge-red' : ''}">Part ${idx + 1} · ${pt.points} pts</span>
                  ${pt.awarded === true ? '<span style="color:#8ce0b7;font-family:var(--font-mono);font-weight:700;">+' + pt.points + '</span>' : pt.awarded === false ? '<span style="color:#f08f81;font-family:var(--font-mono);font-weight:700;">0</span>' : ''}
                </div>
                <div class="mt-1">${pt.prompt ? escapeHtml(pt.prompt) : '<span style="color:#aba395;">Up next</span>'}</div>
                ${pt.answer ? `<div class="mt-1" style="color:#8ce0b7;font-size:1.05rem;">Answer: ${escapeHtml(pt.answer)}</div>` : ''}
              </div>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}

function renderPodium() {
  destroyMedia();
  const top = state.teams || [];
  stageMain.innerHTML = `
    <div style="text-align:center;" class="col">
      <div class="stage-pack-tag" style="margin:0 auto;">Final Standings</div>
      <h1 style="font-size:clamp(2.4rem,5vw,4rem);font-weight:800;margin-top:8px;color:#f3eee4;">Champions Podium</h1>
      <div class="podium-grid">
        ${top
          .slice(0, 3)
          .map(
            (t, idx) => `
              <div class="podium-step rank-${idx + 1}" style="--team-color:${escapeHtml(t.color)};">
                <div class="mono" style="font-size:0.85rem;font-weight:700;letter-spacing:0.12em;color:#e0aa3a;">${idx === 0 ? '1ST PLACE' : idx === 1 ? '2ND PLACE' : '3RD PLACE'}</div>
                <h2 style="font-size:1.5rem;font-weight:800;color:#f3eee4;">${escapeHtml(t.name)}</h2>
                <div style="font-family:var(--font-display);font-size:2.6rem;font-weight:800;color:#e0aa3a;">${t.score}</div>
                <div class="text-xs" style="color:#aba395;">${t.members.map((m) => escapeHtml(m.name)).join(' · ')}</div>
              </div>
            `
          )
          .join('')}
      </div>
    </div>
  `;
}

function renderScoreboard() {
  const teams = state.teams || [];
  const activeTeamId = state.activeBuzz?.teamId;
  const locked = new Set(state.lockedTeamIds || []);
  stageScoreboard.innerHTML = teams
    .map(
      (t) => `
        <div class="score-tile ${t.id === activeTeamId ? 'buzzed' : ''} ${locked.has(t.id) ? 'locked' : ''}" style="--team-color:${escapeHtml(t.color)};">
          <div class="score-tile-name">
            ${teamMarkerHtml(t, 18)}
            <span>${escapeHtml(t.name)}</span>
          </div>
          <div class="score-tile-val">${t.score}</div>
        </div>
      `
    )
    .join('');
}

function render() {
  if (!state) return;
  document.getElementById('stage-pack-title').textContent = state.packMeta?.title || 'Trivia';
  document.getElementById('stage-room-code').textContent = state.code;

  if (state.phase === 'lobby') {
    currentRenderPhaseKey = 'lobby';
    renderLobby();
  } else if (state.phase === 'categories') {
    currentRenderPhaseKey = 'categories';
    renderCategories();
  } else if (state.phase === 'board') {
    currentRenderPhaseKey = 'board';
    renderBoard();
  } else if (state.phase === 'bonus') {
    currentRenderPhaseKey = 'bonus';
    renderBonus();
  } else if (state.phase === 'podium') {
    currentRenderPhaseKey = 'podium';
    renderPodium();
  } else {
    renderQuestion();
  }

  renderScoreboard();
  updateTimerUI();
}
