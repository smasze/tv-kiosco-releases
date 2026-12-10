const TIPOS = new Set(['canal', 'playlist', 'video']);

export function normalizarConfig(cfg) {
  const apiKey = typeof cfg?.apiKey === 'string' ? cfg.apiKey.trim() : '';
  const fuentes = [];
  const vistas = new Set();
  for (const fuente of Array.isArray(cfg?.fuentes) ? cfg.fuentes : []) {
    if (!fuente || typeof fuente.id !== 'string' || !TIPOS.has(fuente.tipo)) continue;
    const id = fuente.id.trim();
    if (!id) continue;
    const clave = `${fuente.tipo}:${id}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    const nombre = typeof fuente.nombre === 'string' && fuente.nombre.trim()
      ? fuente.nombre.trim()
      : id;
    fuentes.push({ tipo: fuente.tipo, id, nombre });
  }
  return { apiKey, fuentes };
}

export function itemsDesdePlaylist(json) {
  return (json?.items ?? []).flatMap((item) => {
    const { snippet = {}, status = {} } = item;
    const videoId = snippet.resourceId?.videoId;
    const titulo = snippet.title ?? '';
    if (!videoId || status.privacyStatus === 'private' || titulo === 'Private video' || titulo === 'Deleted video') return [];
    const thumbs = snippet.thumbnails ?? {};
    const miniatura = (thumbs.high ?? thumbs.medium ?? thumbs.default)?.url ?? '';
    return [{ videoId, titulo, miniatura }];
  });
}

export function itemsDesdeVideos(json) {
  return (json?.items ?? []).flatMap((item) => {
    const { snippet = {} } = item;
    if (!item.id) return [];
    const thumbs = snippet.thumbnails ?? {};
    const miniatura = (thumbs.high ?? thumbs.medium ?? thumbs.default)?.url ?? '';
    return [{ videoId: item.id, titulo: snippet.title ?? '', miniatura }];
  });
}

export function normalizarTexto(texto) {
  return (texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filtrarItems(items, consulta) {
  const palabras = normalizarTexto(consulta).split(/\s+/).filter(Boolean);
  if (!palabras.length) return items;
  return items.filter((item) => {
    const titulo = normalizarTexto(item.titulo);
    return palabras.every((palabra) => titulo.includes(palabra));
  });
}

export function agruparFuentes(fuentes) {
  const grupos = { canal: [], playlist: [], video: [] };
  for (const fuente of fuentes) grupos[fuente.tipo]?.push(fuente);
  return grupos;
}

const PORCENTAJE_VISTO = 0.8;

export function marcarProgreso(registro, videoId, segundos, duracion, meta = {}, ahora = Date.now()) {
  const nuevo = { ...registro };
  if (!(duracion > 0)) return nuevo;
  nuevo[videoId] = {
    segundos: Math.floor(segundos),
    duracion: Math.floor(duracion),
    visto: segundos / duracion >= PORCENTAJE_VISTO,
    ts: ahora,
    ...meta,
  };
  return nuevo;
}

// El candado de contenido: sólo se reproduce lo que vino de la API.
export function puedeReproducir(autorizados, videoId) {
  return Boolean(videoId) && autorizados.has(videoId);
}

export function enProgreso(registro, minimoSegundos = 5) {
  return Object.entries(registro)
    .filter(([, avance]) => !avance.visto && avance.segundos >= minimoSegundos
      && avance.segundos / avance.duracion < PORCENTAJE_VISTO)
    .sort((a, b) => b[1].ts - a[1].ts)
    .map(([videoId, avance]) => ({ videoId, ...avance }));
}
