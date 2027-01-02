import { api, escapeHtml, getQueryParam, mediaIcon, MODE_LABELS, monitorServerStatus, teamMarkerHtml, toast } from './common.js';
import { sfx } from './sfx.js';
import { TriviaMediaPlayer } from './mediaPlayer.js';

const socket = io();

let roomCode = (getQueryParam('room') || '').toUpperCase().trim();
let hostToken = roomCode ? sessionStorage.getItem(`hostToken:${roomCode}`) : null;
let state = null;
let packs = [];
let qrUrl = '';
let hostPreviewPlayer = null;
let lastPreviewMediaKey = '';
let bootstrapped = false;
let bootstrapping = false;
let hostAttached = false;
let roomEnded = false;

const hostQueueContainer = document.getElementById('host-queue-container');
const buzzerJudgeSlot = document.getElementById('buzzer-judge-slot');
const hostMainCard = document.getElementById('host-main-card');
const hostMediaSection = document.getElementById('host-media-section');
const hostTeamsList = document.getElementById('host-teams-list');
const hostEvents = document.getElementById('host-events');
const hostPackSelect = document.getElementById('host-pack-select');

const endGameModal = document.getElementById('end-game-modal');
const hostEndedModal = document.getElementById('host-ended-modal');

async function bootstrap() {
  if (bootstrapping || roomEnded) return;
  bootstrapping = true;
  try {
    packs = await api('/api/packs');
    hostPackSelect.innerHTML = packs
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)} (${MODE_LABELS[p.mode] || p.mode} · ${p.questions.length})</option>`)
      .join('');

    if (!roomCode) {
      // Auto-create a fresh room with the first pack for instant frictionless startup
      const created = await api('/api/rooms', { method: 'POST', body: { packId: packs[0]?.id } });
      roomCode = created.code;
      hostToken = created.hostToken;
      sessionStorage.setItem(`hostToken:${roomCode}`, hostToken);
      history.replaceState({}, '', `/host?room=${encodeURIComponent(roomCode)}`);
    }

    bootstrapped = true;
    attachHost();
  } catch (err) {
    hostMainCard.innerHTML = `
      <div class="host-lobby-card" style="text-align:center;">
        <div class="badge badge-amber" style="align-self:center;">Waiting for Server</div>
        <p class="muted text-sm">${escapeHtml(err.message)}</p>
      </div>
    `;
    toast(err.message, 'error');
  } finally {
    bootstrapping = false;
  }
}

function attachHost() {
  socket.emit('host:attach', { roomCode, hostToken }, (res) => {
    if (!res?.ok) {
      hostAttached = false;
      toast(res?.error || 'Could not attach to room. Creating a new one…', 'error');
      sessionStorage.removeItem(`hostToken:${roomCode}`);
      roomCode = '';
      hostToken = null;
      bootstrap();
      return;
    }
    hostAttached = true;
    hostToken = res.hostToken;
    sessionStorage.setItem(`hostToken:${roomCode}`, hostToken);
    state = res.state;
    document.getElementById('host-room-code').textContent = state.code;
    document.getElementById('host-code-inline').textContent = state.code;
    document.getElementById('btn-open-stage').href = `/stage?room=${encodeURIComponent(state.code)}`;
    loadQr(state.code);
    render();
  });
}

socket.on('connect', () => {
  if (bootstrapped && roomCode && !roomEnded && !hostAttached) {
    attachHost();
  }
});

socket.on('disconnect', () => {
  hostAttached = false;
});

async function loadQr(code) {
  try {
    const info = await api(`/api/qr?room=${encodeURIComponent(code)}`);
    qrUrl = info.url;
    document.getElementById('host-qr-img').src = info.dataUrl;
    document.getElementById('host-join-url').textContent = info.url;
  } catch (_) {}
}

socket.on('state', (next) => {
  state = next;
  render();
});

socket.on('sfx', ({ name }) => {
  if (state?.settings?.soundEffects !== false) sfx.play(name);
});

socket.on('room:ended', (summary = {}) => {
  roomEnded = true;
  endGameModal.classList.add('hidden');
  if (hostPreviewPlayer) {
    hostPreviewPlayer.destroy();
    hostPreviewPlayer = null;
  }
  const packTitle = summary.packTitle ? `“${summary.packTitle}”` : 'this game';
  document.getElementById('host-ended-subtitle').textContent = `Room ${summary.code || roomCode} (${packTitle}) is closed. All players have been notified.`;
  const teams = Array.isArray(summary.teams) ? summary.teams : [];
  const standingsEl = document.getElementById('host-ended-standings');
  standingsEl.innerHTML = teams.length
    ? `
      <div class="panel-title" style="margin-bottom:4px;">Final Standings</div>
      ${teams
        .map(
          (t, idx) => `
            <div class="row-between" style="padding:7px 11px;border-radius:4px;background:var(--surface-inset);border-left:4px solid ${escapeHtml(t.color)};font-size:0.88rem;">
              <div class="row" style="gap:7px;min-width:0;">
                <span class="muted mono text-xs">${idx + 1}.</span>
                <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}</strong>
              </div>
              <span class="mono" style="font-weight:700;">${t.score}</span>
            </div>
          `
        )
        .join('')}
    `
    : `<div class="text-sm muted" style="text-align:center;">No teams joined this round.</div>`;
  hostEndedModal.classList.remove('hidden');
  sessionStorage.removeItem(`hostToken:${roomCode}`);
});

// Top bar actions
document.getElementById('btn-copy-join').addEventListener('click', () => {
  const txt = qrUrl || `${window.location.origin}/play?room=${roomCode}`;
  navigator.clipboard?.writeText(txt).then(
    () => toast('Join link copied!', 'success'),
    () => toast(txt, 'info', 4000)
  );
});

document.getElementById('btn-undo').addEventListener('click', () => {
  socket.emit('host:undo', {}, (res) => {
    if (res?.ok) toast(`Undid: ${res.description}`, 'info');
  });
});

// End game modal actions
document.getElementById('btn-end-game').addEventListener('click', () => {
  if (!state || roomEnded) return;
  endGameModal.classList.remove('hidden');
});
document.getElementById('btn-close-end-modal').addEventListener('click', () => {
  endGameModal.classList.add('hidden');
});
document.getElementById('btn-end-show-podium').addEventListener('click', () => {
  endGameModal.classList.add('hidden');
  socket.emit('host:setPhase', { phase: 'podium' }, () => {
    toast('Final podium is now live!', 'gold');
  });
});
document.getElementById('btn-end-close-room').addEventListener('click', () => {
  socket.emit('host:endGame', {}, (res) => {
    if (!res?.ok) toast(res?.error || 'Could not end game', 'error');
  });
});
document.getElementById('btn-host-new-room').addEventListener('click', () => {
  window.location.href = '/host';
});

// Pack switcher
document.getElementById('btn-load-pack-keep').addEventListener('click', () => {
  socket.emit('host:loadPack', { packId: hostPackSelect.value, keepScores: true }, () => {
    toast('Pack switched (scores kept)', 'success');
  });
});
document.getElementById('btn-load-pack-reset').addEventListener('click', () => {
  if (!confirm('Switch pack and reset all team scores to 0?')) return;
  socket.emit('host:loadPack', { packId: hostPackSelect.value, keepScores: false }, () => {
    toast('Pack switched & scores reset', 'gold');
  });
});

// Phase buttons
document.getElementById('btn-phase-lobby').addEventListener('click', () => socket.emit('host:setPhase', { phase: 'lobby' }));
document.getElementById('btn-phase-categories').addEventListener('click', () => socket.emit('host:setPhase', { phase: 'categories' }));
document.getElementById('btn-phase-board').addEventListener('click', () => socket.emit('host:setPhase', { phase: 'board' }));
document.getElementById('btn-phase-podium').addEventListener('click', () => socket.emit('host:setPhase', { phase: 'podium' }));

// Buzzer & Nav controls
document.getElementById('btn-prev-q').addEventListener('click', () => socket.emit('host:prevQuestion'));
document.getElementById('btn-next-q').addEventListener('click', () => {
  if (state?.phase === 'podium') {
    socket.emit('host:setPhase', { phase: 'lobby' });
  } else if (state?.phase === 'lobby' && !state?.currentQuestion && state?.mode === 'jeopardy') {
    socket.emit('host:setPhase', { phase: 'board' });
  } else {
    socket.emit('host:nextQuestion', { autoArm: false });
  }
});
document.getElementById('btn-arm-toggle').addEventListener('click', () => {
  sfx.unlock();
  socket.emit('host:armBuzzers', { armed: !state?.buzzerArmed });
});
document.getElementById('btn-reset-buzzers').addEventListener('click', () => {
  sfx.unlock();
  socket.emit('host:resetBuzzers', { armAfter: true });
});
document.getElementById('btn-dead-q').addEventListener('click', () => socket.emit('host:deadQuestion'));

// Timer controls
document.getElementById('btn-timer-start').addEventListener('click', () => {
  const secs = Number(document.getElementById('host-timer-input').value) || 12;
  socket.emit('host:timer', { action: 'start', seconds: state?.timer?.remaining > 0.4 && state.timer.remaining < state.timer.duration ? null : secs });
});
document.getElementById('btn-timer-pause').addEventListener('click', () => socket.emit('host:timer', { action: 'pause' }));
document.getElementById('btn-timer-reset').addEventListener('click', () => {
  const secs = Number(document.getElementById('host-timer-input').value) || 12;
  socket.emit('host:timer', { action: 'reset', seconds: secs });
});

setInterval(() => {
  const el = document.getElementById('host-timer-display');
  if (!state?.timer || !el) return;
  const rem = state.timer.running && state.timer.endsAt
    ? Math.max(0, (state.timer.endsAt - Date.now()) / 1000)
    : state.timer.remaining;
  el.textContent = `${Math.ceil(rem)}s`;
  el.style.color = state.timer.running && rem <= 4 ? 'var(--red)' : 'var(--cyan)';
}, 120);

// Remote Media Controls
document.getElementById('btn-media-play').addEventListener('click', () => socket.emit('host:media', { action: 'play' }));
document.getElementById('btn-media-pause').addEventListener('click', () => socket.emit('host:media', { action: 'pause' }));
document.getElementById('btn-media-replay').addEventListener('click', () => socket.emit('host:media', { action: 'replay' }));
document.getElementById('btn-media-reveal-video').addEventListener('click', () => {
  socket.emit('host:media', { action: 'toggleVideoReveal', revealVideo: !state?.mediaState?.revealVideo });
});
document.getElementById('btn-media-mute').addEventListener('click', () => {
  socket.emit('host:media', { action: 'setMuted', muted: !state?.mediaState?.muted });
});

// Rules & settings
document.getElementById('opt-lockout').addEventListener('change', (e) => {
  socket.emit('host:updateSettings', { lockoutMode: e.target.value });
});
document.getElementById('opt-neg').addEventListener('change', (e) => {
  socket.emit('host:updateSettings', { negPoints: Number(e.target.value) || 0 });
});
document.getElementById('opt-power').addEventListener('change', (e) => {
  socket.emit('host:updateSettings', { powerPoints: Number(e.target.value) || 15 });
});
document.getElementById('opt-show-stage').addEventListener('change', (e) => {
  socket.emit('host:updateSettings', { showPromptOnStage: e.target.checked });
});
document.getElementById('opt-show-phones').addEventListener('change', (e) => {
  socket.emit('host:updateSettings', { showPromptOnPhones: e.target.checked });
});
document.getElementById('opt-sfx').addEventListener('change', (e) => {
  sfx.setEnabled(e.target.checked);
  socket.emit('host:updateSettings', { soundEffects: e.target.checked });
});
document.getElementById('opt-teams-locked').addEventListener('change', (e) => {
  socket.emit('host:updateSettings', { teamsLocked: e.target.checked });
});
document.getElementById('btn-toggle-team-lock').addEventListener('click', () => {
  const next = !state?.settings?.teamsLocked;
  socket.emit('host:updateSettings', { teamsLocked: next }, () => {
    toast(next ? 'Teams locked — players cannot switch' : 'Teams unlocked', next ? 'gold' : 'info');
  });
});

// Add team
document.getElementById('add-team-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('input-add-team');
  const name = input.value.trim();
  if (!name) return;
  socket.emit('host:createTeam', { name }, (res) => {
    if (res?.ok) {
      input.value = '';
      toast(`Added team ${name}`, 'success');
    }
  });
});

document.getElementById('btn-reset-scores').addEventListener('click', () => {
  if (!confirm('Reset every team’s score to 0?')) return;
  socket.emit('host:resetScores');
});

// Keyboard shortcuts for snappy live hosting
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!state) return;
  if (e.code === 'Space') {
    if (!state.currentQuestion || state.phase === 'lobby' || state.phase === 'board' || state.phase === 'podium') return;
    e.preventDefault();
    socket.emit('host:armBuzzers', { armed: !state.buzzerArmed });
  } else if (e.key.toLowerCase() === 'c' && state.activeBuzz) {
    socket.emit('host:judge', { verdict: 'correct' });
  } else if (e.key.toLowerCase() === 'p' && state.activeBuzz && state.mode === 'quizbowl') {
    socket.emit('host:judge', { verdict: 'correct', isPower: true });
  } else if (e.key.toLowerCase() === 'w' && state.activeBuzz) {
    socket.emit('host:judge', { verdict: 'wrong' });
  } else if (e.key.toLowerCase() === 'r' && state.currentQuestion) {
    socket.emit('host:revealAnswer', { show: !state.answerRevealed });
  } else if (e.key.toLowerCase() === 'n') {
    socket.emit('host:nextQuestion', { autoArm: false });
  } else if (e.key.toLowerCase() === 'l' && state.currentQuestion?.clueSegments) {
    socket.emit('host:revealClue');
  }
});

// Render helpers
function renderQueueOrBoard() {
  const boardBtn = document.getElementById('btn-phase-board');
  boardBtn.classList.toggle('hidden', state.mode !== 'jeopardy');
  document.getElementById('queue-title').textContent = state.mode === 'jeopardy' ? 'Board Grid' : 'Question Queue';
  document.getElementById('queue-progress').textContent = `${state.answeredCount}/${state.packMeta?.questionCount || 0}`;

  if (state.mode === 'jeopardy' && state.board) {
    hostQueueContainer.innerHTML = `
      <div class="host-board-mini" style="--cols:${state.board.length};">
        ${state.board.map((col) => `<div class="cat">${escapeHtml(col.category)}</div>`).join('')}
        ${Array.from({ length: Math.max(...state.board.map((c) => c.clues.length), 0) })
          .map((_, rowIdx) =>
            state.board
              .map((col) => {
                const clue = col.clues[rowIdx];
                if (!clue) return `<div></div>`;
                return `<button type="button" class="${clue.answered ? 'done' : ''}" data-qid="${escapeHtml(clue.id)}" title="${clue.dailyDouble ? 'Daily Double!' : ''}">${clue.dailyDouble ? '★ ' : ''}${clue.hasMedia ? mediaIcon(clue.mediaKind) + ' ' : ''}${clue.points}</button>`;
              })
              .join('')
          )
          .join('')}
      </div>
    `;
  } else {
    hostQueueContainer.innerHTML = (state.questionList || [])
      .map(
        (item) => `
          <button type="button" class="q-queue-item ${item.id === state.currentQuestion?.id ? 'active' : ''} ${item.answered ? 'done' : ''}" data-qid="${escapeHtml(item.id)}">
            <div class="row-between">
              <span class="badge ${item.answered ? 'badge-green' : 'badge-violet'}" style="font-size:0.7rem;padding:2px 7px;">
                #${item.index + 1} · ${escapeHtml(item.category)}
              </span>
              <span class="mono text-xs" style="color:var(--gold);">
                ${item.hasMedia ? mediaIcon(item.mediaKind) + ' · ' : ''}${item.hasBonus ? 'BONUS · ' : ''}${item.points}
              </span>
            </div>
            <div class="text-xs muted" style="line-height:1.35;">${escapeHtml(item.promptPreview)}${item.promptPreview.length >= 90 ? '…' : ''}</div>
          </button>
        `
      )
      .join('');
  }

  hostQueueContainer.querySelectorAll('[data-qid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('host:selectQuestion', { questionId: btn.dataset.qid, autoArm: false });
    });
  });
}

function renderBuzzerJudge() {
  const b = state.activeBuzz;
  if (!b) {
    buzzerJudgeSlot.innerHTML = '';
    return;
  }
  const q = state.currentQuestion;
  const isQB = state.mode === 'quizbowl';
  const powerPts = q?.powerPoints ?? state.settings.powerPoints ?? 15;
  const stdPts = q?.points ?? state.settings.tossupPoints ?? 100;
  const negVal =
    state.mode === 'jeopardy'
      ? -Math.abs(stdPts)
      : state.mode === 'quizbowl'
        ? -Math.abs(q?.negPoints ?? state.settings.negPoints ?? 5)
        : -Math.abs(state.settings.negPoints || 0);

  buzzerJudgeSlot.innerHTML = `
    <div class="buzzer-judge-card">
      <div class="row-between" style="flex-wrap:wrap;">
        <div class="row" style="gap:12px;">
          ${teamMarkerHtml({ color: b.teamColor, emoji: b.teamEmoji, name: b.teamName }, 34)}
          <div>
            <div class="text-xs mono" style="text-transform:uppercase;letter-spacing:0.1em;color:var(--vermilion-dark);font-weight:700;">Buzzed First · +${(b.deltaMs / 1000).toFixed(2)}s</div>
            <div style="font-family:var(--font-display);font-size:1.5rem;font-weight:800;">${escapeHtml(b.teamName)} <span class="muted" style="font-weight:500;font-size:1.05rem;">(${escapeHtml(b.playerName)})</span></div>
          </div>
        </div>
        <button id="judge-clear" class="btn btn-sm btn-ghost">Dismiss</button>
      </div>
      <div class="row-wrap" style="gap:8px;">
        <button id="judge-correct" class="btn btn-green btn-lg" style="flex:1;">Correct (+${stdPts})</button>
        ${isQB ? `<button id="judge-power" class="btn btn-gold btn-lg">Power (+${powerPts})</button>` : ''}
        <button id="judge-wrong" class="btn btn-red btn-lg" style="flex:1;">Wrong (${negVal})</button>
      </div>
    </div>
  `;

  document.getElementById('judge-correct').addEventListener('click', () => socket.emit('host:judge', { verdict: 'correct' }));
  document.getElementById('judge-wrong').addEventListener('click', () => socket.emit('host:judge', { verdict: 'wrong' }));
  document.getElementById('judge-clear').addEventListener('click', () => socket.emit('host:judge', { verdict: 'clear' }));
  document.getElementById('judge-power')?.addEventListener('click', () => socket.emit('host:judge', { verdict: 'correct', isPower: true }));
}

function renderMainCard() {
  const q = state.currentQuestion;
  if (state.phase === 'bonus' && state.bonus) {
    const b = state.bonus;
    hostMainCard.innerHTML = `
      <div class="row-between">
        <span class="badge badge-gold">Bonus — ${escapeHtml(b.teamName)}</span>
        <button id="btn-end-bonus" class="btn btn-sm btn-gold">Next Toss-Up</button>
      </div>
      <div class="host-prompt-text">${escapeHtml(b.leadin)}</div>
      <div class="col" style="gap:10px;">
        ${b.parts
          .map(
            (pt, idx) => `
              <div class="panel-solid col" style="gap:8px;padding:12px;">
                <div class="row-between">
                  <span class="badge">Part ${idx + 1} · ${pt.points} pts</span>
                  <div class="row" style="gap:6px;">
                    <button class="btn btn-sm ${pt.awarded === true ? 'btn-green' : 'btn-outline'}" data-bp-idx="${idx}" data-bp-ok="1">+${pt.points}</button>
                    <button class="btn btn-sm ${pt.awarded === false ? 'btn-red' : 'btn-outline'}" data-bp-idx="${idx}" data-bp-ok="0">0</button>
                  </div>
                </div>
                <div style="font-size:0.96rem;">${escapeHtml(pt.prompt)}</div>
                <div class="text-sm" style="color:var(--green);"><strong>Answer:</strong> ${escapeHtml(pt.answer)}</div>
              </div>
            `
          )
          .join('')}
      </div>
    `;
    document.getElementById('btn-end-bonus').addEventListener('click', () => socket.emit('host:nextQuestion', { autoArm: false }));
    hostMainCard.querySelectorAll('[data-bp-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('host:judgeBonusPart', { partIndex: Number(btn.dataset.bpIdx), awarded: btn.dataset.bpOk === '1' });
      });
    });
    return;
  }

  if (state.phase === 'categories') {
    const cats = state.categories || [];
    const maxVotes = Math.max(0, ...cats.map((c) => c.votes || 0));
    const topCats = maxVotes > 0 ? cats.filter((c) => c.votes === maxVotes && c.remaining > 0) : [];
    const totalVotes = cats.reduce((sum, c) => sum + (c.votes || 0), 0);
    hostMainCard.innerHTML = `
      <div class="host-lobby-card" style="padding:12px 6px;">
        <div class="row-between" style="flex-wrap:wrap;gap:8px;">
          <div>
            <div class="row-wrap" style="gap:6px;margin-bottom:4px;">
              <span class="badge badge-cyan">Players Choosing</span>
              <span class="badge">${totalVotes} vote${totalVotes === 1 ? '' : 's'}</span>
            </div>
            <h2 style="font-size:1.35rem;font-weight:800;">Category Selection</h2>
            <p class="muted text-sm mt-1">Players can tap a category on their phone. Click any category below to launch its next question.</p>
          </div>
          <div class="row-wrap" style="gap:6px;">
            ${topCats.length ? `<button id="btn-pick-top-cat" class="btn btn-sm btn-gold">Play “${escapeHtml(topCats[0].category)}” (${topCats[0].votes})</button>` : ''}
            <button id="btn-clear-cat-votes" class="btn btn-sm btn-outline" ${totalVotes === 0 ? 'disabled' : ''}>Clear Votes</button>
            <button id="btn-cat-back-lobby" class="btn btn-sm btn-ghost">Lobby</button>
          </div>
        </div>
        ${cats.length
          ? `<div class="host-cat-grid">
              ${cats
                .map(
                  (c) => `
                    <button type="button" class="host-cat-card ${maxVotes > 0 && c.votes === maxVotes && c.remaining > 0 ? 'top-voted' : ''}" data-pick-cat="${escapeHtml(c.category)}" ${c.remaining === 0 ? 'disabled' : ''}>
                      <div class="row-between" style="gap:6px;">
                        <strong style="font-size:0.98rem;">${escapeHtml(c.category)}</strong>
                        <span class="badge ${c.votes > 0 ? 'badge-cyan' : ''}">${c.votes} vote${c.votes === 1 ? '' : 's'}</span>
                      </div>
                      <div class="text-xs muted">${c.remaining}/${c.total} left · ${c.minPoints === c.maxPoints ? `${c.minPoints} pts` : `${c.minPoints}–${c.maxPoints} pts`}</div>
                      ${c.voters.length
                        ? `<div class="host-cat-voters">
                            ${c.voters.map((v) => `<span class="host-voter-pill" style="--voter-color:${escapeHtml(v.teamColor)};">${escapeHtml(v.playerName)}</span>`).join('')}
                          </div>`
                        : `<div class="text-xs muted" style="opacity:0.7;">${c.remaining === 0 ? 'Completed' : 'No votes yet'}</div>`}
                    </button>
                  `
                )
                .join('')}
            </div>`
          : `<div class="muted text-sm" style="text-align:center;padding:20px 0;">No categories in this pack yet.</div>`}
      </div>
    `;
    document.getElementById('btn-pick-top-cat')?.addEventListener('click', () => {
      if (topCats[0]) socket.emit('host:pickCategory', { category: topCats[0].category, autoArm: false });
    });
    document.getElementById('btn-clear-cat-votes')?.addEventListener('click', () => {
      socket.emit('host:clearCategoryVotes');
    });
    document.getElementById('btn-cat-back-lobby')?.addEventListener('click', () => {
      socket.emit('host:setPhase', { phase: 'lobby' });
    });
    hostMainCard.querySelectorAll('[data-pick-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('host:pickCategory', { category: btn.dataset.pickCat, autoArm: false });
      });
    });
    return;
  }

  if (state.phase === 'board') {
    const board = state.board || [];
    hostMainCard.innerHTML = `
      <div class="host-lobby-card" style="padding:12px 6px;">
        <div class="row-between" style="flex-wrap:wrap;gap:8px;">
          <div>
            <h2 style="font-size:1.35rem;font-weight:800;">Pick a Clue to Start the Round</h2>
            <p class="muted text-sm mt-1">Showing the Jeopardy board on Stage. Click any dollar value below (or in the sidebar) to open that clue.</p>
          </div>
          <button id="btn-board-lobby" class="btn btn-sm btn-outline">Show Lobby / QR</button>
        </div>
        ${board.length
          ? `<div class="host-board-mini" style="--cols:${board.length};gap:6px;">
              ${board.map((col) => `<div class="cat" style="padding:8px 4px;font-size:0.72rem;">${escapeHtml(col.category)}</div>`).join('')}
              ${Array.from({ length: Math.max(...board.map((c) => c.clues.length), 0) })
                .map((_, rowIdx) =>
                  board
                    .map((col) => {
                      const clue = col.clues[rowIdx];
                      if (!clue) return `<div></div>`;
                      return `<button type="button" class="${clue.answered ? 'done' : ''}" style="padding:14px 4px;font-size:0.95rem;" data-center-qid="${escapeHtml(clue.id)}" title="${clue.dailyDouble ? 'Daily Double!' : ''}">${clue.dailyDouble ? '★ ' : ''}${clue.hasMedia ? mediaIcon(clue.mediaKind) + ' ' : ''}${clue.points}</button>`;
                    })
                    .join('')
                )
                .join('')}
            </div>`
          : `<div class="muted text-sm" style="text-align:center;padding:20px 0;">No clues in this pack yet.</div>`}
      </div>
    `;
    document.getElementById('btn-board-lobby')?.addEventListener('click', () => socket.emit('host:setPhase', { phase: 'lobby' }));
    hostMainCard.querySelectorAll('[data-center-qid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('host:selectQuestion', { questionId: btn.dataset.centerQid, autoArm: false });
      });
    });
    return;
  }
  if (state.phase === 'podium') {
    hostMainCard.innerHTML = `
      <div class="host-lobby-card" style="text-align:center;align-items:center;">
        <div class="badge badge-gold">Final Standings Live</div>
        <h2 style="font-size:1.6rem;font-weight:800;">Champions Podium is on Stage</h2>
        <p class="muted text-sm" style="max-width:440px;">Players have been notified that the game is finished. Play another pack, return to the lobby, or close the room.</p>
        <div class="row-wrap" style="justify-content:center;gap:8px;">
          <button id="btn-podium-lobby" class="btn btn-outline">Back to Lobby</button>
          <button id="btn-podium-restart" class="btn btn-cyan">Play Again (Zero Scores)</button>
          <button id="btn-podium-end" class="btn btn-red">End &amp; Close Room</button>
        </div>
      </div>
    `;
    document.getElementById('btn-podium-lobby')?.addEventListener('click', () => socket.emit('host:setPhase', { phase: 'lobby' }));
    document.getElementById('btn-podium-restart')?.addEventListener('click', () => {
      if (!confirm('Restart this pack and reset all team scores to 0?')) return;
      socket.emit('host:loadPack', { packId: state.packMeta?.id || hostPackSelect.value, keepScores: false });
    });
    document.getElementById('btn-podium-end')?.addEventListener('click', () => {
      socket.emit('host:endGame', {}, (res) => {
        if (!res?.ok) toast(res?.error || 'Could not end game', 'error');
      });
    });
    return;
  }
  if (!q) {
    const teamCount = state.teams?.length || 0;
    const playerCount = state.connectedPlayersCount || 0;
    const qCount = state.packMeta?.questionCount || 0;
    const isJeopardy = state.mode === 'jeopardy';
    const joinText = qrUrl || `${window.location.origin}/play?room=${state.code}`;
    hostMainCard.innerHTML = `
      <div class="host-lobby-card">
        <div class="host-lobby-header">
          <div class="row-wrap" style="gap:8px;">
            <span class="badge badge-gold">Step 1–3 · Lobby Open</span>
            <span class="badge badge-green">${teamCount} team${teamCount === 1 ? '' : 's'} · ${playerCount} online</span>
          </div>
          <h2>Ready to start “${escapeHtml(state.packMeta?.title || 'Trivia Night')}”?</h2>
          <p class="muted text-sm">${escapeHtml(MODE_LABELS[state.mode] || state.mode)} · ${qCount} question${qCount === 1 ? '' : 's'}. Players see the lobby screen until you start.</p>
        </div>
        <ol class="host-start-steps">
          <li class="host-start-step">
            <span class="host-start-num">Step 1 · Join</span>
            <strong>Invite players</strong>
            <span>Share room code <strong class="mono">${escapeHtml(state.code)}</strong> or the QR code on the left.<br /><span class="mono text-xs muted">${escapeHtml(joinText)}</span></span>
          </li>
          <li class="host-start-step">
            <span class="host-start-num">Step 2 · Optional</span>
            <strong>Open Stage Screen</strong>
            <span>Put the TV/projector view on a second screen so everyone sees clues &amp; standings.</span>
          </li>
          <li class="host-start-step">
            <span class="host-start-num">Step 3 · Begin</span>
            <strong>${isJeopardy ? 'Open the board' : 'Start Question 1'}</strong>
            <span>${isJeopardy ? 'Click below to show the category board, then pick any clue.' : 'Press Start Game below to put Question 1 on stage, then open buzzers.'}</span>
          </li>
        </ol>
        <div class="host-start-cta">
          <div class="row-wrap" style="gap:8px;">
            <button id="btn-lobby-start" class="btn btn-gold btn-lg" ${qCount === 0 ? 'disabled' : ''}>
              ${isJeopardy ? 'Show Board & Start' : 'Start Game (Question 1)'}
            </button>
            <button id="btn-lobby-categories" class="btn btn-cyan" ${qCount === 0 ? 'disabled' : ''}>Let Players Pick Category</button>
            <a href="/stage?room=${encodeURIComponent(state.code)}" target="_blank" class="btn btn-violet">Open Stage Screen</a>
          </div>
          <span class="text-xs muted">Or press <span class="badge mono">N</span> to start</span>
        </div>
      </div>
    `;
    document.getElementById('btn-lobby-categories')?.addEventListener('click', () => {
      sfx.unlock();
      socket.emit('host:setPhase', { phase: 'categories' });
    });
    document.getElementById('btn-lobby-start')?.addEventListener('click', () => {
      sfx.unlock();
      if (isJeopardy) {
        socket.emit('host:setPhase', { phase: 'board' });
      } else {
        socket.emit('host:nextQuestion', { autoArm: false });
      }
    });
    return;
  }

  const clueHtml = Array.isArray(q.clueSegments) && q.clueSegments.length > 0
    ? `
      <div class="col" style="gap:8px;">
        <div class="row-between">
          <span class="panel-title">Progressive Clues (Quiz Bowl)</span>
          <div class="row" style="gap:6px;">
            <button id="btn-next-clue" class="btn btn-sm btn-violet">Reveal Next Clue (L)</button>
            <button id="btn-all-clues" class="btn btn-sm btn-outline">Show All</button>
          </div>
        </div>
        ${q.clueSegments
          .map(
            (seg, i) => `
              <div class="host-clue-row ${i <= q.revealedClueIndex ? 'shown' : ''}">
                <span class="badge ${i <= q.revealedClueIndex ? 'badge-violet' : ''}" style="font-size:0.68rem;margin-right:6px;">${i <= q.revealedClueIndex ? 'ON STAGE' : 'HIDDEN'}</span>
                ${escapeHtml(seg).replace('(*)', '<strong style="color:var(--gold-bright);">(*)</strong>')}
              </div>
            `
          )
          .join('')}
      </div>
    `
    : `<div class="host-prompt-text">${escapeHtml(q.prompt).replace('(*)', '<strong style="color:var(--gold-bright);">(*)</strong>')}</div>`;

  const ddHtml = q.dailyDouble
    ? `
      <div class="panel-solid col" style="gap:8px;border-color:var(--gold);background:var(--gold-soft);">
        <div class="badge badge-gold" style="align-self:flex-start;">DAILY DOUBLE</div>
        <div class="row-wrap" style="gap:8px;">
          <select id="dd-team-select" class="select" style="flex:1;min-width:140px;">
            <option value="">Select team...</option>
            ${(state.teams || []).map((t) => `<option value="${escapeHtml(t.id)}" ${state.dailyDoubleTeamId === t.id ? 'selected' : ''}>${escapeHtml(t.name)} (${t.score})</option>`).join('')}
          </select>
          <input id="dd-wager-input" type="number" min="0" step="100" class="input mono" style="width:120px;" placeholder="Wager" value="${state.dailyDoubleWager ?? q.basePoints}" />
          <button id="btn-dd-set" class="btn btn-sm btn-gold">Lock Wager</button>
        </div>
        ${state.dailyDoubleWager !== null && state.dailyDoubleTeamId ? `
          <div class="row" style="gap:8px;">
            <button id="btn-dd-correct" class="btn btn-sm btn-green" style="flex:1;">Correct (+${state.dailyDoubleWager})</button>
            <button id="btn-dd-wrong" class="btn btn-sm btn-red" style="flex:1;">Wrong (-${state.dailyDoubleWager})</button>
          </div>
        ` : ''}
      </div>
    `
    : '';

  hostMainCard.innerHTML = `
    ${ddHtml}
    ${clueHtml}
    <div class="host-answer-box">
      <div class="row-between" style="flex-wrap:wrap;gap:8px;">
        <div>
          <div class="text-xs mono" style="text-transform:uppercase;letter-spacing:0.1em;color:var(--green);font-weight:700;">Answer (Host Only Until Revealed)</div>
          <div style="font-family:var(--font-display);font-size:1.35rem;font-weight:800;margin-top:2px;">${escapeHtml(q.answer)}</div>
          ${q.acceptNotes ? `<div class="text-xs muted mt-1">${escapeHtml(q.acceptNotes)}</div>` : ''}
        </div>
        <div class="row-wrap" style="gap:6px;">
          <button id="btn-reveal-answer" class="btn btn-sm ${state.answerRevealed ? 'btn-green' : 'btn-outline'}">
            ${state.answerRevealed ? 'Revealed on Stage' : 'Reveal Answer (R)'}
          </button>
          ${state.bonus && state.phase !== 'bonus' ? `<button id="btn-start-bonus" class="btn btn-sm btn-gold">Start Bonus</button>` : ''}
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-next-clue')?.addEventListener('click', () => socket.emit('host:revealClue'));
  document.getElementById('btn-all-clues')?.addEventListener('click', () => socket.emit('host:revealClue', { all: true }));
  document.getElementById('btn-reveal-answer')?.addEventListener('click', () => socket.emit('host:revealAnswer', { show: !state.answerRevealed }));
  document.getElementById('btn-start-bonus')?.addEventListener('click', () => socket.emit('host:startBonus'));

  document.getElementById('btn-dd-set')?.addEventListener('click', () => {
    const teamId = document.getElementById('dd-team-select').value;
    const wager = Number(document.getElementById('dd-wager-input').value) || 0;
    socket.emit('host:setDailyDouble', { teamId, wager });
  });
  document.getElementById('btn-dd-correct')?.addEventListener('click', () => socket.emit('host:awardDailyDouble', { correct: true }));
  document.getElementById('btn-dd-wrong')?.addEventListener('click', () => socket.emit('host:awardDailyDouble', { correct: false }));
}

function renderHostMedia() {
  const q = state.currentQuestion;
  if (!q?.hasMedia || !q.media) {
    hostMediaSection.classList.add('hidden');
    if (hostPreviewPlayer) {
      hostPreviewPlayer.destroy();
      hostPreviewPlayer = null;
      lastPreviewMediaKey = '';
    }
    return;
  }

  hostMediaSection.classList.remove('hidden');
  document.getElementById('host-media-kind').textContent = mediaIcon(q.media.kind);
  document.getElementById('host-media-label').textContent = q.media.label || 'Clip synced to Stage Display';

  const revealBtn = document.getElementById('btn-media-reveal-video');
  const isVideoLike = q.media.kind === 'video' || q.media.kind === 'youtube';
  revealBtn.classList.toggle('hidden', !isVideoLike);
  revealBtn.textContent = state.mediaState?.revealVideo ? 'Hide Video (Blind)' : 'Reveal Video';

  document.getElementById('btn-media-mute').textContent = state.mediaState?.muted ? 'Unmute Stage' : 'Mute Stage';

  const key = `${q.id}|${q.media.url}|${q.media.startTime}|${q.media.endTime}`;
  if (key !== lastPreviewMediaKey) {
    lastPreviewMediaKey = key;
    const previewContainer = document.getElementById('host-media-preview');
    if (!hostPreviewPlayer) hostPreviewPlayer = new TriviaMediaPlayer(previewContainer, { isHost: true });
    hostPreviewPlayer.render(q.media, { revealVideo: true, muted: false });
  }
}

function renderTeams() {
  const teams = state.teams || [];
  const locked = new Set(state.lockedTeamIds || []);
  hostTeamsList.innerHTML = teams.length
    ? teams
        .map(
          (t) => `
            <div class="host-team-card ${locked.has(t.id) ? 'locked' : ''}" style="--team-color:${escapeHtml(t.color)};">
              <div class="row-between">
                <div class="row" style="gap:7px;min-width:0;">
                  ${teamMarkerHtml(t, 20)}
                  <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}</strong>
                  ${locked.has(t.id) ? `<span class="badge badge-red" style="font-size:0.62rem;padding:1px 5px;">OUT</span>` : ''}
                </div>
                <span class="mono" style="font-size:1.25rem;font-weight:700;">${t.score}</span>
              </div>
              <div class="row-wrap" style="gap:4px;">
                ${(t.members || [])
                  .map(
                    (m) => `
                      <span class="member-pill" title="${m.buzzCount} buzzes, ${m.correctCount} correct">
                        <span class="${m.connected ? 'online' : 'offline'}"></span>
                        ${escapeHtml(m.name)}
                        <button type="button" data-kick="${escapeHtml(m.id)}" style="background:none;border:0;color:var(--text-muted);cursor:pointer;padding:0 2px;font-size:0.7rem;" title="Remove player">✕</button>
                      </span>
                    `
                  )
                  .join('') || `<span class="text-xs muted">No players</span>`}
              </div>
              <div class="row-between" style="gap:4px;">
                <div class="row" style="gap:4px;">
                  <button type="button" class="btn btn-sm btn-outline" style="padding:3px 7px;font-size:0.74rem;" data-adj-team="${escapeHtml(t.id)}" data-adj-delta="${state.mode === 'quizbowl' ? -5 : -50}">-${state.mode === 'quizbowl' ? 5 : 50}</button>
                  <button type="button" class="btn btn-sm btn-outline" style="padding:3px 7px;font-size:0.74rem;" data-adj-team="${escapeHtml(t.id)}" data-adj-delta="${state.mode === 'quizbowl' ? 10 : 100}">+${state.mode === 'quizbowl' ? 10 : 100}</button>
                </div>
                <button type="button" class="btn btn-sm btn-ghost" style="padding:3px 6px;font-size:0.72rem;color:var(--text-muted);" data-del-team="${escapeHtml(t.id)}">Remove</button>
              </div>
            </div>
          `
        )
        .join('')
    : `<div class="muted text-sm">No teams yet. Players can create teams from their phone, or add one above!</div>`;

  hostTeamsList.querySelectorAll('[data-adj-team]').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('host:adjustScore', { teamId: btn.dataset.adjTeam, delta: Number(btn.dataset.adjDelta), reason: 'manual' });
    });
  });
  hostTeamsList.querySelectorAll('[data-del-team]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (confirm('Remove this team?')) socket.emit('host:deleteTeam', { teamId: btn.dataset.delTeam });
    });
  });
  hostTeamsList.querySelectorAll('[data-kick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('host:kickPlayer', { playerId: btn.dataset.kick });
    });
  });
}

function render() {
  if (!state) return;

  if (state.packMeta?.id) hostPackSelect.value = state.packMeta.id;
  document.getElementById('host-mode-badge').textContent = MODE_LABELS[state.mode] || state.mode;
  document.getElementById('host-online-count').textContent = `${state.connectedPlayersCount || 0} online`;

  const undoBtn = document.getElementById('btn-undo');
  undoBtn.disabled = !state.canUndo;
  undoBtn.title = state.lastUndoDescription ? `Undo: ${state.lastUndoDescription}` : 'Nothing to undo';

  const armBtn = document.getElementById('btn-arm-toggle');
  if (state.buzzerArmed) {
    armBtn.className = 'btn btn-red';
    armBtn.textContent = 'Lock Buzzers (Space)';
  } else {
    armBtn.className = 'btn btn-green';
    armBtn.textContent = 'Open Buzzers (Space)';
  }

  const q = state.currentQuestion;
  const hasActiveQ = Boolean(q && (state.phase === 'question' || state.phase === 'bonus' || state.phase === 'reveal'));
  const isLobby = state.phase === 'lobby' && !q;
  const isLastQ = Boolean(q && state.mode !== 'jeopardy' && q.index + 1 >= q.total);

  const prevBtn = document.getElementById('btn-prev-q');
  const nextBtn = document.getElementById('btn-next-q');
  prevBtn.disabled = !hasActiveQ || (q && q.index <= 0);
  if (isLobby) {
    nextBtn.textContent = state.mode === 'jeopardy' ? 'Show Board →' : 'Start Game →';
    nextBtn.className = 'btn btn-sm btn-green';
    nextBtn.disabled = (state.packMeta?.questionCount || 0) === 0;
  } else if (state.phase === 'podium') {
    nextBtn.textContent = 'Back to Lobby';
    nextBtn.className = 'btn btn-sm btn-outline';
    nextBtn.disabled = false;
  } else if (isLastQ) {
    nextBtn.textContent = 'Finish → Podium';
    nextBtn.className = 'btn btn-sm btn-violet';
    nextBtn.disabled = false;
  } else {
    nextBtn.textContent = state.mode === 'jeopardy' ? 'Back to Board' : 'Next Question';
    nextBtn.className = 'btn btn-sm btn-gold';
    nextBtn.disabled = false;
  }

  document.getElementById('btn-arm-toggle').disabled = !hasActiveQ;
  document.getElementById('btn-reset-buzzers').disabled = !hasActiveQ;
  document.getElementById('btn-dead-q').disabled = !hasActiveQ;
  document.getElementById('btn-timer-start').disabled = !hasActiveQ;
  document.getElementById('btn-timer-pause').disabled = !hasActiveQ;
  document.getElementById('btn-timer-reset').disabled = !hasActiveQ;

  document.getElementById('ctrl-cat').textContent = q ? q.category : state.phase.toUpperCase();
  document.getElementById('ctrl-pts').textContent = q ? `${q.points} PTS` : `${state.answeredCount} done`;
  document.getElementById('ctrl-buzz-state').textContent = state.activeBuzz
    ? `Locked: ${state.activeBuzz.teamName}`
    : state.buzzerArmed
      ? 'Buzzers LIVE'
      : 'Buzzers Locked';

  // Sync settings controls
  document.getElementById('opt-lockout').value = state.settings.lockoutMode || 'team';
  document.getElementById('opt-neg').value = state.settings.negPoints ?? 0;
  document.getElementById('opt-power').value = state.settings.powerPoints ?? 15;
  document.getElementById('opt-show-stage').checked = state.settings.showPromptOnStage !== false;
  document.getElementById('opt-show-phones').checked = Boolean(state.settings.showPromptOnPhones);
  document.getElementById('opt-sfx').checked = state.settings.soundEffects !== false;
  const teamsLocked = Boolean(state.settings.teamsLocked);
  document.getElementById('opt-teams-locked').checked = teamsLocked;
  const lockBtn = document.getElementById('btn-toggle-team-lock');
  if (lockBtn) {
    lockBtn.textContent = teamsLocked ? 'Teams Locked' : 'Lock Teams';
    lockBtn.classList.toggle('btn-lock-active', teamsLocked);
    lockBtn.classList.toggle('btn-outline', !teamsLocked);
  }
  sfx.setEnabled(state.settings.soundEffects !== false);

  renderQueueOrBoard();
  renderBuzzerJudge();
  renderMainCard();
  renderHostMedia();
  renderTeams();

  hostEvents.innerHTML = (state.events || [])
    .map((ev) => `<div class="event-item ${escapeHtml(ev.kind)}">${escapeHtml(ev.text)}</div>`)
    .join('');
}

monitorServerStatus({
  socket,
  onReady: () => {
    if (!bootstrapped && !roomEnded) {
      bootstrap();
    } else if (roomCode && !roomEnded && socket.connected && !hostAttached) {
      attachHost();
    }
  },
});

bootstrap();
