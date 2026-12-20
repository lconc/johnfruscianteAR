// Phone viewer: tracks book pages with MindAR and plays the media linked to each page.
// - audio: plays while the page is in view
// - video: drawn on a plane that covers the tracked page
import * as THREE from 'three';
import { MindARThree } from 'mind-ar/mindar-image-three.prod.js';
import { getScene, configured } from '/lib/data.js';

const $ = (s) => document.querySelector(s);
const startBtn = $('#startBtn');
const startMsg = $('#startMsg');
const hint = $('#hint');
const muteBtn = $('#muteBtn');

let scene = null;
let muted = false;
const players = []; // { target, el, anchor, mesh? }

async function loadScene() {
  if (!configured) {
    startMsg.textContent = 'Supabase is not set up yet: fill in public/config.js.';
    startBtn.textContent = 'Not ready';
    return;
  }
  scene = await getScene();
  if (!scene.ready || scene.targets.length === 0) {
    startMsg.textContent = 'Nothing to show yet. Add pages in the admin first.';
    startBtn.textContent = 'Not ready';
    return;
  }
  startBtn.disabled = false;
  startBtn.textContent = 'Start';
}

function createMediaElement(target) {
  const m = target.media;
  const el = document.createElement(m.type);
  el.src = m.url;
  el.loop = !!target.options?.loop;
  el.preload = m.type === 'video' ? 'metadata' : 'auto';
  el.crossOrigin = 'anonymous';
  if (m.type === 'video') {
    el.playsInline = true;
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
  }
  return el;
}

// Mobile browsers only allow sound after a tap. Calling play() on every element
// inside the tap handler "unlocks" them so they can play later when a page is found.
function unlockMedia() {
  for (const p of players) {
    const el = p.el;
    el.muted = true;
    const pr = el.play();
    if (pr) pr.then(() => { el.pause(); el.currentTime = 0; el.muted = muted; }).catch(() => { el.muted = muted; });
  }
}

// Size the video so it covers / fits / stretches over the page plane.
function applyVideoFit(p) {
  const { el, mesh, texture, target } = p;
  const vw = el.videoWidth, vh = el.videoHeight;
  if (!vw || !vh) return;
  const pageAspect = target.width / target.height;
  const videoAspect = vw / vh;
  const fit = target.options?.fit || 'cover';
  texture.repeat.set(1, 1);
  texture.offset.set(0, 0);
  mesh.scale.set(1, 1, 1);
  if (fit === 'cover') {
    // crop the video so it fills the page exactly
    if (videoAspect > pageAspect) {
      const r = pageAspect / videoAspect;
      texture.repeat.x = r;
      texture.offset.x = (1 - r) / 2;
    } else {
      const r = videoAspect / pageAspect;
      texture.repeat.y = r;
      texture.offset.y = (1 - r) / 2;
    }
  } else if (fit === 'contain') {
    // shrink the plane so the whole video is visible inside the page
    if (videoAspect > pageAspect) mesh.scale.y = pageAspect / videoAspect;
    else mesh.scale.x = videoAspect / pageAspect;
  }
}

function onFound(p) {
  // only one page plays at a time
  for (const other of players) if (other !== p && !other.el.paused) other.el.pause();
  if (p.target.options?.restartOnFound) p.el.currentTime = 0;
  p.el.muted = muted;
  p.el.play().catch((e) => console.warn('play failed', e));
  hint.textContent = p.target.name;
  hint.classList.add('active');
}

function onLost(p) {
  p.el.pause();
  if (!players.some((o) => o.anchor.visible)) {
    hint.textContent = 'Point the camera at a page';
    hint.classList.remove('active');
  }
}

async function start() {
  startBtn.disabled = true;
  startBtn.textContent = 'Starting…';

  const mindar = new MindARThree({
    container: $('#ar'),
    imageTargetSrc: scene.mindUrl,
    maxTrack: 1,
    uiScanning: 'no',
    uiLoading: 'yes',
    // a bit of smoothing to reduce jitter
    filterMinCF: 0.0001,
    filterBeta: 0.001,
  });
  const { renderer, scene: threeScene, camera } = mindar;

  for (const target of scene.targets) {
    if (!target.media) continue;
    const anchor = mindar.addAnchor(target.index);
    const el = createMediaElement(target);
    const p = { target, el, anchor };

    if (target.media.type === 'video') {
      const texture = new THREE.VideoTexture(el);
      texture.colorSpace = THREE.SRGBColorSpace;
      const aspect = target.height / target.width;
      // MindAR anchors are 1 unit wide = full width of the page image.
      const geometry = new THREE.PlaneGeometry(1, aspect);
      const material = new THREE.MeshBasicMaterial({ map: texture });
      const mesh = new THREE.Mesh(geometry, material);
      anchor.group.add(mesh);
      Object.assign(p, { texture, mesh });
      el.addEventListener('loadedmetadata', () => applyVideoFit(p));
    }

    anchor.onTargetFound = () => onFound(p);
    anchor.onTargetLost = () => onLost(p);
    players.push(p);
  }

  // Must happen synchronously inside the tap.
  unlockMedia();

  try {
    await mindar.start();
  } catch (e) {
    console.error(e);
    startBtn.disabled = false;
    startBtn.textContent = 'Try again';
    startMsg.textContent = 'Could not open the camera. Check that this site is allowed to use the camera.';
    return;
  }
  $('#start').hidden = true;
  $('#hud').hidden = false;
  renderer.setAnimationLoop(() => renderer.render(threeScene, camera));

  // Pause everything when the app goes to the background.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const p of players) p.el.pause();
  });
}

muteBtn.onclick = () => {
  muted = !muted;
  muteBtn.textContent = muted ? '🔇' : '🔊';
  for (const p of players) p.el.muted = muted;
};

startBtn.onclick = start;
loadScene().catch((e) => {
  console.error(e);
  startMsg.textContent = 'Could not load the pages. Check your connection and try again.';
});
