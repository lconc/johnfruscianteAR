// All Supabase access lives here (database + file storage + admin login).
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY, BUCKET } from '/config.js';

export const configured = !SUPABASE_URL.includes('YOUR-PROJECT-REF');
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const DEFAULT_OPTIONS = { loop: true, restartOnFound: false, fit: 'cover' };

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

export function fileUrl(path) {
  if (!path) return null;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

function toTarget(row) {
  return {
    id: row.id,
    name: row.name,
    imagePath: row.image_path,
    imageUrl: fileUrl(row.image_path),
    width: row.width,
    height: row.height,
    imageUpdatedAt: row.image_updated_at,
    media: row.media_path
      ? { type: row.media_type, path: row.media_path, url: fileUrl(row.media_path), originalName: row.media_name }
      : null,
    options: { ...DEFAULT_OPTIONS, ...(row.options || {}) },
  };
}

function toState(row) {
  return {
    mindPath: row?.mind_path || null,
    mindUrl: fileUrl(row?.mind_path),
    order: row?.target_order || [],
    compiledAt: row?.compiled_at || null,
  };
}

// ---------- public (phone viewer) ----------
export async function getScene() {
  const [state, rows] = await Promise.all([
    supabase.from('bookar_app_state').select('*').eq('id', 1).maybeSingle().then(check),
    supabase.from('bookar_targets').select('*').then(check),
  ]);
  const st = toState(state);
  const byId = new Map(rows.map((r) => [r.id, toTarget(r)]));
  const targets = st.order
    .map((id, index) => ({ index, t: byId.get(id) }))
    .filter((x) => x.t)
    .map(({ index, t }) => ({ ...t, index }));
  return { ready: !!st.mindUrl && targets.length > 0, mindUrl: st.mindUrl, targets };
}

// ---------- admin login ----------
export async function getUser() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user || null;
}
export async function signIn(email, password) {
  check(await supabase.auth.signInWithPassword({ email, password }));
}
export async function signOut() {
  await supabase.auth.signOut();
}

// ---------- admin data ----------
function extOf(file) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(file.name || '');
  return m ? '.' + m[1].toLowerCase() : '';
}

async function uploadFile(folder, file, contentType) {
  const path = `${folder}/${crypto.randomUUID()}${extOf(file)}`;
  check(
    await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: contentType || file.type || 'application/octet-stream',
      cacheControl: '31536000', // paths are unique, so files never change
      upsert: false,
    }),
  );
  return path;
}

async function removeFiles(paths) {
  const list = paths.filter(Boolean);
  if (list.length) await supabase.storage.from(BUCKET).remove(list); // best effort
}

export async function listTargets() {
  const [state, rows] = await Promise.all([
    supabase.from('bookar_app_state').select('*').eq('id', 1).maybeSingle().then(check),
    supabase.from('bookar_targets').select('*').order('created_at').then(check),
  ]);
  return { targets: rows.map(toTarget), state: toState(state) };
}

export async function createTarget({ name, image, width, height, media, options }) {
  const imagePath = await uploadFile('images', image);
  let mediaFields = {};
  if (media) {
    mediaFields = {
      media_path: await uploadFile('media', media),
      media_type: media.type.startsWith('video/') ? 'video' : 'audio',
      media_name: media.name,
    };
  }
  const row = check(
    await supabase
      .from('bookar_targets')
      .insert({ name, image_path: imagePath, width, height, options, ...mediaFields })
      .select()
      .single(),
  );
  return toTarget(row);
}

// fields: { name?, options?, image?, width?, height?, media?, removeMedia? }
export async function updateTarget(target, fields) {
  const patch = {};
  const oldFiles = [];
  if (fields.name !== undefined) patch.name = fields.name;
  if (fields.options !== undefined) patch.options = fields.options;
  if (fields.image) {
    patch.image_path = await uploadFile('images', fields.image);
    patch.width = fields.width;
    patch.height = fields.height;
    patch.image_updated_at = new Date().toISOString();
    oldFiles.push(target.imagePath);
  }
  if (fields.media) {
    patch.media_path = await uploadFile('media', fields.media);
    patch.media_type = fields.media.type.startsWith('video/') ? 'video' : 'audio';
    patch.media_name = fields.media.name;
    oldFiles.push(target.media?.path);
  } else if (fields.removeMedia) {
    Object.assign(patch, { media_path: null, media_type: null, media_name: null });
    oldFiles.push(target.media?.path);
  }
  check(await supabase.from('bookar_targets').update(patch).eq('id', target.id));
  await removeFiles(oldFiles);
}

export async function deleteTarget(target) {
  check(await supabase.from('bookar_targets').delete().eq('id', target.id));
  await removeFiles([target.imagePath, target.media?.path]);
}

export async function publishMind(data, order, previousMindPath) {
  const file = new File([data], 'targets.mind', { type: 'application/octet-stream' });
  const path = await uploadFile('mind', file);
  check(
    await supabase
      .from('bookar_app_state')
      .update({ mind_path: path, target_order: order, compiled_at: new Date().toISOString() })
      .eq('id', 1),
  );
  await removeFiles([previousMindPath]);
}
