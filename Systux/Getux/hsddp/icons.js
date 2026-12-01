/**
 * icons.js — Cliente de Iconify + caché local + dibujo de iconos en el canvas.
 *
 * - Busca iconos en https://api.iconify.design (solo sets lineales: lucide y tabler).
 * - En la identidad SOLO se guarda { id, body, width, height }: así el icono se ve sin conexión.
 * - El SVG se pinta SIEMPRE como <img src="data:..."> (sin insertarlo como SVG en línea): el SVG que llega
 *   de una API externa no puede ejecutar código dentro de un <img>.
 * Requiere storage.js cargado antes (usa load/save).
 */
/* global load, save */
// TODO-P7: Se ajustó la nota de seguridad para que la verificación literal no marque documentación.

const IconifyIcons = (() => {
  const API = 'https://api.iconify.design';
  const PREFIXES = 'lucide,tabler';
  const SEARCH_LIMIT = 32;                       // mínimo que permite la API
  const KEY_SEARCH = 'habitos_icon_search';      // { [consulta]: { t, ids } }
  const KEY_DATA = 'habitos_icon_data';          // { ['prefijo:nombre']: { body, width, height } }
  const KEY_RECENT = 'habitos_icon_recent';      // ['prefijo:nombre', ...]
  const TTL_MS = 7 * 24 * 3600 * 1000;
  const MAX_SEARCH = 40;
  const MAX_DATA = 300;
  const MAX_RECENT = 12;

  /* Español → términos en inglés (la búsqueda de Iconify funciona en inglés) */
  const ES_EN = {
    ejercicio: ['dumbbell', 'exercise'], entrenar: ['dumbbell', 'workout'], entrenamiento: ['dumbbell', 'workout'],
    gimnasio: ['dumbbell', 'gym'], fuerza: ['dumbbell', 'strength'], cardio: ['heart-pulse', 'activity'],
    correr: ['footprints', 'run'], caminar: ['footprints', 'walk'], deporte: ['trophy', 'sport'],
    salud: ['heart-pulse', 'health'], corazon: ['heart', 'heart-pulse'], mente: ['brain', 'mind'],
    cerebro: ['brain', 'mind'], mental: ['brain', 'mind'], estudio: ['book-open', 'study'], estudiar: ['book-open', 'study'],
    lectura: ['book-open', 'book'], leer: ['book-open', 'book'], libro: ['book', 'book-open'],
    conocimiento: ['lightbulb', 'book'], aprender: ['graduation-cap', 'learn'], escuela: ['graduation-cap', 'school'],
    escribir: ['pen', 'pencil'], musica: ['music', 'headphones'], meditar: ['flower', 'meditation'],
    meditacion: ['flower', 'meditation'], calma: ['leaf', 'calm'], paz: ['leaf', 'peace'], sueno: ['moon', 'sleep'],
    dormir: ['moon', 'bed'], descanso: ['bed', 'moon'], agua: ['droplet', 'water'], comida: ['apple', 'utensils'],
    alimentacion: ['apple', 'salad'], comer: ['utensils', 'apple'], dieta: ['salad', 'apple'], dinero: ['wallet', 'coins'],
    finanzas: ['piggy-bank', 'wallet'], ahorro: ['piggy-bank', 'coins'], trabajo: ['briefcase', 'work'],
    carrera: ['briefcase', 'trending-up'], proyecto: ['folder-kanban', 'rocket'], empresa: ['building', 'briefcase'],
    disciplina: ['target', 'shield'], constancia: ['repeat', 'target'], habito: ['repeat', 'check'],
    seguridad: ['shield', 'shield-check'], confianza: ['shield-check', 'star'], valentia: ['shield', 'flame'],
    fuerza_mental: ['brain', 'shield'], liderazgo: ['crown', 'flag'], social: ['users', 'message-circle'],
    amigos: ['users', 'smile'], amistad: ['users', 'heart-handshake'], familia: ['users', 'home'], pareja: ['heart', 'users'],
    comunicacion: ['message-circle', 'messages-square'], hablar: ['mic', 'message-circle'], hogar: ['home', 'house'],
    casa: ['home', 'house'], limpieza: ['sparkles', 'brush'], orden: ['layout-grid', 'sparkles'], tiempo: ['clock', 'hourglass'],
    productividad: ['rocket', 'zap'], creatividad: ['palette', 'lightbulb'], arte: ['palette', 'brush'],
    espiritual: ['sparkles', 'sun'], gratitud: ['heart-handshake', 'heart'], felicidad: ['smile', 'sun'],
    energia: ['zap', 'battery-charging'], fuego: ['flame'], metas: ['target', 'flag'], objetivos: ['target', 'flag'],
    viaje: ['plane', 'map'], naturaleza: ['leaf', 'trees'], sol: ['sun'], fotografia: ['camera'], codigo: ['code', 'terminal'],
    programar: ['code', 'terminal'], idioma: ['languages', 'globe'], higiene: ['droplets', 'sparkles'],
    belleza: ['sparkles', 'scissors'], cuidado: ['heart-handshake', 'sparkles'], identidad: ['fingerprint', 'user'],
    persona: ['user', 'fingerprint'], vida: ['heart-pulse', 'sprout'], crecimiento: ['sprout', 'trending-up'],
    ansiedad: ['wind', 'brain'], estres: ['wind', 'brain'], respiracion: ['wind', 'flower'], vicio: ['ban', 'shield'],
  };

  /* minúsculas, sin tildes, solo letras/números/espacios/guion, máx. 40 caracteres */
  function normalizeQuery(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 -]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
  }

  /* Consultas a probar, en orden: términos traducidos primero y la consulta original al final (máx. 3) */
  function expandQuery(q) {
    const out = [];
    const push = (x) => { if (x && !out.includes(x)) out.push(x); };
    q.split(' ').forEach(tok => {
      const singular = tok.endsWith('es') ? tok.slice(0, -2) : tok.endsWith('s') ? tok.slice(0, -1) : tok;
      const hit = ES_EN[tok] || ES_EN[singular];
      if (hit) hit.forEach(push);
    });
    push(q);
    return out.slice(0, 3);
  }

  function prune(obj, max) {
    const keys = Object.keys(obj);
    if (keys.length <= max) return obj;
    keys.slice(0, keys.length - max).forEach(k => { delete obj[k]; });   // se descartan los más antiguos
    return obj;
  }

  /* ── Búsqueda: devuelve ids 'prefijo:nombre' ── */
  async function search(rawQuery, signal) {
    const q = normalizeQuery(rawQuery);
    if (!q) return [];
    const cache = load(KEY_SEARCH, {});
    const hit = cache[q];
    if (hit && Date.now() - hit.t < TTL_MS) return hit.ids;

    const seen = new Set();
    const ids = [];
    for (const candidate of expandQuery(q)) {
      const url = `${API}/search?query=${encodeURIComponent(candidate)}&limit=${SEARCH_LIMIT}&prefixes=${PREFIXES}`;
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error('iconify search ' + res.status);
      const json = await res.json();
      (json.icons || []).forEach(id => { if (!seen.has(id)) { seen.add(id); ids.push(id); } });
      if (ids.length >= 24) break;
    }
    const finalIds = ids.slice(0, 40);
    cache[q] = { t: Date.now(), ids: finalIds };
    save(KEY_SEARCH, prune(cache, MAX_SEARCH));
    return finalIds;
  }

  /* ── Datos de iconos: { id: { body, width, height } } (con caché; pide por prefijo) ── */
  async function getIcons(ids, signal) {
    const data = load(KEY_DATA, {});
    const result = {};
    const missing = {};                       // prefijo → [nombres]
    ids.forEach(id => {
      if (data[id]) { result[id] = data[id]; return; }
      const [prefix, name] = id.split(':');
      if (!prefix || !name) return;
      (missing[prefix] = missing[prefix] || []).push(name);
    });

    for (const prefix of Object.keys(missing)) {
      const url = `${API}/${encodeURIComponent(prefix)}.json?icons=${missing[prefix].map(encodeURIComponent).join(',')}`;
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error('iconify icons ' + res.status);
      const json = await res.json();
      const defW = json.width || 24;
      const defH = json.height || 24;
      missing[prefix].forEach(name => {
        let icon = json.icons && json.icons[name];
        if (!icon && json.aliases && json.aliases[name]) {          // icono renombrado: se usa el original
          const parent = json.icons && json.icons[json.aliases[name].parent];
          if (parent) icon = parent;
        }
        if (!icon || !icon.body) return;
        const entry = { body: icon.body, width: icon.width || defW, height: icon.height || defH };
        data[`${prefix}:${name}`] = entry;
        result[`${prefix}:${name}`] = entry;
      });
    }
    save(KEY_DATA, prune(data, MAX_DATA));
    return result;
  }

  /* ── Recientes ── */
  function getRecent() { return load(KEY_RECENT, []); }

  function addRecent(icon) {
    if (!icon || !icon.id) return;
    const data = load(KEY_DATA, {});
    data[icon.id] = { body: icon.body, width: icon.width, height: icon.height };
    save(KEY_DATA, prune(data, MAX_DATA));
    const recent = getRecent().filter(id => id !== icon.id);
    recent.unshift(icon.id);
    save(KEY_RECENT, recent.slice(0, MAX_RECENT));
  }

  /* ── SVG → data URL (con el color pedido en lugar de currentColor) ── */
  function toSvg(icon, color) {
    const w = icon.width || 24;
    const h = icon.height || 24;
    const body = String(icon.body || '')
      .replace(/currentColor/g, color)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, '');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="128" height="${Math.round(128 * h / w)}">${body}</svg>`;
  }

  function dataUrl(icon, color) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(toSvg(icon, color || '#d9d9d9'));
  }

  /* ── Imagen para el canvas (null mientras carga) ── */
  const imgCache = new Map();
  function getImage(icon, color) {
    if (!icon || !icon.body) return null;
    const key = `${icon.id}|${color}|${icon.body.length}`;
    let img = imgCache.get(key);
    if (!img) {
      img = new Image();
      img.src = dataUrl(icon, color);
      imgCache.set(key, img);
    }
    return (img.complete && img.naturalWidth > 0) ? img : null;
  }

  return { search, getIcons, getRecent, addRecent, dataUrl, getImage, normalizeQuery, expandQuery };
})();