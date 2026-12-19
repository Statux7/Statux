/**
 * dashboard.js — Lógica del Dashboard
 */
/* global Habits, Tasks, Logs, User, el, setText, show, hide, todayStr, subDays, calculateConsistency, getOperationalStatus, getTrend, getMostConsistentHabit, getMostAbandonedHabit, getActiveHabitsForDate, getDayStats, hasMaturity, getDataMaturity, getWeeklyIdentityReport, getDaysRemainingToMaturity, isHabitDue, getHabitRates, analysisThresholds, PurposePick, habitorItemLabel, escapeHtml, habitodRows, habitodSubtitle, Progress */

const Dashboard = (() => {

  /* Texto del estado de la racha de HOY */
  const STREAK_LABEL = {
    vigente: 'en juego',
    mantenida: 'mantenida',
    perdida: 'perdida',
    'sin-habitos': 'sin hábitos hoy',
  };

  /* ── Frases del día ──
   * Lee phrases.json del mismo directorio. La frase cambia cada día
   * y, si el archivo falta, la tarjeta se oculta sin mostrar error.
   */
  let _phrases = null;
  let _phraseLoadPromise = null;

  function renderPhrase() {
    const block = el('phrase-block');
    const phraseEl = el('phrase-text');
    const authorEl = el('phrase-author');
    if (!block || !phraseEl || !authorEl) return;

    if (_phrases) {
      _applyPhrase(_phrases, block, phraseEl, authorEl);
      return;
    }
    if (_phraseLoadPromise) return;

    _phraseLoadPromise = fetch('./phrases.json')
      .then(r => { if (!r.ok) throw new Error('not found'); return r.json(); })
      .then(data => {
        if (!Array.isArray(data) || !data.length) throw new Error('empty');
        _phrases = data;
        _applyPhrase(_phrases, block, phraseEl, authorEl);
      })
      .catch(() => block.classList.add('hidden'));
  }

  function _applyPhrase(phrases, block, phraseEl, authorEl) {
    const start = new Date(new Date().getFullYear(), 0, 0);
    const dayOfYear = Math.floor((Date.now() - start) / 86400000);
    const phrase = phrases[dayOfYear % phrases.length] || {};
    phraseEl.textContent = phrase.text || '';
    authorEl.textContent = phrase.author || '';
    block.classList.remove('hidden');
  }

  function render() {
    const confirmDeleteButton = el('btn-confirm-delete');
    if (confirmDeleteButton) {
      confirmDeleteButton.onclick = () => {
        if (Habitos._pendingDeleteFn) {
          Habitos._pendingDeleteFn();
          Habitos._pendingDeleteFn = null;
        }
        const confirmModal = el('modal-confirm');
        if (confirmModal) confirmModal.classList.add('hidden');
      };
    }

    const habits = Habits.list();
    const tasks = Tasks.list();
    const logs = Logs.list();
    const username = User.get() || '';
    const today = todayStr();

    // Subtitle
    const d = new Date();
    const dateLabel = d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.');
    setText('dashboard-subtitle', `${dateLabel} — ${getGreeting(username)}`);
    renderPhrase();

    const hasData = habits.length > 0 || logs.length > 0;

    if (!hasData) {
      show('dashboard-empty');
      hide('dashboard-content');
      return;
    }

    hide('dashboard-empty');
    show('dashboard-content');

    const consistency = calculateConsistency(logs, habits, 7);
    const sv = Progress.streakView(logs, habits);
    const lv = Progress.levelView(logs, habits);
    const status = getOperationalStatus(consistency);
    const trend = getTrend(logs, habits);
    const best = getMostConsistentHabit(logs, habits);
    const worst = getMostAbandonedHabit(logs, habits);

    // Status widget
    const mcStatus = el('mc-status');
    mcStatus.className = 'metric-card ' + status.cls;
    setText('mc-status-val', status.label);

    setText('mc-consistency', consistency + '%');
    setText('mc-streak', sv.current);
    setText('mc-streak-sub', `${sv.current === 1 ? 'día' : 'días'} · ${STREAK_LABEL[sv.status]}`);
    setText('mc-streak-total', Progress.totalCompleted(logs, habits));
    if (hasMaturity(logs, habits, 1)) {
      setText('mc-trend', trend.symbol);
      setText('mc-trend-sub', trend.direction === 'up' ? 'Mejorando' : trend.direction === 'down' ? 'Decayendo' : 'Estable');
    } else {
      setText('mc-trend', '·');
      setText('mc-trend-sub', 'Observando');
    }
    setText('mc-domain', lv.label);
    setText('mc-domain-sub', `Nivel ${lv.level}/5 · exige ${lv.keepRaw}/día`);

    if (!hasMaturity(logs, habits, 1)) {
      setText('mc-best', '—');
      setText('mc-best-sub', 'Observando...');
    } else if (best) {
      setText('mc-best', best.habit.name);
      setText('mc-best-sub', best.rate + '%');
    } else {
      setText('mc-best', '—');
      setText('mc-best-sub', '—');
    }

    if (!hasMaturity(logs, habits, 2)) {
      setText('mc-worst', '—');
      setText('mc-worst-sub', 'Observando...');
    } else if (worst) {
      setText('mc-worst', worst.habit.name);
      setText('mc-worst-sub', worst.rate + '%');
    } else {
      setText('mc-worst', '—');
      setText('mc-worst-sub', '—');
    }

    renderWeeklyChart(logs, habits);
    renderAlerts(logs, habits);
    renderTodayHabits(habits, logs, today);
    renderTodayTasks(tasks, today);
    renderIdentityReport(logs, habits);
    renderPurposeBlock(habits);
  }

  function getGreeting(name) {
    const greetings = [
      n => `Bienvenido de nuevo, ${n}.`,
      n => `Estado operativo listo, ${n}.`,
      n => `Dominio activo, ${n}.`,
      n => `Sistema iniciado, ${n}.`,
      n => `Disciplina en curso, ${n}.`,
    ];
    const idx = name.charCodeAt ? name.charCodeAt(0) % greetings.length : 0;
    return greetings[idx](name);
  }

  function renderWeeklyChart(logs, habits) {
    const chart = el('weekly-chart');
    if (!chart) return;
    const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const today = todayStr();
    let html = '';

    for (let i = 6; i >= 0; i--) {
      const d = subDays(today, i);
      const st = getDayStats(logs, habits, d);
      const pct = st.pct;

      const isToday = d === today;
      const fillCls = isToday ? 'today' : pct >= 70 ? 'good' : pct >= 40 ? 'ok' : '';
      const dow = getDayOfWeek(d);

      html += `
        <div class="chart-bar-wrap">
          <div class="chart-bar-bg">
            <div class="chart-bar-fill ${fillCls}" style="height:${pct}%; transition: height 0.8s cubic-bezier(0.34, 1.56, 0.64, 1);"></div>
          </div>
          <span class="chart-bar-label">${days[dow]}</span>
        </div>`;
    }

    chart.innerHTML = html;
  }

  function renderAlerts(logs, habits) {
    const list = el('alerts-list');
    if (!list) return;
    if (!hasMaturity(logs, habits, 2)) {
      const maturityInfo = getDaysRemainingToMaturity(logs, habits);
      list.innerHTML = `<p class="no-alerts maturity-msg">${maturityInfo.message}</p>`;
      return;
    }
    const alerts = generateAlerts(logs, habits);
    if (!alerts.length) {
      list.innerHTML = '<p class="no-alerts">Sin alertas activas.</p>';
      return;
    }
    list.innerHTML = alerts.map(a => `<div class="alert-item">${a}</div>`).join('');
  }

  function generateAlerts(logs, habits) {
    const alerts = [];
    const { minAge, minDue } = analysisThresholds();
    const recent = calculateConsistency(logs, habits, 3, 1);   // sin contar hoy
    const older = calculateConsistency(logs, habits, 4, 4);
    if (older > 0 && recent < older - 20) {
      alerts.push(`⚠ Descenso de consistencia: ${older}% → ${recent}% en los últimos días.`);
    }
    getHabitRates(logs, habits, 7).forEach(r => {
      if (r.ageDays >= minAge && r.due >= minDue && r.done === 0) {
        alerts.push(`↓ "${r.habit.name}" sin completar en ${r.due} días hábiles.`);
      }
    });
    return alerts.slice(0, 4);
  }

  function renderTodayHabits(habits, logs, today) {
    const container = el('today-habits');
    if (!container) return;
    const todayLog = logs.find(l => l.date === today);
    const completedIds = todayLog ? (todayLog.completed_habits || []) : [];
    const dueHabits = getActiveHabitsForDate(habits, today);
    const unhabits = habits.filter(h => h.type === 'unhabit' && h.active);
    const habitodList = habitodRows(habits, today);

    if (!dueHabits.length && !unhabits.length && !habitodList.length) {
      container.innerHTML = '<p class="today-empty">No hay rutinas para hoy.</p>';
      return;
    }

    container.innerHTML = dueHabits.map(h => {
      const done = completedIds.includes(h.id);
      return `
        <div class="today-item ${done ? 'completed' : ''}" data-id="${h.id}" data-type="habit">
          <div class="today-check">${done ? '✓' : ''}</div>
          <span class="today-item-name">${h.name}</span>
          ${(h.type === 'habitor' && habitorItemLabel(h)) ? `<span class="habitor-today">${escapeHtml(habitorItemLabel(h))}</span>` : ''}
          <span class="priority-dot ${h.priority || 'medium'}"></span>
        </div>`;
    }).join('');

    container.querySelectorAll('.today-item[data-type="habit"]').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.id;
        const activeHabits = Habits.list().filter(h => h.active);
        Logs.toggleHabit(id, today, activeHabits.length);
        render();
      });
    });

    // ── Habitóds: toca hoy / pendiente / hecho hoy ──
    if (habitodList.length) {
      const hsep = document.createElement('div'); hsep.className = 'focus-day-separator';
      const hlabel = document.createElement('span'); hlabel.className = 'focus-day-separator-label'; hlabel.textContent = 'HABITÓDS';
      hsep.appendChild(hlabel); container.appendChild(hsep);
      habitodList.forEach(({ habit: h, status }) => container.appendChild(buildHabitodRow(h, status)));
    }

    // ── Unhábits: botón "Ocurrió" / "Deshacer" y días limpios (igual que en el Focus Day) ──
    if (unhabits.length) {
      const sep = document.createElement('div');
      sep.className = 'focus-day-separator';
      const sepLabel = document.createElement('span');
      sepLabel.className = 'focus-day-separator-label';
      sepLabel.textContent = 'UNHÁBITS';
      sep.appendChild(sepLabel);
      container.appendChild(sep);
      unhabits.forEach(h => container.appendChild(buildUnhabitRow(h, today)));
    }
  }

  function buildHabitodRow(h, status) {
    const done = status.state === 'done';
    const row = document.createElement('div'); row.className = 'today-item habitod-row' + (done ? ' completed' : '');
    row.dataset.type = 'habitod'; row.dataset.id = h.id;
    const check = document.createElement('div'); check.className = 'today-check'; check.textContent = done ? '✓' : '';
    const text = document.createElement('div'); text.className = 'habitod-text';
    const name = document.createElement('span'); name.className = 'today-item-name'; name.textContent = h.name || ''; text.appendChild(name);
    if (!done) { const msg = document.createElement('span'); msg.className = 'habitod-msg'; msg.textContent = (h.type_data && h.type_data.message) || ''; text.appendChild(msg); }
    const info = document.createElement('span'); info.className = 'unhabit-clean-days'; info.textContent = habitodSubtitle(status);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'focus-day-relapse-btn'; btn.textContent = done ? 'Deshacer' : 'Hecho';
    btn.addEventListener('click', e => { e.stopPropagation(); if (done) Habits.undoHabitod(h.id); else Habits.completeHabitod(h.id); render(); });
    row.append(check, text, info, btn); return row;
  }

  function buildUnhabitRow(h, today) {
    const relapsed = ((h.type_data && h.type_data.relapse_dates) || []).includes(today);
    const row = document.createElement('div');
    row.className = 'today-item unhabit-row' + (relapsed ? ' relapsed' : '');
    row.dataset.type = 'unhabit';
    row.dataset.id = h.id;

    const check = document.createElement('div');
    check.className = 'today-check';
    check.textContent = relapsed ? '!' : '';

    const name = document.createElement('span');
    name.className = 'today-item-name';
    name.textContent = h.name || '';

    const info = document.createElement('span');
    info.className = 'unhabit-clean-days';
    info.textContent = relapsed ? 'recaída hoy' : `${Habits.cleanDays(h.id)}d limpios`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'focus-day-relapse-btn' + (relapsed ? ' relapsed' : '');
    btn.textContent = relapsed ? 'Deshacer' : 'Ocurrió';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (relapsed) Habits.removeRelapse(h.id, today);
      else Habits.addRelapse(h.id, today);
      render();
    });

    row.append(check, name, info, btn);
    return row;
  }

  function renderTodayTasks(tasks, today) {
    const container = el('today-tasks');
    if (!container) return;
    const todayTasks = tasks.filter(t => t.due_date === today);

    if (!todayTasks.length) {
      container.innerHTML = '<p class="today-empty">No hay tareas para hoy.</p>';
      return;
    }

    container.innerHTML = todayTasks.map(t => `
      <div class="today-item ${t.completed ? 'completed' : ''}" data-id="${t.id}" data-type="task">
        <div class="today-check">${t.completed ? '✓' : ''}</div>
        <span class="today-item-name">${t.name}</span>
        <span class="priority-dot ${t.priority || 'medium'}"></span>
        <button class="today-item-delete" type="button" data-delete-task-id="${t.id}" aria-label="Eliminar ${t.name}" title="Eliminar tarea">×</button>
      </div>`).join('');

    container.querySelectorAll('.today-item[data-type="task"]').forEach(item => {
      item.addEventListener('click', (event) => {
        if (event.target.closest('[data-delete-task-id]')) return;
        Tasks.toggle(item.dataset.id, today);
        render();
      });
    });

    container.querySelectorAll('[data-delete-task-id]').forEach(button => {
      button.addEventListener('click', event => {
        event.stopPropagation();
        Habitos.confirmDeleteTask(button.dataset.deleteTaskId);
      });
    });
  }

  function renderIdentityReport(logs, habits) {
    const report = getWeeklyIdentityReport(logs, habits);
    if (!report) {
      hide('identity-report-block');
      return;
    }
    show('identity-report-block');
    setText('identity-report-text', report);
  }

  /* ── Propósito del día: 0, 1 o 2 propósitos, fijos durante toda la jornada local ── */
  function shuffleCopy(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* Devuelve los ids elegidos para HOY, o null si todavía no hay nada que elegir.
   * La elección se guarda en localStorage con la fecha: no cambia al recargar,
   * cambiar de página ni volver a entrar; solo se renueva cuando empieza un día nuevo. */
  function pickDailyPurposes(candidates) {
    const today = todayStr();
    const saved = PurposePick.get();
    if (saved && saved.date === today && Array.isArray(saved.ids)) return saved.ids;
    if (!candidates.length) return null;            // aún no hay propósitos: no se fija la elección
    const count = Math.floor(Math.random() * 3);    // 0, 1 o 2
    const ids = shuffleCopy(candidates).slice(0, Math.min(count, candidates.length)).map(h => h.id);
    PurposePick.save({ date: today, ids });
    return ids;
  }

  function renderPurposeBlock(habits) {
    const block = el('purpose-block');
    const list = el('purpose-list');
    if (!block || !list) return;

    const candidates = habits.filter(h =>
      h.type === 'habito' && h.active && (h.purpose || h.benefit)
    );

    const ids = pickDailyPurposes(candidates);
    // Si un hábito elegido fue eliminado (o se le borró el texto) durante el día, se omite.
    const shown = (ids || []).map(id => candidates.find(h => h.id === id)).filter(Boolean);

    if (!shown.length) {
      block.classList.add('hidden');
      return;
    }

    block.classList.remove('hidden');
    list.replaceChildren(...shown.map(h => {
      const item = document.createElement('div');
      item.className = 'purpose-item';

      const name = document.createElement('p');
      name.className = 'purpose-habit-name';
      name.textContent = h.name || '';
      item.appendChild(name);

      if (h.purpose) {
        const purpose = document.createElement('p');
        purpose.className = 'purpose-text';
        const label = document.createElement('span');
        label.className = 'purpose-label';
        label.textContent = 'Por qué:';
        purpose.append(label, document.createTextNode(' ' + h.purpose));
        item.appendChild(purpose);
      }

      if (h.benefit) {
        const benefit = document.createElement('p');
        benefit.className = 'purpose-text';
        const label = document.createElement('span');
        label.className = 'purpose-label';
        label.textContent = 'Beneficio:';
        benefit.append(label, document.createTextNode(' ' + h.benefit));
        item.appendChild(benefit);
      }

      return item;
    }));
  }

  return { render };
})();
