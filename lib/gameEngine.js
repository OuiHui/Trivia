const crypto = require('crypto');

const TEAM_PALETTE = [
  { color: '#d13820', emoji: 'A' },
  { color: '#1f4d8c', emoji: 'B' },
  { color: '#1d6a49', emoji: 'C' },
  { color: '#a97410', emoji: 'D' },
  { color: '#6b446e', emoji: 'E' },
  { color: '#b85d19', emoji: 'F' },
  { color: '#226a6f', emoji: 'G' },
  { color: '#8b304b', emoji: 'H' },
];

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existingCodes) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(2).toString('hex').toUpperCase();
}

const makeId = (prefix = 'id') => `${prefix}_${crypto.randomBytes(4).toString('hex')}`;

class GameRoom {
  constructor(code, pack, hostToken) {
    this.code = code;
    this.hostToken = hostToken || crypto.randomBytes(12).toString('hex');
    this.createdAt = Date.now();
    this.pack = null;
    this.mode = 'classic';
    this.settings = {
      powerPoints: 15,
      tossupPoints: 100,
      negPoints: 0,
      bonusPartPoints: 10,
      lockoutMode: 'team', // 'team' | 'player'
      useClueValuePenalty: false,
      timerSeconds: 12,
      showPromptOnStage: true,
      showPromptOnPhones: false,
      soundEffects: true,
      allowTeamCreation: true,
      teamsLocked: false,
    };

    /** @type {Map<string, {id, name, color, emoji, score, lockedOut, createdAt}>} */
    this.teams = new Map();
    /** @type {Map<string, {id, name, teamId, socketId, connected, buzzCount, correctCount, lockedOut}>} */
    this.players = new Map();

    // Game progress
    this.phase = 'lobby'; // lobby | categories | question | bonus | reveal | board | podium
    this.currentQuestionIndex = -1;
    this.currentQuestionId = null;
    this.answeredQuestionIds = new Set();
    this.revealedClueIndex = 0; // For Quiz Bowl progressive clues
    this.answerRevealed = false;
    this.dailyDoubleWager = null;
    this.dailyDoubleTeamId = null;
    this.bonusState = null; // { teamId, leadin, parts: [{prompt, answer, points, awarded}] , activePartIndex }
    /** @type {Map<string, string>} playerId -> category */
    this.categoryVotes = new Map();

    // Buzzer state
    this.buzzerArmed = false;
    this.buzzQueue = []; // [{ playerId, playerName, teamId, teamName, teamColor, teamEmoji, timestamp, deltaMs }]
    this.buzzerArmedAt = null;
    this.activeBuzz = null; // head of buzzQueue
    this.lockedTeamIds = new Set();
    this.lockedPlayerIds = new Set();

    // Timer state
    this.timer = {
      running: false,
      duration: 12,
      remaining: 12,
      endsAt: null,
      label: '',
    };

    // Media control state synced to stage
    this.mediaState = {
      playing: false,
      revealVideo: false,
      muted: false,
      version: 0,
      command: null, // { action, at, time }
    };

    // History for undo & live log
    this.undoStack = [];
    this.events = [];

    if (pack) {
      this.loadPack(pack, { keepScores: false });
    }
  }

  log(text, kind = 'info') {
    this.events.unshift({
      id: makeId('ev'),
      text,
      kind,
      at: Date.now(),
    });
    if (this.events.length > 40) this.events.length = 40;
  }

  pushUndo(description) {
    const teamScores = {};
    for (const [id, t] of this.teams.entries()) {
      teamScores[id] = t.score;
    }
    const playerStats = {};
    for (const [id, p] of this.players.entries()) {
      playerStats[id] = { buzzCount: p.buzzCount, correctCount: p.correctCount };
    }
    this.undoStack.push({
      description,
      teamScores,
      playerStats,
      answeredQuestionIds: Array.from(this.answeredQuestionIds),
      currentQuestionId: this.currentQuestionId,
      currentQuestionIndex: this.currentQuestionIndex,
      phase: this.phase,
      answerRevealed: this.answerRevealed,
      bonusState: this.bonusState ? JSON.parse(JSON.stringify(this.bonusState)) : null,
    });
    if (this.undoStack.length > 25) this.undoStack.shift();
  }

  undoLast() {
    const snap = this.undoStack.pop();
    if (!snap) return null;
    for (const [id, score] of Object.entries(snap.teamScores)) {
      const team = this.teams.get(id);
      if (team) team.score = score;
    }
    for (const [id, st] of Object.entries(snap.playerStats)) {
      const player = this.players.get(id);
      if (player) {
        player.buzzCount = st.buzzCount;
        player.correctCount = st.correctCount;
      }
    }
    this.answeredQuestionIds = new Set(snap.answeredQuestionIds);
    this.currentQuestionId = snap.currentQuestionId;
    this.currentQuestionIndex = snap.currentQuestionIndex;
    this.phase = snap.phase;
    this.answerRevealed = snap.answerRevealed;
    this.bonusState = snap.bonusState;
    this.log(`Undid: ${snap.description}`, 'warn');
    return snap.description;
  }

  loadPack(pack, { keepScores = true } = {}) {
    this.pack = JSON.parse(JSON.stringify(pack));
    this.mode = ['classic', 'quizbowl', 'jeopardy'].includes(pack.mode) ? pack.mode : 'classic';
    if (pack.settings) {
      this.settings = {
        ...this.settings,
        powerPoints: pack.settings.powerPoints ?? 15,
        tossupPoints: pack.settings.tossupPoints ?? (this.mode === 'quizbowl' ? 10 : 100),
        negPoints: pack.settings.negPoints ?? (this.mode === 'quizbowl' ? -5 : 0),
        bonusPartPoints: pack.settings.bonusPartPoints ?? 10,
        lockoutMode: pack.settings.lockoutMode || 'team',
        useClueValuePenalty: Boolean(pack.settings.useClueValuePenalty || this.mode === 'jeopardy'),
        timerSeconds: pack.settings.timerSeconds ?? 12,
      };
    }
    this.answeredQuestionIds.clear();
    this.categoryVotes.clear();
    this.currentQuestionIndex = -1;
    this.currentQuestionId = null;
    this.answerRevealed = false;
    this.bonusState = null;
    this.dailyDoubleWager = null;
    this.dailyDoubleTeamId = null;
    this.resetBuzzers(false);
    this.stopTimer();
    this.resetMedia();

    if (!keepScores) {
      for (const t of this.teams.values()) t.score = 0;
    }
    this.phase = this.mode === 'jeopardy' ? 'board' : 'lobby';
    this.log(`Loaded pack "${pack.title}" (${this.mode})`, 'gold');
  }

  getCurrentQuestion() {
    if (!this.pack) return null;
    if (this.currentQuestionId) {
      const found = this.pack.questions.find((q) => q.id === this.currentQuestionId);
      if (found) return found;
    }
    if (this.currentQuestionIndex >= 0 && this.currentQuestionIndex < this.pack.questions.length) {
      return this.pack.questions[this.currentQuestionIndex];
    }
    return null;
  }

  // Team management
  createTeam(name, preferredColor = null, preferredEmoji = null) {
    const clean = String(name || '').trim().slice(0, 32);
    if (!clean) return null;
    // Reuse existing team if exact case-insensitive match
    for (const t of this.teams.values()) {
      if (t.name.toLowerCase() === clean.toLowerCase()) return t;
    }
    const paletteEntry = TEAM_PALETTE[this.teams.size % TEAM_PALETTE.length];
    const team = {
      id: makeId('tm'),
      name: clean,
      color: preferredColor || paletteEntry.color,
      emoji: preferredEmoji || paletteEntry.emoji,
      score: 0,
      createdAt: Date.now(),
    };
    this.teams.set(team.id, team);
    this.log(`Team "${team.name}" joined`, 'info');
    return team;
  }

  updateTeam(teamId, patch = {}) {
    const team = this.teams.get(teamId);
    if (!team) return null;
    if (patch.name !== undefined) {
      const clean = String(patch.name).trim().slice(0, 32);
      if (clean) team.name = clean;
    }
    if (patch.color) team.color = String(patch.color);
    if (patch.emoji) team.emoji = String(patch.emoji).slice(0, 4);
    if (typeof patch.score === 'number' && Number.isFinite(patch.score)) {
      this.pushUndo(`Set ${team.name} score to ${patch.score}`);
      team.score = Math.round(patch.score);
    }
    return team;
  }

  adjustTeamScore(teamId, delta, reason = '') {
    const team = this.teams.get(teamId);
    if (!team || !Number.isFinite(Number(delta))) return null;
    const d = Math.round(Number(delta));
    this.pushUndo(`${team.name} ${d >= 0 ? '+' : ''}${d}${reason ? ` (${reason})` : ''}`);
    team.score += d;
    this.log(`${team.name}: ${d >= 0 ? '+' : ''}${d} pts${reason ? ` · ${reason}` : ''}`, d >= 0 ? 'success' : 'error');
    return team;
  }

  deleteTeam(teamId) {
    const team = this.teams.get(teamId);
    if (!team) return false;
    for (const p of this.players.values()) {
      if (p.teamId === teamId) p.teamId = null;
    }
    this.teams.delete(teamId);
    this.lockedTeamIds.delete(teamId);
    this.buzzQueue = this.buzzQueue.filter((b) => b.teamId !== teamId);
    this.activeBuzz = this.buzzQueue[0] || null;
    this.log(`Removed team "${team.name}"`, 'warn');
    return true;
  }

  // Player management
  joinPlayer({ playerId, name, teamId, newTeamName, teamColor, teamEmoji, socketId }) {
    const cleanName = String(name || '').trim().slice(0, 28);
    if (!cleanName) return { error: 'Please enter your name.' };

    let resolvedTeamId = null;
    if (newTeamName && String(newTeamName).trim()) {
      const team = this.createTeam(newTeamName, teamColor, teamEmoji);
      resolvedTeamId = team ? team.id : null;
    } else if (teamId && this.teams.has(teamId)) {
      resolvedTeamId = teamId;
    } else if (this.settings.allowTeamCreation) {
      // Auto create a solo team named after the player if none picked
      const team = this.createTeam(cleanName, teamColor, teamEmoji);
      resolvedTeamId = team ? team.id : null;
    }

    let player = playerId ? this.players.get(playerId) : null;
    if (player) {
      player.name = cleanName;
      player.socketId = socketId;
      player.connected = true;
      if (resolvedTeamId && (!this.settings.teamsLocked || !player.teamId)) {
        player.teamId = resolvedTeamId;
      }
    } else {
      player = {
        id: makeId('pl'),
        name: cleanName,
        teamId: resolvedTeamId,
        socketId,
        connected: true,
        buzzCount: 0,
        correctCount: 0,
      };
      this.players.set(player.id, player);
      const t = player.teamId ? this.teams.get(player.teamId) : null;
      this.log(`${player.name} joined${t ? ` ${t.emoji} ${t.name}` : ''}`, 'info');
    }

    return { player };
  }

  setPlayerTeam(playerId, teamId) {
    const player = this.players.get(playerId);
    if (!player) return null;
    if (teamId !== null && !this.teams.has(teamId)) return null;
    player.teamId = teamId;
    return player;
  }

  removePlayer(playerId, reason = 'removed') {
    const p = this.players.get(playerId);
    if (!p) return null;
    this.players.delete(playerId);
    this.lockedPlayerIds.delete(playerId);
    this.categoryVotes.delete(playerId);
    this.buzzQueue = this.buzzQueue.filter((b) => b.playerId !== playerId);
    this.activeBuzz = this.buzzQueue[0] || null;
    this.log(reason === 'left' ? `${p.name} left the game` : `Removed player "${p.name}"`, 'warn');
    return p;
  }

  markSocketDisconnected(socketId) {
    for (const p of this.players.values()) {
      if (p.socketId === socketId) {
        p.connected = false;
        return p;
      }
    }
    return null;
  }

  // Question Flow
  startQuestionById(questionId, { autoArm = false } = {}) {
    if (!this.pack) return null;
    const idx = this.pack.questions.findIndex((q) => q.id === questionId);
    if (idx === -1) return null;
    const q = this.pack.questions[idx];
    this.currentQuestionIndex = idx;
    this.currentQuestionId = q.id;
    this.phase = 'question';
    this.answerRevealed = false;
    this.bonusState = null;
    this.revealedClueIndex = 0;
    this.dailyDoubleWager = null;
    this.dailyDoubleTeamId = null;
    this.categoryVotes.clear();
    this.resetBuzzers(autoArm);
    this.resetMedia();
    this.setTimerDuration(q.timerSeconds || this.settings.timerSeconds || 12);
    this.log(`Question: ${q.category} (${this.getQuestionValue(q)} pts)${q.dailyDouble ? ' · DAILY DOUBLE!' : ''}`, 'gold');
    return q;
  }

  nextQuestion({ autoArm = false } = {}) {
    if (!this.pack || this.pack.questions.length === 0) return null;
    if (this.mode === 'jeopardy') {
      this.phase = 'board';
      this.currentQuestionId = null;
      this.answerRevealed = false;
      this.resetBuzzers(false);
      this.stopTimer();
      this.resetMedia();
      return null;
    }
    const nextIdx = this.currentQuestionIndex + 1;
    if (nextIdx >= this.pack.questions.length) {
      this.phase = 'podium';
      this.resetBuzzers(false);
      this.stopTimer();
      this.resetMedia();
      this.log('Game finished — showing podium!', 'gold');
      return null;
    }
    return this.startQuestionById(this.pack.questions[nextIdx].id, { autoArm });
  }

  prevQuestion() {
    if (!this.pack || this.pack.questions.length === 0) return null;
    const prevIdx = Math.max(0, this.currentQuestionIndex - 1);
    return this.startQuestionById(this.pack.questions[prevIdx].id, { autoArm: false });
  }

  getQuestionValue(q) {
    if (!q) return 100;
    if (this.dailyDoubleWager !== null && q.dailyDouble) return this.dailyDoubleWager;
    if (Number.isFinite(Number(q.points))) return Number(q.points);
    return this.settings.tossupPoints || 100;
  }

  revealNextClue() {
    const q = this.getCurrentQuestion();
    if (!q || !Array.isArray(q.clueSegments)) return this.revealedClueIndex;
    if (this.revealedClueIndex < q.clueSegments.length - 1) {
      this.revealedClueIndex += 1;
    }
    return this.revealedClueIndex;
  }

  revealAllClues() {
    const q = this.getCurrentQuestion();
    if (!q || !Array.isArray(q.clueSegments)) return 0;
    this.revealedClueIndex = q.clueSegments.length - 1;
    return this.revealedClueIndex;
  }

  setDailyDoubleWager(teamId, wager) {
    const parsed = Math.max(0, Math.round(Number(wager) || 0));
    this.dailyDoubleTeamId = teamId && this.teams.has(teamId) ? teamId : null;
    this.dailyDoubleWager = parsed;
    const t = this.dailyDoubleTeamId ? this.teams.get(this.dailyDoubleTeamId) : null;
    this.log(`Daily Double wager: ${parsed} pts${t ? ` by ${t.name}` : ''}`, 'gold');
  }

  // Buzzers
  armBuzzers(armed = true) {
    this.buzzerArmed = Boolean(armed);
    if (armed) {
      this.buzzerArmedAt = Date.now();
      this.buzzQueue = [];
      this.activeBuzz = null;
    }
    return this.buzzerArmed;
  }

  resetBuzzers(armAfter = true) {
    this.lockedTeamIds.clear();
    this.lockedPlayerIds.clear();
    this.buzzQueue = [];
    this.activeBuzz = null;
    this.buzzerArmed = Boolean(armAfter);
    this.buzzerArmedAt = armAfter ? Date.now() : null;
  }

  handleBuzz(playerId) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, reason: 'not_found' };
    if (!this.buzzerArmed) return { ok: false, reason: 'locked' };
    if (this.activeBuzz) return { ok: false, reason: 'already_buzzed', winner: this.activeBuzz };

    const team = player.teamId ? this.teams.get(player.teamId) : null;
    if (this.settings.lockoutMode === 'team' && team && this.lockedTeamIds.has(team.id)) {
      return { ok: false, reason: 'team_locked_out' };
    }
    if (this.lockedPlayerIds.has(player.id)) {
      return { ok: false, reason: 'player_locked_out' };
    }

    const now = Date.now();
    const entry = {
      playerId: player.id,
      playerName: player.name,
      teamId: team ? team.id : null,
      teamName: team ? team.name : player.name,
      teamColor: team ? team.color : '#38bdf8',
      teamEmoji: team ? team.emoji : '•',
      timestamp: now,
      deltaMs: this.buzzerArmedAt ? now - this.buzzerArmedAt : 0,
    };
    player.buzzCount += 1;
    this.buzzQueue.push(entry);
    this.activeBuzz = entry;
    this.buzzerArmed = false;
    this.pauseTimer();
    this.log(`BUZZ! ${entry.playerName} (${entry.teamName})`, 'gold');
    return { ok: true, entry };
  }

  judgeBuzz(verdict, { isPower = false, customPoints = null } = {}) {
    const q = this.getCurrentQuestion();
    const buzz = this.activeBuzz;
    if (!buzz) return { ok: false, error: 'No active buzz to judge.' };

    const team = buzz.teamId ? this.teams.get(buzz.teamId) : null;
    const player = this.players.get(buzz.playerId);

    if (verdict === 'correct') {
      let pts = 0;
      if (customPoints !== null && Number.isFinite(Number(customPoints))) {
        pts = Math.round(Number(customPoints));
      } else if (isPower && this.mode === 'quizbowl') {
        pts = Number.isFinite(Number(q?.powerPoints)) ? Number(q.powerPoints) : this.settings.powerPoints || 15;
      } else {
        pts = this.getQuestionValue(q);
      }

      this.pushUndo(`${buzz.teamName} correct (+${pts})`);
      if (team) team.score += pts;
      if (player) player.correctCount += 1;
      if (q) this.answeredQuestionIds.add(q.id);
      this.answerRevealed = true;
      this.buzzerArmed = false;
      this.stopTimer();
      this.buzzQueue = [];
      this.activeBuzz = null;
      this.log(
        `${buzz.playerName} (${buzz.teamName}) ${isPower ? 'POWER ' : ''}+${pts} pts`,
        'success'
      );

      // Prepare bonus offer for Quiz Bowl if question has a bonus
      if (this.mode === 'quizbowl' && q?.bonus && q.bonus.parts?.length) {
        this.bonusState = {
          teamId: team ? team.id : null,
          teamName: buzz.teamName,
          teamColor: buzz.teamColor,
          teamEmoji: buzz.teamEmoji,
          leadin: q.bonus.leadin || 'Bonus Question',
          parts: q.bonus.parts.map((pt) => ({ ...pt, awarded: null })),
          activePartIndex: 0,
        };
      }

      return { ok: true, verdict: 'correct', points: pts, buzz, hasBonus: Boolean(this.bonusState) };
    }

    if (verdict === 'wrong') {
      let penalty = 0;
      if (customPoints !== null && Number.isFinite(Number(customPoints))) {
        penalty = -Math.abs(Math.round(Number(customPoints)));
      } else if (this.mode === 'jeopardy' && this.settings.useClueValuePenalty) {
        penalty = -Math.abs(this.getQuestionValue(q));
      } else if (this.mode === 'quizbowl') {
        const neg = Number.isFinite(Number(q?.negPoints)) ? Number(q.negPoints) : this.settings.negPoints;
        penalty = neg ? -Math.abs(neg) : 0;
      } else if (this.settings.negPoints) {
        penalty = -Math.abs(this.settings.negPoints);
      }

      this.pushUndo(`${buzz.teamName} wrong (${penalty})`);
      if (team && penalty !== 0) team.score += penalty;
      if (this.settings.lockoutMode === 'team' && buzz.teamId) {
        this.lockedTeamIds.add(buzz.teamId);
      } else {
        this.lockedPlayerIds.add(buzz.playerId);
      }

      this.buzzQueue = [];
      this.activeBuzz = null;
      this.buzzerArmed = true;
      this.buzzerArmedAt = Date.now();
      this.log(
        `${buzz.playerName} (${buzz.teamName}) wrong${penalty ? ` (${penalty} pts)` : ''} · Buzzers reopened`,
        'error'
      );
      return { ok: true, verdict: 'wrong', points: penalty, buzz };
    }

    // Dismiss / false buzz without penalty
    this.buzzQueue = [];
    this.activeBuzz = null;
    this.buzzerArmed = true;
    this.buzzerArmedAt = Date.now();
    this.log(`Buzz cleared for ${buzz.playerName} · Buzzers reopened`, 'warn');
    return { ok: true, verdict: 'clear', buzz };
  }

  awardDailyDouble(correct) {
    const q = this.getCurrentQuestion();
    const teamId = this.dailyDoubleTeamId;
    const team = teamId ? this.teams.get(teamId) : null;
    const wager = this.dailyDoubleWager ?? this.getQuestionValue(q);
    if (!team) return { ok: false, error: 'Select the team answering the Daily Double.' };
    const delta = correct ? wager : -wager;
    this.pushUndo(`Daily Double ${team.name} ${delta >= 0 ? '+' : ''}${delta}`);
    team.score += delta;
    if (q) this.answeredQuestionIds.add(q.id);
    this.answerRevealed = true;
    this.buzzerArmed = false;
    this.stopTimer();
    this.log(`${correct ? 'Correct' : 'Wrong'} Daily Double: ${team.name} ${delta >= 0 ? '+' : ''}${delta} pts`, correct ? 'success' : 'error');
    return { ok: true, delta };
  }

  startBonus() {
    if (!this.bonusState) return false;
    this.phase = 'bonus';
    this.buzzerArmed = false;
    this.log(`Bonus started for ${this.bonusState.teamName}`, 'gold');
    return true;
  }

  judgeBonusPart(partIndex, awarded) {
    if (!this.bonusState || !this.bonusState.parts[partIndex]) return null;
    const part = this.bonusState.parts[partIndex];
    const team = this.bonusState.teamId ? this.teams.get(this.bonusState.teamId) : null;
    const prev = part.awarded;
    const pts = Number.isFinite(Number(part.points)) ? Number(part.points) : 10;

    if (prev !== Boolean(awarded)) {
      this.pushUndo(`Bonus part ${partIndex + 1} (${awarded ? `+${pts}` : '0'})`);
    }
    part.awarded = Boolean(awarded);

    if (team) {
      if (prev === true && !awarded) team.score -= pts;
      if (prev !== true && awarded) team.score += pts;
    }
    this.bonusState.activePartIndex = Math.min(partIndex + 1, this.bonusState.parts.length - 1);
    return this.bonusState;
  }

  revealAnswer(show = true) {
    const q = this.getCurrentQuestion();
    this.answerRevealed = Boolean(show);
    if (show && q) {
      this.answeredQuestionIds.add(q.id);
      this.buzzerArmed = false;
      this.stopTimer();
    }
  }

  markQuestionDead() {
    const q = this.getCurrentQuestion();
    if (q) this.answeredQuestionIds.add(q.id);
    this.answerRevealed = true;
    this.buzzerArmed = false;
    this.activeBuzz = null;
    this.buzzQueue = [];
    this.stopTimer();
    this.log('Question marked dead / skipped', 'warn');
  }

  // Timer
  setTimerDuration(seconds) {
    const s = Math.max(1, Math.min(300, Math.round(Number(seconds) || 12)));
    this.timer = {
      running: false,
      duration: s,
      remaining: s,
      endsAt: null,
      label: '',
    };
  }

  startTimer(seconds = null, { autoArm = true } = {}) {
    const rem = seconds !== null ? Math.max(1, Number(seconds)) : this.timer.remaining > 0 ? this.timer.remaining : this.timer.duration;
    this.timer.duration = seconds !== null ? Math.max(1, Math.round(seconds)) : this.timer.duration;
    this.timer.remaining = rem;
    this.timer.running = true;
    this.timer.endsAt = Date.now() + rem * 1000;
    if (autoArm && !this.buzzerArmed && !this.activeBuzz) {
      this.armBuzzers(true);
      return { autoArmed: true };
    }
    return { autoArmed: false };
  }

  pauseTimer() {
    if (this.timer.running && this.timer.endsAt) {
      this.timer.remaining = Math.max(0, (this.timer.endsAt - Date.now()) / 1000);
    }
    this.timer.running = false;
    this.timer.endsAt = null;
  }

  stopTimer() {
    this.timer.running = false;
    this.timer.endsAt = null;
    this.timer.remaining = this.timer.duration;
  }

  // Media sync
  resetMedia() {
    const q = this.getCurrentQuestion();
    this.mediaState = {
      playing: false,
      revealVideo: !(q?.media?.hideVideoInitially),
      muted: false,
      version: this.mediaState.version + 1,
      command: { action: 'reset', at: Date.now(), time: q?.media?.startTime || 0 },
    };
  }

  sendMediaCommand(action, extra = {}) {
    if (action === 'play') this.mediaState.playing = true;
    if (action === 'pause' || action === 'stop' || action === 'reset') this.mediaState.playing = false;
    if (action === 'toggleVideoReveal') this.mediaState.revealVideo = Boolean(extra.revealVideo);
    if (action === 'setMuted') this.mediaState.muted = Boolean(extra.muted);
    this.mediaState.version += 1;
    this.mediaState.command = {
      action,
      at: Date.now(),
      ...extra,
    };
    return this.mediaState;
  }

  getTeamsSorted() {
    return Array.from(this.teams.values())
      .map((t) => ({
        ...t,
        lockedOut: this.lockedTeamIds.has(t.id),
        members: Array.from(this.players.values())
          .filter((p) => p.teamId === t.id)
          .map((p) => ({
            id: p.id,
            name: p.name,
            connected: p.connected,
            buzzCount: p.buzzCount,
            correctCount: p.correctCount,
            lockedOut: this.lockedPlayerIds.has(p.id),
          })),
      }))
      .sort((a, b) => b.score - a.score || a.createdAt - b.createdAt);
  }

  voteCategory(playerId, category) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not found.' };
    if (!this.pack) return { ok: false, error: 'No active pack.' };
    const clean = String(category || '').trim();
    const matching = this.pack.questions.filter((q) => (q.category || 'General') === clean);
    if (!matching.length) return { ok: false, error: 'Category not found.' };
    const hasRemaining = matching.some((q) => !this.answeredQuestionIds.has(q.id));
    if (!hasRemaining) return { ok: false, error: 'No questions left in that category.' };
    this.categoryVotes.set(playerId, clean);
    return { ok: true, category: clean };
  }

  clearCategoryVotes() {
    this.categoryVotes.clear();
  }

  pickCategoryQuestion(category, { autoArm = false } = {}) {
    if (!this.pack) return null;
    const clean = String(category || '').trim();
    const nextQ = this.pack.questions.find(
      (q) => (q.category || 'General') === clean && !this.answeredQuestionIds.has(q.id)
    );
    if (!nextQ) return null;
    return this.startQuestionById(nextQ.id, { autoArm });
  }

  getCategoriesSummary() {
    if (!this.pack) return [];
    const order = [];
    const byCat = new Map();
    for (const q of this.pack.questions) {
      const cat = q.category || 'General';
      if (!byCat.has(cat)) {
        const entry = {
          category: cat,
          total: 0,
          remaining: 0,
          nextQuestionId: null,
          minPoints: Infinity,
          maxPoints: -Infinity,
          votes: 0,
          voters: [],
        };
        byCat.set(cat, entry);
        order.push(cat);
      }
      const entry = byCat.get(cat);
      const pts = Number(q.points) || this.settings.tossupPoints || 100;
      entry.total += 1;
      if (pts < entry.minPoints) entry.minPoints = pts;
      if (pts > entry.maxPoints) entry.maxPoints = pts;
      if (!this.answeredQuestionIds.has(q.id)) {
        entry.remaining += 1;
        if (!entry.nextQuestionId) entry.nextQuestionId = q.id;
      }
    }
    for (const [playerId, cat] of this.categoryVotes.entries()) {
      const entry = byCat.get(cat);
      const player = this.players.get(playerId);
      if (!entry || !player) continue;
      const team = player.teamId ? this.teams.get(player.teamId) : null;
      entry.votes += 1;
      entry.voters.push({
        playerId: player.id,
        playerName: player.name,
        teamColor: team ? team.color : '#888',
        teamName: team ? team.name : '',
      });
    }
    return order.map((cat) => {
      const e = byCat.get(cat);
      return {
        ...e,
        minPoints: Number.isFinite(e.minPoints) ? e.minPoints : 0,
        maxPoints: Number.isFinite(e.maxPoints) ? e.maxPoints : 0,
      };
    });
  }

  getBoardSummary() {
    if (!this.pack || this.mode !== 'jeopardy') return null;
    const categoryOrder = [];
    const byCat = new Map();
    for (const q of this.pack.questions) {
      const cat = q.category || 'General';
      if (!byCat.has(cat)) {
        byCat.set(cat, []);
        categoryOrder.push(cat);
      }
      byCat.get(cat).push({
        id: q.id,
        points: Number(q.points) || 200,
        answered: this.answeredQuestionIds.has(q.id),
        hasMedia: Boolean(q.media),
        mediaKind: q.media?.kind || null,
        dailyDouble: Boolean(q.dailyDouble),
      });
    }
    return categoryOrder.map((category) => ({
      category,
      clues: byCat.get(category).sort((a, b) => a.points - b.points),
    }));
  }

  serialize(role = 'player') {
    const q = this.getCurrentQuestion();
    const isHost = role === 'host';
    const isStage = role === 'stage';

    const safeQuestion = q
      ? {
          id: q.id,
          index: this.currentQuestionIndex,
          total: this.pack ? this.pack.questions.length : 0,
          category: q.category,
          type: q.type,
          difficulty: q.difficulty,
          points: this.getQuestionValue(q),
          basePoints: q.points,
          powerPoints: q.powerPoints ?? this.settings.powerPoints,
          negPoints: q.negPoints ?? this.settings.negPoints,
          dailyDouble: Boolean(q.dailyDouble),
          hasMedia: Boolean(q.media),
          media: isHost || isStage ? q.media : null,
          hasBonus: Boolean(q.bonus && q.bonus.parts?.length),
          prompt:
            isHost || (isStage && this.settings.showPromptOnStage) || (!isHost && !isStage && this.settings.showPromptOnPhones)
              ? q.prompt
              : null,
          clueSegments:
            (isHost || (isStage && this.settings.showPromptOnStage)) && Array.isArray(q.clueSegments)
              ? isHost
                ? q.clueSegments
                : q.clueSegments.slice(0, this.revealedClueIndex + 1)
              : null,
          revealedClueIndex: this.revealedClueIndex,
          answer: isHost || this.answerRevealed ? q.answer : null,
          acceptNotes: isHost ? q.acceptNotes : null,
        }
      : null;

    const bonus = this.bonusState
      ? {
          teamId: this.bonusState.teamId,
          teamName: this.bonusState.teamName,
          teamColor: this.bonusState.teamColor,
          teamEmoji: this.bonusState.teamEmoji,
          leadin: this.bonusState.leadin,
          activePartIndex: this.bonusState.activePartIndex,
          parts: this.bonusState.parts.map((pt, idx) => ({
            prompt: isHost || idx <= this.bonusState.activePartIndex ? pt.prompt : '',
            answer: isHost || pt.awarded !== null ? pt.answer : null,
            points: pt.points,
            awarded: pt.awarded,
          })),
        }
      : null;

    const liveTimer = {
      ...this.timer,
      remaining:
        this.timer.running && this.timer.endsAt
          ? Math.max(0, (this.timer.endsAt - Date.now()) / 1000)
          : this.timer.remaining,
    };

    const base = {
      code: this.code,
      mode: this.mode,
      phase: this.phase,
      packMeta: this.pack
        ? {
            id: this.pack.id,
            title: this.pack.title,
            description: this.pack.description,
            mode: this.pack.mode,
            category: this.pack.category,
            accentColor: this.pack.accentColor,
            questionCount: this.pack.questions.length,
          }
        : null,
      settings: this.settings,
      teams: this.getTeamsSorted(),
      playersCount: this.players.size,
      connectedPlayersCount: Array.from(this.players.values()).filter((p) => p.connected).length,
      currentQuestion: safeQuestion,
      answeredCount: this.answeredQuestionIds.size,
      answerRevealed: this.answerRevealed,
      dailyDoubleWager: this.dailyDoubleWager,
      dailyDoubleTeamId: this.dailyDoubleTeamId,
      bonus,
      buzzerArmed: this.buzzerArmed,
      activeBuzz: this.activeBuzz,
      lockedTeamIds: Array.from(this.lockedTeamIds),
      lockedPlayerIds: Array.from(this.lockedPlayerIds),
      timer: liveTimer,
      mediaState: this.mediaState,
      board: this.getBoardSummary(),
      categories: this.getCategoriesSummary(),
    };

    if (isHost) {
      base.hostToken = this.hostToken;
      base.canUndo = this.undoStack.length > 0;
      base.lastUndoDescription = this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1].description : null;
      base.events = this.events.slice(0, 20);
      base.questionList = this.pack
        ? this.pack.questions.map((item, idx) => ({
            id: item.id,
            index: idx,
            category: item.category,
            points: Number(item.points) || this.settings.tossupPoints,
            promptPreview: (item.prompt || '').slice(0, 90),
            answered: this.answeredQuestionIds.has(item.id),
            hasMedia: Boolean(item.media),
            mediaKind: item.media?.kind || null,
            dailyDouble: Boolean(item.dailyDouble),
            hasBonus: Boolean(item.bonus && item.bonus.parts?.length),
          }))
        : [];
      base.unassignedPlayers = Array.from(this.players.values())
        .filter((p) => !p.teamId || !this.teams.has(p.teamId))
        .map((p) => ({ id: p.id, name: p.name, connected: p.connected }));
    }

    return base;
  }
}

class RoomManager {
  constructor() {
    /** @type {Map<string, GameRoom>} */
    this.rooms = new Map();
  }

  createRoom(pack) {
    const code = generateRoomCode(new Set(this.rooms.keys()));
    const room = new GameRoom(code, pack);
    this.rooms.set(code, room);
    return room;
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(String(code).toUpperCase().trim()) || null;
  }

  listRoomCodes() {
    return Array.from(this.rooms.values()).map((r) => ({
      code: r.code,
      packTitle: r.pack?.title || 'No pack',
      mode: r.mode,
      phase: r.phase,
      teams: r.teams.size,
      players: r.players.size,
      createdAt: r.createdAt,
    }));
  }

  deleteRoom(code) {
    return this.rooms.delete(String(code || '').toUpperCase().trim());
  }
}

module.exports = { GameRoom, RoomManager, TEAM_PALETTE };
