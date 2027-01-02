const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const store = require('./lib/store');
const { RoomManager, TEAM_PALETTE } = require('./lib/gameEngine');

store.ensureDirs();
// Trigger initial seed right away if packs.json doesn't exist
store.listPacks();

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingInterval: 10000,
  pingTimeout: 20000,
});

const PORT = Number(process.env.PORT) || 3000;
const rooms = new RoomManager();

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(store.UPLOADS_DIR));

// Multer setup for drag-and-drop audio, video, and image clip uploads
const ALLOWED_EXTS = new Set([
  '.mp3', '.wav', '.m4a', '.ogg', '.oga', '.flac', '.aac', '.opus',
  '.mp4', '.webm', '.mov', '.m4v', '.ogv',
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, store.UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    const base = path
      .basename(file.originalname || 'clip', ext)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'clip';
    const unique = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    cb(null, `${base}-${unique}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 150 * 1024 * 1024 }, // 150 MB per clip
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      return cb(new Error(`Unsupported file format "${ext}". Use audio (mp3/wav/m4a/ogg/flac), video (mp4/webm/mov), or image (jpg/png/webp/gif).`));
    }
    cb(null, true);
  },
});

function getLocalAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ name, address: iface.address });
      }
    }
  }
  return addresses;
}

function isPrivateOrLocalHost(hostname) {
  const clean = String(hostname || '').split(':')[0].toLowerCase();
  if (!clean || clean === 'localhost' || clean === '127.0.0.1' || clean === '::1') return true;
  if (clean.startsWith('192.168.') || clean.startsWith('10.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
  return false;
}

function getPrimaryJoinBaseUrl(req) {
  if (process.env.PUBLIC_URL) {
    return process.env.PUBLIC_URL.replace(/\/+$/, '');
  }
  const reqHost = req?.headers?.['x-forwarded-host']?.split(',')[0]?.trim() || req?.headers?.host || '';
  if (reqHost && !isPrivateOrLocalHost(reqHost)) {
    const reqProto = req?.headers?.['x-forwarded-proto']?.split(',')[0]?.trim() || req?.protocol || 'https';
    return `${reqProto}://${reqHost}`;
  }
  const ips = getLocalAddresses();
  // Prefer typical Wi-Fi/LAN RFC1918 addresses
  const preferred =
    ips.find((i) => i.address.startsWith('192.168.')) ||
    ips.find((i) => i.address.startsWith('10.')) ||
    ips.find((i) => /^172\.(1[6-9]|2\d|3[0-1])\./.test(i.address)) ||
    ips[0];
  if (preferred) return `http://${preferred.address}:${PORT}`;
  const host = reqHost || `localhost:${PORT}`;
  return `http://${host}`;
}

// Broadcast helper — sends tailored state snapshots to host, stage, and player sockets
function emitRoomState(room) {
  const hostState = room.serialize('host');
  const stageState = room.serialize('stage');
  const playerState = room.serialize('player');
  io.to(`room:${room.code}:host`).emit('state', hostState);
  io.to(`room:${room.code}:stage`).emit('state', stageState);
  io.to(`room:${room.code}:player`).emit('state', playerState);
}

function emitSfx(room, name, payload = {}) {
  io.to(`room:${room.code}:host`).emit('sfx', { name, ...payload });
  io.to(`room:${room.code}:stage`).emit('sfx', { name, ...payload });
}

// Pretty page routes
app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.get('/api/status', (_req, res) => res.json({ ok: true }));
app.get('/host', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/stage', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'stage.html')));
app.get('/play', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
app.get('/studio', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'studio.html')));

// Server info & QR code
app.get('/api/network', (req, res) => {
  res.json({
    port: PORT,
    baseUrl: getPrimaryJoinBaseUrl(req),
    addresses: getLocalAddresses(),
    activeRooms: rooms.listRoomCodes(),
    teamPalette: TEAM_PALETTE,
  });
});

app.get('/api/qr', async (req, res) => {
  try {
    const code = String(req.query.room || '').toUpperCase().trim();
    const override = req.query.url ? String(req.query.url) : null;
    const base = getPrimaryJoinBaseUrl(req);
    const target = override || (code ? `${base}/play?room=${encodeURIComponent(code)}` : `${base}/play`);
    const dataUrl = await QRCode.toDataURL(target, {
      margin: 2,
      width: 320,
      color: { dark: '#0b0e1d', light: '#f8fafc' },
    });
    res.json({ url: target, dataUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Rooms API
app.get('/api/rooms', (_req, res) => {
  res.json(rooms.listRoomCodes());
});

app.post('/api/rooms', (req, res) => {
  const packId = req.body?.packId;
  const pack = packId ? store.getPack(packId) : store.listPacks()[0];
  if (!pack) return res.status(404).json({ error: 'Pack not found. Create a pack in Studio first.' });
  const room = rooms.createRoom(pack);
  res.status(201).json({
    code: room.code,
    hostToken: room.hostToken,
    state: room.serialize('host'),
  });
});

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.getRoom(req.params.code);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  const role = req.query.role === 'stage' ? 'stage' : 'player';
  res.json(room.serialize(role));
});

// Packs CRUD API
app.get('/api/packs', (_req, res) => {
  res.json(store.listPacks());
});

app.get('/api/packs/:id', (req, res) => {
  const pack = store.getPack(req.params.id);
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  res.json(pack);
});

app.post('/api/packs', (req, res) => {
  const pack = store.createPack(req.body || {});
  res.status(201).json(pack);
});

app.put('/api/packs/:id', (req, res) => {
  const updated = store.updatePack(req.params.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Pack not found.' });
  res.json(updated);
});

app.post('/api/packs/:id/duplicate', (req, res) => {
  const copy = store.duplicatePack(req.params.id);
  if (!copy) return res.status(404).json({ error: 'Pack not found.' });
  res.status(201).json(copy);
});

app.delete('/api/packs/:id', (req, res) => {
  const ok = store.deletePack(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Pack not found.' });
  res.json({ ok: true });
});

app.post('/api/packs/:id/questions', (req, res) => {
  const result = store.addQuestion(req.params.id, req.body || {});
  if (!result) return res.status(404).json({ error: 'Pack not found.' });
  res.status(201).json(result);
});

app.post('/api/packs/:id/questions/bulk', (req, res) => {
  const list = req.body?.questions;
  if (!Array.isArray(list) || list.length === 0) {
    return res.status(400).json({ error: 'Provide a non-empty questions array.' });
  }
  const result = store.addQuestionsBulk(req.params.id, list);
  if (!result) return res.status(404).json({ error: 'Pack not found.' });
  res.status(201).json(result);
});

// Lightweight YouTube metadata lookup (no API key required)
function extractYouTubeId(input) {
  if (!input) return null;
  const raw = String(input).trim();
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

app.get('/api/youtube/oembed', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const videoId = extractYouTubeId(rawUrl);
  if (!videoId) {
    return res.status(400).json({ error: 'Invalid YouTube URL or video ID.' });
  }
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const fallbackThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(oembedUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      return res.json({ videoId, url: canonicalUrl, title: '', authorName: '', thumbnailUrl: fallbackThumb, ok: false });
    }
    const data = await resp.json();
    res.json({
      ok: true,
      videoId,
      url: canonicalUrl,
      title: String(data.title || '').trim(),
      authorName: String(data.author_name || '').trim(),
      thumbnailUrl: data.thumbnail_url || fallbackThumb,
    });
  } catch (_err) {
    res.json({ videoId, url: canonicalUrl, title: '', authorName: '', thumbnailUrl: fallbackThumb, ok: false });
  }
});

app.put('/api/packs/:id/questions/:qid', (req, res) => {
  const result = store.updateQuestion(req.params.id, req.params.qid, req.body || {});
  if (!result) return res.status(404).json({ error: 'Pack or question not found.' });
  res.json(result);
});

app.delete('/api/packs/:id/questions/:qid', (req, res) => {
  const pack = store.deleteQuestion(req.params.id, req.params.qid);
  if (!pack) return res.status(404).json({ error: 'Pack or question not found.' });
  res.json({ pack });
});

app.post('/api/packs/:id/reorder', (req, res) => {
  const pack = store.reorderQuestions(req.params.id, req.body?.questionIds);
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  res.json({ pack });
});

app.get('/api/packs/:id/export', (req, res) => {
  const pack = store.getPack(req.params.id);
  if (!pack) return res.status(404).json({ error: 'Pack not found.' });
  const slug = pack.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trivia-pack';
  res.setHeader('Content-Disposition', `attachment; filename="${slug}.json"`);
  res.json(pack);
});

app.post('/api/packs/import', (req, res) => {
  const data = req.body;
  if (!data || !data.title || !Array.isArray(data.questions)) {
    return res.status(400).json({ error: 'Invalid trivia pack JSON. Expected { title, questions: [...] }.' });
  }
  const imported = store.createPack(data);
  res.status(201).json(imported);
});

// Media upload & library API
app.get('/api/uploads', (_req, res) => {
  res.json(store.listUploads());
});

app.post('/api/upload', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No file received.' });
    }
    const kind = store.detectMediaKind(req.file.filename);
    res.status(201).json({
      filename: req.file.filename,
      originalName: req.file.originalname,
      url: `/uploads/${encodeURIComponent(req.file.filename)}`,
      size: req.file.size,
      kind,
    });
  });
});

app.delete('/api/uploads/:filename', (req, res) => {
  const ok = store.deleteUpload(req.params.filename);
  if (!ok) return res.status(404).json({ error: 'File not found.' });
  res.json({ ok: true });
});

// Socket.IO Real-Time Competition Engine
io.on('connection', (socket) => {
  let boundRoomCode = null;
  let boundRole = null;
  let boundPlayerId = null;

  function requireHost(cb) {
    const room = boundRoomCode ? rooms.getRoom(boundRoomCode) : null;
    if (!room || boundRole !== 'host') {
      if (typeof cb === 'function') cb({ ok: false, error: 'Host access required.' });
      return null;
    }
    return room;
  }

  function joinSocketRoom(room, role) {
    if (boundRoomCode && boundRole) {
      socket.leave(`room:${boundRoomCode}:${boundRole}`);
    }
    boundRoomCode = room.code;
    boundRole = role;
    socket.join(`room:${room.code}:${role}`);
  }

  // Host attaches to room
  socket.on('host:attach', ({ roomCode, hostToken }, cb) => {
    const room = rooms.getRoom(roomCode);
    if (!room) return cb?.({ ok: false, error: 'Room not found. Create a new room.' });
    if (hostToken && room.hostToken !== hostToken) {
      return cb?.({ ok: false, error: 'Invalid host session token for this room.' });
    }
    joinSocketRoom(room, 'host');
    cb?.({ ok: true, hostToken: room.hostToken, state: room.serialize('host') });
  });

  // Stage / Projector attaches to room
  socket.on('stage:attach', ({ roomCode }, cb) => {
    const room = rooms.getRoom(roomCode);
    if (!room) return cb?.({ ok: false, error: 'Room not found.' });
    joinSocketRoom(room, 'stage');
    cb?.({ ok: true, state: room.serialize('stage') });
  });

  // Player joins or reconnects
  socket.on('player:join', (payload, cb) => {
    const room = rooms.getRoom(payload?.roomCode);
    if (!room) return cb?.({ ok: false, error: 'Room code not found. Double-check the 4-letter code.' });

    const { player, error } = room.joinPlayer({
      playerId: payload.playerId,
      name: payload.name,
      teamId: payload.teamId,
      newTeamName: payload.newTeamName,
      teamColor: payload.teamColor,
      teamEmoji: payload.teamEmoji,
      socketId: socket.id,
    });
    if (error) return cb?.({ ok: false, error });

    boundPlayerId = player.id;
    joinSocketRoom(room, 'player');
    emitRoomState(room);
    cb?.({ ok: true, playerId: player.id, state: room.serialize('player') });
  });

  socket.on('player:switchTeam', ({ teamId, newTeamName, teamColor, teamEmoji }, cb) => {
    const room = boundRoomCode ? rooms.getRoom(boundRoomCode) : null;
    if (!room || !boundPlayerId) return cb?.({ ok: false, error: 'Not joined to a room.' });
    if (room.settings.teamsLocked) {
      return cb?.({ ok: false, error: 'Teams are locked by the host.' });
    }

    let targetTeamId = teamId;
    if (newTeamName && String(newTeamName).trim()) {
      const created = room.createTeam(newTeamName, teamColor, teamEmoji);
      targetTeamId = created?.id || null;
    }
    const updated = room.setPlayerTeam(boundPlayerId, targetTeamId);
    if (!updated) return cb?.({ ok: false, error: 'Team not found.' });
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('player:selectCategory', ({ category }, cb) => {
    const room = boundRoomCode ? rooms.getRoom(boundRoomCode) : null;
    if (!room || !boundPlayerId) return cb?.({ ok: false, error: 'Not joined to a room.' });
    const res = room.voteCategory(boundPlayerId, category);
    if (!res.ok) return cb?.(res);
    emitRoomState(room);
    cb?.(res);
  });

  socket.on('player:leave', (_payload, cb) => {
    const room = boundRoomCode ? rooms.getRoom(boundRoomCode) : null;
    const leavingRoomCode = boundRoomCode;
    const leavingPlayerId = boundPlayerId;
    if (leavingRoomCode && boundRole) {
      socket.leave(`room:${leavingRoomCode}:${boundRole}`);
    }
    boundRoomCode = null;
    boundRole = null;
    boundPlayerId = null;

    if (room && leavingPlayerId) {
      room.removePlayer(leavingPlayerId, 'left');
      emitRoomState(room);
    }
    cb?.({ ok: true });
  });

  // THE BUZZER!
  socket.on('player:buzz', (_payload, cb) => {
    const room = boundRoomCode ? rooms.getRoom(boundRoomCode) : null;
    if (!room || !boundPlayerId) return cb?.({ ok: false, error: 'Not in a room.' });

    const res = room.handleBuzz(boundPlayerId);
    if (res.ok) {
      emitSfx(room, 'buzz', { entry: res.entry });
      emitRoomState(room);
    }
    cb?.(res);
  });

  // Host Controls
  socket.on('host:loadPack', ({ packId, keepScores }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const pack = store.getPack(packId);
    if (!pack) return cb?.({ ok: false, error: 'Pack not found.' });
    room.loadPack(pack, { keepScores: Boolean(keepScores) });
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:updateSettings', (patch, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const prevLocked = Boolean(room.settings.teamsLocked);
    room.settings = { ...room.settings, ...(patch || {}) };
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'teamsLocked') && Boolean(patch.teamsLocked) !== prevLocked) {
      room.log(
        patch.teamsLocked ? 'Teams locked — players cannot switch' : 'Teams unlocked — players can switch',
        patch.teamsLocked ? 'warn' : 'info'
      );
    }
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:setPhase', ({ phase }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const allowed = ['lobby', 'categories', 'question', 'bonus', 'reveal', 'board', 'podium'];
    if (allowed.includes(phase)) {
      if (phase === 'categories' && room.phase !== 'categories') {
        room.clearCategoryVotes();
        room.log('Opened category selection for players', 'gold');
      }
      room.phase = phase;
      if (phase === 'podium') emitSfx(room, 'fanfare');
      emitRoomState(room);
    }
    cb?.({ ok: true });
  });

  socket.on('host:pickCategory', ({ category, autoArm }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const q = room.pickCategoryQuestion(category, { autoArm: Boolean(autoArm) });
    if (!q) return cb?.({ ok: false, error: 'No remaining questions in that category.' });
    if (q.dailyDouble) emitSfx(room, 'dailyDouble');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:clearCategoryVotes', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.clearCategoryVotes();
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:selectQuestion', ({ questionId, autoArm }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const q = room.startQuestionById(questionId, { autoArm: Boolean(autoArm) });
    if (!q) return cb?.({ ok: false, error: 'Question not found.' });
    if (q.dailyDouble) emitSfx(room, 'dailyDouble');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:nextQuestion', ({ autoArm } = {}, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const q = room.nextQuestion({ autoArm: Boolean(autoArm) });
    if (room.phase === 'podium') emitSfx(room, 'fanfare');
    else if (q?.dailyDouble) emitSfx(room, 'dailyDouble');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:prevQuestion', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.prevQuestion();
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:revealClue', ({ all } = {}, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    if (all) room.revealAllClues();
    else room.revealNextClue();
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:setDailyDouble', ({ teamId, wager }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.setDailyDoubleWager(teamId, wager);
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:awardDailyDouble', ({ correct }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const res = room.awardDailyDouble(Boolean(correct));
    if (res.ok) emitSfx(room, correct ? 'correct' : 'wrong');
    emitRoomState(room);
    cb?.(res);
  });

  socket.on('host:armBuzzers', ({ armed }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.armBuzzers(Boolean(armed));
    if (armed) emitSfx(room, 'arm');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:resetBuzzers', ({ armAfter = true } = {}, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.resetBuzzers(Boolean(armAfter));
    if (armAfter) emitSfx(room, 'arm');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:judge', ({ verdict, isPower, customPoints }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const res = room.judgeBuzz(verdict, { isPower: Boolean(isPower), customPoints });
    if (res.ok) {
      if (verdict === 'correct') emitSfx(room, isPower ? 'power' : 'correct');
      else if (verdict === 'wrong') emitSfx(room, 'wrong');
    }
    emitRoomState(room);
    cb?.(res);
  });

  socket.on('host:startBonus', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.startBonus();
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:judgeBonusPart', ({ partIndex, awarded }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.judgeBonusPart(Number(partIndex), Boolean(awarded));
    emitSfx(room, awarded ? 'correct' : 'wrong');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:revealAnswer', ({ show = true } = {}, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.revealAnswer(Boolean(show));
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:deadQuestion', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.markQuestionDead();
    emitSfx(room, 'timeout');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:timer', ({ action, seconds }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    if (action === 'start') {
      const res = room.startTimer(seconds ?? null, { autoArm: true });
      if (res?.autoArmed) emitSfx(room, 'arm');
    } else if (action === 'pause') room.pauseTimer();
    else if (action === 'reset') {
      room.setTimerDuration(seconds ?? room.timer.duration);
    }
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:media', ({ action, ...extra }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.sendMediaCommand(action, extra);
    emitRoomState(room);
    cb?.({ ok: true });
  });

  // Team & Player Admin
  socket.on('host:createTeam', ({ name, color, emoji }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const team = room.createTeam(name, color, emoji);
    emitRoomState(room);
    cb?.({ ok: Boolean(team), team });
  });

  socket.on('host:updateTeam', ({ teamId, patch }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.updateTeam(teamId, patch);
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:adjustScore', ({ teamId, delta, reason }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.adjustTeamScore(teamId, delta, reason);
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:deleteTeam', ({ teamId }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.deleteTeam(teamId);
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:movePlayer', ({ playerId, teamId }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.setPlayerTeam(playerId, teamId);
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:kickPlayer', ({ playerId }, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const removed = room.removePlayer(playerId, 'removed');
    if (removed?.socketId) {
      io.to(removed.socketId).emit('player:kicked', {
        roomCode: room.code,
        reason: 'You were removed from the game by the host.',
      });
    }
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('host:endGame', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const summary = {
      code: room.code,
      packTitle: room.pack?.title || 'Trivia Game',
      mode: room.mode,
      teams: room.getTeamsSorted(),
      endedBy: 'host',
      at: Date.now(),
    };
    io.to(`room:${room.code}:player`).emit('room:ended', summary);
    io.to(`room:${room.code}:stage`).emit('room:ended', summary);
    io.to(`room:${room.code}:host`).emit('room:ended', summary);
    rooms.deleteRoom(room.code);
    cb?.({ ok: true, summary });
  });

  socket.on('host:undo', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    const desc = room.undoLast();
    emitRoomState(room);
    cb?.({ ok: Boolean(desc), description: desc });
  });

  socket.on('host:resetScores', (_p, cb) => {
    const room = requireHost(cb);
    if (!room) return;
    room.pushUndo('Reset all scores to 0');
    for (const t of room.teams.values()) t.score = 0;
    room.log('All team scores reset to 0', 'warn');
    emitRoomState(room);
    cb?.({ ok: true });
  });

  socket.on('disconnect', () => {
    if (boundRoomCode && boundRole === 'player') {
      const room = rooms.getRoom(boundRoomCode);
      if (room) {
        room.markSocketDisconnected(socket.id);
        emitRoomState(room);
      }
    }
  });
});

// Periodic server check to detect timer expiration and sound timeout chime
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.rooms.values()) {
    if (room.timer.running && room.timer.endsAt && now >= room.timer.endsAt) {
      room.timer.running = false;
      room.timer.remaining = 0;
      room.timer.endsAt = null;
      emitSfx(room, 'timeout');
      emitRoomState(room);
    }
  }
}, 250);

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalAddresses();
  console.log('\n======================================================');
  console.log('  ⚡ BuzzStage Trivia Server is LIVE!');
  console.log('======================================================');
  console.log(`  Local Host Hub:   http://localhost:${PORT}`);
  if (ips.length) {
    console.log(`  Phone Join (LAN): http://${ips[0].address}:${PORT}/play`);
    if (ips.length > 1) {
      ips.slice(1).forEach((ip) => {
        console.log(`  Other LAN IP:     http://${ip.address}:${PORT}/play (${ip.name})`);
      });
    }
  }
  console.log('======================================================\n');
});
