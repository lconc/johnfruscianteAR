// Admin: manage pages (image targets) and their media, then compile all page images
// into one MindAR .mind file in the browser and publish it to Supabase.
import { Compiler } from 'mind-ar/mindar-image.prod.js';
import * as data from '/lib/data.js';

const $ = (s, el = document) => el.querySelector(s);
const statusEl = $('#status');
const listEl = $('#list');

// Images bigger than this are scaled down before compiling: faster, and MindAR
// doesn't track better with huge images.
const COMPILE_MAX_SIDE = 1000;

let state = { targets: [], state: { order: [] } };
let compiling = false;

function setStatus(html, kind = 'info') {
  statusEl.className = 'status ' + kind;
  statusEl.innerHTML = html;
}

// The tracker is out of date when pages were added/removed or a page image was
// replaced after the last publish.
function isStale() {
  const st = state.state;
  if (!st.mindPath) return true;
  const ids = state.targets.map((t) => t.id).sort().join();
  if ([...st.order].sort().join() !== ids) return true;
  const compiledAt = new Date(st.compiledAt).getTime();
  return state.targets.some((t) => new Date(t.imageUpdatedAt).getTime() > compiledAt);
}

function renderStatus() {
  if (compiling) return;
  const n = state.targets.length;
  if (n === 0) return setStatus('Add a page to get started.', 'info');
  if (isStale()) {
    setStatus('Pages changed and the tracker is out of date. <button id="compileBtn" class="btn small">Publish now</button>', 'warn');
  } else {
    setStatus(
      `Published ${new Date(state.state.compiledAt).toLocaleString()} · ${n} page${n === 1 ? '' : 's'} live on the viewer. <button id="compileBtn" class="btn ghost small">Re-publish</button>`,
      'ok',
    );
  }
  $('#compileBtn').onclick = () => compileAndPublish();
}

function optsFrom(el) {
  return {
    loop: $('.loop, [name=loop]', el).checked,
    restartOnFound: $('.restartOnFound, [name=restartOnFound]', el).checked,
    fit: $('.fit, [name=fit]', el).value,
  };
}

function render() {
  $('#count').textContent = state.targets.length ? `(${state.targets.length})` : '';
  listEl.replaceChildren();
  for (const t of state.targets) {
    const el = $('#itemTpl').content.firstElementChild.cloneNode(true);
    $('.thumb', el).src = t.imageUrl;
    const name = $('.name', el);
    name.value = t.name;
    name.onchange = () => update(t, { name: name.value });

    const mediaEl = $('.media', el);
    const preview = $('.preview', el);
    if (t.media) {
      mediaEl.textContent = `${t.media.type === 'video' ? '🎬 Video' : '🎵 Audio'}: ${t.media.originalName}`;
      const m = document.createElement(t.media.type);
      m.src = t.media.url;
      m.controls = true;
      m.preload = 'metadata';
      m.playsInline = true;
      preview.append(m);
    } else {
      mediaEl.textContent = 'No media yet';
      $('.removeMedia', el).hidden = true;
    }

    $('.loop', el).checked = t.options.loop;
    $('.restartOnFound', el).checked = t.options.restartOnFound;
    $('.fit', el).value = t.options.fit;
    $('.opts', el).onchange = () => update(t, { options: optsFrom(el) });

    $('.replaceMedia', el).onchange = (e) => e.target.files[0] && update(t, { media: e.target.files[0] });
    $('.replaceImage', el).onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const { width, height } = await imageSize(file);
      await update(t, { image: file, width, height }, true);
    };
    $('.removeMedia', el).onclick = () => update(t, { removeMedia: true });
    $('.delete', el).onclick = async () => {
      if (!confirm(`Delete "${t.name}"?`)) return;
      setStatus('Deleting…', 'info');
      await guard(() => data.deleteTarget(t));
      await refresh();
      await compileAndPublish();
    };
    listEl.append(el);
  }
  renderStatus();
}

async function guard(fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    setStatus('Error: ' + e.message, 'error');
    throw e;
  }
}

async function update(target, fields, retrack = false) {
  setStatus(fields.media || fields.image ? 'Uploading…' : 'Saving…', 'info');
  await guard(() => data.updateTarget(target, fields));
  await refresh();
  if (retrack) await compileAndPublish();
}

async function refresh() {
  state = await guard(() => data.listTargets());
  render();
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image ' + src));
    img.src = src;
  });
}

async function imageSize(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function scaledForCompile(img) {
  const scale = Math.min(1, COMPILE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return loadImage(c.toDataURL('image/jpeg', 0.92));
}

async function compileAndPublish() {
  if (compiling) return;
  const targets = state.targets;
  if (targets.length === 0) return renderStatus();
  compiling = true;
  try {
    setStatus('Preparing images…', 'info');
    const images = [];
    for (const t of targets) images.push(await scaledForCompile(await loadImage(t.imageUrl)));

    const compiler = new Compiler();
    await compiler.compileImageTargets(images, (p) => {
      setStatus(`Building the tracker for ${targets.length} page${targets.length === 1 ? '' : 's'}… ${p.toFixed(0)}%`, 'info');
    });
    const mind = await compiler.exportData();
    setStatus('Publishing…', 'info');
    await data.publishMind(mind, targets.map((t) => t.id), state.state.mindPath);
  } catch (e) {
    console.error(e);
    compiling = false;
    setStatus('Could not build the tracker: ' + e.message, 'error');
    return;
  }
  compiling = false;
  await refresh();
}

$('#addForm').onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  const image = form.image.files[0];
  if (!image) return;
  const btn = $('button[type=submit]', form);
  btn.disabled = true;
  setStatus('Uploading…', 'info');
  try {
    const { width, height } = await imageSize(image);
    await guard(() =>
      data.createTarget({
        name: form.name.value || image.name.replace(/\.[^.]+$/, ''),
        image,
        width,
        height,
        media: form.media.files[0] || null,
        options: optsFrom(form),
      }),
    );
    form.reset();
    form.loop.checked = true;
    await refresh();
    await compileAndPublish();
  } finally {
    btn.disabled = false;
  }
};

// ---------- login ----------
async function showApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#logoutBtn').hidden = false;
  await refresh();
}

$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#loginError').textContent = '';
  try {
    await data.signIn(f.email.value, f.password.value);
    await showApp();
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
};

$('#logoutBtn').onclick = async () => {
  await data.signOut();
  location.reload();
};

if (!data.configured) {
  $('#login').hidden = false;
  $('#loginForm').replaceChildren(
    Object.assign(document.createElement('p'), { textContent: 'Supabase is not set up yet: fill in public/config.js.' }),
  );
} else if (await data.getUser()) {
  await showApp();
} else {
  $('#login').hidden = false;
}
