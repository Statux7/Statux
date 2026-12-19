/**
 * progress.js — Rachas y niveles (estado persistente y reglas)
 *
 * RACHA = constancia diaria. NIVEL = progresión y compromiso. Se calculan por separado:
 *   - Racha: un día se "mantiene" si se completa al menos STREAK_MIN hábito (limitado a los programados).
 *   - Nivel: para CONSERVARLO hay que completar LEVEL_REQ[nivel] hábitos (limitado a los programados).
 *     Para SUBIR hay que completar la exigencia del nivel siguiente (sin limitar) LEVEL_UP_DAYS días seguidos.
 *     Si no se conserva, baja UN nivel por jornada fallida (Iniciado no baja), pero la racha NO se pierde
 *     mientras se haya cumplido el mínimo de racha.
 *
 * El estado se actualiza SOLO al cerrar una jornada (días anteriores a hoy), una sola vez por día
 * (last_evaluated), a partir de los datos congelados de cada día. Recargar, cambiar de página o
 * reabrir la app no duplica incrementos ni reinicios. Hoy solo se "previsualiza" (streakView).
 * Cuentan solo los hábitos que suman al progreso (countsForProgress) y los Habitóds hechos
 * (solo para el total). Los Unhabits no cuentan.
 * Requiere storage.js y utils.js cargados antes.
 */
/* global load, save, Logs, Habits, getDayStats, todayStr, subDays, addDays, getDateStr */

const Progress = (() => {
  const KEY = 'habitos_progress';
  const LEVELS = [null, 'Iniciado', 'Básico', 'Intermedio', 'Avanzado', 'Maestro'];
  const LEVEL_REQ = [null, 1, 2, 2, 3, 4];     // hábitos al día para CONSERVAR cada nivel
  const LEVEL_UP_DAYS = 5;                      // jornadas seguidas para SUBIR de nivel
  const STREAK_MIN = 1;                         // hábitos al día para mantener la racha
  const MAX_EVENTS = 30;

  function defaults() {
    return {
      version: 1,
      level: 1, rise_count: 0,
      highest_level: 1, level_run: 0, best_level_run: 0,   // "racha de nivel"
      streak: 0, best_streak: 0,
      total_completed: 0,
      last_evaluated: null,                     // última jornada ya contabilizada ('YYYY-MM-DD')
      last_result: 'neutral',                   // 'maintained' | 'lost' | 'neutral'
      events: [],                               // { date, type: level_up | level_down | streak_lost, ... }
    };
  }

  function get() { return { ...defaults(), ...load(KEY, {}) }; }
  function persist(s) { save(KEY, s); }

  /* Regla de UNA jornada cerrada. Función pura: (estado, jornada) → estado nuevo.
   * day = { date, total (hábitos programados que suman), completed, habitodDone } */
  function applyDay(state, day) {
    const s = { ...state, events: [...state.events] };
    s.last_evaluated = day.date;
    s.total_completed += day.completed + day.habitodDone;

    // Sin hábitos programados: jornada neutra (ni suma ni rompe racha, ni toca el nivel)
    if (day.total === 0) { s.last_result = 'neutral'; return s; }

    // ── Racha ──
    if (day.completed >= Math.min(STREAK_MIN, day.total)) {
      s.streak += 1;
      s.best_streak = Math.max(s.best_streak, s.streak);
      s.last_result = 'maintained';
    } else {
      if (s.streak > 0) s.events.push({ date: day.date, type: 'streak_lost', value: s.streak });
      s.streak = 0;
      s.last_result = 'lost';
    }

    // ── Nivel ──
    const from = s.level;
    const keepNeed = Math.min(LEVEL_REQ[from], day.total);          // conservar: limitado a lo programado
    if (day.completed < keepNeed) {
      s.level = Math.max(1, from - 1);                              // un nivel por jornada fallida
      s.rise_count = 0;
    } else if (from < 5 && day.completed >= LEVEL_REQ[from + 1]) {  // subir: exigencia del siguiente SIN limitar
      s.rise_count += 1;
      if (s.rise_count >= LEVEL_UP_DAYS) { s.level = from + 1; s.rise_count = 0; }
    } else {
      s.rise_count = 0;
    }
    if (s.level !== from) {
      s.events.push({ date: day.date, type: s.level > from ? 'level_up' : 'level_down', from, to: s.level });
    }

    // ── Racha de nivel: días seguidos en el nivel más alto alcanzado ──
    if (s.level > s.highest_level) {
      s.highest_level = s.level; s.level_run = 1; s.best_level_run = 1;
    } else if (s.level === s.highest_level) {
      s.level_run += 1; s.best_level_run = Math.max(s.best_level_run, s.level_run);
    } else {
      s.level_run = 0;
    }

    s.events = s.events.slice(-MAX_EVENTS);
    return s;
  }

  function habitodDoneOn(habits, date) {
    return habits.filter(h => h.type === 'habitod' &&
      ((h.type_data && h.type_data.done_dates) || []).includes(date)).length;
  }

  function dayInfo(date, logs, habits) {
    const st = getDayStats(logs, habits, date);
    return { date, total: st.total, completed: st.completed, habitodDone: habitodDoneOn(habits, date) };
  }

  /* Contabiliza todas las jornadas cerradas pendientes (hasta AYER). Idempotente. */
  function evaluatePastDays() {
    const logs = Logs.list();
    const habits = Habits.list();
    const yesterday = subDays(todayStr(), 1);
    let state = get();

    let from;
    if (state.last_evaluated) {
      from = addDays(state.last_evaluated, 1);
    } else {
      const logDates = logs.map(l => l.date).filter(d => d <= yesterday).sort();
      const created = habits.map(h => getDateStr(h.created_date || new Date())).sort();
      from = [logDates[0], created[0]].filter(Boolean).sort()[0];
      if (!from) return state;
    }

    let changed = false;
    let guard = 0;
    for (let d = from; d <= yesterday && guard++ < 400; d = addDays(d, 1)) {
      state = applyDay(state, dayInfo(d, logs, habits));
      changed = true;
    }
    if (changed) persist(state);
    return state;
  }

  /* ── Vista de HOY (no modifica el estado) ── */
  function streakView(logs, habits) {
    const s = get();
    const today = todayStr();
    const st = getDayStats(logs, habits, today);
    const achieved = st.total > 0 && st.completed >= Math.min(STREAK_MIN, st.total);
    const current = s.streak + (achieved ? 1 : 0);
    let status = 'vigente';                                   // pendiente: se conserva el número, nunca 0 antes de tiempo
    if (st.total === 0) status = 'sin-habitos';
    else if (achieved) status = 'mantenida';
    else if (s.streak === 0 && s.last_result === 'lost' && s.last_evaluated === subDays(today, 1)) status = 'perdida';
    return { current, best: Math.max(s.best_streak, current), status };
  }

  function levelView(logs, habits) {
    const s = get();
    const st = getDayStats(logs, habits, todayStr());
    return {
      level: s.level, label: LEVELS[s.level],
      keepRaw: LEVEL_REQ[s.level],                            // exigencia del nivel
      keep: Math.min(LEVEL_REQ[s.level], st.total),           // exigencia real de hoy (limitada a lo programado)
      next: s.level < 5 ? LEVEL_REQ[s.level + 1] : null,
      riseCount: s.rise_count, riseDays: LEVEL_UP_DAYS,
      completed: st.completed, scheduled: st.total,
      highest: s.highest_level, levelRun: s.level_run, bestLevelRun: s.best_level_run,
    };
  }

  /* Total de hábitos completados desde el principio (lo ya contabilizado + hoy) */
  function totalCompleted(logs, habits) {
    const s = get();
    const today = todayStr();
    return s.total_completed + getDayStats(logs, habits, today).completed + habitodDoneOn(habits, today);
  }

  /* Vuelve a calcularlo todo desde los registros disponibles */
  function rebuild() { persist(defaults()); return evaluatePastDays(); }
  function reset() { persist(defaults()); }

  /* Solo para pruebas (panel DEV): sube/baja el nivel sin tocar la racha */
  function devShiftLevel(delta) {
    const s = get();
    s.level = Math.max(1, Math.min(5, s.level + delta));
    s.rise_count = 0;
    if (s.level > s.highest_level) { s.highest_level = s.level; s.level_run = 0; s.best_level_run = 0; }
    persist(s);
    return s;
  }

  return {
    LEVELS, LEVEL_REQ, LEVEL_UP_DAYS, STREAK_MIN,
    get, applyDay, evaluatePastDays, streakView, levelView, totalCompleted, rebuild, reset, devShiftLevel,
  };
})();
