import { api, escapeHtml, getQueryParam, monitorServerStatus, TEAM_PALETTE, teamMarkerHtml, toast } from './common.js';
import { sfx } from './sfx.js';

const socket = io();

const STORAGE_KEY = 'buzzstage_player_session';
let saved = {};
try {
  saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
} catch (_) {
  saved = {};
}

let state = null;
let myPlayerId = saved.playerId || null;
let currentRoomCode = (getQueryParam('room') || saved.roomCode || '').toUpperCase().trim();
let selectedTeamId = null;
let selectedPalette = TEAM_PALETTE[0];
let timerInterval = null;
let lastBuzzStateKey = '';
let lastPhase = null;
let serverOnline = true;

// DOM refs
const joinScreen = document.getElementById('join-screen');
const buzzerScreen = document.getElementById('buzzer-screen');
const endedScreen = document.getElementById('ended-screen');
const inputRoom = document.getElementById('input-room');
const inputName = document.getElementById('input-name');
const inputNewTeam = document.getElementById('input-new-team');
const existingTeamsWrap = document.getElementById('existing-teams-wrap');
const existingTeamsGrid = document.getElementById('existing-teams-grid');
const swatchRow = document.getElementById('swatch-row');
const joinError = document.getElementById('join-error');
const btnJoin = document.getElementById('btn-join');

const buzzerWrap = document.getElementById('buzzer-wrap');
const buzzerStage = document.getElementById('buzzer-stage');
const categoryPickerCard = document.getElementById('category-picker-card');
const categoryPickerSub = document.getElementById('category-picker-sub');
const playerCategoryGrid = document.getElementById('player-category-grid');
const btnOpenTeamModal = document.getElementById('btn-open-team-modal');
const buzzerBtn = document.getElementById('buzzer-btn');
const buzzerIcon = document.getElementById('buzzer-icon');
const buzzerLabel = document.getElementById('buzzer-label');
const buzzerSub = document.getElementById('buzzer-sub');
const buzzerCaption = document.getElementById('buzzer-caption');

const teamModal = document.getElementById('team-modal');

// Init form values
if (currentRoomCode) inputRoom.value = currentRoomCode;
if (saved.name) inputName.value = saved.name;

// Render palette swatches
function renderSwatches() {
  swatchRow.innerHTML = TEAM_PALETTE.map(
    (p, idx) => `
      <button type="button" class="swatch-btn ${p.color === selectedPalette.color ? 'selected' : ''}" data-idx="${idx}" style="background:${p.color};">
        ${p.emoji}
      </button>
    `
  ).join('');
  swatchRow.querySelectorAll('.swatch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedPalette = TEAM_PALETTE[Number(btn.dataset.idx)];
      renderSwatches();
    });
  });
}
renderSwatches();

// Fetch teams for room code preview on join screen
let previewTimer = null;
async function previewRoomTeams(code) {
  const clean = (code || '').toUpperCase().trim();
  if (clean.length !== 4) {
    existingTeamsWrap.classList.add('hidden');
    return;
  }
  try {
    const info = await api(`/api/rooms/${encodeURIComponent(clean)}`);
    if (info.teams && info.teams.length > 0) {
      existingTeamsWrap.classList.remove('hidden');
      existingTeamsGrid.innerHTML = info.teams
        .map(
          (t) => `
            <button type="button" class="team-chip ${selectedTeamId === t.id ? 'selected' : ''}" data-team="${escapeHtml(t.id)}" style="--chip-color:${escapeHtml(t.color)};">
              ${teamMarkerHtml(t, 26)}
              <span style="min-width:0;overflow:hidden;">
                <strong style="display:block;font-size:0.86rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}</strong>
                <span class="text-xs muted">${t.members.length} player${t.members.length === 1 ? '' : 's'}</span>
              </span>
            </button>
          `
        )
        .join('');
      existingTeamsGrid.querySelectorAll('.team-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          selectedTeamId = selectedTeamId === chip.dataset.team ? null : chip.dataset.team;
          if (selectedTeamId) inputNewTeam.value = '';
          previewRoomTeams(clean);
        });
      });
    } else {
      existingTeamsWrap.classList.add('hidden');
    }
  } catch (_) {
    existingTeamsWrap.classList.add('hidden');
  }
}

inputRoom.addEventListener('input', () => {
  const code = inputRoom.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  inputRoom.value = code;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => previewRoomTeams(code), 200);
});

inputNewTeam.addEventListener('input', () => {
  if (inputNewTeam.value.trim()) {
    selectedTeamId = null;
    existingTeamsGrid.querySelectorAll('.team-chip').forEach((c) => c.classList.remove('selected'));
  }
});

if (currentRoomCode.length === 4) {
  previewRoomTeams(currentRoomCode);
}

function showJoinError(msg) {
  joinError.textContent = msg;
  joinError.classList.remove('hidden');
}

function clearJoinError() {
  joinError.classList.add('hidden');
}

function clearSession({ clearRoomInput = false } = {}) {
  saved = {};
  myPlayerId = null;
  currentRoomCode = '';
  selectedTeamId = null;
  state = null;
  lastPhase = null;
  lastBuzzStateKey = '';
  localStorage.removeItem(STORAGE_KEY);
  if (clearRoomInput) {
    inputRoom.value = '';
    inputNewTeam.value = '';
    existingTeamsWrap.classList.add('hidden');
  }
  if (window.location.search) {
    history.replaceState({}, '', '/play');
  }
}

function showJoinScreen({ message = '', type = 'info' } = {}) {
  teamModal.classList.add('hidden');
  buzzerScreen.classList.add('hidden');
  endedScreen.classList.add('hidden');
  joinScreen.classList.remove('hidden');
  if (message) {
    if (type === 'error') showJoinError(message);
    toast(message, type, 3200);
  }
}

function showEndedScreen(summary = {}) {
  const prevTeamId = findMyTeam().team?.id || null;
  teamModal.classList.add('hidden');
  joinScreen.classList.add('hidden');
  buzzerScreen.classList.add('hidden');
  endedScreen.classList.remove('hidden');

  const packTitle = summary.packTitle ? `“${summary.packTitle}”` : 'the game';
  document.getElementById('ended-title').textContent = 'Game Ended';
  document.getElementById('ended-subtitle').textContent = `The host has ended ${packTitle}.`;

  const teams = Array.isArray(summary.teams) ? summary.teams : [];
  const standingsEl = document.getElementById('ended-standings');
  if (teams.length > 0) {
    standingsEl.innerHTML = `
      <div class="panel-title" style="margin-bottom:4px;">Final Standings</div>
      ${teams
        .map(
          (t, idx) => `
            <div class="mini-score-row" style="--team-color:${escapeHtml(t.color)};${prevTeamId === t.id ? 'border:1px solid var(--gold-bright);background:var(--gold-soft);' : ''}">
              <div class="row" style="gap:7px;min-width:0;">
                <span class="muted mono text-xs">${idx + 1}.</span>
                <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}${prevTeamId === t.id ? ' (You)' : ''}</strong>
              </div>
              <span class="mono" style="font-weight:700;">${t.score}</span>
            </div>
          `
        )
        .join('')}
    `;
  } else {
    standingsEl.innerHTML = '';
  }

  clearSession({ clearRoomInput: true });
  toast('The host ended the game.', 'gold', 4500);
  if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
}

function joinRoom({ auto = false } = {}) {
  const roomCode = inputRoom.value.trim().toUpperCase();
  const name = inputName.value.trim();
  const newTeamName = inputNewTeam.value.trim();

  if (roomCode.length !== 4) {
    if (!auto) showJoinError('Enter a 4-letter room code.');
    return;
  }
  if (!name) {
    if (!auto) showJoinError('Please enter your name.');
    return;
  }

  clearJoinError();
  btnJoin.disabled = true;
  btnJoin.textContent = 'Joining…';

  socket.emit(
    'player:join',
    {
      roomCode,
      playerId: saved.roomCode === roomCode ? myPlayerId : null,
      name,
      teamId: selectedTeamId,
      newTeamName,
      teamColor: selectedPalette.color,
      teamEmoji: selectedPalette.emoji,
    },
    (res) => {
      btnJoin.disabled = !serverOnline;
      btnJoin.textContent = serverOnline ? 'Join Competition' : 'Waiting for server…';
      if (!res?.ok) {
        if (auto) {
          const wasInGame = !buzzerScreen.classList.contains('hidden');
          clearSession({ clearRoomInput: false });
          if (wasInGame) {
            showJoinScreen({
              message: 'This game has ended or is no longer available.',
              type: 'error',
            });
          }
        } else {
          showJoinError(res?.error || 'Could not join room.');
        }
        return;
      }
      myPlayerId = res.playerId;
      currentRoomCode = roomCode;
      lastPhase = res.state?.phase || null;
      saved = { playerId: myPlayerId, roomCode, name };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      state = res.state;
      sfx.unlock();
      joinScreen.classList.add('hidden');
      endedScreen.classList.add('hidden');
      buzzerScreen.classList.remove('hidden');
      render();
    }
  );
}

btnJoin.addEventListener('click', () => joinRoom());
inputName.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
inputNewTeam.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });

document.getElementById('btn-leave-game').addEventListener('click', () => {
  if (!confirm('Leave this game?')) return;
  const finishLeave = () => {
    clearSession({ clearRoomInput: true });
    clearJoinError();
    showJoinScreen({ message: 'You left the game.', type: 'info' });
  };
  if (socket.connected) {
    socket.emit('player:leave', {}, finishLeave);
  } else {
    finishLeave();
  }
});

document.getElementById('btn-ended-join-new').addEventListener('click', () => {
  clearJoinError();
  showJoinScreen();
  inputRoom.focus();
});

// Auto-reconnect if URL matches saved session
socket.on('connect', () => {
  document.getElementById('live-conn-dot')?.classList.add('live');
  if (myPlayerId && saved.roomCode && (!getQueryParam('room') || getQueryParam('room').toUpperCase() === saved.roomCode)) {
    inputRoom.value = saved.roomCode;
    inputName.value = saved.name || '';
    joinRoom({ auto: true });
  } else if (state) {
    render();
  }
});

socket.on('disconnect', () => {
  document.getElementById('live-conn-dot')?.classList.remove('live');
  if (state) render();
});

socket.on('state', (nextState) => {
  state = nextState;
  render();
});

socket.on('room:ended', (summary) => {
  showEndedScreen(summary);
});

socket.on('player:kicked', ({ reason } = {}) => {
  clearSession({ clearRoomInput: false });
  showJoinScreen({
    message: reason || 'You were removed from the game by the host.',
    type: 'error',
  });
});

monitorServerStatus({
  socket,
  onOffline: () => {
    serverOnline = false;
    if (btnJoin) {
      btnJoin.disabled = true;
      btnJoin.textContent = 'Waiting for server…';
    }
    if (state) render();
  },
  onReady: () => {
    serverOnline = true;
    if (btnJoin) {
      btnJoin.disabled = false;
      btnJoin.textContent = 'Join Competition';
    }
    if (!joinScreen.classList.contains('hidden') && inputRoom.value.trim().length === 4) {
      previewRoomTeams(inputRoom.value);
    }
    if (state) render();
  },
});

// Buzz button click + spacebar support
function fireBuzz() {
  if (!state || !myPlayerId || !socket.connected || !serverOnline) return;
  sfx.unlock();
  socket.emit('player:buzz', {}, (res) => {
    if (res?.ok) {
      if (navigator.vibrate) navigator.vibrate([45, 30, 80]);
      sfx.play('buzz');
    } else if (res?.reason === 'team_locked_out' || res?.reason === 'player_locked_out') {
      toast('Locked out for this question!', 'error', 1500);
    }
  });
}

buzzerBtn.addEventListener('pointerdown', (e) => {
  if (buzzerBtn.classList.contains('armed')) {
    e.preventDefault();
    fireBuzz();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT' && !buzzerScreen.classList.contains('hidden')) {
    if (buzzerBtn.classList.contains('armed')) {
      e.preventDefault();
      fireBuzz();
    }
  }
});

// Switch Team Modal
btnOpenTeamModal.addEventListener('click', () => {
  if (!state) return;
  if (state.settings?.teamsLocked) {
    toast('Teams are locked by the host.', 'gold', 2200);
    return;
  }
  renderModalTeams();
  teamModal.classList.remove('hidden');
});
document.getElementById('btn-close-modal').addEventListener('click', () => teamModal.classList.add('hidden'));

function renderModalTeams() {
  const grid = document.getElementById('modal-teams-grid');
  grid.innerHTML = (state.teams || [])
    .map(
      (t) => `
        <button type="button" class="team-chip" data-team="${escapeHtml(t.id)}" style="--chip-color:${escapeHtml(t.color)};">
          ${teamMarkerHtml(t, 24)}
          <strong style="font-size:0.86rem;">${escapeHtml(t.name)}</strong>
        </button>
      `
    )
    .join('');
  grid.querySelectorAll('.team-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      socket.emit('player:switchTeam', { teamId: chip.dataset.team }, (res) => {
        if (res?.ok) {
          toast('Switched team!', 'success');
          teamModal.classList.add('hidden');
        } else {
          toast(res?.error || 'Could not switch team.', 'error');
        }
      });
    });
  });
}

document.getElementById('btn-modal-create-team').addEventListener('click', () => {
  const name = document.getElementById('modal-new-team').value.trim();
  if (!name) return toast('Enter a team name', 'error');
  const pick = TEAM_PALETTE[(state?.teams?.length || 0) % TEAM_PALETTE.length];
  socket.emit('player:switchTeam', { newTeamName: name, teamColor: pick.color, teamEmoji: pick.emoji }, (res) => {
    if (res?.ok) {
      document.getElementById('modal-new-team').value = '';
      toast(`Joined ${name}!`, 'success');
      teamModal.classList.add('hidden');
    } else {
      toast(res?.error || 'Could not create team.', 'error');
    }
  });
});

function findMyTeam() {
  if (!state || !myPlayerId) return { team: null, player: null };
  for (const t of state.teams || []) {
    const me = (t.members || []).find((m) => m.id === myPlayerId);
    if (me) return { team: t, player: me };
  }
  return { team: null, player: null };
}

function updateTimerText() {
  const el = document.getElementById('strip-timer');
  if (!state?.timer) {
    el.textContent = '—';
    return;
  }
  const rem = state.timer.running && state.timer.endsAt
    ? Math.max(0, (state.timer.endsAt - Date.now()) / 1000)
    : state.timer.remaining;
  if (state.phase === 'question' || state.phase === 'bonus') {
    el.textContent = `${Math.ceil(rem)}s`;
    el.style.color = state.timer.running && rem <= 4 ? 'var(--red)' : 'var(--cyan)';
  } else {
    el.textContent = state.phase.toUpperCase();
    el.style.color = 'var(--text-2)';
  }
}

function render() {
  if (!state) return;
  document.getElementById('live-room-code').textContent = state.code;
  const { team, player } = findMyTeam();

  if (team) {
    document.getElementById('team-banner').style.setProperty('--team-color', team.color);
    const badgeEl = document.getElementById('banner-emoji');
    badgeEl.textContent = team.emoji;
    badgeEl.style.background = team.color;
    document.getElementById('banner-team-name').textContent = team.name;
    document.getElementById('banner-score').textContent = team.score;
  } else {
    document.getElementById('banner-team-name').textContent = 'No Team';
    document.getElementById('banner-score').textContent = '0';
  }
  document.getElementById('banner-player-name').textContent = `Playing as ${player?.name || saved.name || 'Guest'}`;

  const q = state.currentQuestion;
  const teamsLocked = Boolean(state.settings?.teamsLocked);
  btnOpenTeamModal.disabled = teamsLocked;
  btnOpenTeamModal.textContent = teamsLocked ? 'Teams Locked' : 'Switch Team';
  btnOpenTeamModal.classList.toggle('btn-locked-pill', teamsLocked);
  if (teamsLocked && !teamModal.classList.contains('hidden')) {
    teamModal.classList.add('hidden');
    toast('Teams were locked by the host.', 'gold', 2400);
  }

  const stripCat = document.getElementById('strip-category');
  if (state.phase === 'lobby') {
    stripCat.textContent = `Lobby · ${state.packMeta?.title || 'Ready'}`;
  } else if (state.phase === 'categories') {
    stripCat.textContent = 'Choose a Category';
  } else if (state.phase === 'board') {
    stripCat.textContent = 'Pick a Board Clue';
  } else if (state.phase === 'podium') {
    stripCat.textContent = 'Final Standings!';
  } else if (state.phase === 'bonus') {
    stripCat.textContent = `Bonus · ${state.bonus?.teamName || ''}`;
  } else if (q) {
    stripCat.textContent = `${q.category} · ${q.points} pts`;
  }

  // Category selection screen vs buzzer screen
  const showCategories = state.phase === 'categories';
  categoryPickerCard.classList.toggle('hidden', !showCategories);
  buzzerStage.classList.toggle('hidden', showCategories);
  if (showCategories) {
    const cats = state.categories || [];
    let myVote = null;
    for (const c of cats) {
      if ((c.voters || []).some((v) => v.playerId === myPlayerId)) {
        myVote = c.category;
        break;
      }
    }
    categoryPickerSub.textContent = myVote
      ? `You picked “${myVote}”. Waiting for host to start the question…`
      : 'Tap a category below to vote for the next question.';
    playerCategoryGrid.innerHTML = cats.length
      ? cats
          .map(
            (c) => `
              <button type="button" class="player-cat-card ${myVote === c.category ? 'selected' : ''}" data-cat="${escapeHtml(c.category)}" ${c.remaining === 0 ? 'disabled' : ''}>
                <div class="player-cat-name">${escapeHtml(c.category)}</div>
                <div class="row-between" style="gap:4px;">
                  <span class="text-xs muted">${c.remaining > 0 ? `${c.remaining} left` : 'Done'}</span>
                  <span class="badge ${c.votes > 0 ? 'badge-cyan' : ''}" style="font-size:0.68rem;padding:1px 6px;">${c.votes} vote${c.votes === 1 ? '' : 's'}</span>
                </div>
              </button>
            `
          )
          .join('')
      : `<div class="muted text-sm">No categories available.</div>`;
    playerCategoryGrid.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!socket.connected || !serverOnline) {
          toast('Reconnecting to server…', 'error', 1500);
          return;
        }
        socket.emit('player:selectCategory', { category: btn.dataset.cat }, (res) => {
          if (res?.ok) {
            if (navigator.vibrate) navigator.vibrate(20);
            toast(`Picked ${btn.dataset.cat}`, 'success', 1600);
          } else {
            toast(res?.error || 'Could not pick category', 'error');
          }
        });
      });
    });
  }

  // Optional prompt on phone
  const promptCard = document.getElementById('phone-prompt-card');
  if (q && q.prompt && state.phase === 'question') {
    promptCard.textContent = q.prompt;
    promptCard.classList.remove('hidden');
  } else {
    promptCard.classList.add('hidden');
  }

  const ansCard = document.getElementById('phone-answer-card');
  if (q && q.answer && state.answerRevealed) {
    document.getElementById('phone-answer-text').textContent = q.answer;
    ansCard.classList.remove('hidden');
  } else {
    ansCard.classList.add('hidden');
  }

  // Podium / game finished banner + notification toast
  const podiumBanner = document.getElementById('phone-podium-banner');
  if (state.phase === 'podium') {
    const rankIdx = team ? (state.teams || []).findIndex((t) => t.id === team.id) : -1;
    const rankLabel = rankIdx === 0 ? '1st place' : rankIdx === 1 ? '2nd place' : rankIdx === 2 ? '3rd place' : rankIdx > 2 ? `#${rankIdx + 1}` : null;
    document.getElementById('phone-podium-title').textContent = rankLabel
      ? `You finished in ${rankLabel}!`
      : 'Final standings are live!';
    document.getElementById('phone-podium-sub').textContent = team
      ? `${team.name} · ${team.score} pts`
      : 'Watch the stage screen for the podium.';
    podiumBanner.classList.remove('hidden');
    if (lastPhase && lastPhase !== 'podium') {
      toast('Game over! Final standings are live.', 'gold', 4000);
      if (navigator.vibrate) navigator.vibrate([40, 30, 40]);
    }
  } else {
    podiumBanner.classList.add('hidden');
  }
  lastPhase = state.phase;

  // Determine Buzzer State
  const isTeamLockedOut = team && state.settings.lockoutMode === 'team' && (state.lockedTeamIds || []).includes(team.id);
  const isPlayerLockedOut = myPlayerId && (state.lockedPlayerIds || []).includes(myPlayerId);
  const isLockedOut = isTeamLockedOut || isPlayerLockedOut;
  const buzz = state.activeBuzz;

  const isOffline = !socket.connected || !serverOnline;
  buzzerWrap.classList.remove('armed');
  buzzerBtn.className = 'buzzer-btn';
  buzzerBtn.disabled = false;

  let stateKey = 'wait';
  if (isOffline) {
    stateKey = 'offline';
    buzzerBtn.classList.add('offline');
    buzzerBtn.disabled = true;
    buzzerIcon.textContent = 'OFFLINE';
    buzzerLabel.textContent = 'WAIT';
    buzzerSub.textContent = navigator.onLine === false ? 'No internet connection' : 'Reconnecting…';
    buzzerCaption.textContent = 'Your buzzer is paused until you reconnect.';
  } else if (buzz && buzz.playerId === myPlayerId) {
    stateKey = 'won';
    buzzerBtn.classList.add('won');
    buzzerIcon.textContent = 'LOCKED IN';
    buzzerLabel.textContent = 'YOU';
    buzzerSub.textContent = 'Give your answer now';
    buzzerCaption.textContent = `You buzzed in first for ${buzz.teamName}.`;
  } else if (buzz && team && buzz.teamId === team.id) {
    stateKey = 'teammate';
    buzzerBtn.classList.add('teammate-won');
    buzzerIcon.textContent = 'YOUR TEAM';
    buzzerLabel.textContent = 'TEAM';
    buzzerSub.textContent = `${buzz.playerName} buzzed in`;
    buzzerCaption.textContent = `Your teammate ${buzz.playerName} is answering.`;
  } else if (buzz) {
    stateKey = `other-${buzz.playerId}`;
    buzzerBtn.classList.add('other-won');
    buzzerIcon.textContent = 'CLOSED';
    buzzerLabel.textContent = 'LOCKED';
    buzzerSub.textContent = `${buzz.teamName} buzzed`;
    buzzerCaption.textContent = `${buzz.playerName} (${buzz.teamName}) buzzed in first.`;
  } else if (state.buzzerArmed && isLockedOut) {
    stateKey = 'locked-out';
    buzzerBtn.classList.add('locked-out');
    buzzerIcon.textContent = 'LOCKED OUT';
    buzzerLabel.textContent = 'OUT';
    buzzerSub.textContent = isTeamLockedOut ? 'Team locked out' : 'Locked out this Q';
    buzzerCaption.textContent = 'Other teams can still steal this question.';
  } else if (state.buzzerArmed) {
    stateKey = 'armed';
    buzzerWrap.classList.add('armed');
    buzzerBtn.classList.add('armed');
    buzzerIcon.textContent = 'LIVE';
    buzzerLabel.textContent = 'BUZZ';
    buzzerSub.textContent = 'Tap to answer';
    buzzerCaption.textContent = 'Buzzers are live. First tap locks in.';
  } else {
    buzzerBtn.classList.add('waiting');
    buzzerIcon.textContent = state.phase === 'podium' ? 'FINAL' : 'STANDBY';
    buzzerLabel.textContent = state.phase === 'podium' ? 'END' : 'WAIT';
    buzzerSub.textContent =
      state.phase === 'lobby'
        ? 'Waiting for host to start'
        : state.phase === 'bonus'
          ? 'Bonus round in progress'
          : state.answerRevealed
            ? 'Answer revealed'
            : 'Buzzers paused';
    buzzerCaption.textContent =
      state.phase === 'lobby'
        ? 'Share the room code with your teammates.'
        : 'Watch the stage screen and get ready.';
  }

  if (stateKey === 'armed' && lastBuzzStateKey !== 'armed' && navigator.vibrate) {
    navigator.vibrate(25);
  }
  lastBuzzStateKey = stateKey;

  // Mini scoreboard
  document.getElementById('standings-players').textContent = `${state.connectedPlayersCount || 0} online`;
  document.getElementById('mini-scoreboard').innerHTML = (state.teams || [])
    .map(
      (t, idx) => `
        <div class="mini-score-row" style="--team-color:${escapeHtml(t.color)};">
          <div class="row" style="gap:7px;min-width:0;">
            <span class="muted mono text-xs">${idx + 1}.</span>
            <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.name)}</strong>
          </div>
          <span class="mono" style="font-weight:700;">${t.score}</span>
        </div>
      `
    )
    .join('') || `<div class="text-sm muted">No teams yet.</div>`;

  updateTimerText();
}

timerInterval = setInterval(updateTimerText, 120);
