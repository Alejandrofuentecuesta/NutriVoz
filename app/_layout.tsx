import React, { useEffect } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, shadow } from '../lib/theme';
import { startAutoSync } from '../lib/githubSync';

/** Botón central de la barra: un micro grande que abre el registro. */
function MicTabButton({ onPress, accessibilityState }: any) {
  const focused = accessibilityState?.selected;
  return (
    <View style={s.micSlot} pointerEvents="box-none">
      <TouchableOpacity
        onPress={onPress}
        activeOpacity={0.85}
        style={[s.micBtn, focused && { backgroundColor: C.primaryDark }]}
        accessibilityLabel="Registrar comida o ejercicio"
      >
        <Ionicons name="mic" size={28} color="#fff" />
      </TouchableOpacity>
    </View>
  );
}

export default function Layout() {
  const insets = useSafeAreaInsets();

  useEffect(() => { startAutoSync(); }, []);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: C.card,
          borderTopWidth: 0,
          height: 62 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, 8),
          paddingTop: 6,
          ...shadow,
          elevation: 12,
        },
        tabBarActiveTintColor: C.primary,
        tabBarInactiveTintColor: C.light,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Hoy',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'today' : 'today-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'Historial',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'bar-chart' : 'bar-chart-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="register"
        options={{
          title: '',
          tabBarButton: props => <MicTabButton {...props} />,
        }}
      />
      <Tabs.Screen
        name="weight"
        options={{
          title: 'Peso',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'scale' : 'scale-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Ajustes',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'settings' : 'settings-outline'} size={size} color={color} />,
        }}
      />
      <Tabs.Screen name="calendar" options={{ href: null }} />
    </Tabs>
  );
}

const s = StyleSheet.create({
  micSlot: { flex: 1, alignItems: 'center' },
  micBtn: {
    width: 62, height: 62, borderRadius: 31, marginTop: -22,
    backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center',
    borderWidth: 4, borderColor: C.card,
    shadowColor: C.primary, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 10,
  },
});
