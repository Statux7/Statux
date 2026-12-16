/**
 * storage.js — Capa de persistencia localStorage
 */

const KEYS = {
  USERNAME: 'habitos_username',
  GENDER: 'habitos_gender',
  HABITS: 'habitos_habits',
  TASKS: 'habitos_tasks',
  LOGS: 'habitos_logs',
  BLOCKS: 'habitos_blocks',
  IDENTITIES: 'habitos_identities',
  CONNECTIONS: 'habitos_connections',
  SILHOUETTE: 'habitos_silhouette',
  CANVAS_VIEW: 'habitos_canvas_view',
  IDENTITY_REPORT: 'habitos_identity_report',
  PURPOSE_PICK: 'habitos_purpose_pick',
  MIGRATION_V2: 'habitos_migration_v2',
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function now() {
  return new Date().toISOString();
}

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function save(key, data) {
  localStorage.setItem(key, JSON.stringify(data));
}

/* --- Username & Gender ---
 * gender: 'male' | 'female' — determina qué silueta SVG se usa como nodo final
 */
const User = {
  get: () => load(KEYS.USERNAME, null),
  set: (name) => save(KEYS.USERNAME, name),
  getGender: () => load(KEYS.GENDER, null),
  setGender: (gender) => save(KEYS.GENDER, gender),
};

/* --- Habits ---
 * type: 'habito' | 'habitor' | 'habitod' | 'unhabit'  (default: 'habito' para compatibilidad)
 * block_id: id del Block (nodo contenedor) al que pertenece este hábito; null si está huérfano
 *
 * Campos comunes (todos los tipos): name, priority, active
 * Campos específicos por tipo (se guardan en type_data):
 *
 *  habito (hábito normal, repetitivo):
 *    usa los campos ya existentes a nivel raíz: purpose, benefit, frequency,
 *    custom_days, difficulty, schedule_time. type_data = {}
 *
 *  habitor (repositorio dinámico, ej "Expandir vocabulario"):
 *    type_data = {
 *      items: [{ id, label }],
 *      rotation_days: number,           // cada cuántos días cambia el ítem
 *      current_item_id: string|null,    // ítem activo actualmente
 *      current_item_set_date: string|null, // fecha (YYYY-MM-DD) en que se fijó el ítem actual
 *    }
 *
 *  habitod (acción programada con notificación, ej "Depilarme"):
 *    type_data = {
 *      every_days: number,              // frecuencia, ej cada 15 días
 *      message: string,                 // mensaje de la notificación
 *      persist_days: number,            // días que insiste si no se completa
 *      last_triggered_date: string|null,// última fecha en que se generó la notificación
 *      pending_until: string|null,      // fecha límite (YYYY-MM-DD) hasta la que sigue pendiente/insistiendo
 *    }
 *
 *  unhabit (conducta negativa a eliminar, ej "Ver la página naranja"):
 *    type_data = {
 *      relapse_dates: [string],   // array de fechas YYYY-MM-DD en que ocurrió
 *    }
 *    Nota: los unhábits NO se registran en Logs.completed_habits.
 *    Se registran en type_data.relapse_dates directamente en el hábito.
 *    La métrica "días limpios" = días desde la última fecha en relapse_dates.
 */
const Habits = {
  list: () => load(KEYS.HABITS, []),
  create: (data) => {
    const habits = Habits.list();
    const h = {
      type: 'habito',
      block_id: null,
      type_data: {},
      rest_dates: [],        // fechas 'YYYY-MM-DD' marcadas como descanso
      paused: false,         // bloqueador de hábito
      paused_from: null,     // 'YYYY-MM-DD'
      paused_until: null,    // 'YYYY-MM-DD' o null = indefinido
      ...data,
      id: uid(),
      created_date: now(),
      updated_date: now(),
    };
    habits.push(h);
    save(KEYS.HABITS, habits);
    Logs.snapshotToday();
    return h;
  },
  update: (id, data) => {
    const habits = Habits.list().map(h =>
      h.id === id ? { ...h, ...data, updated_date: now() } : h
    );
    save(KEYS.HABITS, habits);
    Logs.snapshotToday();
    return habits.find(h => h.id === id);
  },
  remove: (id) => {
    save(KEYS.HABITS, Habits.list().filter(h => h.id !== id));
    // IMPORTANTE: los logs de días PASADOS no se tocan (historial inmutable).
    // Solo se limpia el log de HOY.
    const today = todayStr();
    const log = Logs.get(today);
    if (log) {
      Logs.upsert(today, { completed_habits: (log.completed_habits || []).filter(hid => hid !== id) });
    }
    Logs.snapshotToday();
  },
  find: (id) => Habits.list().find(h => h.id === id),
  byBlock: (blockId) => Habits.list().filter(h => h.block_id === blockId),

  /* Habitód: normaliza los antiguos y registra como "omitidos" los plazos vencidos. Idempotente. */
  advanceHabitods: () => {
    const today = todayStr();
    let changed = false;
    const habits = Habits.list().map(h => {
      if (h.type !== 'habitod' || !h.active) return h;
      const td = { ...(h.type_data || {}) };
      let touched = false;
      if (!td.schedule_mode) { td.schedule_mode = 'interval'; touched = true; }
      if (!td.next_due) {
        const created = getDateStr(h.created_date || new Date());
        td.next_due = habitodFirstDue(td, created > today ? created : today);
        touched = true;
      }
      if (!isHabitPausedOn(h, today)) {
        const persist = Math.max(0, parseInt(td.persist_days, 10) || 0);
        let guard = 0;
        while (td.next_due && today > addDays(td.next_due, persist) && guard++ < 400) {
          td.missed_dates = [...(td.missed_dates || []), td.next_due].slice(-60);
          td.next_due = habitodNextAfterMissed(td, td.next_due);
          touched = true;
        }
      }
      if (!touched) return h;
      changed = true;
      return { ...h, type_data: td, updated_date: now() };
    });
    if (changed) save(KEYS.HABITS, habits);
    return changed;
  },

  /* Marca el Habitód como hecho HOY (solo si toca o está pendiente) y programa el siguiente */
  completeHabitod: (id) => {
    const h = Habits.find(id);
    if (!h || h.type !== 'habitod') return false;
    const today = todayStr();
    const st = habitodStatus(h, today);
    if (st.state !== 'due' && st.state !== 'overdue') return false;
    const td = h.type_data || {};
    Habits.update(id, {
      type_data: {
        ...td,
        last_done: { date: today, prev_next_due: td.next_due },
        next_due: habitodNextAfterDone(td, today),
        done_dates: [...(td.done_dates || []), today].slice(-120),
      },
    });
    return true;
  },

  /* Deshace SOLO la finalización de hoy */
  undoHabitod: (id) => {
    const h = Habits.find(id);
    if (!h || h.type !== 'habitod') return false;
    const today = todayStr();
    const td = h.type_data || {};
    if (!td.last_done || td.last_done.date !== today) return false;
    const done = [...(td.done_dates || [])];
    const i = done.lastIndexOf(today);
    if (i >= 0) done.splice(i, 1);
    Habits.update(id, {
      type_data: { ...td, next_due: td.last_done.prev_next_due, last_done: null, done_dates: done },
    });
    return true;
  },



  /* Habitór: elige un ítem al azar (distinto del actual si hay más de uno) */
  pickHabitorItem: (items, currentId) => {
    const pool = items.length > 1 ? items.filter(it => it.id !== currentId) : items;
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  },

  /* Rota el ítem de cada Habitór cuyo plazo (rotation_days) ya venció.
   * Es idempotente: llamarla varias veces el mismo día no cambia nada. Un solo guardado. */
  rotateAll: () => {
    const today = todayStr();
    let changed = false;
    const habits = Habits.list().map(h => {
      if (h.type !== 'habitor' || !h.active) return h;
      const td = h.type_data || {};
      const items = td.items || [];
      if (!items.length) return h;
      const days = Math.max(1, parseInt(td.rotation_days, 10) || 1);
      const hasCurrent = items.some(it => it.id === td.current_item_id);
      const since = td.current_item_set_date;
      const expired = !hasCurrent || !since || daysBetween(since, today) >= days;
      if (!expired) return h;
      const next = Habits.pickHabitorItem(items, hasCurrent ? td.current_item_id : null);
      if (!next) return h;
      changed = true;
      return { ...h, type_data: { ...td, current_item_id: next.id, current_item_set_date: today }, updated_date: now() };
    });
    if (changed) save(KEYS.HABITS, habits);
    return changed;
  },

  /* Registrar una recaída de unhabit. Solo se puede registrar HOY. */
  addRelapse: (id, dateStr) => {
    if (dateStr !== todayStr()) return;
    const h = Habits.find(id);
    if (!h || h.type !== 'unhabit') return;
    const dates = (h.type_data && h.type_data.relapse_dates) || [];
    if (!dates.includes(dateStr)) {
      Habits.update(id, {
        type_data: { ...h.type_data, relapse_dates: [...dates, dateStr] },
      });
    }
  },

  /* Quitar la recaída de HOY (el usuario se equivocó al registrar) */
  removeRelapse: (id, dateStr) => {
    if (dateStr !== todayStr()) return;
    const h = Habits.find(id);
    if (!h || h.type !== 'unhabit') return;
    const dates = ((h.type_data && h.type_data.relapse_dates) || []).filter(d => d !== dateStr);
    Habits.update(id, { type_data: { ...h.type_data, relapse_dates: dates } });
  },

  /* Días limpios: días transcurridos desde la última recaída (o desde que se creó el Unhabit).
   * Recaída hoy → 0. Recaída ayer → 1. Un Unhabit creado hoy sin recaídas → 0. */
  cleanDays: (id) => {
    const h = Habits.find(id);
    if (!h || h.type !== 'unhabit') return 0;
    const today = todayStr();
    const past = ((h.type_data && h.type_data.relapse_dates) || []).filter(d => d <= today).sort();
    const since = past.length ? past[past.length - 1] : getDateStr(h.created_date || new Date());
    return Math.max(0, daysBetween(since, today));
  },
};

/* --- Tasks ---
 * SEGURIDAD: Solo se puede editar/eliminar tareas de hoy o futuro
 */
const Tasks = {
  list: () => load(KEYS.TASKS, []),
  create: (data) => {
    const tasks = Tasks.list();
    const t = { ...data, id: uid(), completed: false, created_date: now(), updated_date: now() };
    tasks.push(t);
    save(KEYS.TASKS, tasks);
    return t;
  },
  update: (id, data) => {
    const task = Tasks.find(id);
    if (!task) return null;
    // Verificar que no sea una tarea pasada (seguridad)
    const today = todayStr();
    if (task.due_date && task.due_date < today) {
      console.warn('❌ No se puede editar una tarea pasada');
      return null;
    }
    const tasks = Tasks.list().map(t =>
      t.id === id ? { ...t, ...data, updated_date: now() } : t
    );
    save(KEYS.TASKS, tasks);
    return tasks.find(t => t.id === id);
  },
  remove: (id) => {
    const task = Tasks.find(id);
    if (!task) return false;
    // Verificar que no sea una tarea pasada (seguridad)
    const today = todayStr();
    if (task.due_date && task.due_date < today) {
      console.warn('❌ No se puede eliminar una tarea pasada');
      return false;
    }
    save(KEYS.TASKS, Tasks.list().filter(t => t.id !== id));
    return true;
  },
  toggle: (id, dateStr) => {
    const tasks = Tasks.list();
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    // Permitir toggle en cualquier fecha (solo consulta, no edición destructiva)
    const completed = !task.completed;
    Tasks.update(id, { completed, completed_date: completed ? dateStr : null });
  },
  find: (id) => Tasks.list().find(t => t.id === id),
  canEdit: (id) => {
    const task = Tasks.find(id);
    if (!task) return false;
    const today = todayStr();
    return !task.due_date || task.due_date >= today;
  },
};

/* --- Logs --- */
const Logs = {
  list: () => load(KEYS.LOGS, []),
  get: (dateStr) => Logs.list().find(l => l.date === dateStr) || null,
  upsert: (dateStr, data) => {
    const logs = Logs.list();
    const idx = logs.findIndex(l => l.date === dateStr);
    const entry = { date: dateStr, completed_habits: [], total_habits: 0, ...data };
    if (idx >= 0) {
      logs[idx] = { ...logs[idx], ...data, date: dateStr };
    } else {
      logs.push(entry);
    }
    save(KEYS.LOGS, logs);
    return logs[idx >= 0 ? idx : logs.length - 1];
  },
  toggleHabit: (habitId, dateStr) => {
    // Solo se puede marcar HOY. Pasado y futuro quedan bloqueados.
    if (dateStr !== todayStr()) return false;
    const log = Logs.get(dateStr) || { date: dateStr, completed_habits: [], total_habits: 0 };
    const ids = log.completed_habits || [];
    const newIds = ids.includes(habitId) ? ids.filter(id => id !== habitId) : [...ids, habitId];
    Logs.upsert(dateStr, { completed_habits: newIds });
    return true;
  },
  /* Foto de los hábitos programados de UN día (se guarda en el log) */
  snapshotDay: (dateStr) => {
    const habits = Habits.list();
    const due = habits.filter(h => h.active && countsForProgress(h) && isHabitDue(h, dateStr));
    // Unhábits con recaída ese día: se congelan en el log junto con el resto del día
    const relapsed = habits.filter(h => h.type === 'unhabit' && h.active &&
      ((h.type_data && h.type_data.relapse_dates) || []).includes(dateStr));
    if (!due.length && !relapsed.length && !Logs.get(dateStr)) return;     // no crear logs vacíos
    const names = {};
    due.forEach(h => { names[h.id] = h.name; });
    const relapseNames = {};
    relapsed.forEach(h => { relapseNames[h.id] = h.name; });
    Logs.upsert(dateStr, {
      scheduled_habits: due.map(h => h.id),
      names,
      total_habits: due.length,
      relapses: relapsed.map(h => h.id),
      relapse_names: relapseNames,
    });
  },
  snapshotToday: () => Logs.snapshotDay(todayStr()),

  /* Congela días pasados: crea/completa logs desde el primer hábito (máx 60 días) hasta AYER */
  closePastDays: () => {
    const habits = Habits.list();
    if (!habits.length) return;
    const today = todayStr();
    const firstHabitDate = habits.map(h => getDateStr(h.created_date || new Date())).sort()[0];
    const minDate = subDays(today, 59);
    let d = firstHabitDate > minDate ? firstHabitDate : minDate;

    const byDate = new Map(Logs.list().map(l => [l.date, l]));
    while (d < today) {
      const existing = byDate.get(d);
      if (!existing || !Array.isArray(existing.scheduled_habits)) {
        const due = habits.filter(h => h.active && countsForProgress(h) && isHabitDue(h, d));
        const names = {};
        due.forEach(h => { names[h.id] = h.name; });
        const relapsed = habits.filter(h => h.type === 'unhabit' && h.active &&
          ((h.type_data && h.type_data.relapse_dates) || []).includes(d));
        const relapseNames = {};
        relapsed.forEach(h => { relapseNames[h.id] = h.name; });
        byDate.set(d, {
          ...(existing || { date: d, completed_habits: [] }),
          scheduled_habits: due.map(h => h.id),
          names,
          total_habits: due.length,
          relapses: relapsed.map(h => h.id),
          relapse_names: relapseNames,
        });
      }
      d = addDays(d, 1);
    }
    save(KEYS.LOGS, [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)));
  },

  purgeOld: (days) => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutStr = getDateStr(cutoff);
    save(KEYS.LOGS, Logs.list().filter(l => l.date >= cutStr));
  },
};

/* --- Blocks ---
 * Nodo contenedor del canvas. Agrupa hasta 3 hábitos (mezclados de cualquier tipo).
 * { id, name, x, y, created_date, updated_date }
 * Los hábitos referencian su bloque vía habit.block_id (no al revés), así que
 * la lista de hábitos de un bloque siempre se obtiene con Habits.byBlock(id).
 */
const MAX_HABITS_PER_BLOCK = 3;

const Blocks = {
  list: () => load(KEYS.BLOCKS, []),
  create: (data) => {
    const blocks = Blocks.list();
    const b = {
      name: '',
      x: 0,
      y: 0,
      ...data,
      id: uid(),
      created_date: now(),
      updated_date: now(),
    };
    blocks.push(b);
    save(KEYS.BLOCKS, blocks);
    return b;
  },
  update: (id, data) => {
    const blocks = Blocks.list().map(b =>
      b.id === id ? { ...b, ...data, updated_date: now() } : b
    );
    save(KEYS.BLOCKS, blocks);
    return blocks.find(b => b.id === id);
  },
  remove: (id) => {
    save(KEYS.BLOCKS, Blocks.list().filter(b => b.id !== id));
    // 🔥 IMPORTANTE: Eliminar todos los hábitos asociados al bloque
    const habitsToDelete = Habits.byBlock(id).map(h => h.id);
    habitsToDelete.forEach(habitId => Habits.remove(habitId));
    // Limpiar conexiones que tocaban este bloque
    Connections.removeForNode(id, 'block');
  },
  find: (id) => Blocks.list().find(b => b.id === id),
  setPosition: (id, x, y) => Blocks.update(id, { x, y }),
  canAddHabit: (id) => Habits.byBlock(id).length < MAX_HABITS_PER_BLOCK,
};

/* --- Identities ---
 * Nodos de identidad genéricos (ya no hay distinción actual/objetivo).
 * { id, label, x, y }
 */
const Identities = {
  list: () => load(KEYS.IDENTITIES, []),
  create: (data) => {
    const identities = Identities.list();
    const i = {
      label: '',
      x: 0,
      y: 0,
      ...data,
      id: uid(),
      created_date: now(),
      updated_date: now(),
    };
    identities.push(i);
    save(KEYS.IDENTITIES, identities);
    return i;
  },
  update: (id, data) => {
    const identities = Identities.list().map(i =>
      i.id === id ? { ...i, ...data, updated_date: now() } : i
    );
    save(KEYS.IDENTITIES, identities);
    return identities.find(i => i.id === id);
  },
  remove: (id) => {
    save(KEYS.IDENTITIES, Identities.list().filter(i => i.id !== id));
    Connections.removeForNode(id, 'identity');
  },
  find: (id) => Identities.list().find(i => i.id === id),
  setPosition: (id, x, y) => Identities.update(id, { x, y }),
};

/* --- Connections (aristas del canvas) ---
 * { id, from_id, from_type: 'block'|'identity', to_id, to_type: 'block'|'identity'|'silhouette' }
 * Tipos de arista válidos:
 *   block    -> block      (bloque conecta con otro bloque)
 *   block    -> identity   (bloque conecta con un nodo de identidad)
 *   identity -> silhouette (identidad conecta con la silueta final)
 */
const Connections = {
  list: () => load(KEYS.CONNECTIONS, []),
  create: (data) => {
    const conns = Connections.list();
    const dup = conns.find(c =>
      c.from_id === data.from_id && c.to_id === data.to_id &&
      c.from_type === data.from_type && c.to_type === data.to_type
    );
    if (dup) return dup;
    const c = { ...data, id: uid(), created_date: now() };
    conns.push(c);
    save(KEYS.CONNECTIONS, conns);
    return c;
  },
  remove: (id) => {
    save(KEYS.CONNECTIONS, Connections.list().filter(c => c.id !== id));
  },
  removeForNode: (nodeId, nodeType) => {
    const conns = Connections.list().filter(c =>
      !((c.from_id === nodeId && c.from_type === nodeType) ||
        (c.to_id === nodeId && c.to_type === nodeType))
    );
    save(KEYS.CONNECTIONS, conns);
  },
  fromNode: (nodeId, nodeType) => Connections.list().filter(c => c.from_id === nodeId && c.from_type === nodeType),
  toNode: (nodeId, nodeType) => Connections.list().filter(c => c.to_id === nodeId && c.to_type === nodeType),
};

/* --- Silhouette ---
 * Nodo único, final y fijo. Representa el cuerpo (hombre/mujer según User.getGender()).
 * Solo se persiste su posición en el canvas; el dibujo SVG lo decide la UI según género.
 */
const Silhouette = {
  get: () => load(KEYS.SILHOUETTE, { x: 0, y: 0 }),
  save: (data) => save(KEYS.SILHOUETTE, data),
  setPosition: (x, y) => Silhouette.save({ ...Silhouette.get(), x, y }),
};

/* --- Canvas view state (pan/zoom persistente entre sesiones) --- */
const CanvasView = {
  get: () => load(KEYS.CANVAS_VIEW, { x: 0, y: 0, scale: 1 }),
  save: (data) => save(KEYS.CANVAS_VIEW, data),
};

/* --- Identity Report --- */
const IdentityReport = {
  get: () => load(KEYS.IDENTITY_REPORT, { lastShown: null, lastWeekPct: null }),
  save: (data) => save(KEYS.IDENTITY_REPORT, data),
};

/* --- Propósitos del día: selección fija por jornada --- */
const PurposePick = {
  get: () => load(KEYS.PURPOSE_PICK, null),     // { date: 'YYYY-MM-DD', ids: [habitId, ...] }
  save: (data) => save(KEYS.PURPOSE_PICK, data),
};


/* --- Migración de datos (se ejecuta una sola vez) --- */
const Migrations = {
  run: () => {
    if (load(KEYS.MIGRATION_V2, false)) return;

    let habits = Habits.list();

    // a) Hábitos del sistema VIEJO (nunca tuvieron la propiedad block_id) → bloque "Sin bloque"
    const legacy = habits.filter(h => !('block_id' in h));
    if (legacy.length) {
      let block = Blocks.list().find(b => b.name === 'Sin bloque');
      if (!block) block = Blocks.create({ name: 'Sin bloque', x: 0, y: 80 });
      habits = habits.map(h => ('block_id' in h) ? h : { ...h, block_id: block.id });
    }

    // b) Hábitos fantasma (block_id explícitamente null: su bloque fue borrado) → eliminar
    habits = habits.filter(h => h.block_id !== null);

    // c) Valores por defecto de los campos nuevos
    habits = habits.map(h => ({
      type: 'habito',
      type_data: {},
      rest_dates: [],
      paused: false,
      paused_from: null,
      paused_until: null,
      ...h,
    }));

    save(KEYS.HABITS, habits);
    save(KEYS.MIGRATION_V2, true);
  },
};
