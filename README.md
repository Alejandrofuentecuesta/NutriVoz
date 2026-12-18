# NutriVoz 🎤🥗

App de tracking de comida y ejercicio por voz. Todo local, sin servidores, con sincronización opcional a tu propio repo privado de GitHub.

## Stack
- **Expo / React Native** — app nativa para Android e iOS
- **Whisper API (OpenAI)** — transcripción de voz
- **GPT-4o (OpenAI)** — extracción de macros y calorías
- **SQLite local** — todos los datos en tu móvil

## Instalación

### 1. Requisitos
- Node.js 18+
- npm o yarn
- Expo Go instalado en tu móvil (para desarrollo) o EAS CLI (para APK)

### 2. Instalar dependencias
```bash
npm install
```

### 3. Añadir tu API key de OpenAI
Edita `lib/openai.ts` y sustituye `sk-XXXXXXXX` con tu key real.

O mejor: en la app, ve a **Ajustes** y escribe tu API key ahí (se guarda localmente).

> ⚠️ La key de platform.openai.com es diferente a tu suscripción de ChatGPT.
> Crea una en https://platform.openai.com/api-keys y añade 5€ de crédito.

### 4. Ejecutar en desarrollo
```bash
npx expo start
```
Escanea el QR con Expo Go en tu móvil.

### 5. Generar APK para Android (sin cuenta de desarrollador)
```bash
npx expo install --fix
npx eas build -p android --profile preview
```
Necesitas cuenta gratuita en expo.dev.

## Uso

- **Hoy**: resumen de calorías y macros del día
- **Registrar**: mantén pulsado el botón de micro y habla. Ejemplos:
  - "Me he comido un bocadillo de jamón con tomate"
  - "He corrido 40 minutos esta mañana"
  - "Cena: ensalada, merluza al horno y fruta"
- **Historial**: gráfica de calorías de los últimos 7 días
- **Ajustes**: API key y objetivos diarios de macros

## Sincronización con GitHub (y con Claude)

NutriVoz puede guardar una copia de tus datos en **tu propio repo privado de GitHub**.
Sirve como backup en la nube (si reinstalas la app, se recupera todo al conectar) y
permite que Claude lea tus registros y añada entradas desde el chat.

1. Crea un repo **privado** vacío, por ejemplo `NutriVoz-datos`.
2. Crea un token *fine-grained* en https://github.com/settings/personal-access-tokens/new
   - *Repository access*: solo ese repo
   - *Permissions → Contents*: **Read and write**
3. En la app: **Ajustes → Sincronizar con GitHub**, escribe `usuario/NutriVoz-datos`, pega el token y pulsa *Conectar*.

La app sincroniza al abrirse, al volver a ella y unos segundos después de cada cambio
(o tirando hacia abajo en *Hoy*). En el repo verás:

```
LEEME.md               formato de los archivos
objetivos.json         objetivos diarios
dias/2026-12-18.json   comidas, ejercicio y peso de ese día
```

Las fotos de progreso no se suben. Si la app y el repo cambian el mismo día a la vez,
las entradas se fusionan por su `uid`.

Para usarlo desde Claude, pídele en el chat que mire tu repo `NutriVoz-datos`:
*"¿cómo voy de proteína esta semana?"* o *"apúntame una tortilla de 2 huevos en la cena de hoy"*.

## Coste estimado API
- Whisper: ~$0.006/minuto de audio
- GPT-4o: ~$0.002 por entrada
- **Total: <0.01€ por registro** — prácticamente gratis para uso personal
