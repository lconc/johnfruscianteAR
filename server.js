// Book AR — small Express server.
// Stores targets (page images) and their media in ./data, serves the phone viewer and the admin.
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const USE_HTTPS = process.env.HTTPS === '1';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_PASSWORD) {
  console.error('Set ADMIN_PASSWORD before running in production.');
  process.exit(1);
}

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- tiny JSON "database" ----------
function loadDb() {
  if (!fs.existsSync(DB_FILE)) return { targets: [], mind: null };
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function saveDb(db) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
let db = loadDb();

function removeUpload(url) {
  if (!url) return;
  const file = path.join(UPLOAD_DIR, path.basename(url));
  fs.rm(file, { force: true }, () => {});
}

// Any change to the set of targets or their images makes the compiled .mind file stale.
function markStale() {
  if (db.mind) db.mind.stale = true;
}

// ---------- uploads ----------
const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '';
    cb(null, crypto.randomUUID() + ext);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok =
      (file.fieldname === 'image' && file.mimetype.startsWith('image/')) ||
      (file.fieldname === 'media' && /^(audio|video)\//.test(file.mimetype)) ||
      file.fieldname === 'mind';
    cb(ok ? null : new Error(`Unsupported file type for ${file.fieldname}: ${file.mimetype}`), ok);
  },
});

// ---------- admin auth (HTTP Basic, user name ignored) ----------
function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, encoded] = header.split(' ');
  if (scheme === 'Basic' && encoded) {
    const pass = Buffer.from(encoded, 'base64').toString().split(':').slice(1).join(':');
    const a = Buffer.from(pass);
    const b = Buffer.from(ADMIN_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="Book AR admin"').status(401).send('Admin password required');
}

const app = express();
app.use(express.json());

// ---------- public API (used by the phone viewer) ----------
app.get('/api/scene', (_req, res) => {
  if (!db.mind) return res.json({ ready: false, targets: [] });
  const byId = new Map(db.targets.map((t) => [t.id, t]));
  // Order must match the order the images were compiled in.
  const targets = db.mind.order
    .map((id, index) => ({ index, t: byId.get(id) }))
    .filter((x) => x.t)
    .map(({ index, t }) => ({
      index,
      id: t.id,
      name: t.name,
      width: t.width,
      height: t.height,
      media: t.media,
      options: t.options,
    }));
  res.json({ ready: true, stale: !!db.mind.stale, mindUrl: db.mind.url, targets });
});

// ---------- admin API ----------
const admin = express.Router();
admin.use(requireAdmin);

admin.get('/targets', (_req, res) => res.json({ targets: db.targets, mind: db.mind }));

const DEFAULT_OPTIONS = { loop: true, restartOnFound: false, fit: 'cover' };

function parseOptions(raw, prev = DEFAULT_OPTIONS) {
  let o = {};
  try { o = typeof raw === 'string' ? JSON.parse(raw) : raw || {}; } catch { o = {}; }
  return {
    loop: o.loop !== undefined ? !!o.loop : prev.loop,
    restartOnFound: o.restartOnFound !== undefined ? !!o.restartOnFound : prev.restartOnFound,
    fit: ['cover', 'contain', 'stretch'].includes(o.fit) ? o.fit : prev.fit,
  };
}

function mediaFromFile(file) {
  return {
    type: file.mimetype.startsWith('video/') ? 'video' : 'audio',
    url: '/uploads/' + file.filename,
    originalName: file.originalname,
    mimetype: file.mimetype,
  };
}

const targetUpload = upload.fields([{ name: 'image', maxCount: 1 }, { name: 'media', maxCount: 1 }]);

admin.post('/targets', targetUpload, (req, res) => {
  const image = req.files?.image?.[0];
  const media = req.files?.media?.[0];
  if (!image) return res.status(400).json({ error: 'A page image is required' });
  const target = {
    id: crypto.randomUUID(),
    name: (req.body.name || image.originalname).slice(0, 200),
    image: { url: '/uploads/' + image.filename, originalName: image.originalname },
    width: Number(req.body.width) || null,
    height: Number(req.body.height) || null,
    media: media ? mediaFromFile(media) : null,
    options: parseOptions(req.body.options),
    createdAt: new Date().toISOString(),
  };
  db.targets.push(target);
  markStale();
  saveDb(db);
  res.status(201).json(target);
});

admin.put('/targets/:id', targetUpload, (req, res) => {
  const target = db.targets.find((t) => t.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'Not found' });
  const image = req.files?.image?.[0];
  const media = req.files?.media?.[0];
  if (req.body.name) target.name = req.body.name.slice(0, 200);
  if (image) {
    removeUpload(target.image.url);
    target.image = { url: '/uploads/' + image.filename, originalName: image.originalname };
    target.width = Number(req.body.width) || null;
    target.height = Number(req.body.height) || null;
    markStale();
  }
  if (media) {
    removeUpload(target.media?.url);
    target.media = mediaFromFile(media);
  } else if (req.body.removeMedia === '1') {
    removeUpload(target.media?.url);
    target.media = null;
  }
  if (req.body.options) target.options = parseOptions(req.body.options, target.options);
  saveDb(db);
  res.json(target);
});

admin.delete('/targets/:id', (req, res) => {
  const i = db.targets.findIndex((t) => t.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Not found' });
  const [t] = db.targets.splice(i, 1);
  removeUpload(t.image.url);
  removeUpload(t.media?.url);
  markStale();
  saveDb(db);
  res.status(204).end();
});

// The admin page compiles all target images in the browser (MindAR compiler)
// and uploads the resulting .mind file together with the order of target ids.
admin.post('/compile', upload.single('mind'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Missing .mind file' });
  let order;
  try { order = JSON.parse(req.body.order); } catch { order = null; }
  if (!Array.isArray(order) || order.length === 0) {
    removeUpload(req.file.filename);
    return res.status(400).json({ error: 'Missing target order' });
  }
  if (db.mind) removeUpload(db.mind.url);
  db.mind = { url: '/uploads/' + req.file.filename, order, compiledAt: new Date().toISOString(), stale: false };
  // If targets changed while compiling, it is stale again.
  const ids = db.targets.map((t) => t.id).sort().join();
  if ([...order].sort().join() !== ids) db.mind.stale = true;
  saveDb(db);
  res.json(db.mind);
});

app.use('/admin/api', admin);

// Admin page itself is protected too, so the browser asks for the password once.
app.get(['/admin', '/admin/', '/admin.html'], requireAdmin, (_req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'admin.html')),
);

// ---------- static files ----------
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1h' }));
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules/three')));
app.use('/vendor/mind-ar', express.static(path.join(__dirname, 'node_modules/mind-ar/dist')));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Error' });
});

// ---------- start ----------
function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

async function start() {
  let server;
  if (USE_HTTPS) {
    // Phones only allow camera access on https (or localhost). For local testing we
    // generate a self-signed certificate; the phone will show a warning you can accept.
    const certFile = path.join(DATA_DIR, 'dev-cert.json');
    let pems;
    if (fs.existsSync(certFile)) pems = JSON.parse(fs.readFileSync(certFile, 'utf8'));
    else {
      const selfsigned = await import('selfsigned');
      pems = await selfsigned.generate([{ name: 'commonName', value: 'book-ar.local' }], { days: 365, keySize: 2048 });
      fs.writeFileSync(certFile, JSON.stringify(pems));
    }
    server = https.createServer({ key: pems.private, cert: pems.cert }, app);
  } else {
    server = http.createServer(app);
  }
  server.listen(PORT, () => {
    const proto = USE_HTTPS ? 'https' : 'http';
    console.log(`Book AR running:`);
    console.log(`  viewer: ${proto}://localhost:${PORT}/`);
    console.log(`  admin:  ${proto}://localhost:${PORT}/admin  (password: ${ADMIN_PASSWORD === 'admin' ? 'admin — set ADMIN_PASSWORD!' : 'from ADMIN_PASSWORD'})`);
    for (const ip of lanAddresses()) console.log(`  on your network: ${proto}://${ip}:${PORT}/`);
  });
}
start();
