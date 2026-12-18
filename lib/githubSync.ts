/**
 * Sincronización de NutriVoz con un repositorio privado de GitHub.
 *
 * Estructura del repo de datos:
 *   LEEME.md                 → explica el formato (para personas y para Claude)
 *   objetivos.json           → objetivos diarios
 *   dias/YYYY-MM-DD.json     → comidas, ejercicio y peso de cada día
 *
 * Algoritmo:
 *   1. Descarga los días cuyo sha remoto cambió desde la última sincronización.
 *      - Si el día no tiene cambios locales pendientes → se sustituye por el remoto.
 *      - Si los tiene → se fusionan por `uid` (gana la versión local) y se sube.
 *   2. Sube los días marcados como pendientes (sync_dirty).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, AppStateStatus } from 'react-native';
import {
  DayData, DailyGoals, GOALS_KEY,
  getDayData, replaceDayData, getDailyGoals, setGoalsFromRemote,
  getDirtyKeys, clearDirty, requeueDirty, markAllDirty,
  getSyncShas, setSyncSha, resetSyncState, onLocalChange,
} from './database';

const K_TOKEN = 'github_token';
const K_REPO = 'github_repo';
const K_LAST = 'github_last_sync';

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.json$/;
const GOALS_PATH = 'objetivos.json';
const README_PATH = 'LEEME.md';

export type SyncConfig = { token: string; repo: string };

export type SyncStatus = {
  state: 'off' | 'idle' | 'syncing' | 'error';
  lastSync: string | null;
  error: string | null;
  pending: number;
};

// ─── Estado y suscriptores ──────────────────────────────────────────────────

let status: SyncStatus = { state: 'off', lastSync: null, error: null, pending: 0 };
const statusListeners = new Set<(s: SyncStatus) => void>();
const remoteListeners = new Set<() => void>();

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  statusListeners.forEach(cb => cb(status));
}

export function getSyncStatus(): SyncStatus { return status; }

export function onSyncStatus(cb: (s: SyncStatus) => void): () => void {
  statusListeners.add(cb);
  cb(status);
  return () => { statusListeners.delete(cb); };
}

/** Se llama cuando la sincronización trae datos nuevos del repo. */
export function onRemoteData(cb: () => void): () => void {
  remoteListeners.add(cb);
  return () => { remoteListeners.delete(cb); };
}

// ─── Configuración ──────────────────────────────────────────────────────────

export async function getSyncConfig(): Promise<SyncConfig | null> {
  const [token, repo] = await Promise.all([AsyncStorage.getItem(K_TOKEN), AsyncStorage.getItem(K_REPO)]);
  if (!token || !repo) return null;
  return { token, repo };
}

/** Normaliza "https://github.com/usuario/repo", "usuario/repo.git", etc. → "usuario/repo". */
export function normalizeRepo(input: string): string {
  return input.trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
}

export async function saveSyncConfig(cfg: SyncConfig): Promise<void> {
  await AsyncStorage.multiSet([[K_TOKEN, cfg.token.trim()], [K_REPO, normalizeRepo(cfg.repo)]]);
  // Repo nuevo o reconectado: se compara todo desde cero y se sube lo local.
  await resetSyncState();
  await markAllDirty();
  setStatus({ state: 'idle', error: null });
}

export async function disconnectSync(): Promise<void> {
  await AsyncStorage.multiRemove([K_TOKEN, K_REPO, K_LAST]);
  await resetSyncState();
  setStatus({ state: 'off', lastSync: null, error: null, pending: 0 });
}

// ─── API de GitHub ──────────────────────────────────────────────────────────

class GitHubError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function gh(cfg: SyncConfig, path: string, init: RequestInit = {}, raw = false): Promise<Response> {
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Cache-Control': 'no-cache',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok && res.status !== 404 && res.status !== 409 && res.status !== 422) {
    let msg = `GitHub respondió ${res.status}`;
    if (res.status === 401) msg = 'Token de GitHub inválido o caducado.';
    if (res.status === 403) msg = 'El token no tiene permiso sobre ese repo (o se superó el límite de la API).';
    throw new GitHubError(res.status, msg);
  }
  return res;
}

type DirItem = { name: string; path: string; sha: string; type: string };

async function listDir(cfg: SyncConfig, dir: string): Promise<DirItem[]> {
  const res = await gh(cfg, `/contents/${dir}`);
  if (res.status === 404) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

async function readText(cfg: SyncConfig, path: string): Promise<string | null> {
  const res = await gh(cfg, `/contents/${path}`, {}, true);
  if (res.status === 404) return null;
  return await res.text();
}

/** Crea o actualiza un archivo. Devuelve el nuevo sha, o null si hubo conflicto de versión. */
async function writeText(cfg: SyncConfig, path: string, text: string, sha: string | undefined, message: string): Promise<string | null> {
  const res = await gh(cfg, `/contents/${path}`, {
    method: 'PUT',
    body: JSON.stringify({ message, content: utf8ToBase64(text), ...(sha ? { sha } : {}) }),
  });
  if (res.status === 409 || res.status === 422) return null;
  if (res.status === 404) throw new GitHubError(404, 'No se encuentra el repo. Revisa el nombre (usuario/repo).');
  const data = await res.json();
  return data?.content?.sha ?? null;
}

async function deleteFile(cfg: SyncConfig, path: string, sha: string, message: string): Promise<boolean> {
  const res = await gh(cfg, `/contents/${path}`, { method: 'DELETE', body: JSON.stringify({ message, sha }) });
  return res.ok || res.status === 404;
}

/** Comprueba token y repo antes de guardarlos. */
export async function testConnection(cfg: SyncConfig): Promise<{ ok: boolean; isPrivate?: boolean; error?: string }> {
  try {
    const res = await gh({ ...cfg, repo: normalizeRepo(cfg.repo) }, '');
    if (res.status === 404) return { ok: false, error: 'No encuentro ese repo con este token. Revisa el nombre y que el token tenga acceso a él.' };
    const data = await res.json();
    if (data?.permissions && !data.permissions.push) {
      return { ok: false, error: 'El token puede leer el repo pero no escribir. Dale permiso "Contents: Read and write".' };
    }
    return { ok: true, isPrivate: !!data?.private };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'No se pudo conectar con GitHub.' };
  }
}

// ─── Utilidades ─────────────────────────────────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function utf8ToBase64(str: string): string {
  const bytes: number[] = [];
  for (const ch of str) {
    let c = ch.codePointAt(0)!;
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
      + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=')
      + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}

function parseDay(date: string, text: string): DayData {
  const j = JSON.parse(text);
  return {
    date,
    food_entries: Array.isArray(j.food_entries) ? j.food_entries : [],
    exercise_entries: Array.isArray(j.exercise_entries) ? j.exercise_entries : [],
    weight_kg: typeof j.weight_kg === 'number' ? j.weight_kg : null,
  };
}

/** Une dos versiones de un día por uid. Si una entrada está en ambas, gana la local. */
function mergeDays(local: DayData, remote: DayData): DayData {
  const byUid = <T extends { uid?: string }>(remoteList: T[], localList: T[]) => {
    const map = new Map<string, T>();
    remoteList.forEach(e => e.uid && map.set(e.uid, e));
    localList.forEach(e => e.uid && map.set(e.uid, e));
    return [...map.values()];
  };
  return {
    date: local.date,
    food_entries: byUid(remote.food_entries, local.food_entries),
    exercise_entries: byUid(remote.exercise_entries, local.exercise_entries),
    weight_kg: local.weight_kg ?? remote.weight_kg,
  };
}

function isEmptyDay(d: DayData) {
  return d.food_entries.length === 0 && d.exercise_entries.length === 0 && d.weight_kg == null;
}

function dayJson(d: DayData): string {
  const clean = <T extends object>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
  return JSON.stringify({
    date: d.date,
    food_entries: d.food_entries.map(clean),
    exercise_entries: d.exercise_entries.map(clean),
    weight_kg: d.weight_kg,
  }, null, 2) + '\n';
}

// ─── Sincronización ─────────────────────────────────────────────────────────

let running: Promise<void> | null = null;

export function syncNow(): Promise<void> {
  if (!running) running = doSync().finally(() => { running = null; });
  return running;
}

async function doSync(): Promise<void> {
  const cfg = await getSyncConfig();
  if (!cfg) { setStatus({ state: 'off' }); return; }
  setStatus({ state: 'syncing', error: null });

  try {
    const [root, dias, shas, dirtyList] = await Promise.all([
      listDir(cfg, ''), listDir(cfg, 'dias'), getSyncShas(), getDirtyKeys(),
    ]);
    const dirty = new Set(dirtyList);
    const remoteSha = new Map<string, string>();
    [...root, ...dias].forEach(f => remoteSha.set(f.path, f.sha));
    let changedLocally = false;

    // 1. Bajar cambios del repo
    for (const f of dias) {
      if (f.type !== 'file' || !DAY_FILE.test(f.name) || shas[f.path] === f.sha) continue;
      const date = f.name.slice(0, 10);
      const text = await readText(cfg, f.path);
      if (text == null) continue;
      let remote: DayData;
      try { remote = parseDay(date, text); } catch { continue; } // JSON roto: se ignora
      await replaceDayData(dirty.has(date) ? mergeDays(await getDayData(date), remote) : remote);
      await setSyncSha(f.path, f.sha);
      changedLocally = true;
    }

    // Días borrados en el repo (por ejemplo, por Claude)
    for (const path of Object.keys(shas)) {
      if (!path.startsWith('dias/') || remoteSha.has(path)) continue;
      const date = path.slice(5, 15);
      if (!dirty.has(date)) {
        await replaceDayData({ date, food_entries: [], exercise_entries: [], weight_kg: null });
        changedLocally = true;
      }
    }

    const goalsSha = remoteSha.get(GOALS_PATH);
    if (goalsSha && shas[GOALS_PATH] !== goalsSha && !dirty.has(GOALS_KEY)) {
      const text = await readText(cfg, GOALS_PATH);
      try {
        const g = JSON.parse(text ?? '');
        if (g && typeof g.calories === 'number') {
          await setGoalsFromRemote({ calories: g.calories, protein: g.protein, carbs: g.carbs, fat: g.fat });
          changedLocally = true;
        }
      } catch { /* JSON roto: se ignora */ }
      await setSyncSha(GOALS_PATH, goalsSha);
    }

    if (changedLocally) remoteListeners.forEach(cb => cb());

    // 2. Subir cambios locales
    for (const key of dirty) {
      await clearDirty(key); // si se edita durante la subida, vuelve a marcarse
      try {
        await pushKey(cfg, key, remoteSha);
      } catch (e) {
        await requeueDirty(key);
        for (const rest of dirty) await requeueDirty(rest);
        throw e;
      }
    }

    if (!remoteSha.has(README_PATH)) {
      await writeText(cfg, README_PATH, DATA_README, undefined, 'NutriVoz: añadir LEEME');
    }

    const now = new Date().toISOString();
    await AsyncStorage.setItem(K_LAST, now);
    setStatus({ state: 'idle', lastSync: now, error: null, pending: (await getDirtyKeys()).length });
  } catch (e: any) {
    setStatus({ state: 'error', error: e?.message ?? 'Error de sincronización', pending: (await getDirtyKeys()).length });
  }
}

async function pushKey(cfg: SyncConfig, key: string, remoteSha: Map<string, string>) {
  if (key === GOALS_KEY) {
    const g: DailyGoals = await getDailyGoals();
    const text = JSON.stringify(g, null, 2) + '\n';
    let sha = await writeText(cfg, GOALS_PATH, text, remoteSha.get(GOALS_PATH), 'NutriVoz: objetivos');
    if (sha == null) { // conflicto: reintentar con el sha actual
      const fresh = (await listDir(cfg, '')).find(f => f.path === GOALS_PATH)?.sha;
      sha = await writeText(cfg, GOALS_PATH, text, fresh, 'NutriVoz: objetivos');
    }
    if (sha) { await setSyncSha(GOALS_PATH, sha); remoteSha.set(GOALS_PATH, sha); }
    return;
  }

  const path = `dias/${key}.json`;
  let day = await getDayData(key);
  const sha = remoteSha.get(path);

  if (isEmptyDay(day)) {
    if (sha) await deleteFile(cfg, path, sha, `NutriVoz: vaciar ${key}`);
    remoteSha.delete(path);
    return;
  }

  let newSha = await writeText(cfg, path, dayJson(day), sha, `NutriVoz: ${key}`);
  if (newSha == null) {
    // Alguien (p. ej. Claude) cambió el archivo mientras tanto: fusionar y reintentar
    const fresh = (await listDir(cfg, 'dias')).find(f => f.path === path)?.sha;
    const text = await readText(cfg, path);
    if (text) {
      day = mergeDays(day, parseDay(key, text));
      await replaceDayData(day);
      remoteListeners.forEach(cb => cb());
    }
    newSha = await writeText(cfg, path, dayJson(day), fresh, `NutriVoz: ${key}`);
  }
  if (newSha) { await setSyncSha(path, newSha); remoteSha.set(path, newSha); }
  else throw new Error(`No se pudo subir ${key} (conflicto de versiones).`);
}

// ─── Sincronización automática ──────────────────────────────────────────────

let started = false;

/** Arranca la sincronización al abrir la app, al volver a ella y tras cada cambio. */
export function startAutoSync() {
  if (started) return;
  started = true;

  AsyncStorage.getItem(K_LAST).then((last: string | null) => {
    getSyncConfig().then(cfg => setStatus({ state: cfg ? 'idle' : 'off', lastSync: last }));
    syncNow();
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  onLocalChange(() => {
    setStatus({ pending: status.pending + 1 });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { syncNow(); }, 3000);
  });

  let last: AppStateStatus = AppState.currentState;
  AppState.addEventListener('change', next => {
    if (last.match(/inactive|background/) && next === 'active') syncNow();
    last = next;
  });
}

// ─── LEEME del repo de datos ────────────────────────────────────────────────

const DATA_README = `# Datos de NutriVoz

Este repo lo mantiene la app NutriVoz. Se sincroniza al abrir la app y unos segundos
después de cada cambio. **Debe ser privado.**

## Archivos

- \`objetivos.json\` — objetivos diarios: \`{ "calories", "protein", "carbs", "fat" }\` (kcal y gramos).
- \`dias/YYYY-MM-DD.json\` — un archivo por día (fecha local):

\`\`\`json
{
  "date": "2026-12-18",
  "food_entries": [
    {
      "uid": "m4x9k2-ab12cd34",
      "meal_type": "comida",
      "description": "Lentejas con chorizo",
      "calories": 520, "protein": 28, "carbs": 60, "fat": 18,
      "created_at": "2026-12-18 13:45:00"
    }
  ],
  "exercise_entries": [
    {
      "uid": "m4x9k3-ef56gh78",
      "description": "Correr",
      "duration_minutes": 30,
      "calories_burned": 300,
      "exercise_type": "cardio"
    }
  ],
  "weight_kg": 78.4
}
\`\`\`

## Valores permitidos

- \`meal_type\`: desayuno, almuerzo, comida, merienda, cena, snack
- \`exercise_type\`: cardio, fuerza, flexibilidad, deporte, otro
- \`weight_kg\`: número o \`null\`

## Para Claude u otros asistentes

- Para **añadir** una entrada, añádela al array del día (crea el archivo si no existe) con un
  \`uid\` nuevo y único, por ejemplo \`claude-<fecha>-<aleatorio>\`. No cambies los \`uid\` existentes.
- Para **editar**, modifica los campos manteniendo el \`uid\`.
- Para **borrar**, quita la entrada del array. Si el día queda vacío, puedes borrar el archivo.
- Las calorías y macros son estimaciones; usa valores realistas.
- La app aplica los cambios la próxima vez que sincronice.
`;
