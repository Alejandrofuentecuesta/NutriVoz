/** Fecha local en formato YYYY-MM-DD (toISOString usa UTC y en España cambia de día a medianoche menos 1-2 h). */
export function localISO(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function todayISO(): string {
  return localISO();
}

/** Suma días a una fecha YYYY-MM-DD. */
export function addDaysISO(date: string, days: number): string {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return localISO(d);
}

export function formatDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

export function mealTypeLabel(type: string): string {
  const map: Record<string, string> = {
    desayuno: '🌅 Desayuno',
    almuerzo: '🥐 Almuerzo',
    comida: '🍽️ Comida',
    merienda: '🫖 Merienda',
    cena: '🌙 Cena',
    snack: '🍎 Snack',
  };
  return map[type] ?? type;
}

export function exerciseTypeLabel(type: string): string {
  const map: Record<string, string> = {
    cardio: '🏃 Cardio',
    fuerza: '💪 Fuerza',
    flexibilidad: '🧘 Flexibilidad',
    deporte: '⚽ Deporte',
    otro: '🏋️ Ejercicio',
  };
  return map[type] ?? type;
}

export function macroColor(macro: 'protein' | 'carbs' | 'fat'): string {
  return { protein: '#4ade80', carbs: '#60a5fa', fat: '#f97316' }[macro];
}
