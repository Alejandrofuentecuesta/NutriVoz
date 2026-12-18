import * as SQLite from 'expo-sqlite';
import { localISO, addDaysISO } from './utils';

let db: SQLite.SQLiteDatabase | null = null;

// ─── Cambios locales (para la sincronización con GitHub) ─────────────────────
type ChangeListener = () => void;
const changeListeners = new Set<ChangeListener>();

/** Suscribirse a cambios locales. Devuelve la función para desuscribirse. */
export function onLocalChange(cb: ChangeListener): () => void {
  changeListeners.add(cb);
  return () => { changeListeners.delete(cb); };
}

export const GOALS_KEY = '__objetivos__';

/** Marca un día (o los objetivos) como pendiente de subir. */
export async function markDirty(...keys: string[]) {
  const d = await getDB();
  for (const k of keys) {
    await d.runAsync(`INSERT OR IGNORE INTO sync_dirty (key) VALUES (?)`, [k]);
  }
  changeListeners.forEach(cb => { try { cb(); } catch {} });
}

/** Vuelve a dejar algo como pendiente sin disparar otra sincronización (tras un error). */
export async function requeueDirty(key: string) {
  const d = await getDB();
  await d.runAsync(`INSERT OR IGNORE INTO sync_dirty (key) VALUES (?)`, [key]);
}

export function newUid(): string {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export async function getDB(): Promise<SQLite.SQLiteDatabase> {
  if (!db) {
    db = await SQLite.openDatabaseAsync('nutrivoz.db');
    await initDB(db);
  }
  return db;
}

async function initDB(db: SQLite.SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS weight_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      weight_kg REAL NOT NULL,
      photo_uri TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS food_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      meal_type TEXT NOT NULL,
      description TEXT NOT NULL,
      calories REAL NOT NULL,
      protein REAL NOT NULL,
      carbs REAL NOT NULL,
      fat REAL NOT NULL,
      raw_transcript TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS exercise_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      description TEXT NOT NULL,
      duration_minutes INTEGER,
      calories_burned REAL,
      exercise_type TEXT,
      raw_transcript TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS daily_goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      calories REAL DEFAULT 2000,
      protein REAL DEFAULT 150,
      carbs REAL DEFAULT 200,
      fat REAL DEFAULT 65
    );

    INSERT OR IGNORE INTO daily_goals (id, calories, protein, carbs, fat)
    VALUES (1, 2000, 150, 200, 65);
  `);
  // Migrate: add photo_uri column if it doesn't exist yet (safe on existing installs)
  try {
    await db.execAsync(`ALTER TABLE weight_entries ADD COLUMN photo_uri TEXT`);
  } catch {
    // Column already exists — ignore
  }
  // Migrate: identificador estable por entrada, necesario para sincronizar
  for (const table of ['food_entries', 'exercise_entries']) {
    try { await db.execAsync(`ALTER TABLE ${table} ADD COLUMN uid TEXT`); } catch { /* ya existe */ }
    await db.execAsync(`UPDATE ${table} SET uid = lower(hex(randomblob(8))) WHERE uid IS NULL`);
    await db.execAsync(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_uid ON ${table}(uid)`);
  }
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS sync_dirty (key TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS sync_state (path TEXT PRIMARY KEY, sha TEXT NOT NULL);
  `);
}

export type FoodEntry = {
  id?: number;
  uid?: string;
  date: string;
  meal_type: string;
  description: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  raw_transcript?: string;
};

export type ExerciseEntry = {
  id?: number;
  uid?: string;
  date: string;
  description: string;
  duration_minutes?: number;
  calories_burned?: number;
  exercise_type?: string;
  raw_transcript?: string;
};

export type DailyGoals = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
};

export async function insertFoodEntry(entry: FoodEntry): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `INSERT INTO food_entries (uid, date, meal_type, description, calories, protein, carbs, fat, raw_transcript)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [entry.uid ?? newUid(), entry.date, entry.meal_type, entry.description, entry.calories, entry.protein, entry.carbs, entry.fat, entry.raw_transcript ?? null]
  );
  await markDirty(entry.date);
}

export async function insertExerciseEntry(entry: ExerciseEntry): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `INSERT INTO exercise_entries (uid, date, description, duration_minutes, calories_burned, exercise_type, raw_transcript)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [entry.uid ?? newUid(), entry.date, entry.description, entry.duration_minutes ?? null, entry.calories_burned ?? null, entry.exercise_type ?? null, entry.raw_transcript ?? null]
  );
  await markDirty(entry.date);
}

export async function getFoodEntriesByDate(date: string): Promise<FoodEntry[]> {
  const db = await getDB();
  return await db.getAllAsync<FoodEntry>(
    `SELECT * FROM food_entries WHERE date = ? ORDER BY created_at ASC`,
    [date]
  );
}

export async function getExerciseEntriesByDate(date: string): Promise<ExerciseEntry[]> {
  const db = await getDB();
  return await db.getAllAsync<ExerciseEntry>(
    `SELECT * FROM exercise_entries WHERE date = ? ORDER BY created_at ASC`,
    [date]
  );
}

async function dateOf(table: 'food_entries' | 'exercise_entries', id: number): Promise<string | null> {
  const db = await getDB();
  const row = await db.getFirstAsync<{ date: string }>(`SELECT date FROM ${table} WHERE id = ?`, [id]);
  return row?.date ?? null;
}

export async function deleteFoodEntry(id: number): Promise<void> {
  const db = await getDB();
  const date = await dateOf('food_entries', id);
  await db.runAsync(`DELETE FROM food_entries WHERE id = ?`, [id]);
  if (date) await markDirty(date);
}

export async function deleteExerciseEntry(id: number): Promise<void> {
  const db = await getDB();
  const date = await dateOf('exercise_entries', id);
  await db.runAsync(`DELETE FROM exercise_entries WHERE id = ?`, [id]);
  if (date) await markDirty(date);
}

export async function updateFoodEntry(entry: FoodEntry): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `UPDATE food_entries SET meal_type=?, description=?, calories=?, protein=?, carbs=?, fat=? WHERE id=?`,
    [entry.meal_type, entry.description, entry.calories, entry.protein, entry.carbs, entry.fat, entry.id!]
  );
  const date = await dateOf('food_entries', entry.id!);
  if (date) await markDirty(date);
}

export async function updateExerciseEntry(entry: ExerciseEntry): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `UPDATE exercise_entries SET description=?, duration_minutes=?, calories_burned=?, exercise_type=? WHERE id=?`,
    [entry.description, entry.duration_minutes ?? null, entry.calories_burned ?? null, entry.exercise_type ?? null, entry.id!]
  );
  const date = await dateOf('exercise_entries', entry.id!);
  if (date) await markDirty(date);
}

export async function getDailyGoals(): Promise<DailyGoals> {
  const db = await getDB();
  const row = await db.getFirstAsync<DailyGoals>(`SELECT calories, protein, carbs, fat FROM daily_goals WHERE id = 1`);
  return row ?? { calories: 2000, protein: 150, carbs: 200, fat: 65 };
}

export async function updateDailyGoals(goals: DailyGoals): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `UPDATE daily_goals SET calories = ?, protein = ?, carbs = ?, fat = ? WHERE id = 1`,
    [goals.calories, goals.protein, goals.carbs, goals.fat]
  );
  await markDirty(GOALS_KEY);
}

export async function getWeeklySummary(): Promise<{ date: string; calories: number; calories_burned: number }[]> {
  const db = await getDB();
  const rows = await db.getAllAsync<{ date: string; calories: number; calories_burned: number }>(`
    SELECT
      d.date,
      COALESCE(f.calories, 0) as calories,
      COALESCE(e.calories_burned, 0) as calories_burned
    FROM (
      SELECT date FROM food_entries WHERE date >= date('now', 'localtime', '-6 days')
      UNION
      SELECT date FROM exercise_entries WHERE date >= date('now', 'localtime', '-6 days')
    ) d
    LEFT JOIN (
      SELECT date, SUM(calories) as calories FROM food_entries GROUP BY date
    ) f ON d.date = f.date
    LEFT JOIN (
      SELECT date, SUM(calories_burned) as calories_burned FROM exercise_entries GROUP BY date
    ) e ON d.date = e.date
    ORDER BY d.date ASC
  `);
  return rows;
}

export type WeightEntry = {
  id?: number;
  date: string;
  weight_kg: number;
  photo_uri?: string | null;
};

export async function insertWeightEntry(entry: WeightEntry): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `INSERT INTO weight_entries (date, weight_kg, photo_uri) VALUES (?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET weight_kg = excluded.weight_kg, photo_uri = COALESCE(excluded.photo_uri, weight_entries.photo_uri)`,
    [entry.date, entry.weight_kg, entry.photo_uri ?? null]
  );
  await markDirty(entry.date);
}

export async function updateWeightPhoto(date: string, photo_uri: string): Promise<void> {
  const db = await getDB();
  await db.runAsync(`UPDATE weight_entries SET photo_uri = ? WHERE date = ?`, [photo_uri, date]);
}

export async function clearWeightPhoto(date: string): Promise<void> {
  const db = await getDB();
  await db.runAsync(`UPDATE weight_entries SET photo_uri = NULL WHERE date = ?`, [date]);
}

export async function getDatesWithData(): Promise<string[]> {
  const db = await getDB();
  const rows = await db.getAllAsync<{ date: string }>(
    `SELECT DISTINCT date FROM food_entries
     UNION SELECT DISTINCT date FROM exercise_entries
     ORDER BY date DESC`
  );
  return rows.map(r => r.date);
}

export async function exportAllData(): Promise<object> {
  const db = await getDB();
  const [foods, exercises, weights, goals] = await Promise.all([
    db.getAllAsync(`SELECT * FROM food_entries ORDER BY date, created_at`),
    db.getAllAsync(`SELECT * FROM exercise_entries ORDER BY date, created_at`),
    db.getAllAsync(`SELECT date, weight_kg FROM weight_entries ORDER BY date`),
    db.getFirstAsync(`SELECT calories, protein, carbs, fat FROM daily_goals WHERE id = 1`),
  ]);
  return {
    exported_at: new Date().toISOString(),
    version: 1,
    daily_goals: goals,
    food_entries: foods,
    exercise_entries: exercises,
    weight_entries: weights,
  };
}

type BackupData = {
  version: number;
  daily_goals?: { calories: number; protein: number; carbs: number; fat: number };
  food_entries?: any[];
  exercise_entries?: any[];
  weight_entries?: any[];
};

export async function importAllData(backup: BackupData): Promise<{ foods: number; exercises: number; weights: number }> {
  const db = await getDB();
  let foods = 0, exercises = 0, weights = 0;

  await db.execAsync('BEGIN TRANSACTION');
  try {
    if (backup.daily_goals) {
      const g = backup.daily_goals;
      await db.runAsync(
        `UPDATE daily_goals SET calories=?, protein=?, carbs=?, fat=? WHERE id=1`,
        [g.calories, g.protein, g.carbs, g.fat]
      );
    }

    for (const f of backup.food_entries ?? []) {
      await db.runAsync(
        `INSERT OR IGNORE INTO food_entries (uid, date, meal_type, description, calories, protein, carbs, fat, raw_transcript, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [f.uid ?? newUid(), f.date, f.meal_type, f.description, f.calories, f.protein, f.carbs, f.fat, f.raw_transcript ?? null, f.created_at ?? null]
      );
      foods++;
    }

    for (const e of backup.exercise_entries ?? []) {
      await db.runAsync(
        `INSERT OR IGNORE INTO exercise_entries (uid, date, description, duration_minutes, calories_burned, exercise_type, raw_transcript, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [e.uid ?? newUid(), e.date, e.description, e.duration_minutes ?? null, e.calories_burned ?? null, e.exercise_type ?? null, e.raw_transcript ?? null, e.created_at ?? null]
      );
      exercises++;
    }

    for (const w of backup.weight_entries ?? []) {
      await db.runAsync(
        `INSERT INTO weight_entries (date, weight_kg) VALUES (?, ?)
         ON CONFLICT(date) DO UPDATE SET weight_kg = excluded.weight_kg`,
        [w.date, w.weight_kg]
      );
      weights++;
    }

    await db.execAsync('COMMIT');
  } catch (e) {
    await db.execAsync('ROLLBACK');
    throw e;
  }

  const dates = new Set<string>([
    ...(backup.food_entries ?? []).map(f => f.date),
    ...(backup.exercise_entries ?? []).map(e => e.date),
    ...(backup.weight_entries ?? []).map(w => w.date),
  ]);
  await markDirty(...dates, ...(backup.daily_goals ? [GOALS_KEY] : []));

  return { foods, exercises, weights };
}

export async function getWeightEntries(days: number = 30): Promise<WeightEntry[]> {
  const db = await getDB();
  return await db.getAllAsync<WeightEntry>(
    `SELECT * FROM weight_entries WHERE date >= date('now', 'localtime', '-' || ? || ' days') ORDER BY date ASC`,
    [days]
  );
}

export async function getTodayWeight(date: string): Promise<WeightEntry | null> {
  const db = await getDB();
  return await db.getFirstAsync<WeightEntry>(
    `SELECT * FROM weight_entries WHERE date = ?`,
    [date]
  ) ?? null;
}

export async function getStreak(): Promise<number> {
  const db = await getDB();
  const rows = await db.getAllAsync<{ date: string }>(
    `SELECT DISTINCT date FROM food_entries ORDER BY date DESC`
  );
  if (rows.length === 0) return 0;
  const today = localISO();
  const yesterday = addDaysISO(today, -1);
  // Allow streak starting from today or yesterday (if today not yet logged)
  const startFrom = rows[0].date === today ? today : yesterday;
  let streak = 0;
  let check = startFrom;
  for (const row of rows) {
    if (row.date === check) {
      streak++;
      check = addDaysISO(check, -1);
    } else break;
  }
  return streak;
}

// ─── Funciones para la sincronización ───────────────────────────────────────

export type DayData = {
  date: string;
  food_entries: Omit<FoodEntry, 'id' | 'date'>[];
  exercise_entries: Omit<ExerciseEntry, 'id' | 'date'>[];
  weight_kg: number | null;
};

/** Datos de un día en el formato del repo (sin ids locales ni fotos). */
export async function getDayData(date: string): Promise<DayData> {
  const db = await getDB();
  const [foods, exercises, weight] = await Promise.all([
    db.getAllAsync<any>(
      `SELECT uid, meal_type, description, calories, protein, carbs, fat, raw_transcript, created_at
       FROM food_entries WHERE date = ? ORDER BY created_at ASC`, [date]),
    db.getAllAsync<any>(
      `SELECT uid, description, duration_minutes, calories_burned, exercise_type, raw_transcript, created_at
       FROM exercise_entries WHERE date = ? ORDER BY created_at ASC`, [date]),
    db.getFirstAsync<{ weight_kg: number }>(`SELECT weight_kg FROM weight_entries WHERE date = ?`, [date]),
  ]);
  return { date, food_entries: foods, exercise_entries: exercises, weight_kg: weight?.weight_kg ?? null };
}

/** Sustituye un día local por los datos remotos. No lo marca como pendiente. */
export async function replaceDayData(day: DayData): Promise<void> {
  const db = await getDB();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`DELETE FROM food_entries WHERE date = ?`, [day.date]);
    await db.runAsync(`DELETE FROM exercise_entries WHERE date = ?`, [day.date]);
    for (const f of day.food_entries ?? []) {
      await db.runAsync(
        `INSERT OR REPLACE INTO food_entries (uid, date, meal_type, description, calories, protein, carbs, fat, raw_transcript, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
        [f.uid ?? newUid(), day.date, f.meal_type ?? 'snack', f.description ?? '', Number(f.calories) || 0,
         Number(f.protein) || 0, Number(f.carbs) || 0, Number(f.fat) || 0, f.raw_transcript ?? null, (f as any).created_at ?? null]
      );
    }
    for (const e of day.exercise_entries ?? []) {
      await db.runAsync(
        `INSERT OR REPLACE INTO exercise_entries (uid, date, description, duration_minutes, calories_burned, exercise_type, raw_transcript, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
        [e.uid ?? newUid(), day.date, e.description ?? '', e.duration_minutes ?? null, e.calories_burned ?? null,
         e.exercise_type ?? 'otro', e.raw_transcript ?? null, (e as any).created_at ?? null]
      );
    }
    if (day.weight_kg != null) {
      await db.runAsync(
        `INSERT INTO weight_entries (date, weight_kg) VALUES (?, ?)
         ON CONFLICT(date) DO UPDATE SET weight_kg = excluded.weight_kg`,
        [day.date, day.weight_kg]
      );
    } else {
      await db.runAsync(`DELETE FROM weight_entries WHERE date = ?`, [day.date]);
    }
  });
}

/** Guarda los objetivos que vienen del repo, sin marcarlos como pendientes. */
export async function setGoalsFromRemote(goals: DailyGoals): Promise<void> {
  const db = await getDB();
  await db.runAsync(
    `UPDATE daily_goals SET calories = ?, protein = ?, carbs = ?, fat = ? WHERE id = 1`,
    [goals.calories, goals.protein, goals.carbs, goals.fat]
  );
}

export async function getAllLocalDates(): Promise<string[]> {
  const db = await getDB();
  const rows = await db.getAllAsync<{ date: string }>(
    `SELECT date FROM food_entries UNION SELECT date FROM exercise_entries UNION SELECT date FROM weight_entries`
  );
  return rows.map(r => r.date);
}

export async function getDirtyKeys(): Promise<string[]> {
  const db = await getDB();
  return (await db.getAllAsync<{ key: string }>(`SELECT key FROM sync_dirty`)).map(r => r.key);
}

export async function clearDirty(key: string): Promise<void> {
  const db = await getDB();
  await db.runAsync(`DELETE FROM sync_dirty WHERE key = ?`, [key]);
}

export async function markAllDirty(): Promise<void> {
  const dates = await getAllLocalDates();
  await markDirty(...dates, GOALS_KEY);
}

export async function getSyncShas(): Promise<Record<string, string>> {
  const db = await getDB();
  const rows = await db.getAllAsync<{ path: string; sha: string }>(`SELECT path, sha FROM sync_state`);
  return Object.fromEntries(rows.map(r => [r.path, r.sha]));
}

export async function setSyncSha(path: string, sha: string): Promise<void> {
  const db = await getDB();
  await db.runAsync(`INSERT OR REPLACE INTO sync_state (path, sha) VALUES (?, ?)`, [path, sha]);
}

export async function resetSyncState(): Promise<void> {
  const db = await getDB();
  await db.runAsync(`DELETE FROM sync_state`);
}
