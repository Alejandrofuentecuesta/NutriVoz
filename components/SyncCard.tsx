import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, card, timeAgo } from '../lib/theme';
import {
  getSyncConfig, saveSyncConfig, disconnectSync, testConnection, syncNow,
  onSyncStatus, SyncStatus, normalizeRepo,
} from '../lib/githubSync';

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

/** Tarjeta de Ajustes para conectar la app a un repo privado de GitHub. */
export function SyncCard() {
  const [connectedRepo, setConnectedRepo] = useState<string | null>(null);
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    getSyncConfig().then(cfg => setConnectedRepo(cfg?.repo ?? null));
    return onSyncStatus(setSt);
  }, []);

  const connect = async () => {
    const cfg = { repo: normalizeRepo(repo), token: token.trim() };
    if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.repo) || !cfg.token) {
      Alert.alert('Faltan datos', 'Escribe el repo como usuario/nombre y pega tu token.');
      return;
    }
    setBusy(true);
    const res = await testConnection(cfg);
    setBusy(false);
    if (!res.ok) { Alert.alert('No se pudo conectar', res.error); return; }

    const go = async () => {
      setBusy(true);
      await saveSyncConfig(cfg);
      setConnectedRepo(cfg.repo);
      setToken('');
      await syncNow();
      setBusy(false);
    };
    if (!res.isPrivate) {
      Alert.alert(
        'El repo es público',
        'Cualquiera podría ver tus comidas y tu peso. Te recomiendo hacerlo privado en GitHub antes de seguir.',
        [{ text: 'Cancelar', style: 'cancel' }, { text: 'Conectar igualmente', style: 'destructive', onPress: go }],
      );
    } else go();
  };

  const disconnect = () =>
    Alert.alert('Desconectar GitHub', 'La app dejará de sincronizar. Tus datos siguen en el móvil y en el repo.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Desconectar', style: 'destructive', onPress: async () => { await disconnectSync(); setConnectedRepo(null); } },
    ]);

  return (
    <View style={card}>
      <View style={s.head}>
        <View style={s.headIcon}><Ionicons name="logo-github" size={18} color="#fff" /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Sincronizar con GitHub</Text>
          <Text style={s.sub}>Copia en la nube y acceso desde Claude</Text>
        </View>
      </View>

      {connectedRepo ? (
        <>
          <View style={s.statusBox}>
            <StatusLine st={st} />
            <Text style={s.repoTxt}>{connectedRepo}</Text>
            {st?.state === 'error' && <Text style={s.errTxt}>{st.error}</Text>}
          </View>
          <View style={s.btnRow}>
            <TouchableOpacity style={[s.btn, { flex: 1 }]} onPress={() => syncNow()} disabled={st?.state === 'syncing'}>
              {st?.state === 'syncing'
                ? <ActivityIndicator size="small" color="#fff" />
                : <><Ionicons name="sync" size={16} color="#fff" /><Text style={s.btnTxt}>Sincronizar ahora</Text></>}
            </TouchableOpacity>
            <TouchableOpacity style={s.btnGhost} onPress={disconnect}>
              <Text style={s.btnGhostTxt}>Desconectar</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <>
          <Text style={s.label}>Repositorio privado</Text>
          <TextInput
            style={s.input} value={repo} onChangeText={setRepo}
            placeholder="usuario/NutriVoz-datos" placeholderTextColor={C.light}
            autoCapitalize="none" autoCorrect={false}
          />
          <Text style={s.label}>Token de GitHub</Text>
          <View style={s.inputRow}>
            <TextInput
              style={[s.input, { flex: 1, marginBottom: 0 }]} value={token} onChangeText={setToken}
              placeholder="github_pat_..." placeholderTextColor={C.light}
              secureTextEntry={!showToken} autoCapitalize="none" autoCorrect={false}
            />
            <TouchableOpacity style={s.eye} onPress={() => setShowToken(v => !v)}>
              <Ionicons name={showToken ? 'eye-off-outline' : 'eye-outline'} size={18} color={C.muted} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={[s.btn, { marginTop: 14 }, busy && { opacity: 0.6 }]} onPress={connect} disabled={busy}>
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.btnTxt}>Conectar</Text>}
          </TouchableOpacity>

          <TouchableOpacity style={s.helpToggle} onPress={() => setShowHelp(v => !v)}>
            <Ionicons name={showHelp ? 'chevron-up' : 'help-circle-outline'} size={16} color={C.primary} />
            <Text style={s.helpToggleTxt}>¿Cómo lo preparo?</Text>
          </TouchableOpacity>
          {showHelp && (
            <View style={s.help}>
              <Text style={s.helpTxt}>1. En GitHub, crea un repo nuevo y márcalo como <Text style={s.b}>privado</Text> (por ejemplo, NutriVoz-datos).</Text>
              <Text style={s.helpTxt}>2. Crea un token <Text style={s.b}>fine-grained</Text>: en "Repository access" elige solo ese repo, y en permisos pon <Text style={s.b}>Contents: Read and write</Text>.</Text>
              <Text style={s.helpTxt}>3. Pega aquí el nombre del repo y el token, y pulsa Conectar. Lo que ya tengas en el móvil se sube solo.</Text>
              <TouchableOpacity onPress={() => Linking.openURL(TOKEN_URL)}>
                <Text style={s.link}>Abrir la página para crear el token</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}
    </View>
  );
}

function StatusLine({ st }: { st: SyncStatus | null }) {
  if (!st) return null;
  const map = {
    off:     { icon: 'cloud-outline', color: C.muted, txt: 'Desconectado' },
    syncing: { icon: 'sync', color: C.primary, txt: 'Sincronizando…' },
    error:   { icon: 'alert-circle', color: C.red, txt: 'Error al sincronizar' },
    idle:    st.pending > 0
      ? { icon: 'cloud-upload-outline', color: C.orange, txt: 'Cambios pendientes de subir' }
      : { icon: 'checkmark-circle', color: C.green, txt: `Sincronizado ${timeAgo(st.lastSync)}` },
  } as const;
  const x = map[st.state];
  return (
    <View style={s.statusLine}>
      <Ionicons name={x.icon as any} size={16} color={x.color} />
      <Text style={[s.statusTxt, { color: x.color }]}>{x.txt}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  head:        { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  headIcon:    { width: 36, height: 36, borderRadius: 12, backgroundColor: '#24292F', alignItems: 'center', justifyContent: 'center' },
  title:       { fontSize: 16, fontWeight: '800', color: C.text },
  sub:         { fontSize: 12, color: C.muted, marginTop: 1 },
  label:       { fontSize: 12, fontWeight: '700', color: C.muted, marginBottom: 6 },
  input:       { backgroundColor: C.bg, borderRadius: 12, padding: 12, fontSize: 14, color: C.text, marginBottom: 12 },
  inputRow:    { flexDirection: 'row', alignItems: 'center', gap: 6 },
  eye:         { padding: 10 },
  btn:         { backgroundColor: C.primary, borderRadius: 12, padding: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnTxt:      { color: '#fff', fontWeight: '700', fontSize: 14 },
  btnRow:      { flexDirection: 'row', gap: 10, marginTop: 12 },
  btnGhost:    { borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1.5, borderColor: C.border },
  btnGhostTxt: { color: C.muted, fontWeight: '700', fontSize: 14 },
  statusBox:   { backgroundColor: C.bg, borderRadius: 12, padding: 12, gap: 4 },
  statusLine:  { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusTxt:   { fontSize: 14, fontWeight: '700' },
  repoTxt:     { fontSize: 13, color: C.muted, marginLeft: 22 },
  errTxt:      { fontSize: 12, color: C.red, marginLeft: 22, lineHeight: 17 },
  helpToggle:  { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14 },
  helpToggleTxt: { color: C.primary, fontWeight: '600', fontSize: 13 },
  help:        { backgroundColor: C.primarySoft, borderRadius: 12, padding: 12, marginTop: 8, gap: 8 },
  helpTxt:     { fontSize: 13, color: C.text, lineHeight: 19 },
  b:           { fontWeight: '800' },
  link:        { fontSize: 13, color: C.primary, fontWeight: '700' },
});
