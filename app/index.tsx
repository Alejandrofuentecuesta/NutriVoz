import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle } from 'react-native-svg';
import {
  getFoodEntriesByDate, getExerciseEntriesByDate, getDailyGoals,
  deleteFoodEntry, deleteExerciseEntry, getStreak, getTodayWeight,
  FoodEntry, ExerciseEntry, DailyGoals,
} from '../lib/database';
import { todayISO } from '../lib/utils';
import { EditEntryModal } from '../components/EditEntryModal';
import { getSuggestion } from '../lib/openai';
import { C, card, MEAL_CFG, MEAL_ORDER, EX_CFG, longDate } from '../lib/theme';
import { onRemoteData, onSyncStatus, syncNow, SyncStatus } from '../lib/githubSync';

// ─── Anillo de calorías ─────────────────────────────────────────────────────

const RING = 150;
const STROKE = 14;
const RAD = (RING - STROKE) / 2;
const CIRC = 2 * Math.PI * RAD;

function CalorieRing({ eaten, goal }: { eaten: number; goal: number }) {
  const over = eaten > goal;
  const pct = Math.min(eaten / Math.max(goal, 1), 1);
  const left = Math.round(goal - eaten);
  return (
    <View style={{ width: RING, height: RING, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={RING} height={RING} style={StyleSheet.absoluteFill}>
        <Circle cx={RING / 2} cy={RING / 2} r={RAD} stroke={C.border} strokeWidth={STROKE} fill="none" />
        <Circle
          cx={RING / 2} cy={RING / 2} r={RAD}
          stroke={over ? C.orange : C.primary} strokeWidth={STROKE} fill="none"
          strokeDasharray={`${pct * CIRC} ${CIRC}`} strokeLinecap="round"
          rotation="-90" origin={`${RING / 2}, ${RING / 2}`}
        />
      </Svg>
      <Text style={[s.ringNum, over && { color: C.orange }]}>{Math.abs(left).toLocaleString('es')}</Text>
      <Text style={s.ringLbl}>{over ? 'kcal de más' : 'kcal restantes'}</Text>
    </View>
  );
}

function MacroBar({ label, val, goal, color }: { label: string; val: number; goal: number; color: string }) {
  const pct = Math.min(val / Math.max(goal, 1), 1);
  return (
    <View style={s.macroRow}>
      <View style={s.rowBetween}>
        <Text style={s.macroLbl}>{label}</Text>
        <Text style={s.macroVal}>
          <Text style={{ color: C.text, fontWeight: '700' }}>{Math.round(val)}</Text> / {goal} g
        </Text>
      </View>
      <View style={s.barTrack}>
        <View style={[s.barFill, { width: `${pct * 100}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

function SyncBadge({ st }: { st: SyncStatus }) {
  if (st.state === 'off') return null;
  const cfg = {
    syncing: { icon: 'sync', color: C.primary, txt: 'Sincronizando' },
    error:   { icon: 'cloud-offline-outline', color: C.red, txt: 'Error' },
    idle:    st.pending > 0
      ? { icon: 'cloud-upload-outline', color: C.orange, txt: 'Pendiente' }
      : { icon: 'cloud-done-outline', color: C.green, txt: 'GitHub' },
  }[st.state];
  return (
    <TouchableOpacity style={s.pill} onPress={() => (st.state === 'error' ? router.push('/settings') : syncNow())}>
      <Ionicons name={cfg.icon as any} size={14} color={cfg.color} />
      <Text style={[s.pillTxt, { color: cfg.color }]}>{cfg.txt}</Text>
    </TouchableOpacity>
  );
}

type EditTarget = { kind: 'food'; entry: FoodEntry } | { kind: 'exercise'; entry: ExerciseEntry };

export default function HomeScreen() {
  const [foods, setFoods] = useState<FoodEntry[]>([]);
  const [exercises, setExercises] = useState<ExerciseEntry[]>([]);
  const [goals, setGoals] = useState<DailyGoals>({ calories: 2000, protein: 150, carbs: 200, fat: 65 });
  const [streak, setStreak] = useState(0);
  const [weight, setWeight] = useState<number | null>(null);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [sync, setSync] = useState<SyncStatus>({ state: 'off', lastSync: null, error: null, pending: 0 });
  const [refreshing, setRefreshing] = useState(false);
  const today = todayISO();

  const load = useCallback(async () => {
    const [f, e, g, str, tw] = await Promise.all([
      getFoodEntriesByDate(today), getExerciseEntriesByDate(today),
      getDailyGoals(), getStreak(), getTodayWeight(today),
    ]);
    setFoods(f); setExercises(e); setGoals(g); setStreak(str);
    setWeight(tw?.weight_kg ?? null);
  }, [today]);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => onRemoteData(load), [load]);
  useEffect(() => onSyncStatus(setSync), []);

  const refresh = async () => {
    setRefreshing(true);
    try { await syncNow(); await load(); } finally { setRefreshing(false); }
  };

  const sum = (k: 'calories' | 'protein' | 'carbs' | 'fat') => foods.reduce((acc, f) => acc + f[k], 0);
  const eaten = sum('calories');
  const burned = exercises.reduce((acc, e) => acc + (e.calories_burned ?? 0), 0);
  const budget = goals.calories + burned;

  const fetchSuggestion = async () => {
    setLoadingSuggestion(true);
    try {
      setSuggestion(await getSuggestion({
        consumed: { calories: eaten, protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat') },
        goals, burned,
      }));
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'No se pudo obtener sugerencia.');
    } finally { setLoadingSuggestion(false); }
  };

  const del = (type: 'food' | 'exercise', id: number, name: string) =>
    Alert.alert('Eliminar', `¿Eliminar "${name}"?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Eliminar', style: 'destructive', onPress: async () => {
        type === 'food' ? await deleteFoodEntry(id) : await deleteExerciseEntry(id);
        load();
      } },
    ]);

  const meals = MEAL_ORDER
    .map(type => ({ type, items: foods.filter(f => f.meal_type === type) }))
    .concat([{ type: 'otros', items: foods.filter(f => !MEAL_ORDER.includes(f.meal_type)) }])
    .filter(g => g.items.length > 0);

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <ScrollView
        style={s.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.primary} />}
      >
        {/* Cabecera */}
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.date}>{longDate()}</Text>
            <Text style={s.title}>Hoy</Text>
          </View>
          <View style={s.headerRight}>
            <SyncBadge st={sync} />
            {streak > 0 && (
              <View style={s.pill}>
                <Text style={{ fontSize: 13 }}>🔥</Text>
                <Text style={[s.pillTxt, { color: C.text }]}>{streak}</Text>
              </View>
            )}
          </View>
        </View>

        {/* Calorías */}
        <View style={[card, s.hero]}>
          <CalorieRing eaten={eaten} goal={budget} />
          <View style={s.heroStats}>
            {[
              { icon: 'flag-outline', color: C.muted, lbl: 'Objetivo', val: goals.calories },
              { icon: 'restaurant-outline', color: C.primary, lbl: 'Comido', val: eaten },
              { icon: 'flame-outline', color: C.orange, lbl: 'Ejercicio', val: burned },
            ].map(x => (
              <View key={x.lbl} style={s.statRow}>
                <Ionicons name={x.icon as any} size={18} color={x.color} />
                <View>
                  <Text style={s.statLbl}>{x.lbl}</Text>
                  <Text style={s.statVal}>{Math.round(x.val).toLocaleString('es')} <Text style={s.statUnit}>kcal</Text></Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Macros */}
        <View style={card}>
          <Text style={s.cardTitle}>Macros</Text>
          <MacroBar label="Proteínas" val={sum('protein')} goal={goals.protein} color={C.protein} />
          <MacroBar label="Carbohidratos" val={sum('carbs')} goal={goals.carbs} color={C.carbs} />
          <MacroBar label="Grasas" val={sum('fat')} goal={goals.fat} color={C.fat} />
        </View>

        {/* Accesos rápidos */}
        <View style={s.quickRow}>
          <TouchableOpacity style={[card, s.quick]} onPress={() => router.push('/weight')} activeOpacity={0.8}>
            <View style={[s.quickIcon, { backgroundColor: C.primarySoft }]}>
              <Ionicons name="scale-outline" size={18} color={C.primary} />
            </View>
            <Text style={s.quickLbl}>Peso de hoy</Text>
            <Text style={s.quickVal}>{weight !== null ? `${weight} kg` : 'Añadir'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[card, s.quick]} onPress={fetchSuggestion} disabled={loadingSuggestion} activeOpacity={0.8}>
            <View style={[s.quickIcon, { backgroundColor: '#F3EEFF' }]}>
              {loadingSuggestion
                ? <ActivityIndicator size="small" color={C.protein} />
                : <Ionicons name="sparkles-outline" size={18} color={C.protein} />}
            </View>
            <Text style={s.quickLbl}>¿Qué como?</Text>
            <Text style={s.quickVal}>Sugerencia IA</Text>
          </TouchableOpacity>
        </View>

        {suggestion && (
          <View style={[card, s.suggestion]}>
            <Ionicons name="sparkles" size={16} color={C.protein} />
            <Text style={s.suggestionTxt}>{suggestion}</Text>
            <TouchableOpacity onPress={() => setSuggestion(null)} hitSlop={10}>
              <Ionicons name="close" size={16} color={C.light} />
            </TouchableOpacity>
          </View>
        )}

        {/* Comidas */}
        <View style={card}>
          <View style={s.rowBetween}>
            <Text style={s.cardTitle}>Comidas</Text>
            {foods.length > 0 && <Text style={s.hint}>Toca para editar · mantén para borrar</Text>}
          </View>
          {foods.length === 0 && (
            <TouchableOpacity style={s.empty} onPress={() => router.push('/register')}>
              <Ionicons name="mic-outline" size={20} color={C.primary} />
              <Text style={s.emptyTxt}>Aún no has registrado nada. Pulsa el micro y cuéntame qué has comido.</Text>
            </TouchableOpacity>
          )}
          {meals.map(group => {
            const cfg = MEAL_CFG[group.type] ?? MEAL_CFG.snack;
            const kcal = group.items.reduce((a, f) => a + f.calories, 0);
            return (
              <View key={group.type} style={s.mealGroup}>
                <View style={s.mealHead}>
                  <View style={[s.entryIcon, { backgroundColor: cfg.bg }]}>
                    <Ionicons name={cfg.icon as any} size={15} color={cfg.color} />
                  </View>
                  <Text style={s.mealName}>{group.type === 'otros' ? 'Otros' : cfg.label}</Text>
                  <Text style={s.mealKcal}>{Math.round(kcal)} kcal</Text>
                </View>
                {group.items.map(f => (
                  <TouchableOpacity
                    key={f.id}
                    style={s.entryRow}
                    onPress={() => setEditTarget({ kind: 'food', entry: f })}
                    onLongPress={() => del('food', f.id!, f.description)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.entryName} numberOfLines={2}>{f.description}</Text>
                      <Text style={s.entryMacros}>
                        P {Math.round(f.protein)} · C {Math.round(f.carbs)} · G {Math.round(f.fat)}
                      </Text>
                    </View>
                    <Text style={s.entryKcal}>{Math.round(f.calories)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            );
          })}
        </View>

        {/* Ejercicio */}
        <View style={card}>
          <View style={s.rowBetween}>
            <Text style={s.cardTitle}>Ejercicio</Text>
            {burned > 0 && <Text style={[s.mealKcal, { color: C.orange }]}>−{Math.round(burned)} kcal</Text>}
          </View>
          {exercises.length === 0 && <Text style={s.emptyLine}>Sin ejercicio registrado hoy.</Text>}
          {exercises.map(e => {
            const cfg = EX_CFG[e.exercise_type ?? 'otro'] ?? EX_CFG.otro;
            return (
              <TouchableOpacity
                key={e.id}
                style={[s.entryRow, { paddingLeft: 0 }]}
                onPress={() => setEditTarget({ kind: 'exercise', entry: e })}
                onLongPress={() => del('exercise', e.id!, e.description)}
              >
                <View style={[s.entryIcon, { backgroundColor: cfg.bg }]}>
                  <Ionicons name={cfg.icon as any} size={15} color={cfg.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.entryName}>{e.description}</Text>
                  {!!e.duration_minutes && <Text style={s.entryMacros}>{e.duration_minutes} min</Text>}
                </View>
                <Text style={[s.entryKcal, { color: C.orange }]}>−{Math.round(e.calories_burned ?? 0)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      <EditEntryModal
        visible={editTarget !== null}
        target={editTarget}
        onSaved={() => { setEditTarget(null); load(); }}
        onDiscard={() => setEditTarget(null)}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe:        { flex: 1, backgroundColor: C.bg },
  scroll:      { flex: 1, paddingHorizontal: 16 },
  header:      { flexDirection: 'row', alignItems: 'flex-end', paddingTop: 12, paddingBottom: 16 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 6 },
  date:        { fontSize: 13, color: C.muted, fontWeight: '600', textTransform: 'capitalize' },
  title:       { fontSize: 34, fontWeight: '800', color: C.text, letterSpacing: -0.5 },
  pill:        { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: C.card, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  pillTxt:     { fontSize: 12, fontWeight: '700' },

  hero:        { flexDirection: 'row', alignItems: 'center', gap: 18 },
  ringNum:     { fontSize: 30, fontWeight: '800', color: C.text, letterSpacing: -0.5 },
  ringLbl:     { fontSize: 12, color: C.muted, marginTop: -2 },
  heroStats:   { flex: 1, gap: 14 },
  statRow:     { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statLbl:     { fontSize: 12, color: C.muted },
  statVal:     { fontSize: 17, fontWeight: '800', color: C.text },
  statUnit:    { fontSize: 12, fontWeight: '500', color: C.muted },

  cardTitle:   { fontSize: 17, fontWeight: '800', color: C.text, marginBottom: 10 },
  rowBetween:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  hint:        { fontSize: 11, color: C.light, marginBottom: 10 },

  macroRow:    { marginBottom: 12 },
  macroLbl:    { fontSize: 14, fontWeight: '600', color: C.text },
  macroVal:    { fontSize: 13, color: C.muted },
  barTrack:    { height: 8, borderRadius: 4, backgroundColor: C.border, marginTop: 6, overflow: 'hidden' },
  barFill:     { height: 8, borderRadius: 4 },

  quickRow:    { flexDirection: 'row', gap: 12 },
  quick:       { flex: 1, padding: 16 },
  quickIcon:   { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  quickLbl:    { fontSize: 12, color: C.muted },
  quickVal:    { fontSize: 16, fontWeight: '800', color: C.text, marginTop: 2 },
  suggestion:  { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#F8F5FF' },
  suggestionTxt: { flex: 1, fontSize: 14, color: C.text, lineHeight: 20 },

  empty:       { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: C.primarySoft, borderRadius: 14, padding: 14 },
  emptyTxt:    { flex: 1, fontSize: 13, color: C.primaryDark, lineHeight: 18 },
  emptyLine:   { fontSize: 13, color: C.light, paddingVertical: 4 },

  mealGroup:   { marginBottom: 6 },
  mealHead:    { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  mealName:    { flex: 1, fontSize: 15, fontWeight: '700', color: C.text },
  mealKcal:    { fontSize: 13, fontWeight: '700', color: C.muted },
  entryRow:    { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingLeft: 42, borderBottomWidth: 1, borderBottomColor: C.border },
  entryIcon:   { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  entryName:   { fontSize: 14, color: C.text, lineHeight: 19 },
  entryMacros: { fontSize: 12, color: C.light, marginTop: 2 },
  entryKcal:   { fontSize: 15, fontWeight: '800', color: C.primary },
});
