# 🖼 Visuals Optimizer — img-optimizer

Entorno de optimización de imágenes y videos basado en **Gulp 4 + Sharp + ffmpeg**.
Procesa archivos desde `../raw` y genera resultados optimizados en `../src`, manteniendo la misma estructura de carpetas.

El perfil por defecto está ajustado para un **buen equilibrio entre calidad y peso** (sin agrandar archivos ni cambiar dimensiones de imagen).

---

## ✅ Qué hace este proyecto

### Imágenes (JPG / JPEG / PNG / WebP / GIF)
- Optimiza imágenes **sin cambiar sus dimensiones**.
- Detecta el formato real por **magic bytes** (no confía solo en la extensión).
- Aplica compresión según el tipo de archivo (configurable en `CONFIG`).
- Si la versión optimizada **no pesa menos**, conserva el original.
- Si una imagen tiene metadatos/estructura problemática, reintenta en modo permisivo; si aun así falla, hace *copy-through* del original.
- **GIF**: se copia tal cual (*copy-through*) porque Sharp no reencoda GIF animado.

### Videos
- **MP4 → MP4**: recomprime video con `ffmpeg` (H.264 + AAC) para reducir peso.
- **MOV → MP4**: convierte archivos `.mov` a `.mp4` optimizado en `../src`.
- **MP4 → WebP animado**: convierte MP4 a WebP animado (sin audio).
- Si el MP4/MOV comprimido queda más pesado que el original, se conserva/copia el original.

### Utilidades
- Replica automáticamente la estructura de subcarpetas de `../raw` en `../src`.
- Muestra resumen final con conteos, errores, ahorro de peso y tiempo total.
- Modo `watch` para procesar cambios en caliente.

---

## 📁 Estructura esperada

Este `gulpfile.js` está pensado para ejecutarse dentro de una carpeta de trabajo (por ejemplo `files/` o `codigos/`) y usar rutas relativas:

```text
visuals/
├── raw/                  # Origen (alta calidad)
│   ├── imagenes/
│   └── videos/
├── src/                  # Destino optimizado (se crea/actualiza automáticamente)
│   ├── imagenes/
│   └── videos/
└── files/                # Carpeta donde está este proyecto (gulpfile, package.json)
    ├── gulpfile.js
    ├── package.json
    └── README.md
```

> Las rutas se configuran en `CONFIG.rawBase` y `CONFIG.destino` (por defecto `../raw` y `../src`).

---

## ⚙️ Requisitos

- **Node.js** + **npm** (para ejecutar Gulp y dependencias JS)
- **ffmpeg** instalado en el sistema (obligatorio para tareas de video)
- Linux/macOS/WSL recomendado (probado en entorno Linux)

### Instalar ffmpeg (Debian/Ubuntu/Linux Mint)

```bash
sudo apt update
sudo apt install ffmpeg
```

Verificar instalación:

```bash
ffmpeg -version
```

---

## 📦 Instalación

Desde la carpeta donde está `package.json`:

```bash
npm install
```

---

## 🚀 Comandos disponibles

Ejecuta los comandos desde esta carpeta:

| Comando | Qué hace |
|---|---|
| `npx gulp` | Tarea por defecto: crea estructura + optimiza imágenes + comprime MP4 + convierte MOV a MP4 (en paralelo) + resumen |
| `npx gulp optimizar` | Solo imágenes (JPG/JPEG/PNG/WebP/GIF) |
| `npx gulp videos` | Solo videos MP4 → MP4 (compresión) |
| `npx gulp mov` | Solo videos MOV → MP4 (conversión + compresión) |
| `npx gulp convertir` | Solo videos MP4 → WebP animado |
| `npx gulp todo` | Imágenes + MP4→MP4 + MOV→MP4 + MP4→WebP (en paralelo) |
| `npx gulp estructura` | Solo replica carpetas de `../raw` en `../src` |
| `npx gulp watch` | Ejecuta procesamiento inicial (imágenes + MP4 + MOV) y queda vigilando cambios en `../raw` |

> También puedes usar `gulp ...` si tienes Gulp CLI instalado globalmente, pero `npx gulp` funciona con la dependencia local del proyecto.

---

## 🔧 Configuración (calidad / peso)

Toda la configuración está en el bloque `CONFIG` al inicio de `gulpfile.js`.
El perfil actual busca **buena calidad con peso contenido**.

### 1) Rutas

```js
rawBase: '../raw',  // origen
destino: '../src',  // destino
```

- `rawBase`: carpeta de entrada.
- `destino`: carpeta de salida.

### 2) JPG / JPEG (`CONFIG.jpg`)

```js
jpg: {
  quality           : 72,
  mozjpeg           : true,
  chromaSubsampling : '4:2:0',
}
```

- `quality` (0–100): mayor valor = mejor calidad y más peso.
  - Recomendado: **68–78** para buen equilibrio.
- `mozjpeg` (`true/false`): usa encoder MozJPEG (suele dar mejor relación calidad/peso).
- `chromaSubsampling` (`4:2:0`, `4:4:4`, etc.): `4:2:0` reduce peso con pérdida cromática poco visible en fotos.

### 3) PNG (`CONFIG.png`)

```js
png: {
  qualityMax       : 75,
  compressionLevel : 9,
  effort           : 10,
}
```

- `qualityMax` (0–100): tope de calidad usado por Sharp en la optimización/cuantización.
  - Recomendado: **70–80** para equilibrio.
- `compressionLevel` (0–9): compresión zlib. `9` = más compresión (más lento, sin pérdida extra).
- `effort` (1–10): esfuerzo de optimización. `10` = mejor peso, más tiempo.

### 4) WebP (`CONFIG.webp_img`)

```js
webp_img: {
  quality  : 75,
  effort   : 5,
  lossless : false,
}
```

- `quality` (0–100): mayor valor = mejor calidad y más peso.
  - Recomendado: **68–80**.
- `effort` (0–6): más esfuerzo = mejor compresión (más lento).
- `lossless` (`true/false`):
  - `false`: con pérdida (normalmente mucho menor peso).
  - `true`: sin pérdida (más peso).

### 5) MP4 / MOV → MP4 (`CONFIG.mp4`)

```js
mp4: {
  crf        : 23,
  preset     : 'slow',
  audioBit   : '128k',
  videoCodec : 'libx264',
  audioCodec : 'aac',
}
```

- `crf` (0–51): controla calidad/peso en H.264.
  - Menor = más calidad y más peso.
  - Mayor = menos calidad y menos peso.
  - Referencia práctica: **20 (alta)**, **23 (buena, equilibrio)**, **28 (más liviana)**.
- `preset` (`ultrafast` ... `veryslow`): velocidad de codificación.
  - Más lento = mejor compresión a calidad similar.
  - `slow` es un buen balance calidad/peso/tiempo.
- `audioBit`: bitrate de audio AAC (ej. `96k`, `128k`, `192k`).
- `videoCodec`: codec de video (por defecto `libx264`).
- `audioCodec`: codec de audio (por defecto `aac`).

### 6) MP4 → WebP animado (`CONFIG.mp4ToWebp`)

```js
mp4ToWebp: {
  quality  : 78,
  fps      : 24,
  loop     : 0,
}
```

- `quality` (0–100): calidad visual del WebP animado.
  - Recomendado: **70–85**.
- `fps`: cuadros por segundo de salida.
  - Menos FPS = menos peso (pero animación menos fluida).
- `loop`: número de repeticiones (`0` = infinito).

---

## 🧠 Cómo funciona cada flujo (detalle)

### Flujo de imágenes (`optimizarImagenes` / `optimizarImagen()`)
1. Escanea `../raw/**/*.{jpg,jpeg,png,webp,gif}`.
2. Lee cada archivo en binario desde disco.
3. Detecta el formato real por magic bytes (JPG/PNG/GIF/WebP).
4. Si la extensión no coincide con el formato real, lo informa en consola y procesa según el formato real.
5. Optimiza con `sharp` usando la configuración de `CONFIG`.
6. Compara tamaños: solo guarda el resultado si pesa menos que el original.
7. Si falla en modo estricto, reintenta en modo permisivo.
8. Si no se puede optimizar, conserva/copia el original.

### Flujo MP4 → MP4 (`comprimirVideos` / `reducirMp4()`)
1. Verifica que `ffmpeg` esté disponible.
2. Busca `../raw/**/*.mp4`.
3. Calcula la ruta de salida espejando la estructura en `../src`.
4. Ejecuta `ffmpeg` con H.264 (`crf`, `preset`) + AAC (`audioBit`).
5. Si el archivo final pesa más, copia el original.

### Flujo MOV → MP4 (`comprimirMov` / `reducirMov()`)
1. Verifica que `ffmpeg` esté disponible.
2. Busca `../raw/**/*.mov`.
3. Convierte a `.mp4` en `../src` usando la misma configuración de calidad/peso (`CONFIG.mp4`).
4. Si el resultado pesa más, copia el original.

### Flujo MP4 → WebP animado (`convertirVideos` / `convertirMp4AWebp()`)
1. Verifica que `ffmpeg` esté disponible.
2. Busca `../raw/**/*.mp4`.
3. Convierte a `.webp` animado con `libwebp` usando `CONFIG.mp4ToWebp`.
4. Exporta sin audio (`-an`) porque WebP animado no lo soporta.

### Watch (`watch`)
- Vigila cambios (`add`/`change`) en `../raw` para:
  - Imágenes (`jpg,jpeg,png,webp,gif`) → optimiza imágenes
  - MP4 → comprime MP4
  - MOV → convierte a MP4
- No dispara automáticamente la conversión MP4 → WebP (esa se ejecuta con `npx gulp convertir` o `npx gulp todo`).

---

## 📊 Resumen de salida en consola

Al finalizar, el script imprime un resumen con:
- Tiempo total de ejecución
- Imágenes: optimizadas / ya óptimas / copiadas / errores / ahorro total
- MP4→MP4: comprimidos / errores / ahorro total
- MOV→MP4: convertidos-comprimidos / errores / ahorro total
- MP4→WebP: convertidos / errores

Esto ayuda a validar rápidamente el impacto real de la optimización.

---

## 🧩 Dependencias del proyecto

### NPM (declared en `package.json`)
- `gulp` (tareas)
- `sharp` (procesamiento de imágenes)
- `vinyl` / `vinyl-fs` (manejo de archivos en pipelines)
- `through2` (transform streams)
- `ansi-colors` + `fancy-log` (salida en consola)
- `plugin-error` (utilidad de errores para plugins/gulp)

### Sistema
- `ffmpeg` (obligatorio para videos)

---

## ✅ Recomendaciones prácticas de calidad/peso

- **Fotos web (JPG/WebP)**: empieza con `72–75` de calidad.
- **PNG con transparencia/gráficos**: mantén `compressionLevel: 9` y `effort: 10`; ajusta `qualityMax` si quieres más reducción.
- **Videos web (H.264)**: `crf 22–24` + `preset slow` suele dar muy buen resultado.
- **Si priorizas calidad**: baja `crf` (ej. 20–22) o sube `quality` en imágenes.
- **Si priorizas peso**: sube `crf` (ej. 26–28) o baja `quality` en imágenes.

---

## ⚠️ Notas y limitaciones

- No se redimensionan imágenes (solo compresión/optimización).
- Los GIF no se recomprimen; se copian tal cual.
- La conversión a WebP animado elimina el audio.
- `ffmpeg` debe estar instalado para cualquier tarea de video.
- Si un resultado optimizado pesa más que el original, se conserva el original (comportamiento seguro).
