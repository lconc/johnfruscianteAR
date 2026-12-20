// Admin: manage pages (image targets) and their media, then compile the targets
// into a MindAR .mind file in the browser and upload it.
import { Compiler } from '/vendor/mind-ar/mindar-image.prod.js';

const $ = (s, el = document) => el.querySelector(s);
const statusEl = $('#status');
const listEl = $('#list');

// Images bigger than this are scaled down before compiling: faster to compile,
// and MindAR does not track better with huge images.
const COMPILE_MAX_SIDE = 1000;

let state = { targets: [], mind: null };
let compiling = false;

async function api(path, opts = {}) {
  const res = await fetch('/admin/api' + path, { credentials: 'same-origin', ...opts });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

function setStatus(html, kind = 'info') {
  statusEl.className = 'status ' + kind;
  statusEl.innerHTML = html;
}

function renderStatus() {
  if (compiling) return;
  const n = state.targets.length;
  if (n === 0) return setStatus('Add a page to get started.', 'info');
  if (!state.mind || state.mind.stale) {
    setStatus('Pages changed and the tracker is out of date. <button id="compileBtn" class="btn small">Publish now</button>', 'warn');
    $('#compileBtn').onclick = () => compileAndPublish();
    return;
  }
  setStatus(`Published ${new Date(state.mind.compiledAt).toLocaleString()} · ${n} page${n === 1 ? '' : 's'} live on the viewer. <button id="compileBtn" class="btn ghost small">Re-publish</button>`, 'ok');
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
    $('.thumb', el).src = t.image.url;
    const name = $('.name', el);
    name.value = t.name;
    name.onchange = () => update(t.id, { name: name.value });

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
    $('.opts', el).onchange = () => update(t.id, { options: JSON.stringify(optsFrom(el)) });

    $('.replaceMedia', el).onchange = (e) => e.target.files[0] && update(t.id, { media: e.target.files[0] });
    $('.replaceImage', el).onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const { width, height } = await imageSize(file);
      await update(t.id, { image: file, width, height }, true);
    };
    $('.removeMedia', el).onclick = () => update(t.id, { removeMedia: '1' });
    $('.delete', el).onclick = async () => {
      if (!confirm(`Delete "${t.name}"?`)) return;
      await guard(() => api('/targets/' + t.id, { method: 'DELETE' }));
      await refresh();
      await compileAndPublish();
    };
    listEl.append(el);
  }
  renderStatus();
}

async function guard(fn) {
  try { return await fn(); } catch (e) { setStatus('Error: ' + e.message, 'error'); throw e; }
}

async function update(id, fields, retrack = false) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  setStatus('Saving…', 'info');
  await guard(() => api('/targets/' + id, { method: 'PUT', body: fd }));
  await refresh();
  if (retrack) await compileAndPublish();
}

async function refresh() {
  state = await guard(() => api('/targets'));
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
  if (scale === 1) return img;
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
    for (const t of targets) images.push(await scaledForCompile(await loadImage(t.image.url)));

    const compiler = new Compiler();
    await compiler.compileImageTargets(images, (p) => {
      setStatus(`Building the tracker for ${targets.length} page${targets.length === 1 ? '' : 's'}… ${p.toFixed(0)}%`, 'info');
    });
    const data = await compiler.exportData();

    const fd = new FormData();
    fd.append('mind', new Blob([data], { type: 'application/octet-stream' }), 'targets.mind');
    fd.append('order', JSON.stringify(targets.map((t) => t.id)));
    setStatus('Uploading…', 'info');
    await api('/compile', { method: 'POST', body: fd });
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
  const { width, height } = await imageSize(image);
  const fd = new FormData();
  fd.append('image', image);
  if (form.media.files[0]) fd.append('media', form.media.files[0]);
  fd.append('name', form.name.value || image.name.replace(/\.[^.]+$/, ''));
  fd.append('width', width);
  fd.append('height', height);
  fd.append('options', JSON.stringify(optsFrom(form)));
  const btn = $('button[type=submit]', form);
  btn.disabled = true;
  setStatus('Uploading…', 'info');
  try {
    await guard(() => api('/targets', { method: 'POST', body: fd }));
    form.reset();
    form.loop.checked = true;
    await refresh();
    await compileAndPublish();
  } finally {
    btn.disabled = false;
  }
};

refresh();
