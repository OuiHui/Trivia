const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createSeedPacks } = require('./seed');

const DATA_DIR = path.join(__dirname, '..', 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const PACKS_FILE = path.join(DATA_DIR, 'packs.json');

const makeId = (prefix = 'id') => `${prefix}_${crypto.randomBytes(5).toString('hex')}`;

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function readPacks() {
  ensureDirs();
  if (!fs.existsSync(PACKS_FILE)) {
    const seeded = createSeedPacks();
    writePacks(seeded);
    return seeded;
  }
  try {
    const raw = fs.readFileSync(PACKS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Failed to read packs.json, reseeding fallback:', err.message);
    return createSeedPacks();
  }
}

function writePacks(packs) {
  ensureDirs();
  const tmpFile = `${PACKS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(packs, null, 2), 'utf8');
  fs.renameSync(tmpFile, PACKS_FILE);
}

function listPacks() {
  return readPacks();
}

function getPack(packId) {
  return readPacks().find((p) => p.id === packId) || null;
}

function createPack(payload) {
  const packs = readPacks();
  const now = new Date().toISOString();
  const newPack = {
    id: makeId('pack'),
    title: String(payload.title || 'Untitled Pack').trim(),
    description: String(payload.description || '').trim(),
    mode: ['classic', 'quizbowl', 'jeopardy'].includes(payload.mode) ? payload.mode : 'classic',
    category: String(payload.category || 'General Knowledge').trim(),
    accentColor: String(payload.accentColor || '#f5b942'),
    settings: {
      powerPoints: 15,
      tossupPoints: payload.mode === 'quizbowl' ? 10 : 100,
      negPoints: payload.mode === 'quizbowl' ? -5 : 0,
      bonusPartPoints: 10,
      lockoutMode: 'team',
      useClueValuePenalty: payload.mode === 'jeopardy',
      timerSeconds: 12,
      ...(payload.settings || {}),
    },
    questions: Array.isArray(payload.questions)
      ? payload.questions.map((q) => normalizeQuestion(q))
      : [],
    createdAt: now,
    updatedAt: now,
  };
  packs.unshift(newPack);
  writePacks(packs);
  return newPack;
}

function normalizeQuestion(q = {}) {
  const media =
    q.media && q.media.url
      ? {
          kind: ['audio', 'video', 'image', 'youtube'].includes(q.media.kind) ? q.media.kind : 'audio',
          source: q.media.source === 'url' ? 'url' : 'upload',
          url: String(q.media.url).trim(),
          label: String(q.media.label || '').trim(),
          startTime: Number.isFinite(Number(q.media.startTime)) ? Math.max(0, Number(q.media.startTime)) : 0,
          endTime:
            q.media.endTime !== '' && q.media.endTime !== null && q.media.endTime !== undefined && Number.isFinite(Number(q.media.endTime))
              ? Math.max(0, Number(q.media.endTime))
              : null,
          hideVideoInitially: Boolean(q.media.hideVideoInitially),
        }
      : null;

  const bonus =
    q.bonus && Array.isArray(q.bonus.parts) && q.bonus.parts.length > 0
      ? {
          leadin: String(q.bonus.leadin || '').trim(),
          parts: q.bonus.parts
            .filter((pt) => pt && (pt.prompt || pt.answer))
            .map((pt) => ({
              prompt: String(pt.prompt || '').trim(),
              answer: String(pt.answer || '').trim(),
              points: Number.isFinite(Number(pt.points)) ? Number(pt.points) : 10,
            })),
        }
      : null;

  const clueSegments = Array.isArray(q.clueSegments)
    ? q.clueSegments.map((s) => String(s).trim()).filter(Boolean)
    : undefined;

  return {
    id: q.id || makeId('q'),
    category: String(q.category || 'General Knowledge').trim(),
    type: String(q.type || (media ? media.kind : 'classic')),
    difficulty: String(q.difficulty || 'Medium').trim(),
    points: Number.isFinite(Number(q.points)) ? Number(q.points) : 100,
    powerPoints: Number.isFinite(Number(q.powerPoints)) ? Number(q.powerPoints) : 15,
    negPoints: Number.isFinite(Number(q.negPoints)) ? Number(q.negPoints) : 0,
    dailyDouble: Boolean(q.dailyDouble),
    prompt: String(q.prompt || '').trim(),
    answer: String(q.answer || '').trim(),
    acceptNotes: String(q.acceptNotes || '').trim(),
    clueSegments: clueSegments && clueSegments.length > 0 ? clueSegments : undefined,
    bonus,
    media,
  };
}

function updatePack(packId, patch) {
  const packs = readPacks();
  const idx = packs.findIndex((p) => p.id === packId);
  if (idx === -1) return null;

  const existing = packs[idx];
  const updated = {
    ...existing,
    title: patch.title !== undefined ? String(patch.title).trim() : existing.title,
    description: patch.description !== undefined ? String(patch.description).trim() : existing.description,
    mode: patch.mode && ['classic', 'quizbowl', 'jeopardy'].includes(patch.mode) ? patch.mode : existing.mode,
    category: patch.category !== undefined ? String(patch.category).trim() : existing.category,
    accentColor: patch.accentColor !== undefined ? String(patch.accentColor) : existing.accentColor,
    settings: patch.settings ? { ...existing.settings, ...patch.settings } : existing.settings,
    questions: Array.isArray(patch.questions)
      ? patch.questions.map((q) => normalizeQuestion(q))
      : existing.questions,
    updatedAt: new Date().toISOString(),
  };
  packs[idx] = updated;
  writePacks(packs);
  return updated;
}

function deletePack(packId) {
  const packs = readPacks();
  const filtered = packs.filter((p) => p.id !== packId);
  if (filtered.length === packs.length) return false;
  writePacks(filtered);
  return true;
}

function addQuestion(packId, qPayload) {
  const packs = readPacks();
  const pack = packs.find((p) => p.id === packId);
  if (!pack) return null;
  const question = normalizeQuestion({ ...qPayload, id: makeId('q') });
  pack.questions.push(question);
  pack.updatedAt = new Date().toISOString();
  writePacks(packs);
  return { pack, question };
}

function addQuestionsBulk(packId, qPayloads) {
  const packs = readPacks();
  const pack = packs.find((p) => p.id === packId);
  if (!pack || !Array.isArray(qPayloads)) return null;
  const created = qPayloads.map((q) => normalizeQuestion({ ...q, id: makeId('q') }));
  pack.questions.push(...created);
  pack.updatedAt = new Date().toISOString();
  writePacks(packs);
  return { pack, questions: created };
}

function updateQuestion(packId, questionId, qPayload) {
  const packs = readPacks();
  const pack = packs.find((p) => p.id === packId);
  if (!pack) return null;
  const qIdx = pack.questions.findIndex((q) => q.id === questionId);
  if (qIdx === -1) return null;
  const updated = normalizeQuestion({ ...pack.questions[qIdx], ...qPayload, id: questionId });
  pack.questions[qIdx] = updated;
  pack.updatedAt = new Date().toISOString();
  writePacks(packs);
  return { pack, question: updated };
}

function deleteQuestion(packId, questionId) {
  const packs = readPacks();
  const pack = packs.find((p) => p.id === packId);
  if (!pack) return null;
  const before = pack.questions.length;
  pack.questions = pack.questions.filter((q) => q.id !== questionId);
  if (pack.questions.length === before) return null;
  pack.updatedAt = new Date().toISOString();
  writePacks(packs);
  return pack;
}

function reorderQuestions(packId, questionIds) {
  const packs = readPacks();
  const pack = packs.find((p) => p.id === packId);
  if (!pack || !Array.isArray(questionIds)) return null;
  const map = new Map(pack.questions.map((q) => [q.id, q]));
  const next = [];
  for (const id of questionIds) {
    if (map.has(id)) {
      next.push(map.get(id));
      map.delete(id);
    }
  }
  for (const leftover of map.values()) next.push(leftover);
  pack.questions = next;
  pack.updatedAt = new Date().toISOString();
  writePacks(packs);
  return pack;
}

function duplicatePack(packId) {
  const pack = getPack(packId);
  if (!pack) return null;
  return createPack({
    ...pack,
    title: `${pack.title} (Copy)`,
    questions: pack.questions.map((q) => ({ ...q, id: makeId('q') })),
  });
}

function listUploads() {
  ensureDirs();
  return fs
    .readdirSync(UPLOADS_DIR)
    .filter((f) => !f.startsWith('.'))
    .map((filename) => {
      const fullPath = path.join(UPLOADS_DIR, filename);
      const stat = fs.statSync(fullPath);
      return {
        filename,
        url: `/uploads/${encodeURIComponent(filename)}`,
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        kind: detectMediaKind(filename),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

function detectMediaKind(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (['.mp3', '.wav', '.m4a', '.ogg', '.oga', '.flac', '.aac', '.opus'].includes(ext)) return 'audio';
  if (['.mp4', '.webm', '.mov', '.m4v', '.ogv'].includes(ext)) return 'video';
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.avif'].includes(ext)) return 'image';
  return 'other';
}

function deleteUpload(filename) {
  ensureDirs();
  const safeName = path.basename(filename);
  if (safeName.startsWith('sample-')) {
    // Allow keeping or deleting; let's actually allow deleting only non-missing files
  }
  const target = path.join(UPLOADS_DIR, safeName);
  if (!fs.existsSync(target)) return false;
  fs.unlinkSync(target);
  return true;
}

module.exports = {
  DATA_DIR,
  UPLOADS_DIR,
  ensureDirs,
  listPacks,
  getPack,
  createPack,
  updatePack,
  deletePack,
  duplicatePack,
  addQuestion,
  addQuestionsBulk,
  updateQuestion,
  deleteQuestion,
  reorderQuestions,
  listUploads,
  deleteUpload,
  detectMediaKind,
};
