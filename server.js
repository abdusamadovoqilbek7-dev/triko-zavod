const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Glitch'da .data papkasi doimiy saqlanadi
const DATA_DIR = path.join(__dirname, '.data');
const DB_FILE  = path.join(DATA_DIR, 'triko.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ─── Ma'lumotlar ─────────────────────────────────────────────────────────
const DEFAULT = {
  nextId: 1,
  parties: [],
  workers: [
    { id:'b1',    name:'Alisher',  role:'bichuv', label:'Bichuv ustasi',           pin:'1111' },
    { id:'b2',    name:'Kamola',   role:'bichuv', label:'Bichuv ustasi',           pin:'2222' },
    { id:'p1',    name:'Dilnoza',  role:'potok1', label:'1-Potok · Brend/Chontak', pin:'3333' },
    { id:'p2',    name:'Jahongir', role:'potok2', label:'2-Potok · Butlash',        pin:'4444' },
    { id:'p3',    name:'Barno',    role:'potok3', label:'3-Potok · Rezinka',        pin:'5555' },
    { id:'p4',    name:'Zulfiya',  role:'potok4', label:'Dazmol · Upakovka',       pin:'6666' },
    { id:'admin', name:'Admin',    role:'admin',  label:'Umumiy tahlil',            pin:'0000' },
  ]
};

let db = DEFAULT;
try {
  if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
} catch(e) { console.log('DB load error, using defaults'); }

function save() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch(e) { console.error('Save error:', e); }
}

function now() {
  return new Date().toLocaleString('uz-UZ', {
    day:'2-digit', month:'2-digit', year:'numeric',
    hour:'2-digit', minute:'2-digit'
  });
}

// ─── WebSocket broadcast ──────────────────────────────────────────────────
function broadcast(type, payload = {}) {
  const msg = JSON.stringify({ type, ...payload });
  for (const c of wss.clients) {
    if (c.readyState === 1) c.send(msg);
  }
}

wss.on('connection', ws => {
  ws.on('error', () => {});
  // Yangi ulanganda hamma ma'lumotni yuborish
  ws.send(JSON.stringify({ type: 'init', db: publicDB() }));
});

function publicDB() {
  return {
    nextId: db.nextId,
    parties: db.parties,
    workers: db.workers.map(({ pin, ...w }) => w)
  };
}

// ─── Middleware ───────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Ishchilar ────────────────────────────────────────────────────────────
app.get('/api/workers', (_req, res) => {
  res.json(db.workers.map(({ pin, ...w }) => w));
});

app.post('/api/login', (req, res) => {
  const { id, pin } = req.body;
  const w = db.workers.find(x => x.id === id && x.pin === String(pin));
  if (!w) return res.status(401).json({ error: "Noto'g'ri PIN-kod" });
  const { pin: _, ...safe } = w;
  res.json(safe);
});

app.post('/api/workers', (req, res) => {
  const { id, name, role, label, pin } = req.body;
  if (!id || !name || !pin) return res.status(400).json({ error: "Maydonlar to'ldirilmagan" });
  if (db.workers.find(w => w.id === id)) return res.status(400).json({ error: 'Bu ID mavjud' });
  db.workers.push({ id, name, role, label: label || name, pin: String(pin) });
  save();
  broadcast('db_update', { db: publicDB() });
  res.json({ ok: true });
});

app.put('/api/workers/:id/pin', (req, res) => {
  const w = db.workers.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: 'Topilmadi' });
  w.pin = String(req.body.pin);
  save();
  res.json({ ok: true });
});

app.delete('/api/workers/:id', (req, res) => {
  if (req.params.id === 'admin') return res.status(400).json({ error: "Admin o'chirib bo'lmaydi" });
  db.workers = db.workers.filter(w => w.id !== req.params.id);
  save();
  broadcast('db_update', { db: publicDB() });
  res.json({ ok: true });
});

// ─── Partiyalar ───────────────────────────────────────────────────────────
app.get('/api/parties', (_req, res) => res.json([...db.parties].reverse()));

app.post('/api/parties', (req, res) => {
  const { no, rang, razmer, soni, sana, userId } = req.body;
  if (!no?.trim()) return res.status(400).json({ error: 'Partiya raqami kiritilmagan' });
  if (!soni || soni < 1) return res.status(400).json({ error: 'Ish soni kiritilmagan' });
  if (db.parties.find(p => p.no === no)) return res.status(400).json({ error: `№${no} allaqachon mavjud` });

  const party = {
    id: db.nextId++, no, rang, razmer,
    soni: parseInt(soni), sana,
    by: userId, status: 'bichuv', req_by: null,
    at: now(),
    hist: [{ a: 'Yaratildi', u: userId, t: now() }]
  };
  db.parties.unshift(party);
  save();
  broadcast('party_new', { party });
  res.json(party);
});

app.patch('/api/parties/:id', (req, res) => {
  const p = db.parties.find(x => x.id === parseInt(req.params.id));
  if (!p) return res.status(404).json({ error: 'Topilmadi' });
  const { status, userId, action, reqBy } = req.body;
  p.status = status;
  if (reqBy !== undefined) p.req_by = reqBy;
  p.hist.push({ a: action, u: userId, t: now() });
  save();
  broadcast('party_update', { party: p });
  res.json(p);
});

app.delete('/api/parties/:id', (req, res) => {
  const id = parseInt(req.params.id);
  db.parties = db.parties.filter(p => p.id !== id);
  save();
  broadcast('party_delete', { id });
  res.json({ ok: true });
});

// ─── Ishga tushirish ──────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n✅ Triko Zavodi tizimi ishga tushdi`);
  console.log(`🌐 Manzil: http://localhost:${PORT}`);
  console.log(`📁 Ma'lumotlar: ${DB_FILE}\n`);
});
