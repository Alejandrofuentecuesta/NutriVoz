import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, TouchableOpacity,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { VoiceButton } from '../components/VoiceButton';
import { ConfirmModal } from '../components/ConfirmModal';
import { useVoiceRecorder } from '../lib/useVoiceRecorder';
import { processVoiceEntry, processTextEntry, ParsedEntry } from '../lib/openai';
import { insertFoodEntry, insertExerciseEntry } from '../lib/database';
import { todayISO } from '../lib/utils';

import { C, card } from '../lib/theme';

const EXAMPLES = [
  { icon: 'sunny-outline',      text: 'He desayunado dos tostadas con tomate y aceite, y un café con leche' },
  { icon: 'restaurant-outline', text: 'Hoy comí arroz con pollo y ensalada, y de cena salmón al horno con verduras' },
  { icon: 'nutrition-outline',  text: 'Tortilla de 3 huevos con 100 g de patata, cebolla y un chorrito de aceite' },
  { icon: 'walk-outline',       text: 'He corrido 30 minutos y luego hice 20 minutos de pesas' },
];

export default function RegisterScreen() {
  const { state, error, startRecording, stopRecording, reset } = useVoiceRecorder();
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [pendingEntries, setPendingEntries] = useState<ParsedEntry[]>([]);

  const handleStop = async () => {
    const uri = await stopRecording();
    if (!uri) return;
    try {
      const { transcript: t, entries } = await processVoiceEntry(uri);
      setTranscript(t);
      setPendingEntries(entries);
      setModalVisible(true);
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'No se pudo procesar el audio.');
    } finally { reset(); }
  };

  const handleText = async () => {
    if (!text.trim()) return;
    setLoading(true);
    try {
      const entries = await processTextEntry(text.trim());
      setTranscript(text.trim());
      setPendingEntries(entries);
      setModalVisible(true);
      setText('');
    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Error al procesar.');
    } finally { setLoading(false); }
  };

  const handleConfirmAll = async (entries: ParsedEntry[]) => {
    const today = todayISO();
    try {
      await Promise.all(entries.map(entry => {
        if (entry.type === 'food') return insertFoodEntry({ ...entry.data, date: today, raw_transcript: transcript });
        if (entry.type === 'exercise') return insertExerciseEntry({ ...entry.data, date: today, raw_transcript: transcript });
        return Promise.resolve();
      }));
      setModalVisible(false);
      setPendingEntries([]);
      const count = entries.length;
      Alert.alert('✅ Guardado', count === 1 ? 'Entrada registrada correctamente.' : `${count} entradas registradas correctamente.`);
    } catch {
      Alert.alert('Error', 'No se pudo guardar.');
    }
  };

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView style={s.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          <Text style={s.title}>Registrar</Text>
          <Text style={s.subtitle}>Cuéntalo todo de golpe: comidas, recetas o ejercicio.</Text>

          {/* Voice card */}
          <View style={[card, s.voiceCard]}>
            <View style={s.micArea}>
              <Text style={s.micHint}>
                {state === 'idle' && 'Mantén pulsado para hablar'}
                {state === 'recording' && 'Grabando… suelta para terminar'}
                {state === 'processing' && 'Procesando tu voz...'}
              </Text>
              <VoiceButton state={state} onPressIn={startRecording} onPressOut={handleStop} />
              {state === 'processing' && (
                <View style={s.processingRow}>
                  <ActivityIndicator color={C.primary} size="small" />
                  <Text style={s.processingTxt}>Transcribiendo con Whisper...</Text>
                </View>
              )}
            </View>

            {error && (
              <View style={s.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color="#EF4444" />
                <Text style={s.errorTxt}>{error}</Text>
              </View>
            )}
          </View>

          {/* Text input card */}
          <View style={card}>
            <Text style={s.cardTitle}>O escríbelo</Text>
            <TextInput
              style={s.input}
              value={text}
              onChangeText={setText}
              placeholder="Ej: desayuné porridge con plátano, comí lentejas con chorizo y cené ensalada con atún..."
              placeholderTextColor="#D1D5DB"
              multiline
              maxLength={600}
            />
            <TouchableOpacity
              style={[s.btn, (!text.trim() || loading) && s.btnOff]}
              onPress={handleText}
              disabled={!text.trim() || loading}
            >
              {loading
                ? <ActivityIndicator color="#fff" size="small" />
                : <>
                    <Ionicons name="sparkles-outline" size={16} color="#fff" />
                    <Text style={s.btnTxt}>Analizar con IA</Text>
                  </>
              }
            </TouchableOpacity>
          </View>

          {/* Examples */}
          <Text style={s.sectionLbl}>Ejemplos · toca uno para usarlo</Text>
          {EXAMPLES.map((ex, i) => (
            <TouchableOpacity key={i} style={s.exRow} onPress={() => setText(ex.text)} activeOpacity={0.7}>
              <View style={s.exIcon}>
                <Ionicons name={ex.icon as any} size={16} color={C.primary} />
              </View>
              <Text style={s.exTxt}>{ex.text}</Text>
              <Ionicons name="arrow-up-outline" size={14} color={C.light} />
            </TouchableOpacity>
          ))}

          <View style={{ height: 32 }} />
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmModal
        visible={modalVisible}
        transcript={transcript}
        entries={pendingEntries}
        onConfirmAll={handleConfirmAll}
        onDiscard={() => { setModalVisible(false); setPendingEntries([]); }}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe:          { flex: 1, backgroundColor: C.bg },
  scroll:        { flex: 1, paddingHorizontal: 16 },
  title:         { fontSize: 34, fontWeight: '800', color: C.text, paddingTop: 12, letterSpacing: -0.5 },
  subtitle:      { fontSize: 14, color: C.muted, marginBottom: 18, marginTop: 2, lineHeight: 19 },
  voiceCard:     { paddingVertical: 28 },
  cardTitle:     { fontSize: 17, fontWeight: '800', color: C.text, marginBottom: 10 },
  micArea:       { alignItems: 'center', gap: 16 },
  micHint:       { fontSize: 15, color: C.muted, textAlign: 'center', fontWeight: '600' },
  processingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  processingTxt: { fontSize: 13, color: C.muted },
  errorBox:      { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.redSoft, borderRadius: 10, padding: 10, marginTop: 16 },
  errorTxt:      { color: C.red, fontSize: 13, flex: 1 },
  sectionLbl:    { fontSize: 12, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 8, marginLeft: 4 },
  exRow:         { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 14, padding: 12, marginBottom: 8 },
  exIcon:        { width: 32, height: 32, borderRadius: 10, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
  exTxt:         { fontSize: 13, color: C.text, flex: 1, lineHeight: 18 },
  input:         { backgroundColor: C.bg, borderRadius: 14, padding: 14, color: C.text, fontSize: 15, minHeight: 96, textAlignVertical: 'top', marginBottom: 12, lineHeight: 21 },
  btn:           { backgroundColor: C.primary, borderRadius: 14, padding: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnOff:        { opacity: 0.4 },
  btnTxt:        { color: '#fff', fontWeight: '700', fontSize: 15 },
});
