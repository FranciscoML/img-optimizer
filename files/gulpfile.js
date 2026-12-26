'use strict';

// ─────────────────────────────────────────────────────────────────────────────
//  DEPENDENCIAS
// ─────────────────────────────────────────────────────────────────────────────
const { watch, series, parallel } = require('gulp');
const through2                    = require('through2');
const Vinyl                       = require('vinyl');
const vinylFs                     = require('vinyl-fs');
const path                        = require('path');
const fs                          = require('fs');
const { execFile }                = require('child_process');
const log                         = require('fancy-log');
const c                           = require('ansi-colors');
const sharp                       = require('sharp');

// ─────────────────────────────────────────────────────────────────────────────
//  CONFIGURACIÓN  ← único lugar para ajustar parámetros
//  Perfil por defecto: equilibrio "buena calidad / buen peso".
//  Ajusta estos valores según tu prioridad (más calidad = más peso).
// ─────────────────────────────────────────────────────────────────────────────
const CONFIG = {
  // ── Rutas (relativas a este gulpfile.js) ──────────────────────────────────
  rawBase : '../raw',   // Carpeta origen (archivos en alta calidad)
  destino : '../src',   // Carpeta destino (archivos optimizados)

  // ── Imágenes JPG / JPEG (calidad-peso) ─────────────────────────────────────
  // quality: 0–100 (mayor = mejor calidad y más peso). Recomendado: 68–78.
  // mozjpeg: true usa el encoder MozJPEG (mejor compresión a igual calidad).
  // chromaSubsampling: '4:2:0' reduce peso con pérdida cromática poco visible.
  jpg: {
    quality           : 72,      // Calidad visual alta con buena reducción de peso
    mozjpeg           : true,    // Encoder MozJPEG (mejor relación calidad/peso)
    chromaSubsampling : '4:2:0', // Submuestreo cromático eficiente para fotos
  },

  // ── Imágenes PNG (calidad-peso) ────────────────────────────────────────────
  // qualityMax: 0–100 (tope de calidad para la paleta/cuantización de sharp).
  // compressionLevel: 0–9 (9 = máxima compresión sin pérdida adicional, más lento).
  // effort: 1–10 (10 = más esfuerzo de compresión, mejor peso, más lento).
  png: {
    qualityMax       : 75, // Tope de calidad (buen equilibrio para gráficos/fotos PNG)
    compressionLevel : 9,  // Compresión máxima zlib
    effort           : 10, // Máximo esfuerzo para menor peso
  },

  // ── Imágenes WebP (calidad-peso) ───────────────────────────────────────────
  // quality: 0–100 (mayor = mejor calidad y más peso). Recomendado: 68–80.
  // effort: 0–6 (6 = más esfuerzo de compresión, mejor peso, más lento).
  // lossless: false usa compresión con pérdida (mucho menor peso).
  webp_img: {
    quality  : 75,    // Calidad visual alta con peso contenido
    effort   : 5,     // Buen esfuerzo de compresión (0-6)
    lossless : false, // Con pérdida para mejor relación calidad/peso
  },

  // ── Video MP4 → MP4 (reducción de peso) ───────────────────────────────────
  // crf: 0–51 (menor = mejor calidad / mayor peso). Rango útil: 18–28.
  // preset: velocidad de codificación (más lento = mejor compresión a igual calidad).
  // audioBit: bitrate de audio AAC.
  mp4: {
    crf        : 23,       // Calidad/peso equilibrado (H.264). 20=alta, 23=buena, 28=ligera
    preset     : 'slow',   // Mejor compresión sin sacrificar demasiada velocidad
    audioBit   : '128k',   // Audio AAC claro con peso moderado
    videoCodec : 'libx264',// Codec de video H.264 (amplia compatibilidad)
    audioCodec : 'aac',    // Codec de audio AAC
  },

  // ── Video MP4 → WebP animado ───────────────────────────────────────────────
  // quality: 0–100 (mayor = mejor calidad y más peso). Recomendado: 70–85.
  // fps: fotogramas por segundo (menos fps = menos peso).
  // loop: 0 = bucle infinito.
  mp4ToWebp: {
    quality  : 78,  // Buena calidad visual para animación WebP
    fps      : 24,  // FPS fluido con peso razonable
    loop     : 0,   // 0 = reproducción infinita
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  ESTADÍSTICAS (conteo, ahorro y tiempos por tipo de proceso)
// ─────────────────────────────────────────────────────────────────────────────
const stats = {
  img : { procesados: 0, copiados: 0, omitidos: 0, errores: 0, ahorro: 0 },
  vid : { procesados: 0, errores: 0, ahorro: 0 },
  mov : { procesados: 0, errores: 0, ahorro: 0 },
  conv: { procesados: 0, errores: 0 },
  inicio: null,
};

// Reinicia contadores antes de cada ejecución
function resetStats () {
  stats.img  = { procesados: 0, copiados: 0, omitidos: 0, errores: 0, ahorro: 0 };
  stats.vid  = { procesados: 0, errores: 0, ahorro: 0 };
  stats.mov  = { procesados: 0, errores: 0, ahorro: 0 };
  stats.conv = { procesados: 0, errores: 0 };
  stats.inicio = Date.now();
}

// Formatea bytes a una unidad legible (B / KB / MB)
function fmtBytes (b) {
  if (b < 1024)    return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
  return (b / 1048576).toFixed(2) + ' MB';
}

// Formatea milisegundos a segundos/minutos
function fmtSeg (ms) {
  const s = ms / 1000;
  return s < 60 ? s.toFixed(1) + 's' : (s / 60).toFixed(1) + 'min';
}

// ─────────────────────────────────────────────────────────────────────────────
//  VERIFICAR ffmpeg DISPONIBLE (requerido para tareas de video)
// ─────────────────────────────────────────────────────────────────────────────
function verificarFfmpeg () {
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], (err) => resolve(!err));
  });
}

// ─────────────────────────────────────────────────────────────────────────────
//  EJECUTAR ffmpeg como promesa (wrapper de execFile)
// ─────────────────────────────────────────────────────────────────────────────
function ffmpeg (args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, (err, _stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else     resolve();
    });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
//  DETECCIÓN DE FORMATO POR MAGIC BYTES (firma real del archivo)
//  Evita confiar solo en la extensión (.jpg/.png/.webp/.gif).
// ─────────────────────────────────────────────────────────────────────────────
function detectarFormato (buf) {
  if (!buf || buf.length < 4) return null;

  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 &&
      buf[2] === 0x4E && buf[3] === 0x47) return 'png';
  if (buf[0] === 0x47 && buf[1] === 0x49 &&
      buf[2] === 0x46 && buf[3] === 0x38) return 'gif';
  if (buf.length >= 12 &&
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'webp';

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
//  PROCESADORES DE IMAGEN (sharp)
//  Cada procesador aplica la configuración de calidad/peso definida en CONFIG.
//  Devuelve el buffer optimizado solo si pesa menos que el original.
// ─────────────────────────────────────────────────────────────────────────────
async function procesarJpg (buf, strict) {
  const out = await sharp(buf, { failOnError: strict })
    .toColorspace('srgb')
    .jpeg({ quality: CONFIG.jpg.quality, mozjpeg: CONFIG.jpg.mozjpeg,
            chromaSubsampling: CONFIG.jpg.chromaSubsampling })
    .toBuffer();
  return out.length < buf.length ? out : null;
}

async function procesarPng (buf, strict) {
  const out = await sharp(buf, { failOnError: strict })
    .png({ quality: CONFIG.png.qualityMax, compressionLevel: CONFIG.png.compressionLevel,
           effort: CONFIG.png.effort })
    .toBuffer();
  return out.length < buf.length ? out : null;
}

async function procesarWebpImg (buf, strict) {
  const out = await sharp(buf, { failOnError: strict })
    .webp({ quality: CONFIG.webp_img.quality, effort: CONFIG.webp_img.effort,
            lossless: CONFIG.webp_img.lossless })
    .toBuffer();
  return out.length < buf.length ? out : null;
}

// ─────────────────────────────────────────────────────────────────────────────
//  PLUGIN: optimizarImagen() — JPG / PNG / WebP / GIF
//  - Lee el archivo desde disco (binario real, sin depender de encoding de stream)
//  - Detecta formato real por magic bytes
//  - Optimiza con sharp según CONFIG (calidad/peso)
//  - Conserva el original si no hay mejora de tamaño o si falla el procesamiento
// ─────────────────────────────────────────────────────────────────────────────
function optimizarImagen () {
  return through2.obj(async function (file, _enc, cb) {
    if (file.isNull() || file.isDirectory()) return cb(null, file);

    const nombre   = path.basename(file.path);
    let   buf;

    try {
      buf = fs.readFileSync(file.path);  // lectura binaria pura desde disco
    } catch (e) {
      log(c.red('  ✖  No se pudo leer: ' + nombre));
      stats.img.errores++;
      return cb(null, file);
    }

    const pesoOrig = buf.length;
    const fmtReal  = detectarFormato(buf);
    const fmtExt   = path.extname(file.path).toLowerCase()
                         .replace(/^\./, '').replace('jpeg', 'jpg');

    if (!fmtReal) {
      const hex = Array.from(buf.slice(0, 6))
        .map(b => '0x' + b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
      log(c.yellow('  ⚠  ' + nombre + ': desconocido [' + hex + '] → copy-through'));
      stats.img.copiados++;
      return cb(null, new Vinyl({ cwd: file.cwd, base: file.base,
                                  path: file.path, contents: buf }));
    }

    if (fmtReal !== fmtExt)
      log(c.yellow('  ⚠  ' + nombre + ': ext .' + fmtExt +
                   ' — real: ' + fmtReal.toUpperCase()));

    if (fmtReal === 'gif') {
      log(c.gray('  ◌  GIF copy-through: ' + nombre));
      stats.img.copiados++;
      return cb(null, new Vinyl({ cwd: file.cwd, base: file.base,
                                  path: file.path, contents: buf }));
    }

    let bufOpt = null;
    let usóPermisivo = false;

    for (const strict of [true, false]) {
      try {
        if      (fmtReal === 'jpg')  bufOpt = await procesarJpg(buf, strict);
        else if (fmtReal === 'png')  bufOpt = await procesarPng(buf, strict);
        else if (fmtReal === 'webp') bufOpt = await procesarWebpImg(buf, strict);
        break;
      } catch (err) {
        if (!strict) {
          log(c.red('  ✖  ' + nombre + ': ' + err.message + ' → copy-through'));
          stats.img.errores++;
          return cb(null, new Vinyl({ cwd: file.cwd, base: file.base,
                                      path: file.path, contents: buf }));
        }
        log(c.yellow('  ⚡  Reintentando modo permisivo: ' + nombre));
        usóPermisivo = true;
      }
    }

    if (!bufOpt) {
      log(c.yellow('  ↔  ' + nombre + ': ya óptimo, se conserva original'));
      stats.img.omitidos++;
      return cb(null, new Vinyl({ cwd: file.cwd, base: file.base,
                                  path: file.path, contents: buf }));
    }

    const ahorro = pesoOrig - bufOpt.length;
    const pct    = ((ahorro / pesoOrig) * 100).toFixed(1);
    stats.img.procesados++;
    stats.img.ahorro += ahorro;

    log(
      c.green('  ✔  ' + nombre) + (usóPermisivo ? c.yellow(' [permisivo]') : '') +
      c.gray(' ' + fmtReal.toUpperCase() + ' · ' + fmtBytes(pesoOrig) + ' → ') +
      c.cyan(fmtBytes(bufOpt.length)) + c.magenta(' (−' + pct + '%)')
    );

    return cb(null, new Vinyl({ cwd: file.cwd, base: file.base,
                                path: file.path, contents: bufOpt }));
  });
}

// ─────────────────────────────────────────────────────────────────────────────
//  PLUGIN: reducirVideo()  →  video comprimido con H.264/AAC en destino
//  ffmpeg opera sobre archivos reales (no buffers), por lo que:
//    1. El plugin recibe el path del archivo de entrada
//    2. Calcula el path de salida espejando raw → src (con la extensión indicada)
//    3. Llama a ffmpeg directamente sobre disco
//    4. No pasa Vinyl de salida (ffmpeg ya escribió el archivo en disco)
//  Si el resultado pesa más que el original, se copia el original.
// ─────────────────────────────────────────────────────────────────────────────
function reducirVideo ({ extensionSalida, etiqueta, statsKey }) {
  return through2.obj(async function (file, _enc, cb) {
    if (file.isNull() || file.isDirectory()) return cb();

    const nombre       = path.basename(file.path);
    const nombreSalida = path.basename(file.path, path.extname(file.path)) + extensionSalida;
    const rawDir       = path.resolve(__dirname, CONFIG.rawBase);
    const srcDir       = path.resolve(__dirname, CONFIG.destino);
    const relativo     = path.relative(rawDir, path.dirname(file.path));
    const salida       = path.join(srcDir, relativo, nombreSalida);

    fs.mkdirSync(path.dirname(salida), { recursive: true });

    const pesoOrig = fs.statSync(file.path).size;
    const t0       = Date.now();

    log(c.blue('  ▶  Comprimiendo ' + etiqueta + ': ' + nombre));

    const args = [
      '-y',                              // sobreescribir sin preguntar
      '-i', file.path,                   // entrada
      '-c:v', CONFIG.mp4.videoCodec,     // codec de video
      '-crf', String(CONFIG.mp4.crf),    // calidad (CRF)
      '-preset', CONFIG.mp4.preset,      // velocidad de codificación
      '-c:a', CONFIG.mp4.audioCodec,     // codec de audio
      '-b:a', CONFIG.mp4.audioBit,       // bitrate de audio
      '-movflags', '+faststart',         // metadata al inicio (streaming web)
      salida,
    ];

    try {
      await ffmpeg(args);

      const pesoFinal = fs.statSync(salida).size;
      const ahorro    = pesoOrig - pesoFinal;
      const pct       = ((ahorro / pesoOrig) * 100).toFixed(1);
      const dur       = fmtSeg(Date.now() - t0);

      if (ahorro > 0) {
        stats[statsKey].procesados++;
        stats[statsKey].ahorro += ahorro;
        log(
          c.green('  ✔  ' + nombre) +
          c.gray(' ' + etiqueta + ' · ' + fmtBytes(pesoOrig) + ' → ') +
          c.cyan(fmtBytes(pesoFinal)) +
          c.magenta(' (−' + pct + '%)') +
          c.gray(' ' + dur)
        );
      } else {
        // Si ffmpeg produce un archivo más pesado, se conserva el original
        fs.copyFileSync(file.path, salida);
        log(c.yellow('  ↔  ' + nombre + ': ya óptimo, se copia original (' + dur + ')'));
        stats[statsKey].procesados++;
      }
    } catch (err) {
      log(c.red('  ✖  ' + nombre + ': ' + err.message));
      stats[statsKey].errores++;
    }

    return cb(); // Vinyl null — ffmpeg ya escribió en disco
  });
}

// ── MP4 → MP4 (misma extensión, reduce peso con H.264/AAC) ───────────────────
function reducirMp4 () {
  return reducirVideo({ extensionSalida: '.mp4', etiqueta: 'MP4', statsKey: 'vid' });
}

// ── MOV → MP4 (convierte contenedor MOV a MP4 optimizado en /src) ────────────
function reducirMov () {
  return reducirVideo({ extensionSalida: '.mp4', etiqueta: 'MOV → MP4', statsKey: 'mov' });
}

// ─────────────────────────────────────────────────────────────────────────────
//  PLUGIN: convertirMp4AWebp()  →  WebP animado desde MP4
//  Convierte un MP4 a WebP animado usando libwebp (sin audio).
//  Aplica fps/calidad/loop definidos en CONFIG.mp4ToWebp.
// ─────────────────────────────────────────────────────────────────────────────
function convertirMp4AWebp () {
  return through2.obj(async function (file, _enc, cb) {
    if (file.isNull() || file.isDirectory()) return cb();

    const nombre   = path.basename(file.path, '.mp4');
    const rawDir   = path.resolve(__dirname, CONFIG.rawBase);
    const srcDir   = path.resolve(__dirname, CONFIG.destino);
    const relativo = path.relative(rawDir, path.dirname(file.path));
    const salida   = path.join(srcDir, relativo, nombre + '.webp');

    fs.mkdirSync(path.dirname(salida), { recursive: true });

    const t0 = Date.now();
    log(c.blue('  ▶  Convirtiendo a WebP animado: ' + path.basename(file.path)));

    const args = [
      '-y',
      '-i', file.path,
      '-vf', 'fps=' + CONFIG.mp4ToWebp.fps,        // fotogramas por segundo
      '-vcodec', 'libwebp',
      '-lossless', '0',                             // compresión con pérdida
      '-quality', String(CONFIG.mp4ToWebp.quality), // 0-100
      '-loop', String(CONFIG.mp4ToWebp.loop),       // 0 = infinito
      '-preset', 'picture',
      '-an',                                        // sin audio (WebP no soporta)
      '-vsync', '0',
      salida,
    ];

    try {
      await ffmpeg(args);
      const pesoSalida = fs.statSync(salida).size;
      const dur        = fmtSeg(Date.now() - t0);
      stats.conv.procesados++;
      log(
        c.green('  ✔  ' + path.basename(file.path)) +
        c.gray(' → ') + c.cyan(nombre + '.webp') +
        c.gray(' · ' + fmtBytes(pesoSalida) + ' · ' + dur)
      );
    } catch (err) {
      log(c.red('  ✖  ' + path.basename(file.path) + ': ' + err.message));
      stats.conv.errores++;
    }

    return cb();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: crearEstructura
//  Replica la estructura de subcarpetas de /raw dentro de /src.
// ─────────────────────────────────────────────────────────────────────────────
function crearEstructura (done) {
  const rawDir = path.resolve(__dirname, CONFIG.rawBase);
  const srcDir = path.resolve(__dirname, CONFIG.destino);

  if (!fs.existsSync(rawDir)) {
    log(c.yellow('  ⚠  No existe: ' + rawDir));
    return done();
  }

  (function espejar (origen, destino) {
    if (!fs.existsSync(destino)) {
      fs.mkdirSync(destino, { recursive: true });
      log(c.blue('  📁 ' + path.relative(process.cwd(), destino)));
    }
    for (const ent of fs.readdirSync(origen, { withFileTypes: true }))
      if (ent.isDirectory())
        espejar(path.join(origen, ent.name), path.join(destino, ent.name));
  })(rawDir, srcDir);

  done();
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: optimizarImagenes
//  Busca JPG/JPEG/PNG/WebP/GIF en /raw, los optimiza y escribe en /src.
// ─────────────────────────────────────────────────────────────────────────────
function optimizarImagenes (done) {
  const rawDir = path.resolve(__dirname, CONFIG.rawBase);
  const srcDir = path.resolve(__dirname, CONFIG.destino);

  const stream = vinylFs
    .src(path.join(rawDir, '**/*.{jpg,jpeg,png,webp,gif}'), {
      base: rawDir, buffer: true, encoding: false,
    })
    .pipe(optimizarImagen())
    .pipe(vinylFs.dest(srcDir, { encoding: false }));

  stream.on('end',   () => done());
  stream.on('error', (err) => { log(c.red('Pipeline img: ' + err.message)); done(); });
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: comprimirVideos  →  MP4 → MP4
//  Comprime videos .mp4 de /raw y guarda el resultado en /src (misma ruta).
//  Requiere ffmpeg instalado en el sistema.
// ─────────────────────────────────────────────────────────────────────────────
async function comprimirVideos (done) {
  const hasFfmpeg = await verificarFfmpeg();
  if (!hasFfmpeg) {
    log(c.red('  ✖  ffmpeg no encontrado. Instálalo con:'));
    log(c.yellow('      sudo apt install ffmpeg'));
    return done();
  }

  const rawDir = path.resolve(__dirname, CONFIG.rawBase);

  const stream = vinylFs
    .src(path.join(rawDir, '**/*.mp4'), {
      base: rawDir, buffer: false, encoding: false,
    })
    .pipe(reducirMp4());

  // 'finish' se emite cuando el plugin terminó todos los chunks (ffmpeg ya escribió)
  stream.on('finish', () => done());
  stream.on('error',  (err) => { log(c.red('Pipeline mp4: ' + err.message)); done(); });
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: comprimirMov  →  MOV → MP4
//  Convierte videos .mov de /raw a .mp4 optimizado en /src.
//  Requiere ffmpeg instalado en el sistema.
// ─────────────────────────────────────────────────────────────────────────────
async function comprimirMov (done) {
  const hasFfmpeg = await verificarFfmpeg();
  if (!hasFfmpeg) {
    log(c.red('  ✖  ffmpeg no encontrado. Instálalo con:'));
    log(c.yellow('      sudo apt install ffmpeg'));
    return done();
  }

  const rawDir = path.resolve(__dirname, CONFIG.rawBase);

  const stream = vinylFs
    .src(path.join(rawDir, '**/*.mov'), {
      base: rawDir, buffer: false, encoding: false,
    })
    .pipe(reducirMov());

  // 'finish' se emite cuando el plugin terminó todos los chunks (ffmpeg ya escribió)
  stream.on('finish', () => done());
  stream.on('error',  (err) => { log(c.red('Pipeline mov: ' + err.message)); done(); });
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: convertirVideos  →  MP4 → WebP animado
//  Convierte videos .mp4 de /raw a .webp animado en /src.
//  Requiere ffmpeg con soporte libwebp.
// ─────────────────────────────────────────────────────────────────────────────
async function convertirVideos (done) {
  const hasFfmpeg = await verificarFfmpeg();
  if (!hasFfmpeg) {
    log(c.red('  ✖  ffmpeg no encontrado. Instálalo con:'));
    log(c.yellow('      sudo apt install ffmpeg'));
    return done();
  }

  const rawDir = path.resolve(__dirname, CONFIG.rawBase);

  const stream = vinylFs
    .src(path.join(rawDir, '**/*.mp4'), {
      base: rawDir, buffer: false, encoding: false,
    })
    .pipe(convertirMp4AWebp());

  // 'finish' se emite cuando el plugin terminó todos los chunks (ffmpeg ya escribió)
  stream.on('finish', () => done());
  stream.on('error',  (err) => { log(c.red('Pipeline webp: ' + err.message)); done(); });
}

// ─────────────────────────────────────────────────────────────────────────────
//  RESUMEN FINAL
//  Imprime métricas de la ejecución (conteos, errores y ahorro total).
// ─────────────────────────────────────────────────────────────────────────────
function resumen (done) {
  const SEP = c.bold.white('═══════════════════════════════════════');
  const seg = fmtSeg(Date.now() - stats.inicio);

  log('\n' + SEP);
  log(c.bold.green(' ✅ Proceso completado · ' + seg));

  if (stats.img.procesados + stats.img.copiados + stats.img.omitidos + stats.img.errores > 0) {
    log(c.bold.white('\n  📷 Imágenes'));
    log(c.white('    Optimizadas : ' + c.cyan(stats.img.procesados)));
    log(c.white('    Ya óptimas  : ' + c.yellow(stats.img.omitidos)));
    log(c.white('    Copiadas    : ' + c.gray(stats.img.copiados)));
    log(c.white('    Errores     : ' + c.red(stats.img.errores)));
    log(c.white('    Ahorro      : ' + c.magenta(fmtBytes(stats.img.ahorro))));
  }

  if (stats.vid.procesados + stats.vid.errores > 0) {
    log(c.bold.white('\n  🎬 Videos MP4 → MP4'));
    log(c.white('    Comprimidos : ' + c.cyan(stats.vid.procesados)));
    log(c.white('    Errores     : ' + c.red(stats.vid.errores)));
    log(c.white('    Ahorro      : ' + c.magenta(fmtBytes(stats.vid.ahorro))));
  }

  if (stats.mov.procesados + stats.mov.errores > 0) {
    log(c.bold.white('\n  🎞 Videos MOV → MP4'));
    log(c.white('    Comprimidos : ' + c.cyan(stats.mov.procesados)));
    log(c.white('    Errores     : ' + c.red(stats.mov.errores)));
    log(c.white('    Ahorro      : ' + c.magenta(fmtBytes(stats.mov.ahorro))));
  }

  if (stats.conv.procesados + stats.conv.errores > 0) {
    log(c.bold.white('\n  🔄 Videos MP4 → WebP'));
    log(c.white('    Convertidos : ' + c.cyan(stats.conv.procesados)));
    log(c.white('    Errores     : ' + c.red(stats.conv.errores)));
  }

  log('\n' + SEP + '\n');
  done();
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: iniciar (reset de estadísticas + cabecera en consola)
// ─────────────────────────────────────────────────────────────────────────────
function iniciar (done) {
  resetStats();
  const SEP = c.bold.white('═══════════════════════════════════════');
  log('\n' + SEP);
  log(c.bold.cyan(' 🖼  img-optimizer · Iniciando'));
  log(SEP + '\n');
  done();
}

// ─────────────────────────────────────────────────────────────────────────────
//  TAREA: vigilar (watch)
//  Observa cambios en /raw y ejecuta la tarea correspondiente automáticamente.
// ─────────────────────────────────────────────────────────────────────────────
function vigilar () {
  const rawDir = path.resolve(__dirname, CONFIG.rawBase);
  log(c.bold.yellow('\n👁  Watch activo — vigilando /raw …\n'));

  // Imágenes: optimiza JPG/PNG/WebP/GIF al agregarse o modificarse
  watch(path.join(rawDir, '**/*.{jpg,jpeg,png,webp,gif}'),
    { events: ['add', 'change'] },
    series(crearEstructura, iniciar, optimizarImagenes, resumen)
  );

  // Videos MP4: recomprime MP4 al agregarse o modificarse
  watch(path.join(rawDir, '**/*.mp4'),
    { events: ['add', 'change'] },
    series(crearEstructura, iniciar, comprimirVideos, resumen)
  );

  // Videos MOV: convierte MOV a MP4 optimizado al agregarse o modificarse
  watch(path.join(rawDir, '**/*.mov'),
    { events: ['add', 'change'] },
    series(crearEstructura, iniciar, comprimirMov, resumen)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  EXPORTACIONES
//
//  gulp                → imágenes + videos MP4→MP4 + MOV→MP4 (paralelo)
//  gulp optimizar      → solo imágenes
//  gulp videos         → solo MP4 → MP4
//  gulp mov            → solo MOV → MP4
//  gulp convertir      → solo MP4 → WebP animado
//  gulp todo           → imágenes + MP4→MP4 + MOV→MP4 + MP4→WebP
//  gulp estructura     → solo crear carpetas
//  gulp watch          → vigilar cambios (imágenes, MP4 y MOV)
// ─────────────────────────────────────────────────────────────────────────────
exports.estructura = crearEstructura;

exports.optimizar  = series(
  crearEstructura, iniciar, optimizarImagenes, resumen
);

exports.videos     = series(
  crearEstructura, iniciar, comprimirVideos, resumen
);

exports.mov        = series(
  crearEstructura, iniciar, comprimirMov, resumen
);

exports.convertir  = series(
  crearEstructura, iniciar, convertirVideos, resumen
);

exports.todo       = series(
  crearEstructura, iniciar,
  parallel(optimizarImagenes, comprimirVideos, comprimirMov, convertirVideos),
  resumen
);

exports.watch      = series(
  crearEstructura, iniciar,
  parallel(optimizarImagenes, comprimirVideos, comprimirMov),
  resumen,
  vigilar
);

exports.default    = series(
  crearEstructura, iniciar,
  parallel(optimizarImagenes, comprimirVideos, comprimirMov),
  resumen
);