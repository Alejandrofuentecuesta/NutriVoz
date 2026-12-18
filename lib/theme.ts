import { Platform } from 'react-native';

/** Paleta y estilos comunes de NutriVoz. */
export const C = {
  bg: '#F4F5FA',
  card: '#FFFFFF',
  primary: '#3B5BDB',
  primarySoft: '#EEF2FF',
  primaryDark: '#2F49B5',
  text: '#14142B',
  muted: '#6B7280',
  light: '#A0A6B5',
  border: '#ECEDF3',
  green: '#12B76A',
  greenSoft: '#E7F8EF',
  orange: '#F97316',
  orangeSoft: '#FFF1E6',
  red: '#EF4444',
  redSoft: '#FEF2F2',
  // Macros: mismos colores en toda la app
  protein: '#8B5CF6',
  carbs: '#3B82F6',
  fat: '#F59E0B',
};

export const R = { sm: 10, md: 14, lg: 20, xl: 28 };

export const shadow = Platform.select({
  ios: { shadowColor: '#1A1F36', shadowOpacity: 0.06, shadowRadius: 14, shadowOffset: { width: 0, height: 4 } },
  default: { elevation: 2 },
})!;

export const card = {
  backgroundColor: C.card,
  borderRadius: R.lg,
  padding: 18,
  marginBottom: 14,
  ...shadow,
};

export const MEAL_ORDER = ['desayuno', 'almuerzo', 'comida', 'merienda', 'cena', 'snack'];

export const MEAL_CFG: Record<string, { label: string; icon: string; color: string; bg: string }> = {
  desayuno: { label: 'Desayuno', icon: 'sunny', color: '#F59E0B', bg: '#FEF3C7' },
  almuerzo: { label: 'Almuerzo', icon: 'cafe', color: '#8B5CF6', bg: '#EDE9FE' },
  comida:   { label: 'Comida',   icon: 'restaurant', color: '#10B981', bg: '#D1FAE5' },
  merienda: { label: 'Merienda', icon: 'leaf', color: '#3B82F6', bg: '#DBEAFE' },
  cena:     { label: 'Cena',     icon: 'moon', color: '#6366F1', bg: '#E0E7FF' },
  snack:    { label: 'Snack',    icon: 'nutrition', color: '#EC4899', bg: '#FCE7F3' },
};

export const EX_CFG: Record<string, { icon: string; color: string; bg: string }> = {
  cardio:       { icon: 'walk', color: '#10B981', bg: '#D1FAE5' },
  fuerza:       { icon: 'barbell', color: '#8B5CF6', bg: '#EDE9FE' },
  flexibilidad: { icon: 'body', color: '#F59E0B', bg: '#FEF3C7' },
  deporte:      { icon: 'football', color: '#3B82F6', bg: '#DBEAFE' },
  otro:         { icon: 'fitness', color: '#EC4899', bg: '#FCE7F3' },
};

const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "viernes, 18 de diciembre" sin depender de Intl. */
export function longDate(d: Date = new Date()): string {
  return `${DAYS[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`;
}

/** "hace 2 min", "hace 3 h"… para la última sincronización. */
export function timeAgo(iso: string | null): string {
  if (!iso) return 'nunca';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'ahora mismo';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
}
