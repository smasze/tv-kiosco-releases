import {
  normalizarConfig,
  itemsDesdePlaylist,
  itemsDesdeVideos,
  filtrarItems,
  agruparFuentes,
  marcarProgreso,
  enProgreso,
  puedeReproducir,
} from './logica.js';

const API = 'https://www.googleapis.com/youtube/v3';
const TOPE_POR_FUENTE = 200;
const PARAMS_PLAYER = {
  playsinline: 1,
  rel: 0,
  controls: 0,
  disablekb: 1,
  modestbranding: 1,
  iv_load_policy: 3,
  cc_load_policy: 0,
};
const SEGUNDOS_ARRANQUE = 12;
const CLAVE_CONFIG = 'config';
const CLAVE_VISTOS = 'vistos';
const FOCO = '.foco';

const grilla = document.getElementById('grilla');
const playerCaja = document.getElementById('player');
const barra = document.getElementById('barra');
const capaToque = document.getElementById('capa-toque');
const zonaProgreso = document.getElementById('progreso');
const rellenoProgreso = document.getElementById('progreso-relleno');
const destello = document.getElementById('destello');
const modalBusqueda = document.getElementById('modal-busqueda');
const entradaBusqueda = document.getElementById('entrada-busqueda');
document.getElementById('lupa').addEventListener('click', abrirModal);

let apiLista = Boolean(globalThis.YT?.Player);
let player = null;
let cola = [];
let indice = 0;
let blanca = new Set();
let ticksSinVideo = 0;
let desvios = 0;
let pendiente = '';
let timerArranque = 0;
let timerProgreso = 0;
let timerDestello = 0;
let timerToque = 0;
let ultimoLateral = null;
let objetivoSeek = null;
let timerObjetivo = 0;
let ticks = 0;
let arrastrando = false;
let focoPrevio = 0;

let indiceFuentes = [];
let vista = { tipo: 'home' };
let consulta = '';

function leerRegistro() {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_VISTOS)) ?? {};
  } catch {
    return {};
  }
}

let registro = leerRegistro();

function guardarRegistro() {
  localStorage.setItem(CLAVE_VISTOS, JSON.stringify(registro));
}

function boton(texto, alTocar, clase = '') {
  const elemento = document.createElement('button');
  elemento.className = `foco ${clase}`.trim();
  elemento.textContent = texto;
  elemento.addEventListener('click', alTocar);
  return elemento;
}

function mostrarMensaje(texto) {
  grilla.textContent = '';
  const mensaje = document.createElement('p');
  mensaje.className = 'mensaje';
  mensaje.textContent = texto;
  grilla.append(mensaje);
  grilla.append(boton('Reintentar', iniciar, 'reintentar'));
  grilla.querySelector(FOCO)?.focus();
}

async function pedir(ruta, params) {
  const url = new URL(`${API}/${ruta}`);
  for (const [clave, valor] of Object.entries(params)) url.searchParams.set(clave, valor);
  const respuesta = await fetch(url);
  if (!respuesta.ok) throw new Error(`YouTube API ${respuesta.status}`);
  return respuesta.json();
}

async function itemsDePlaylist(playlistId, apiKey) {
  const items = [];
  let pagina = '';
  let crudos = 0;
  do {
    const json = await pedir('playlistItems', {
      part: 'snippet,status',
      maxResults: 50,
      playlistId,
      key: apiKey,
      ...(pagina ? { pageToken: pagina } : {}),
    });
    items.push(...itemsDesdePlaylist(json));
    crudos += json.items?.length ?? 0;
    pagina = json.nextPageToken ?? '';
  } while (pagina && crudos < TOPE_POR_FUENTE);
  return items;
}

async function itemsDeVideo(videoId, apiKey) {
  const json = await pedir('videos', { part: 'snippet', id: videoId, key: apiKey });
  return itemsDesdeVideos(json);
}

async function cargarFuente(fuente, apiKey) {
  if (fuente.tipo === 'canal') {
    const json = await pedir('channels', { part: 'snippet,contentDetails', id: fuente.id, key: apiKey });
    const canal = json.items?.[0];
    const uploads = canal?.contentDetails?.relatedPlaylists?.uploads;
    const nombre = canal?.snippet?.title ?? fuente.nombre;
    const icono = canal?.snippet?.thumbnails?.medium?.url
      ?? canal?.snippet?.thumbnails?.default?.url ?? '';
    return { fuente: { ...fuente, nombre }, icono, items: uploads ? await itemsDePlaylist(uploads, apiKey) : [] };
  }
  if (fuente.tipo === 'playlist') {
    const items = await itemsDePlaylist(fuente.id, apiKey);
    return { fuente, icono: items[0]?.miniatura ?? '', items };
  }
  const items = await itemsDeVideo(fuente.id, apiKey);
  return { fuente, icono: items[0]?.miniatura ?? '', items };
}

async function cargarTodo({ apiKey, fuentes }) {
  const resultados = await Promise.allSettled(fuentes.map((fuente) => cargarFuente(fuente, apiKey)));
  indiceFuentes = resultados.map((resultado, posicion) =>
    resultado.status === 'fulfilled'
      ? resultado.value
      : { fuente: fuentes[posicion], icono: '', items: [], error: resultado.reason?.message ?? 'sin conexión' });
  for (const entrada of indiceFuentes) {
    if (entrada.error) console.error(`fuente ${entrada.fuente.nombre}: ${entrada.error}`);
  }
  if (!indiceFuentes.some((entrada) => entrada.items.length)) {
    const falla = indiceFuentes.find((entrada) => entrada.error);
    mostrarMensaje(`Error: ${falla?.error ?? 'sin videos'}`);
    return;
  }
  vista = { tipo: 'home' };
  render();
}

// Guarda contra doble activación cuando Enter y click sintético llegan juntos.
let ultimaActivacion = 0;
let ultimoElemento = null;
function activar(elemento, accion) {
  const ahora = Date.now();
  if (elemento === ultimoElemento && ahora - ultimaActivacion < 300) return;
  ultimaActivacion = ahora;
  ultimoElemento = elemento;
  accion();
}

function activable(elemento, accion) {
  elemento.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Enter' || evento.repeat) return;
    evento.preventDefault();
    activar(elemento, accion);
  });
  elemento.addEventListener('click', () => activar(elemento, accion));
}

function tarjetaVideo(item, items, posicion) {
  const tarjeta = document.createElement('div');
  tarjeta.className = 'foco tarjeta';
  tarjeta.tabIndex = 0;
  const marco = document.createElement('div');
  marco.className = 'marco';
  if (item.miniatura) {
    const img = document.createElement('img');
    img.src = item.miniatura;
    img.alt = '';
    marco.append(img);
  }
  const avance = registro[item.videoId];
  if (avance && avance.duracion > 0) {
    const barra = document.createElement('div');
    barra.className = 'barra';
    const relleno = document.createElement('div');
    const porciento = Math.min(100, Math.max(0, (avance.segundos / avance.duracion) * 100));
    relleno.style.width = `${porciento}%`;
    barra.append(relleno);
    marco.append(barra);
    if (avance.visto) {
      const marca = document.createElement('span');
      marca.className = 'visto';
      marca.textContent = '✓';
      marco.append(marca);
      tarjeta.classList.add('ya-visto');
    }
  }
  tarjeta.append(marco);
  const texto = document.createElement('span');
  texto.textContent = item.titulo;
  tarjeta.append(texto);
  activable(tarjeta, () => abrirCola(items, posicion));
  return tarjeta;
}

function tarjetaFuente(entrada, posicion) {
  const tarjeta = document.createElement('div');
  tarjeta.className = 'foco tarjeta-fuente';
  tarjeta.tabIndex = 0;
  if (entrada.icono) {
    const img = document.createElement('img');
    img.className = 'icono';
    img.src = entrada.icono;
    img.alt = '';
    tarjeta.append(img);
  }
  const texto = document.createElement('span');
  texto.textContent = entrada.error ? `${entrada.fuente.nombre} (error)` : entrada.fuente.nombre;
  tarjeta.append(texto);
  if (!entrada.error) {
    activable(tarjeta, () => {
      vista = { tipo: 'fuente', posicion };
      render();
    });
  }
  return tarjeta;
}

function fila(titulo, tarjetas) {
  const seccion = document.createElement('section');
  const encabezado = document.createElement('h2');
  encabezado.textContent = titulo;
  seccion.append(encabezado);
  const carrusel = document.createElement('div');
  carrusel.className = 'carrusel';
  carrusel.append(...tarjetas);
  seccion.append(carrusel);
  return seccion;
}

function abrirModal() {
  modalBusqueda.hidden = false;
  entradaBusqueda.value = consulta;
  entradaBusqueda.focus();
}

function cerrarModal() {
  modalBusqueda.hidden = true;
  document.querySelector(FOCO)?.focus();
}

entradaBusqueda.addEventListener('keydown', (evento) => {
  if (evento.key === 'Enter' && !evento.repeat) {
    evento.preventDefault();
    consulta = entradaBusqueda.value;
    buscar();
  } else if (evento.key === 'Escape') {
    cerrarModal();
  }
});

function buscar() {
  const todos = indiceFuentes.flatMap((entrada) => entrada.items);
  const items = filtrarItems(todos, consulta);
  vista = { tipo: 'resultados', consulta: consulta.trim(), items };
  modalBusqueda.hidden = true;
  render();
}

function renderHome() {
  grilla.textContent = '';

  const autorizados = listaBlanca();
  const continuar = enProgreso(registro).filter((item) => autorizados.has(item.videoId));
  if (continuar.length) {
    grilla.append(fila('Continuar viendo',
      continuar.slice(0, 20).map((item, posicion) =>
        tarjetaVideo(item, continuar.slice(0, 20), posicion))));
  }

  const grupos = agruparFuentes(indiceFuentes.map((entrada) => entrada.fuente));
  const titulos = { canal: 'Canales', playlist: 'Listas de reproducción', video: 'Videos' };
  for (const tipo of ['canal', 'playlist', 'video']) {
    if (!grupos[tipo].length) continue;
    const tarjetas = indiceFuentes
      .map((entrada, posicion) => ({ entrada, posicion }))
      .filter(({ entrada }) => entrada.fuente.tipo === tipo)
      .map(({ entrada, posicion }) => tarjetaFuente(entrada, posicion));
    grilla.append(fila(titulos[tipo], tarjetas));
  }

  const actualizar = boton('Actualizar contenido', iniciar, 'actualizar');
  actualizar.id = 'actualizar';
  grilla.append(actualizar);
  grilla.querySelector(FOCO)?.focus();
}

function encabezadoVista(titulo) {
  const encabezado = document.createElement('div');
  encabezado.className = 'encabezado';
  encabezado.append(boton('‹ Volver', () => {
    vista = { tipo: 'home' };
    render();
  }, 'volver'));
  const texto = document.createElement('h2');
  texto.textContent = titulo;
  encabezado.append(texto);
  return encabezado;
}

function renderFuente(posicion) {
  const entrada = indiceFuentes[posicion];
  grilla.textContent = '';
  grilla.append(encabezadoVista(entrada.fuente.nombre));
  const lista = document.createElement('div');
  lista.className = 'lista';
  entrada.items.forEach((item, posicionItem) => {
    lista.append(tarjetaVideo(item, entrada.items, posicionItem));
  });
  grilla.append(lista);
  grilla.querySelector(FOCO)?.focus();
}

function renderResultados({ consulta: textoConsulta, items }) {
  grilla.textContent = '';
  grilla.append(encabezadoVista(textoConsulta ? `Resultados: ${textoConsulta}` : 'Resultados'));
  if (!items.length) {
    const vacio = document.createElement('p');
    vacio.className = 'mensaje';
    vacio.textContent = 'Sin resultados en lo agregado';
    grilla.append(vacio);
    grilla.querySelector('.volver')?.focus();
    return;
  }
  const lista = document.createElement('div');
  lista.className = 'lista';
  items.forEach((item, posicion) => lista.append(tarjetaVideo(item, items, posicion)));
  grilla.append(lista);
  grilla.querySelector(FOCO)?.focus();
}

function render() {
  if (vista.tipo === 'fuente') renderFuente(vista.posicion);
  else if (vista.tipo === 'resultados') renderResultados(vista);
  else renderHome();
}

const DIRECCIONES = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function moverFoco(evento) {
  const actual = document.activeElement;
  const direccion = DIRECCIONES[evento.key];
  if (!direccion) return;
  if (!actual?.matches?.(FOCO)) {
    document.querySelector(FOCO)?.focus();
    return;
  }
  evento.preventDefault();
  const [dx, dy] = direccion;
  const caja = actual.getBoundingClientRect();
  const cx = caja.left + caja.width / 2;
  const cy = caja.top + caja.height / 2;
  let mejor = null;
  let mejorPrincipal = Infinity;
  let mejorSecundaria = Infinity;
  for (const candidata of document.querySelectorAll(FOCO)) {
    if (candidata === actual) continue;
    const otra = candidata.getBoundingClientRect();
    const ox = otra.left + otra.width / 2 - cx;
    const oy = otra.top + otra.height / 2 - cy;
    const principal = ox * dx + oy * dy;
    if (principal <= 0) continue;
    const secundaria = Math.abs(dx ? oy : ox);
    if (principal < mejorPrincipal || (principal === mejorPrincipal && secundaria < mejorSecundaria)) {
      mejor = candidata;
      mejorPrincipal = principal;
      mejorSecundaria = secundaria;
    }
  }
  if (!mejor) return;
  mejor.focus();
  mejor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

document.addEventListener('keydown', (evento) => {
  if (!playerCaja.hidden) {
    manejarTeclaPlayer(evento);
    return;
  }
  if (!modalBusqueda.hidden) return;
  moverFoco(evento);
});

async function configDesdeFuente() {
  let configUrl = '';
  try {
    const embebido = await (await fetch('./config.json')).json();
    configUrl = typeof embebido.configUrl === 'string' ? embebido.configUrl.trim() : '';
  } catch { /* sin config embebido */ }
  if (configUrl) {
    try {
      const respuesta = await fetch(`${configUrl}${configUrl.includes('?') ? '&' : '?'}t=${Date.now()}`);
      if (respuesta.ok) {
        const texto = await respuesta.text();
        const cfg = normalizarConfig(JSON.parse(texto));
        if (cfg.apiKey && cfg.fuentes.length) {
          localStorage.setItem(CLAVE_CONFIG, texto);
          console.log(`config remoto ok: ${cfg.fuentes.length} fuente(s)`);
          return cfg;
        }
        console.error('config remoto inválido: falta apiKey o fuentes');
      } else {
        console.error(`config remoto HTTP ${respuesta.status}`);
      }
    } catch (error) { console.error(`config remoto falló: ${error}`); }
  }
  try {
    const cfg = normalizarConfig(JSON.parse(localStorage.getItem(CLAVE_CONFIG)));
    if (cfg.apiKey && cfg.fuentes.length) return cfg;
  } catch { /* sin caché */ }
  return null;
}

async function iniciar() {
  const cfg = await configDesdeFuente();
  if (!cfg) {
    mostrarMensaje('Sin contenido: configurá configUrl con tu API key y fuentes');
    return;
  }
  await cargarTodo(cfg);
}

// Todo lo que la app cargó de la API es lo único reproducible. Si el iframe
// llega a mostrar otra cosa (una sugerencia, una navegación), el tick la corta.
// Sólo lo que devolvió la API. "Continuar viendo" sale de localStorage, así
// que un video que se sacó del config no debe poder reproducirse desde ahí.
function listaBlanca() {
  const ids = new Set();
  for (const entrada of indiceFuentes) {
    for (const item of entrada.items ?? []) ids.add(item.videoId);
  }
  return ids;
}

function videoActual() {
  try {
    return player?.getVideoData?.()?.video_id ?? '';
  } catch {
    return '';
  }
}

// Tres desajustes seguidos: un ad que pasa el adblock también cierra, que es
// lo que queremos en una pantalla para una nena de 3 años.
function vigilarCandado() {
  // Sin player todavía, o esperando la API: no hay nada que vigilar y el
  // timer de arranque ya se encarga de saltar al siguiente video.
  if (!player || pendiente) {
    ticksSinVideo = 0;
    return;
  }
  const actual = videoActual();
  if (!actual) {
    ticksSinVideo += 1;
    if (ticksSinVideo >= 20) {
      console.warn('candado: el reproductor dejó de responder');
      cerrar(true);
    }
    return;
  }
  ticksSinVideo = 0;
  if (puedeReproducir(blanca, actual)) {
    desvios = 0;
    return;
  }
  desvios += 1;
  if (desvios < 3) return;
  console.warn(`candado: video fuera de la lista (${actual})`);
  clearInterval(timerProgreso);
  cola[indice] = null; // que el avance ajeno no se guarde en el autorizado
  cerrar(true);
}

function abrirCola(items, inicio) {
  const focos = [...grilla.querySelectorAll(FOCO)];
  focoPrevio = focos.indexOf(document.activeElement);
  cola = items.slice();
  blanca = listaBlanca();
  ticksSinVideo = 0;
  desvios = 0;
  indice = inicio;
  playerCaja.hidden = false;
  grilla.style.display = 'none';
  destello.hidden = true;
  acomodarBarra();
  rellenoProgreso.style.width = '0%';
  globalThis.Android?.orientacion('landscape');
  globalThis.Android?.estado('player');
  reproducir(cola[indice]);
}

function guardarAvance() {
  const item = cola[indice];
  if (!item || !player?.getCurrentTime) return;
  pintarProgreso();
  const segundos = player.getCurrentTime();
  const duracion = player.getDuration();
  if (!(duracion > 0)) return;
  registro = marcarProgreso(registro, item.videoId, segundos, duracion, {
    titulo: item.titulo,
    miniatura: item.miniatura,
  });
  guardarRegistro();
}

// La barra se ancla al borde inferior real del video (16:9 centrado) y flota
// sobre él: no le quita alto a la imagen.
function acomodarBarra() {
  if (playerCaja.hidden) return;
  const alto = Math.min(globalThis.innerHeight, (globalThis.innerWidth * 9) / 16);
  barra.style.bottom = `${Math.round((globalThis.innerHeight - alto) / 2)}px`;
}

function pintarProgreso() {
  if (playerCaja.hidden || !player?.getCurrentTime) return;
  const duracion = player.getDuration?.() ?? 0;
  const segundos = player.getCurrentTime();
  const porciento = duracion > 0 ? Math.min(100, (segundos / duracion) * 100) : 0;
  rellenoProgreso.style.width = `${porciento}%`;
}

function siguiente() {
  if (playerCaja.hidden) return;
  guardarAvance();
  clearTimeout(timerArranque);
  indice += 1;
  if (indice >= cola.length) {
    cerrar();
    return;
  }
  reproducir(cola[indice]);
}

// `recuperar` destruye el iframe: si el reproductor dejó de responder (una fuga
// lo navegó a otro lado), reusarlo haría que ningún video vuelva a cargar.
function cerrar(recuperar = false) {
  // Si el player está roto, guardar el avance puede lanzar y dejar el
  // intervalo vivo repitiendo la excepción cada segundo.
  try { guardarAvance(); } catch { /* player muerto */ }
  clearTimeout(timerArranque);
  clearTimeout(timerDestello);
  clearTimeout(timerToque);
  clearTimeout(timerObjetivo);
  clearInterval(timerProgreso);
  pendiente = '';
  objetivoSeek = null;
  ultimoLateral = null;
  ticksSinVideo = 0;
  desvios = 0;
  if (recuperar && player) {
    const marco = document.getElementById('player-marco');
    try { player.destroy(); } catch { /* ya estaba muerto */ }
    player = null;
    const nuevo = Object.assign(document.createElement('div'), { id: 'player-marco' });
    if (marco?.isConnected) marco.replaceWith(nuevo);
    else if (!document.getElementById('player-marco')) playerCaja.prepend(nuevo);
  } else if (player?.stopVideo) {
    player.stopVideo();
  }
  playerCaja.hidden = true;
  destello.hidden = true;
  rellenoProgreso.style.width = '0%';
  grilla.style.display = '';
  globalThis.Android?.orientacion('auto');
  globalThis.Android?.estado('grilla');
  render();
  const focos = [...grilla.querySelectorAll(FOCO)];
  (focos[focoPrevio] ?? focos[0])?.focus();
  (focos[focoPrevio] ?? focos[0])?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

globalThis.cerrarPlayer = cerrar;

// Diagnóstico del candado: qué se está reproduciendo, si está autorizado y
// cuántos videos entraron por la API.
globalThis.candado = {
  actual: videoActual,
  autorizado: (videoId) => puedeReproducir(blanca, videoId),
  total: () => blanca.size,
  // Sólo para la prueba del candado: fuerza un video ajeno y el cierre tiene
  // que llegar en tres ticks.
  forzar: (videoId) => player?.loadVideoById?.(videoId),
};

function desactivarSubtitulos() {
  try {
    player?.unloadModule?.('captions');
  } catch { /* el módulo puede no estar cargado */ }
}

globalThis.atras = () => {
  if (!playerCaja.hidden) {
    cerrar();
    return;
  }
  if (!modalBusqueda.hidden) {
    cerrarModal();
    return;
  }
  if (vista.tipo !== 'home') {
    vista = { tipo: 'home' };
    render();
  }
};

function reproducir(item) {
  clearTimeout(timerArranque);
  clearInterval(timerProgreso);
  ticks = 0;
  ticksSinVideo = 0;
  desvios = 0;
  timerProgreso = setInterval(() => {
    pintarProgreso();
    vigilarCandado();
    ticks += 1;
    if (ticks % 5 === 0) guardarAvance();
  }, 1000);
  if (!apiLista) {
    pendiente = item;
    return;
  }
  timerArranque = setTimeout(siguiente, SEGUNDOS_ARRANQUE * 1000);
  if (!player) {
    const avance = registro[item.videoId];
    const reanudar = avance && !avance.visto && avance.segundos >= 5
      && avance.segundos / avance.duracion < 0.8 ? avance.segundos : 0;
    player = new YT.Player('player-marco', {
      videoId: item.videoId,
      playerVars: { ...PARAMS_PLAYER, ...(reanudar ? { start: reanudar } : {}) },
      events: {
        onReady: () => {
          desactivarSubtitulos();
          if (!pendiente) return;
          const enEspera = pendiente;
          pendiente = '';
          cargarEnPlayer(enEspera);
        },
        onStateChange: (evento) => {
          if (evento.data === 1) {
            clearTimeout(timerArranque);
            desactivarSubtitulos();
          }
          if (evento.data === 2) guardarAvance();
          pintarProgreso();
          if (evento.data === YT.PlayerState.ENDED) siguiente();
        },
        onError: () => siguiente(),
      },
    });
    return;
  }
  if (player.loadVideoById) cargarEnPlayer(item);
  else pendiente = item;
}

function cargarEnPlayer(item) {
  const avance = registro[item.videoId];
  const reanudar = avance && !avance.visto && avance.segundos >= 5
    && avance.segundos / avance.duracion < 0.8 ? avance.segundos : 0;
  player.loadVideoById({ videoId: item.videoId, ...(reanudar ? { startSeconds: reanudar } : {}) });
}

// Feedback breve tipo YouTube: -10 s a la izquierda, +10 s a la derecha.
function mostrarDestello(texto, lado) {
  destello.textContent = texto;
  destello.style.left = lado === 'izq' ? '18%' : lado === 'der' ? '82%' : '50%';
  destello.hidden = false;
  clearTimeout(timerDestello);
  timerDestello = setTimeout(() => { destello.hidden = true; }, 800);
}

function pausarOReanudar() {
  if (!player) return;
  if (player.getPlayerState?.() === 2) {
    player.playVideo();
    mostrarDestello('▶', 'centro');
  } else {
    player.pauseVideo?.();
    mostrarDestello('⏸', 'centro');
  }
}

// Seek acumulativo: con la tecla mantenida llegan repeticiones y cada una
// suma sobre el destino anterior, no sobre el tiempo real del reproductor.
function moverSegundos(delta) {
  if (!player?.getCurrentTime) return;
  const duracion = player.getDuration?.() ?? 0;
  const base = objetivoSeek ?? player.getCurrentTime();
  const destino = Math.max(0, Math.min((duracion || Infinity) - 1, base + delta));
  objetivoSeek = destino;
  clearTimeout(timerObjetivo);
  timerObjetivo = setTimeout(() => { objetivoSeek = null; }, 900);
  player.seekTo(destino, true);
  rellenoProgreso.style.width = duracion > 0 ? `${Math.min(100, (destino / duracion) * 100)}%` : '0%';
  mostrarDestello(`${delta > 0 ? '+' : '-'}10 s`, delta > 0 ? 'der' : 'izq');
}

function manejarTeclaPlayer(evento) {
  if (evento.key === 'Enter') {
    evento.preventDefault();
    pausarOReanudar();
    return;
  }
  if (evento.key === 'ArrowLeft' || evento.key === 'ArrowRight') {
    evento.preventDefault();
    moverSegundos(evento.key === 'ArrowRight' ? 10 : -10);
    return;
  }
  if (evento.key === 'ArrowUp' || evento.key === 'ArrowDown') {
    evento.preventDefault();
    return;
  }
  if (evento.key === 'MediaPlayPause' || evento.key === 'MediaPlay' || evento.key === 'MediaPause') {
    evento.preventDefault();
    pausarOReanudar();
  }
}

// Un tap central pausa; doble tap lateral hace seek, como el reproductor de YouTube.
function alTocarVideo(evento) {
  const ancho = globalThis.innerWidth || 1;
  const x = evento.clientX ?? ancho / 2;
  const lado = x < ancho * 0.35 ? 'izq' : x > ancho * 0.65 ? 'der' : 'centro';
  if (lado === 'centro') {
    clearTimeout(timerToque);
    timerToque = 0;
    ultimoLateral = null;
    pausarOReanudar();
    return;
  }
  const ahora = Date.now();
  if (ultimoLateral?.lado === lado && ahora - ultimoLateral.t < 400) {
    clearTimeout(timerToque);
    timerToque = 0;
    ultimoLateral = { lado, t: ahora };
    moverSegundos(lado === 'der' ? 10 : -10);
    return;
  }
  ultimoLateral = { lado, t: ahora };
  clearTimeout(timerToque);
  timerToque = setTimeout(() => {
    timerToque = 0;
    ultimoLateral = null;
    pausarOReanudar();
  }, 300);
}

capaToque.addEventListener('click', alTocarVideo);

function seekEnProgreso(evento) {
  const caja = zonaProgreso.getBoundingClientRect();
  const fraccion = Math.min(1, Math.max(0, (evento.clientX - caja.left) / caja.width));
  const duracion = player?.getDuration?.() ?? 0;
  if (!(duracion > 0)) return;
  const destino = fraccion * duracion;
  objetivoSeek = destino;
  clearTimeout(timerObjetivo);
  timerObjetivo = setTimeout(() => { objetivoSeek = null; }, 900);
  player.seekTo(destino, true);
  rellenoProgreso.style.width = `${fraccion * 100}%`;
}

zonaProgreso.addEventListener('pointerdown', (evento) => {
  arrastrando = true;
  try { zonaProgreso.setPointerCapture?.(evento.pointerId); } catch { /* puntero sintético */ }
  seekEnProgreso(evento);
});
zonaProgreso.addEventListener('pointermove', (evento) => {
  if (arrastrando) seekEnProgreso(evento);
});
zonaProgreso.addEventListener('pointerup', () => { arrastrando = false; });
zonaProgreso.addEventListener('pointercancel', () => { arrastrando = false; });

globalThis.addEventListener('resize', acomodarBarra);

function cargarApi() {
  if (apiLista || document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) return;
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  document.head.append(script);
}

globalThis.onYouTubeIframeAPIReady = () => {
  apiLista = true;
  if (!pendiente) return;
  const item = pendiente;
  pendiente = '';
  reproducir(item);
};

cargarApi();
iniciar();

// Marca de arranque del bundle: si un bundle descargado no llega acá, la app
// lo revierte y vuelve al anterior.
globalThis.Android?.estado?.('listo');
