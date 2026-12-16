/**
 * utils.js — Utilidades compartidas
 */

/* --- Date helpers --- */
function getDateStr(date) {
  // Si ya es 'YYYY-MM-DD', devolver tal cual (evita desfase por zona horaria)
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;   // FECHA LOCAL, no UTC
}

function daysBetween(fromStr, toStr) {
  const a = new Date(fromStr + 'T00:00:00');
  const b = new Date(toStr + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

function isDevMode() {
  return typeof DevTools !== 'undefined' && DevTools.enabled === true;
}

function todayStr() {
  const d = new Date();
  if (isDevMode()) d.setDate(d.getDate() + DevTools.dayOffset());   // viaje en el tiempo (solo DEV)
  return getDateStr(d);
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return getDateStr(d);
}

function subDays(dateStr, n) {
  return addDays(dateStr, -n);
}

function getDayOfWeek(dateStr) {
  return new Date(dateStr + 'T00:00:00').getDay();
}

/* --- Habit scheduling --- */
/* Solo estos tipos suman al porcentaje de progreso (habitod y unhabit quedan fuera por ahora). */
function countsForProgress(h) {
  return h.type !== 'unhabit' && h.type !== 'habitod';
}

/* Etiqueta del ítem actual de un Habitór (o null) */
function habitorItemLabel(h) {
  const td = (h && h.type_data) || {};
  const it = (td.items || []).find(x => x.id === td.current_item_id);
  return it ? it.label : null;
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* --- Habitód: acción programada con recordatorio --- */

function isHabitPausedOn(h, dateStr) {
  if (!h.paused) return false;
  return dateStr >= (h.paused_from || '0000-00-00') && dateStr <= (h.paused_until || '9999-12-31');
}

/* Primera fecha posterior a dateStr cuyo día de la semana (0=dom … 6=sáb) esté en `days` */
function weekdayAfter(days, dateStr) {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(dateStr, i);
    if (days.includes(getDayOfWeek(d))) return d;
  }
  return null;
}

function weekdayOnOrAfter(days, dateStr) {
  return days.includes(getDayOfWeek(dateStr)) ? dateStr : weekdayAfter(days, dateStr);
}

/* Primera aparición: modo 'interval' empieza en fromStr; modo 'weekdays' en el primer día elegido */
function habitodFirstDue(td, fromStr) {
  return td.schedule_mode === 'weekdays' ? weekdayOnOrAfter(td.weekdays || [], fromStr) : fromStr;
}

/* Siguiente aparición tras completarlo hoy */
function habitodNextAfterDone(td, today) {
  return td.schedule_mode === 'weekdays'
    ? weekdayAfter(td.weekdays || [], today)
    : addDays(today, Math.max(1, parseInt(td.every_days, 10) || 1));
}

/* Siguiente aparición tras dejar vencer el plazo (mantiene el ritmo original) */
function habitodNextAfterMissed(td, dueStr) {
  return td.schedule_mode === 'weekdays'
    ? weekdayAfter(td.weekdays || [], dueStr)
    : addDays(dueStr, Math.max(1, parseInt(td.every_days, 10) || 1));
}

/* Estado de un Habitód HOY:
 *   idle    → todavía no toca (daysUntil)
 *   due     → toca hoy
 *   overdue → venció pero sigue en el plazo de insistencia (daysLeft = días que quedan)
 *   done    → ya se hizo hoy (se puede deshacer hoy)
 *   expired → el plazo terminó; Habits.advanceHabitods() lo registra como omitido */
function habitodStatus(h, today) {
  const td = h.type_data || {};
  if (h.type !== 'habitod' || !h.active || !td.next_due) return { state: 'idle' };
  if (td.last_done && td.last_done.date === today) return { state: 'done' };
  if (isHabitPausedOn(h, today)) return { state: 'idle' };
  const persist = Math.max(0, parseInt(td.persist_days, 10) || 0);
  if (today < td.next_due) return { state: 'idle', daysUntil: daysBetween(today, td.next_due) };
  if (today === td.next_due) return { state: 'due', daysLeft: persist };
  const late = daysBetween(td.next_due, today);
  if (late <= persist) return { state: 'overdue', daysLeft: persist - late, late };
  return { state: 'expired' };
}

/* Habitóds que hay que mostrar hoy (toca / pendiente / hecho hoy), en ese orden */
function habitodRows(habits, today) {
  const order = { due: 0, overdue: 1, done: 2 };
  return habits
    .filter(h => h.type === 'habitod' && h.active)
    .map(h => ({ habit: h, status: habitodStatus(h, today) }))
    .filter(r => r.status.state in order)
    .sort((a, b) => order[a.status.state] - order[b.status.state]);
}

/* Texto corto del estado para las listas */
function habitodSubtitle(status) {
  if (status.state === 'done') return 'hecho hoy';
  if (status.state === 'due') return 'toca hoy';
  const n = status.daysLeft;
  return n === 0 ? 'pendiente · último día' : `pendiente · quedan ${n} ${n === 1 ? 'día' : 'días'}`;
}


/* --- Unhabits: efecto en la identidad --- */
const UNHABIT_PENALTY = 8;        // puntos (%) que resta CADA recaída a las identidades conectadas
const UNHABIT_WINDOW_DAYS = 7;    // misma ventana que la consistencia de identidad

/* Recaídas de los unhábits dados dentro de los últimos `days` días (hoy incluido) */
function countRelapses(unhabits, days) {
  const today = todayStr();
  const from = subDays(today, days - 1);
  let n = 0;
  unhabits.forEach(h => {
    ((h.type_data && h.type_data.relapse_dates) || []).forEach(d => {
      if (d >= from && d <= today) n++;
    });
  });
  return n;
}


function isHabitDue(habit, dateStr) {
  if (!habit.active) return false;

  // No existía todavía en esa fecha
  if (habit.created_date && dateStr < getDateStr(habit.created_date)) return false;

  // Hábito pausado (bloqueador)
  if (habit.paused) {
    const from = habit.paused_from || '0000-00-00';
    const until = habit.paused_until || '9999-12-31';
    if (dateStr >= from && dateStr <= until) return false;
  }

  // Día de descanso elegido por el usuario
  if ((habit.rest_dates || []).includes(dateStr)) return false;

  const dow = getDayOfWeek(dateStr);
  switch (habit.frequency) {
    case 'daily': return true;
    case 'weekdays': return dow >= 1 && dow <= 5;
    case 'weekends': return dow === 0 || dow === 6;
    case 'custom': return (habit.custom_days || []).includes(dow);
    default: return true;
  }
}



/* Recaídas de unhábits en una fecha (cálculo en vivo con los hábitos actuales) */
function liveRelapseCount(habits, dateStr) {
  return habits.filter(h => h.type === 'unhabit' && h.active &&
    ((h.type_data && h.type_data.relapse_dates) || []).includes(dateStr)).length;
}

/* Estadística de UN día.
 * Días pasados: usa la foto guardada en el log (hábitos programados y recaídas) → inmutable.
 * Hoy y futuro: calcula con los hábitos actuales.
 * Cada recaída de un Unhabit resta UNHABIT_PENALTY puntos al porcentaje del día
 * (solo si ese día había hábitos programados). `completed`/`total` NO se tocan:
 * la racha sigue dependiendo únicamente de los hábitos completados. */
function getDayStats(logs, habits, dateStr) {
  const today = todayStr();
  const log = logs.find(l => l.date === dateStr) || null;
  const frozen = dateStr < today && log && Array.isArray(log.scheduled_habits);
  const scheduledIds = frozen
    ? log.scheduled_habits
    : getActiveHabitsForDate(habits, dateStr).map(h => h.id);
  const completedSet = new Set(log ? (log.completed_habits || []) : []);
  const completed = scheduledIds.filter(id => completedSet.has(id)).length;
  const total = scheduledIds.length;

  const relapses = (dateStr < today && log && Array.isArray(log.relapses))
    ? log.relapses.length
    : liveRelapseCount(habits, dateStr);

  const basePct = total > 0 ? (completed / total) * 100 : 0;
  const rawPct = total > 0 ? Math.max(0, basePct - UNHABIT_PENALTY * relapses) : 0;
  return {
    scheduledIds, completed, total, relapses,
    pct: Math.round(rawPct),
    effective: total > 0 ? (total * rawPct) / 100 : 0,
    log,
  };
}

function getActiveHabitsForDate(habits, dateStr) {
  return habits.filter(h => h.active && countsForProgress(h) && isHabitDue(h, dateStr));
}

/* --- Analytics --- */
/* days = cuántos días; offset = cuántos días saltar hacia atrás desde hoy */
function calculateConsistency(logs, habits, days, offset = 0) {
  if (!habits.length) return 0;
  const today = todayStr();
  let total = 0, done = 0;
  for (let i = offset; i < offset + days; i++) {
    const st = getDayStats(logs, habits, subDays(today, i));
    total += st.total;
    done += st.effective;
  }
  return total === 0 ? 0 : Math.round((done / total) * 100);
}

function calculateStreak(logs, habits) {
  if (!habits.length) return 0;
  const today = todayStr();
  let streak = 0;
  let d = today;
  for (let guard = 0; guard < 400; guard++) {      // tope: nunca bucle infinito
    const st = getDayStats(logs, habits, d);
    if (st.total === 0) { d = subDays(d, 1); continue; }   // día sin hábitos programados: ni suma ni rompe
    const ok = st.completed > 0 && (st.completed / st.total) >= 0.5;
    if (!ok) {
      if (d === today) { d = subDays(d, 1); continue; }    // hoy aún no termina: no rompe la racha
      break;
    }
    streak++;
    d = subDays(d, 1);
  }
  return streak;
}

function getTrend(logs, habits) {
  // Se excluye HOY (el día no ha terminado): reciente = ayer y los 2 días previos
  const recent = calculateConsistency(logs, habits, 3, 1);
  const older = calculateConsistency(logs, habits, 4, 4);
  if (recent > older + 5) return { symbol: '↑', direction: 'up' };
  if (recent < older - 5) return { symbol: '↓', direction: 'down' };
  return { symbol: '→', direction: 'stable' };
}

function getOperationalStatus(pct) {
  if (pct >= 85) return { label: 'Excelente', cls: 'status-excellent' };
  if (pct >= 65) return { label: 'Operativo', cls: 'status-good' };
  if (pct >= 40) return { label: 'Regular', cls: 'status-regular' };
  return { label: 'Crítico', cls: 'status-bad' };
}

function getDomainLevel(pct) {
  if (pct >= 90) return { label: 'Maestro', level: 5 };
  if (pct >= 75) return { label: 'Avanzado', level: 4 };
  if (pct >= 55) return { label: 'Intermedio', level: 3 };
  if (pct >= 35) return { label: 'Básico', level: 2 };
  return { label: 'Iniciado', level: 1 };
}

/* Umbrales de análisis. En DEV se relajan al mínimo para poder probar sin esperar. */
function analysisThresholds() {
  return isDevMode() ? { minAge: 0, minDue: 1 } : { minAge: 3, minDue: 3 };
}

/* Tasa por hábito en los últimos N días (SIN contar hoy: el día no ha terminado) */
function getHabitRates(logs, habits, windowDays) {
  const today = todayStr();
  return habits.filter(h => h.active && countsForProgress(h)).map(h => {
    let due = 0, done = 0;
    for (let i = 1; i <= windowDays; i++) {
      const st = getDayStats(logs, habits, subDays(today, i));
      if (!st.scheduledIds.includes(h.id)) continue;
      due++;
      if (st.log && (st.log.completed_habits || []).includes(h.id)) done++;
    }
    const ageDays = h.created_date ? daysBetween(getDateStr(h.created_date), today) : 999;
    return { habit: h, due, done, rate: due > 0 ? Math.round((done / due) * 100) : 0, ageDays };
  });
}

function getMostConsistentHabit(logs, habits) {
  const rates = getHabitRates(logs, habits, 14).filter(r => r.due > 0);
  if (!rates.length) return null;
  return rates.reduce((a, b) => (b.rate > a.rate || (b.rate === a.rate && b.due > a.due)) ? b : a);
}

function getMostAbandonedHabit(logs, habits) {
  const { minAge, minDue } = analysisThresholds();
  const rates = getHabitRates(logs, habits, 14).filter(r => r.ageDays >= minAge && r.due >= minDue);
  if (!rates.length) return null;
  return rates.reduce((a, b) => b.rate < a.rate ? b : a);
}

/* --- Identity weekly report --- */
function getWeeklyIdentityReport(logs, habits) {
  const reportData = IdentityReport.get();
  if (!reportData) return null;

  const now = todayStr();
  const daysSinceLast = reportData.lastShown
    ? Math.floor((new Date(now) - new Date(reportData.lastShown)) / 86400000)
    : 999;

  if (daysSinceLast < 7) return null;

  const connectedHabits = habits.filter(h => h.target_identity_ids && h.target_identity_ids.length > 0);
  if (!connectedHabits.length) return null;

  const thisWeekPct = calculateConsistency(logs, connectedHabits, 7);
  const lastWeekPct = reportData.lastWeekPct || thisWeekPct;
  const diff = thisWeekPct - lastWeekPct;

  IdentityReport.save({ lastShown: now, lastWeekPct: thisWeekPct });

  const arrow = diff > 0 ? 'más' : diff < 0 ? 'menos' : 'igual de';
  const absDiff = Math.abs(Math.round(diff));

  return `Esta semana estuviste ${absDiff > 0 ? absDiff + '% ' : ''}${arrow} consistente que la semana anterior. Persistencia: ${thisWeekPct}%.`;
}

/* --- Data maturity --- */
/**
 * Nivel de madurez del sistema (0–3).
 * 0 = observando (menos de 3 días de antigüedad)
 * 1 = tendencia  (3+ días)
 * 2 = alertas y "más abandonado" (3+ días y 2+ días con actividad)
 * 3 = informe de identidad (14+ días y 10+ días con actividad)
 * En modo DEV siempre devuelve 3.
 *
 * "Registro válido" = día en que completed_habits.length > 0
 */
function getDataMaturity(logs, habits) {
  if (isDevMode()) return 3;     // DEV: análisis siempre desbloqueado
  if (!habits.length) return 0;
  const today = todayStr();
  const oldestStr = habits.map(h => getDateStr(h.created_date || new Date())).sort()[0];
  const daysSinceStart = daysBetween(oldestStr, today);
  const validDays = new Set(
    logs.filter(l => l.completed_habits && l.completed_habits.length > 0).map(l => l.date)
  ).size;

  if (daysSinceStart >= 14 && validDays >= 10) return 3;
  if (daysSinceStart >= 3 && validDays >= 2) return 2;
  if (daysSinceStart >= 3) return 1;
  return 0;
}

/**
 * Devuelve true si la madurez es >= level.
 * level 1 = básico (tendencia, racha)
 * level 2 = alertas y hábito más abandonado
 * level 3 = informe de identidad
 */
/**
 * Cuenta el tiempo que falta para cumplir los dos requisitos del análisis:
 * antigüedad y días distintos con actividad válida.
 */
function getDaysRemainingToMaturity(logs, habits) {
  if (!habits.length) {
    return { daysRemaining: 3, validDaysRemaining: 2, message: 'Crea un hábito para comenzar a reunir datos.' };
  }
  const today = todayStr();
  const oldestStr = habits.map(h => getDateStr(h.created_date || new Date())).sort()[0];
  const daysSinceStart = daysBetween(oldestStr, today);
  const daysRemaining = Math.max(0, 3 - daysSinceStart);
  const validDays = new Set(
    logs
      .filter(l => l.date <= today && (l.completed_habits || []).some(id => habits.some(h => h.id === id)))
      .map(l => l.date)
  ).size;
  const validDaysRemaining = Math.max(0, 2 - validDays);
  if (daysRemaining === 0 && validDaysRemaining === 0) {
    return { daysRemaining, validDaysRemaining, message: 'El análisis está listo.' };
  }
  const parts = [];
  if (daysRemaining > 0) parts.push(`disponible en ${daysRemaining} ${daysRemaining === 1 ? 'día' : 'días'}`);
  if (validDaysRemaining > 0) parts.push(`faltan ${validDaysRemaining} ${validDaysRemaining === 1 ? 'día' : 'días'} con actividad registrada`);
  return { daysRemaining, validDaysRemaining, message: `Análisis ${parts.join('; ')}.` };
}

function hasMaturity(logs, habits, level) {
  return getDataMaturity(logs, habits) >= level;
}

/* --- Format helpers --- */
function formatPriority(p) {
  const map = { critical: 'Crítica', high: 'Alta', medium: 'Media', low: 'Baja' };
  return map[p] || p;
}

function formatFrequency(f) {
  const map = { daily: 'Diario', weekdays: 'Lun-Vie', weekends: 'Sáb-Dom', custom: 'Custom' };
  return map[f] || f;
}

/* --- DOM helpers --- */
function el(id) { return document.getElementById(id); }
function qs(sel, ctx) { return (ctx || document).querySelector(sel); }
function qsa(sel, ctx) { return [...(ctx || document).querySelectorAll(sel)]; }

function setHTML(id, html) {
  const e = el(id);
  if (e) e.innerHTML = html;
}

function setText(id, text) {
  const e = el(id);
  if (e) e.textContent = text;
}

function show(id) { const e = el(id); if (e) e.classList.remove('hidden'); }
function hide(id) { const e = el(id); if (e) e.classList.add('hidden'); }

function openModal(id) { const e = el(id); if (e) e.classList.remove('hidden'); }
function closeModal(id) { const e = el(id); if (e) e.classList.add('hidden'); }
