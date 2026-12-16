/**
 * habitos.js — Sección de Hábitos
 * Fase 2: Motor de canvas activo con toolbar, focus day, tutorial y fondo starlight.
 * Los nodos reales (bloques, identidades, silueta) se renderizan en Fase 3.
 * Las tareas se mantienen funcionales en el modal flotante.
 */
/* global el, setText, show, hide, openModal, closeModal,
   Tasks, Habits, Logs, Blocks, Identities, Connections, Silhouette,
   CanvasView, User, todayStr, IconifyIcons, qsa, CanvasEngine, isHabitDue, countsForProgress, countRelapses, UNHABIT_PENALTY, UNHABIT_WINDOW_DAYS, habitorItemLabel, escapeHtml, habitodRows, habitodStatus, habitodSubtitle, habitodFirstDue, Dashboard, Calandrier */

const Habitos = (() => {

  let engine = null;
  let contextTarget = null;  // { type: 'block'|'identity'|'silhouette', id }
  const progressTransitions = new Map();
  const PROGRESS_TRANSITION_MS = 650;

  function getAnimatedProgress(id, target) {
    const now = performance.now();
    let state = progressTransitions.get(id);
    if (!state) {
      state = { from: 0, to: target, startedAt: now };
      progressTransitions.set(id, state);
    } else if (state.to !== target) {
      const elapsed = Math.min(1, (now - state.startedAt) / PROGRESS_TRANSITION_MS);
      const eased = 0.5 - Math.cos(elapsed * Math.PI) / 2;
      const current = state.from + (state.to - state.from) * eased;
      state = { from: current, to: target, startedAt: now };
      progressTransitions.set(id, state);
    }

    const elapsed = Math.min(1, (now - state.startedAt) / PROGRESS_TRANSITION_MS);
    const eased = 0.5 - Math.cos(elapsed * Math.PI) / 2;
    return state.from + (state.to - state.from) * eased;
  }

  /* ============================================
     RENDER PRINCIPAL
     ============================================ */
  function render() {
    initCanvas();
    bindToolbar();
    bindFocusDay();
    bindTutorial();
    bindTaskModal();
    renderFocusDay();
  }

  /* ============================================
     CANVAS ENGINE INIT
     ============================================ */
  function initCanvas() {
    const container = el('canvas-container');
    if (!container) return;

    // Destruir instancia previa si existe (re-render por cambio de ruta)
    if (engine) {
      engine.destroy();
      engine = null;
    }

    engine = CanvasEngine.create(container, {
      snapToGrid: false,
      starCount: 75,
    });

    // Restaurar snap toggle state
    const snapToggle = el('toggle-snap');
    if (snapToggle) engine.setSnap(snapToggle.checked);

    // Eventos del engine
    engine.on('nodeDblClick', (id, e) => handleNodeDblClick(id, e));
    engine.on('nodeRightClick', (id, e, pos) => showContextMenu(id, pos));
    engine.on('nodeMoved', (id, x, y) => handleNodeMoved(id, x, y));
    engine.on('canvasDblClick', () => hideContextMenu());

    // Cargar nodos actuales
    refreshCanvas();

    // Cerrar context menu al hacer click en canvas
    container.addEventListener('mousedown', (e) => {
      if (!e.target.closest('#canvas-context-menu')) hideContextMenu();
    });
  }

  /* ============================================
     REFRESH CANVAS (reconstruir nodos desde storage)
     ============================================ */
  function refreshCanvas() {
    if (!engine) return;

    const blocks = Blocks.list();
    const identities = Identities.list();
    const today = todayStr();
    const logs = Logs.list();
    const habits = Habits.list();

    const canvasNodes = [];
    const canvasConns = [];

    // ── Nodos de bloque ──
    blocks.forEach(b => {
      canvasNodes.push(buildBlockNode(b, habits, logs, today));
    });

    // ── Nodos de identidad ──
    identities.forEach(id => {
      canvasNodes.push(buildIdentityNode(id, habits, logs, blocks, today));
    });

    // ── Nodo silueta (solo si hay identidades) ──
    if (identities.length > 0 || blocks.length > 0) {
      canvasNodes.push(buildSilhouetteNode());
    }

    // ── Conexiones ──
    Connections.list().forEach(c => {
      canvasConns.push({
        id: c.id,
        fromId: c.from_id,
        toId: c.to_id === 'silhouette' ? '_silhouette' : c.to_id,
        color: c.from_type === 'identity' ? '#ffffff22' : '#ffffff18',
      });
    });

    engine.setNodes(canvasNodes);
    engine.setConnections(canvasConns);

    // Tutorial si canvas vacío
    const hasContent = blocks.length > 0 || identities.length > 0;
    const tutorialSeen = localStorage.getItem('habitos_tutorial_seen');
    if (!hasContent && !tutorialSeen) {
      show('canvas-tutorial');
      show('tutorial-step-1');
    }
  }

  /* ============================================
     NODE BUILDERS (Fase 2: placeholders visuales)
     Los renders reales con hábitos/barra/glow se implementan en Fase 3.
     Por ahora dibujan la caja básica para que el canvas funcione completo.
     ============================================ */

  const BLOCK_W = 160;
  const BLOCK_H = 90;
  const IDENTITY_W = 130;
  const IDENTITY_H = 70;
  const SILHOUETTE_W = 80;
  const SILHOUETTE_H = 130;

  function buildBlockNode(block, habits, logs, today) {
    const blockHabits = habits.filter(h => h.block_id === block.id);
    const todayLog = logs.find(l => l.date === today);
    const completedIds = todayLog ? (todayLog.completed_habits || []) : [];

    // Hábitos que suman al progreso y TOCAN hoy (frecuencia, descanso, pausa)
    const countable = blockHabits.filter(countsForProgress);
    const dueToday = countable.filter(h => isHabitDue(h, today));
    const completedToday = dueToday.filter(h => completedIds.includes(h.id)).length;
    const total = dueToday.length;
    const pct = total > 0 ? completedToday / total : 0;

    // Unhábits: no suman al progreso, pero cada uno tiene su propio punto
    const unhabits = blockHabits.filter(h => h.type === 'unhabit' && h.active);
    const relapsedToday = h => ((h.type_data && h.type_data.relapse_dates) || []).includes(today);
    const pendingHabitods = blockHabits.filter(h => h.type === 'habitod' && ['due', 'overdue'].includes(habitodStatus(h, today).state));
    const dots = [
      ...dueToday.map(h => ({ kind: completedIds.includes(h.id) ? 'done' : 'pending' })),
      ...pendingHabitods.map(() => ({ kind: 'habitod' })),
      ...unhabits.map(h => ({ kind: relapsedToday(h) ? 'relapse' : 'clean' })),
    ];

    // Un bloque sin unhábits cuyos hábitos no tocan hoy se comporta como "en descanso"
    const resting = countable.length > 0 && dueToday.length === 0 && unhabits.length === 0 && pendingHabitods.length === 0;

    // Racha: días con al menos 1 hábito (que suma) completado. Un día de descanso ni suma ni rompe.
    let streak = 0;
    if (countable.length > 0) {
      for (let i = 0; i < 365; i++) {
        const checkDate = i === 0 ? today : subDays(today, i);
        const dueThatDay = countable.filter(h => isHabitDue(h, checkDate));
        if (!dueThatDay.length) continue;
        const log = logs.find(l => l.date === checkDate);
        const ids = log ? (log.completed_habits || []) : [];
        if (dueThatDay.some(h => ids.includes(h.id))) streak++;
        else if (i > 0) break;
      }
    }

    let habitorItem = null;
    const habitorHabit = blockHabits.find(h => h.type === 'habitor');
    if (habitorHabit) {
      const td = habitorHabit.type_data || {};
      if (td.current_item_id && td.items) {
        const item = td.items.find(it => it.id === td.current_item_id);
        if (item) habitorItem = item.label;
      }
    }

    return {
      id: block.id, x: block.x, y: block.y, width: BLOCK_W, height: BLOCK_H,
      _type: 'block', _name: block.name, _habitCount: total, _totalAll: blockHabits.length,
      _dots: dots,
      _resting: resting, _completedToday: completedToday, _pct: pct, _streak: streak,
      _habitorItem: habitorItem,
      _hasHabitor: blockHabits.some(h => h.type === 'habitor'),
      _hasHabitod: blockHabits.some(h => h.type === 'habitod'),
      _hasUnhabit: unhabits.length > 0,
      render: (ctx, node, cam, t) => renderBlockNode(ctx, node, t),
    };
  }

  function buildIdentityNode(identity, habits, logs, blocks, today) {
    // BFS: encontrar todos los bloques que eventualmente conectan a esta identidad
    const conns = Connections.list();
    const reachableBlockIds = new Set();

    // Cola BFS iniciada desde la identidad, yendo "hacia atrás" (quién apunta a mí)
    const queue = [{ id: identity.id, type: 'identity' }];
    const visited = new Set([identity.id]);

    while (queue.length) {
      const current = queue.shift();
      // Buscar todas las conexiones que llegan a este nodo
      conns.forEach(c => {
        if (c.to_id === current.id && c.to_type === current.type) {
          if (c.from_type === 'block' && !visited.has(c.from_id)) {
            reachableBlockIds.add(c.from_id);
            visited.add(c.from_id);
            queue.push({ id: c.from_id, type: 'block' });
          } else if (c.from_type === 'identity' && !visited.has(c.from_id)) {
            visited.add(c.from_id);
            queue.push({ id: c.from_id, type: 'identity' });
          }
        }
      });
    }

    // Hábitos de los bloques alcanzados
    const reachableHabits = habits.filter(h => h.block_id && reachableBlockIds.has(h.block_id) && h.active);
    const reachableUnhabits = reachableHabits.filter(h => h.type === 'unhabit');
    const reachableCountable = reachableHabits.filter(countsForProgress);

    // Consistencia últimos 7 días (solo hábitos que suman y que tocaban cada día)
    let base = null;
    if (reachableCountable.length > 0) {
      let total = 0, done = 0;
      for (let i = 0; i < 7; i++) {
        const d = subDays(today, i), log = logs.find(l => l.date === d);
        const ids = log ? (log.completed_habits || []) : [];
        reachableCountable.forEach(h => {
          if (!isHabitDue(h, d)) return;
          total++; if (ids.includes(h.id)) done++;
        });
      }
      base = total > 0 ? Math.round((done / total) * 100) : 0;
    } else if (reachableUnhabits.length > 0) {
      base = 100;     // solo hay unhábits: se parte de 100% y únicamente restan las recaídas
    }

    // Cada recaída de los últimos 7 días resta UNHABIT_PENALTY puntos
    let consistencyPct = 0;
    if (base !== null) {
      const relapses = countRelapses(reachableUnhabits, UNHABIT_WINDOW_DAYS);
      consistencyPct = Math.max(0, base - UNHABIT_PENALTY * relapses);
    }

    return {
      id: identity.id,
      x: identity.x,
      y: identity.y,
      width: IDENTITY_W,
      height: IDENTITY_H,
      _type: 'identity',
      _identity: true,
      _name: identity.label,
      _emoji: identity.emoji || '◈',
      _icon: identity.icon || null,
      _consistencyPct: consistencyPct,
      _hasHabits: reachableHabits.length > 0,
      render: (ctx, node, cam, t) => renderIdentityNode(ctx, node, t),
    };
  }

  function buildSilhouetteNode() {
    const pos = Silhouette.get();
    return {
      id: '_silhouette',
      x: pos.x || 0,
      y: pos.y || 0,
      width: SILHOUETTE_W,
      height: SILHOUETTE_H,
      _type: 'silhouette',
      _silhouette: true,
      render: (ctx, node, cam, t) => renderSilhouetteNode(ctx, node, t),
    };
  }

  /* ============================================
     NODE RENDERERS (Fase 2 — visuales base)
     ============================================ */

  function renderBlockNode(ctx, node, t) {
    const W = node.width;
    const H = node.height;
    const pct = getAnimatedProgress(node.id, node._pct || 0);
    const total = node._habitCount || 0;
    const completed = node._completedToday || 0;
    const streak = node._streak || 0;
    const habitorItem = node._habitorItem || null;

    // ── Bloque en descanso: se comporta como si no tuviera hábitos hoy ──
    if (node._resting) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      roundRectPath(ctx, 0, 0, W, H, 10);
      ctx.fillStyle = '#0b0b0b'; ctx.fill();
      roundRectPath(ctx, 0, 0, W, H, 10);
      ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#777'; ctx.font = '500 11px Inter, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(truncateText(ctx, node._name || 'Sin nombre', W - 8), W / 2, -8);
      ctx.fillStyle = '#555'; ctx.font = '10px JetBrains Mono, monospace';
      ctx.fillText('DESCANSO', W / 2, H / 2 + 3);
      ctx.restore(); return;
    }

    // ── Color de borde por estado ──
    let borderColor = '#2a2a2a';
    let glowColor = null;
    if (total === 0) {
      borderColor = '#2a2a2a';
    } else if (pct === 1) {
      borderColor = '#4ade80';
    } else if (pct > 0) {
      borderColor = '#fbbf24';
      glowColor = '#fbbf24';
    } else {
      borderColor = '#3a3a3a';
      glowColor = '#ffffff';
    }

    // ── Glow pulsante si hay pendientes hoy ──
    if (glowColor && total > 0) {
      const a = (0.06 + 0.04 * Math.sin(t * 0.05)) * (pct === 0 ? 0.6 : 1);
      ctx.save();
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 14;
      ctx.globalAlpha = a;
      roundRectPath(ctx, -1, -1, W + 2, H + 2, 11);
      ctx.fillStyle = glowColor;
      ctx.fill();
      ctx.restore();
    }

    // ── Fondo (opacidad reducida si hay unhábits) ──
    ctx.globalAlpha = node._hasUnhabit ? 0.82 : 1;
    roundRectPath(ctx, 0, 0, W, H, 10);
    ctx.fillStyle = '#0f0f0f';
    ctx.fill();

    // ── Borde (dashed si contiene unhábits) ──
    roundRectPath(ctx, 0, 0, W, H, 10);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.2;
    if (node._hasUnhabit) {
      ctx.setLineDash([5, 3]);
    }
    ctx.stroke();
    ctx.setLineDash([]);   // restaurar siempre
    ctx.globalAlpha = 1;

    // ── Nombre encima (fuera del nodo) ──
    ctx.fillStyle = '#999';
    ctx.font = '500 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(ctx, node._name || 'Sin nombre', W - 8), W / 2, -8);

    // ── Badges de tipo (U = Unhabit, R = Habitór, D = Habitód) ──
    let badgeX = W - 8;
    if (node._hasUnhabit) {
      drawBadge(ctx, badgeX, 8, 'U', '#fb923c');
      badgeX -= 18;
    }
    if (node._hasHabitod) {
      drawBadge(ctx, badgeX, 8, 'D', '#a78bfa');
      badgeX -= 18;
    }
    if (node._hasHabitor) {
      drawBadge(ctx, badgeX, 8, 'R', '#60a5fa');
    }

    // ── Racha (llama Path2D, sin emoji) ──
    if (streak > 0) {
      ctx.save();

      const fx = 9, fy = 5;

      // Cuerpo de la llama
      ctx.fillStyle = '#888';
      ctx.beginPath();
      ctx.moveTo(fx + 3.5, fy);
      ctx.bezierCurveTo(fx + 7, fy + 3, fx + 7, fy + 7, fx + 3.5, fy + 10);
      ctx.bezierCurveTo(fx + 5, fy + 8, fx + 2, fy + 8, fx, fy + 10);
      ctx.bezierCurveTo(fx, fy + 7, fx, fy + 3, fx + 3.5, fy);
      ctx.closePath();
      ctx.fill();

      // Núcleo interior (destello sutil)
      ctx.fillStyle = '#fff';
      ctx.globalAlpha = 0.12;
      ctx.beginPath();
      ctx.moveTo(fx + 3.5, fy + 3);
      ctx.bezierCurveTo(fx + 5.5, fy + 5, fx + 5.5, fy + 8, fx + 3.5, fy + 9.5);
      ctx.bezierCurveTo(fx + 2, fy + 8, fx + 1.5, fy + 5, fx + 3.5, fy + 3);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;

      // Número de racha
      ctx.fillStyle = '#777';
      ctx.font = '500 9px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(streak, fx + 11, fy + 8.5);

      ctx.restore();
    }

    if ((node._totalAll || 0) === 0) {
      // Sin hábitos aún
      ctx.fillStyle = '#2a2a2a';
      ctx.font = '11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Doble clic para añadir', W / 2, H / 2 + 4);
      return;
    }

    // ── Ítem Habitór del día ──
    if (habitorItem) {
      ctx.fillStyle = '#60a5fa';
      ctx.font = '500 10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(truncateText(ctx, habitorItem, W - 16), W / 2, H / 2 - 16);
    }

    // ── Puntos de hábitos: cada uno con su estado ──
    //    done = completado (verde) · pending = pendiente · clean = unhabit sin recaída hoy (punteado)
    //    relapse = unhabit con recaída hoy (blanco con "!", igual que en el Focus Day)
    const dots = node._dots || [];
    const dotR = 5;
    const dotSpacing = 14;
    const dotsY = habitorItem ? H / 2 + 2 : H / 2 - 6;
    const startX = W / 2 - ((dots.length - 1) * dotSpacing) / 2;

    dots.forEach((dot, i) => {
      const x = startX + i * dotSpacing;
      ctx.beginPath();
      ctx.arc(x, dotsY, dotR, 0, Math.PI * 2);
      if (dot.kind === 'done') {
        ctx.fillStyle = '#4ade80';
        ctx.strokeStyle = '#4ade8088';
      } else if (dot.kind === 'relapse') {
        ctx.fillStyle = '#e5e5e5';
        ctx.strokeStyle = '#ffffff';
      } else if (dot.kind === 'habitod') {
        ctx.fillStyle = '#161616'; ctx.strokeStyle = '#e5e5e5';
      } else if (dot.kind === 'clean') {
        ctx.fillStyle = '#161616';
        ctx.strokeStyle = '#777';
      } else {
        ctx.fillStyle = '#252525';
        ctx.strokeStyle = '#3a3a3a';
      }
      ctx.lineWidth = 1;
      ctx.fill();
      if (dot.kind === 'clean') ctx.setLineDash([2, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (dot.kind === 'relapse') {
        ctx.fillStyle = '#000';
        ctx.font = '700 8px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('!', x, dotsY + 3);
      }
    });

    // ── Barra de progreso (solo si hay hábitos que suman hoy) ──
    if (total > 0) {
      const barH = 3;
      const barX = 12;
      const barW = W - 24;
      const barY = H - 14;

      roundRectPath(ctx, barX, barY, barW, barH, 2);
      ctx.fillStyle = '#1e1e1e';
      ctx.fill();

      if (pct > 0) {
        roundRectPath(ctx, barX, barY, barW * pct, barH, 2);
        ctx.fillStyle = pct === 1 ? '#4ade80' : '#fbbf24';
        ctx.fill();
      }

      // Porcentaje
      ctx.fillStyle = '#404040';
      ctx.font = '9px JetBrains Mono, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(Math.round(pct * 100) + '%', W - 8, barY - 3);
    }
  }

  function renderIdentityNode(ctx, node, t) {
    const W = node.width;
    const H = node.height;
    const pct = getAnimatedProgress(node.id, node._consistencyPct || 0);
    const hasHabits = node._hasHabits || false;

    // ── Color de borde por consistencia ──
    let borderColor = '#222';
    if (hasHabits) {
      if (pct >= 70) borderColor = '#4ade8055';
      else if (pct >= 40) borderColor = '#fbbf2455';
      else borderColor = '#f8717155';
    }

    // ── Glow sutil pulsante ──
    if (hasHabits && pct > 0) {
      const a = 0.03 + 0.02 * Math.sin(t * 0.025);
      ctx.save();
      ctx.shadowColor = borderColor;
      ctx.shadowBlur = 16;
      ctx.globalAlpha = a * 5;
      roundRectPath(ctx, 0, 0, W, H, 10);
      ctx.fillStyle = borderColor;
      ctx.fill();
      ctx.restore();
    }

    // ── Fondo ──
    roundRectPath(ctx, 0, 0, W, H, 10);
    ctx.fillStyle = '#0a0a0a';
    ctx.fill();

    // ── Borde ──
    roundRectPath(ctx, 0, 0, W, H, 10);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();

    // ── Nombre encima ──
    ctx.fillStyle = '#666';
    ctx.font = '500 10px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(ctx, node._name || 'Identidad', W - 8), W / 2, -7);

    // ── Icono central (Iconify) o, en identidades antiguas, el emoji guardado ──
    const iconImg = node._icon ? IconifyIcons.getImage(node._icon, '#d9d9d9') : null;
    if (iconImg) {
      const s = 28;                                              // tamaño máximo del icono
      const ar = iconImg.naturalWidth / iconImg.naturalHeight;   // conserva la proporción
      const dw = ar >= 1 ? s : s * ar;
      const dh = ar >= 1 ? s / ar : s;
      ctx.drawImage(iconImg, W / 2 - dw / 2, H / 2 - dh / 2 - 4, dw, dh);
    } else if (!node._icon) {
      ctx.font = '20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(node._emoji || '◈', W / 2, H / 2 + 5);
    }

    // ── Barra de consistencia (solo si tiene hábitos conectados) ──
    if (hasHabits) {
      const barW = W - 20;
      const barX = 10;
      const barY = H - 12;
      const barH = 2;

      roundRectPath(ctx, barX, barY, barW, barH, 1);
      ctx.fillStyle = '#1a1a1a';
      ctx.fill();

      if (pct > 0) {
        roundRectPath(ctx, barX, barY, barW * (pct / 100), barH, 1);
        ctx.fillStyle = pct >= 70 ? '#4ade80' : pct >= 40 ? '#fbbf24' : '#f87171';
        ctx.fill();
      }

      // Porcentaje pequeño
      ctx.fillStyle = '#333';
      ctx.font = '8px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(pct + '%', W / 2, barY - 3);
    }
  }

  function renderSilhouetteNode(ctx, node, t) {
    const W = node.width;
    const H = node.height;
    const gender = (User.getGender && User.getGender()) || 'male';

    // ── Glow blanco muy tenue, respira lento ──
    const glowA = 0.03 + 0.015 * Math.sin(t * 0.02);
    ctx.save();
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 24;
    ctx.globalAlpha = glowA * 4;
    roundRectPath(ctx, 0, 0, W, H, 12);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();

    // ── Fondo ──
    roundRectPath(ctx, 0, 0, W, H, 12);
    ctx.fillStyle = '#060606';
    ctx.fill();

    // ── Borde muy sutil ──
    roundRectPath(ctx, 0, 0, W, H, 12);
    ctx.strokeStyle = '#1e1e1e';
    ctx.lineWidth = 1;
    ctx.stroke();

    // ── Silueta SVG placeholder (el usuario la reemplazará) ──
    // NOTA PARA EL USUARIO: cuando tengas tus SVG listos, reemplaza
    // la llamada drawPlaceholderSilhouette() por tu SVG real.
    // Coloca tus archivos en: Systux/Getux/hsddp/assets/silueta-hombre.svg
    // y assets/silueta-mujer.svg
    // Instrucciones de integración al final de este archivo.
    drawPlaceholderSilhouette(ctx, W, H, gender, t);

    // ── Etiqueta "TÚ" encima ──
    ctx.fillStyle = '#333';
    ctx.font = '700 9px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.letterSpacing = '0.15em';
    ctx.fillText('TÚ', W / 2, -7);
  }

  function drawPlaceholderSilhouette(ctx, W, H, gender, t) {
  ctx.save();

  const SVG_W = 147;
  const SVG_H = 474;

  const scaleX = W / SVG_W;
  const scaleY = H / SVG_H;
  const scale = Math.min(scaleX, scaleY) * 0.85;
  const offsetX = (W - SVG_W * scale) / 2;
  const offsetY = (H - SVG_H * scale) / 2;

  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  const pulse = 0.55 + 0.08 * Math.sin(t * 0.025);
  ctx.globalAlpha = pulse;

  if (gender === 'male') {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.7;
    ctx.stroke(new Path2D('M89.5 47V42L92.5 37.5V35L92 29.5L94 21.5L93.5 13.5L90 8L84.5 4L76 0.5L70.5 0L59 1L55 4.5L50 10.5L48 16.5L49 23.5L50.5 27.5L51.5 39L54 41.5V44.5L54.5 50.5L57.5 57.5L57 67L56 69.5L49 73L37.5 80L31.5 83.5H25L19.5 85.5L16 88L12.5 92.5L10.5 95V99.5V106L9 110.5L7 121.5L6 130V148.5L4.5 154L1.5 170L0 180V196L1 212L2.5 222.5L2 232L1 237.5L1.5 247L5.5 255H14.5L19.5 253L23 253.5L23.5 251V244L22.5 236.5L22 235L19.5 229L15.5 222.5V211.5L17.5 203.5L22 191.5L23 181.5L25 171.5L25.5 162L27 154.5L28.5 145.5L30 133.5L31.5 136.5L33 155L34 170L32.5 182.5L32 195V209.5L31 223.5L30.5 239L28.5 272L29.5 301L30.5 322.5V338.5L29.5 349L27.5 352.5L25.5 359L26.5 378V393L28.5 402.5L28 412L27.5 414L26 422V433L23 439.5L19 447L14 452L10.5 456L9.5 460V466.5L10.5 471L16 474L24.5 473.5L31 470L35 466.5L37 461.5L39 456L42.5 454L49.5 450.5V441L49 433.5L51 431L52.5 428V425.5L51 423L50.5 421.5L56 414L55 403.5V397L56 393.5L58 379L59 361.5L59.5 349.5V342L61 339L64 330.5L66 322L67.5 311.5L68.5 301L70.5 289.5L73 279.5L75 271.5L76 257.5L77.5 259L78.5 270.5L80 276L83 288L84.5 302.5L86 313L89 323.5L90.5 337L94 346V351.5L93.5 355V372.5L95 382.5L97.5 400.5L100.5 408V413V419.5V429.5V432L102.5 434.5V437.5L101.5 440V449L107 453.5L111.5 457.5L113 465L117 469.5L122.5 474H129.5L135.5 472L138.5 468.5V462L135.5 455.5L129.5 448L128.5 443L124.5 435L123.5 432V423L124.5 421.5L126 409.5L125.5 399L124.5 396V386V377V357L123.5 345.5L122.5 339.5L121 332.5L121.5 321.5L122 307L123 284L121 265L120 251L118.5 234.5L116.5 218L115.5 205.5L115 197.5L114 190.5V182.5V172V161V153.5L114.5 144L115 135L116.5 136L118 144L119 149.5L122 158L123 165L124.5 185.5L127 193.5L130 205.5L130.5 209L130 219.5L128 222L126 226L124.5 231V235V243V250.5L128 253L132.5 253.5H137L139.5 252L141.5 248L143.5 244V237L143 231.5V227.5L143.5 217.5L145 206.5L146 196.5L147 187V181.5V176L146.5 172.5L145.5 166.5L144 160.5L142 155.5L140.5 150.5L141 138.5L139.5 129.5L137.5 119V112.5L137 104.5V100L136.5 97L134 92L130.5 88L127 85L124 83L121.5 82L118.5 81.5L112 80.5L97 73L88.5 69.5L86.5 66V55L88 51.5L89.5 47Z'));
  } else {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.7;
    ctx.stroke(new Path2D('M62 11.0162V18.0162L57.5 21.0162L53 27.0162L51 32.5162L50 41.0162L52 45.5162V49.0162H49.5V53.0162L51 57.5162L53 61.5162L56 65.0162L64 74.5162V88.0162L59.5 94.5162L53 99.0162L45.5 102.516L37.5 104.016L32.5 105.016L28.5 107.516L24 110.516L22 114.016L20 122.516V135.016L21 150.516V165.016L20 175.516V192.516L18 197.516L14 209.016L12.5 217.016L11 233.016L8.5 250.016L7.5 255.516L5 269.516L4 278.516L3 290.516L0.5 297.016V303.016L1.5 313.516L5 317.516L13 324.516L17 326.016V319.516L11.5 313.516L10 308.516V300.016L11.5 301.516L13 309.516L17 313.516L18 298.516V285.016L16 279.516V271.516L19.5 260.516L24 248.516L29.5 234.516L32.5 224.516L35 216.516L36 206.016V188.016L37.5 176.516L40 161.016L43.5 171.516L46.5 185.516L47.5 196.016L45.5 201.516L43.5 207.516L37.5 219.516L31.5 235.016L26.5 250.016L24 265.016L23 285.016L25 294.016L28.5 310.016L34 329.516L41.5 357.516L45 375.516V398.016L43.5 405.516V428.516L46 442.516L51 463.516L56 486.516L58 495.516L59.5 504.516L57 506.016V512.516L61 526.016L58 536.516L61 540.516H72.5L75 537.516L77.5 540.516H89L93 535.516L91 528.516V520.016L93 513.516V507.516L91 504.516V496.516L94.5 484.016L98 469.516L101.5 456.016L104 446.516L105.5 437.516L107 428.516V415.016L105.5 399.516L104 389.516L105.5 374.516L109 356.016L114 340.516L119 317.516L125 298.516L127 284.016V271.516L126 257.516L122 244.516L119 235.016L114 223.516L109.5 214.016L105.5 205.016L104.5 197.516L105.5 189.516L107.5 177.516L109.5 164.516L111 166.016L115 188.016V210.516L116.5 217.516L124 240.016L132 259.516L135 277.016L132 284.016V288.016L133 303.016V313.516L136 312.016L137.5 310.016L138.5 307.016V303.016L140 301.516L141 306.016L140 312.016L137.5 314.516L133 318.516V326.016L137.5 324.016L144 319.516L149 314.516V310.016L150 298.516L146.5 289.016V273.516L144 262.016L142 253.016L141 243.016L138.5 226.516L137 216.516L136 210.516L132 196.016L130 188.016V166.016V150.516L131 136.516V127.516L129 117.516L127.5 113.016L123 107.516L115.5 104.016L109 102.516L101.5 100.016L95.5 97.5162L92 94.5162L88 90.5162L86.5 84.5162V77.5162L88 74.5162L95.5 65.0162L98.5 63.5162L100.5 60.0162L101.5 54.5162V51.0162L100.5 49.5162L99 49.0162L100 45.5162L100.5 39.0162L100 32.5162L98.5 28.0162L94.5 21.0162L92.5 19.0162L94 16.5162V12.0162L92 8.5162L89 4.0162L86 1.5162L83 1.0162L80 0.516205L77.5 1.5162L74 2.5162L71.5 3.0162L68 4.0162L64 7.5162L62 11.0162Z'));
  }

  ctx.restore();
}
  /* Truncar texto para que no desborde el ancho del nodo */
  function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let truncated = text;
    while (truncated.length > 1 && ctx.measureText(truncated + '…').width > maxWidth) {
      truncated = truncated.slice(0, -1);
    }
    return truncated + '…';
  }

  /* Badge de tipo (R, D) en esquina del nodo */
  function drawBadge(ctx, x, y, label, color) {
    const pad = 3;
    ctx.font = '700 8px JetBrains Mono, monospace';
    const tw = ctx.measureText(label).width;
    const bw = tw + pad * 2;
    const bh = 12;

    roundRectPath(ctx, x - bw, y, bw, bh, 3);
    ctx.fillStyle = color + '22';
    ctx.fill();
    roundRectPath(ctx, x - bw, y, bw, bh, 3);
    ctx.strokeStyle = color + '66';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(label, x - bw / 2, y + bh - 3);
  }

  /* Rounded rect path helper (sin fill/stroke) */
  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /* ============================================
     NODE EVENTS
     ============================================ */
  function handleNodeDblClick(id, e) {
    hideContextMenu();
    if (id === '_silhouette') return;
    const block = Blocks.find(id);
    if (block) { openBlockForm(block); return; }
    const identity = Identities.find(id);
    if (identity) openIdentityForm(identity);
  }

  function handleNodeMoved(id, x, y) {
    if (id === '_silhouette') { Silhouette.setPosition(x, y); return; }
    const block = Blocks.find(id);
    if (block) { Blocks.setPosition(id, x, y); return; }
    const identity = Identities.find(id);
    if (identity) Identities.setPosition(id, x, y);
  }

  /* ============================================
     CONTEXT MENU
     ============================================ */
  function showContextMenu(nodeId, pos) {
    contextTarget = nodeId;
    const menu = el('canvas-context-menu');
    if (!menu) return;
    menu.style.left = pos.x + 'px';
    menu.style.top = pos.y + 'px';
    menu.classList.remove('hidden');
  }

  function hideContextMenu() {
    const menu = el('canvas-context-menu');
    if (menu) menu.classList.add('hidden');
    contextTarget = null;
  }

  function bindContextMenu() {
    const menu = el('canvas-context-menu');
    if (!menu) return;
    menu.querySelectorAll('.ctx-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        const id = contextTarget;
        hideContextMenu();
        if (!id) return;

        if (action === 'edit') {
          if (id === '_silhouette') return;
          const block = Blocks.find(id);
          if (block) { openBlockForm(block); return; }
          const identity = Identities.find(id);
          if (identity) openIdentityForm(identity);
        } else if (action === 'connect') {
          openConnectModal(id);
        } else if (action === 'delete') {
          confirmDeleteNode(id);
        }
      });
    });
  }

  /* ============================================
     TOOLBAR
     ============================================ */
  function bindToolbar() {
    const btnBlock = el('btn-new-block');
    if (btnBlock) btnBlock.onclick = () => openBlockForm(null);

    const btnIdentity = el('btn-new-identity');
    if (btnIdentity) btnIdentity.onclick = () => openIdentityForm(null);

    const btnFit = el('btn-fit-all');
    if (btnFit) btnFit.onclick = () => engine && engine.fitAll();

    const btnLayout = el('btn-auto-layout');
    if (btnLayout) btnLayout.onclick = autoLayout;

    const snapToggle = el('toggle-snap');
    if (snapToggle) {
      snapToggle.onchange = () => engine && engine.setSnap(snapToggle.checked);
    }

    const btnFocusDay = el('btn-focus-day');
    if (btnFocusDay) {
      btnFocusDay.onclick = () => {
        const panel = el('focus-day-panel');
        if (!panel) return;
        const isHidden = panel.classList.contains('hidden');
        if (isHidden) { renderFocusDay(); panel.classList.remove('hidden'); }
        else panel.classList.add('hidden');
      };
    }

    const btnTask = el('btn-new-task-canvas');
    if (btnTask) btnTask.onclick = () => openTaskForm(null);

    bindContextMenu();
  }

  /* ============================================
     AUTO LAYOUT
     Organiza nodos en filas: bloques arriba (y=80),
     identidades en medio (y=320), silueta abajo (y=560)
     ============================================ */
  function autoLayout() {
    const blocks = Blocks.list();
    const identities = Identities.list();

    const BLOCK_GAP = 200;
    const IDENTITY_GAP = 180;

    // Bloques: fila superior, centrados
    const totalBlockW = blocks.length * BLOCK_W + (blocks.length - 1) * (BLOCK_GAP - BLOCK_W);
    blocks.forEach((b, i) => {
      const x = i * BLOCK_GAP - totalBlockW / 2 + BLOCK_W / 2;
      Blocks.setPosition(b.id, x, 80);
    });

    // Identidades: fila media
    const totalIdW = identities.length * IDENTITY_W + (identities.length - 1) * (IDENTITY_GAP - IDENTITY_W);
    identities.forEach((id, i) => {
      const x = i * IDENTITY_GAP - totalIdW / 2 + IDENTITY_W / 2;
      Identities.setPosition(id.id, x, 320);
    });

    // Silueta: fija debajo de todo
    Silhouette.setPosition(-SILHOUETTE_W / 2, 560);

    refreshCanvas();
    if (engine) setTimeout(() => engine.fitAll(), 50);
  }

  /* ============================================
     FOCUS DAY PANEL
     ============================================ */
  function bindFocusDay() {
    const btnClose = el('btn-close-focus');
    if (btnClose) btnClose.onclick = () => el('focus-day-panel').classList.add('hidden');
  }

  function renderFocusDay() {
    const list = el('focus-day-list');
    if (!list) return;

    const today = todayStr();
    // Solo hábitos que pertenecen a un bloque existente (block_id válido)
    const existingBlockIds = new Set(Blocks.list().map(b => b.id));
    const habits = Habits.list().filter(h =>
      h.active && h.block_id && existingBlockIds.has(h.block_id)
    );
    const todayLog = Logs.get(today);
    const completedIds = todayLog ? (todayLog.completed_habits || []) : [];

    // Separar unhábits de hábitos normales
    const normalHabits = habits.filter(h => h.type !== 'unhabit' && h.type !== 'habitod' && isHabitDue(h, today));
    const unhábits = habits.filter(h => h.type === 'unhabit');
    const todayTasks = Tasks.list().filter(task => task.due_date === today);
    const habitodList = habitodRows(habits, today);

    if (!normalHabits.length && !unhábits.length && !habitodList.length && !todayTasks.length) {
      list.innerHTML = '<p class="focus-day-empty">Sin hábitos para hoy.</p>';
      return;
    }

    let html = '';

    // ── Hábitos normales ──
    if (normalHabits.length) {
      normalHabits.forEach(h => {
        const done = completedIds.includes(h.id);
        const typeBadge = h.type === 'habitor' ? 'R' : '';
        html += `
          <div class="focus-day-item ${done ? 'done' : ''}" data-habit-id="${h.id}" data-habit-type="normal">
            <div class="focus-day-check">${done ? '✓' : ''}</div>
            <span class="focus-day-name">${h.name}</span>
            ${(h.type === 'habitor' && habitorItemLabel(h)) ? `<span class="habitor-today">${escapeHtml(habitorItemLabel(h))}</span>` : ''}
            ${typeBadge ? `<span class="focus-day-type-badge">${typeBadge}</span>` : ''}
          </div>`;
      });
    }

    // ── Habitóds: toca hoy / pendiente / hecho hoy ──
    if (habitodList.length) {
      html += `<div class="focus-day-separator"><span class="focus-day-separator-label">HABITÓDS</span></div>`;
      habitodList.forEach(({ habit: h, status }) => {
        const done = status.state === 'done';
        const msg = (h.type_data && h.type_data.message) || '';
        html += `
          <div class="focus-day-item habitod-item ${done ? 'done' : ''}" data-habit-id="${h.id}" data-habit-type="habitod" data-done="${done}">
            <div class="focus-day-check">${done ? '✓' : ''}</div>
            <div class="focus-day-habitod-text"><span class="focus-day-name">${escapeHtml(h.name)}</span>${done ? '' : `<span class="habitod-msg">${escapeHtml(msg)}</span>`}</div>
            <span class="focus-day-type-badge">${escapeHtml(habitodSubtitle(status))}</span>
          </div>`;
      });
    }

    // ── Separador si hay ambos tipos ──
    if (normalHabits.length && unhábits.length) {
      html += `<div class="focus-day-separator">
        <span class="focus-day-separator-label">UNHÁBITS</span>
      </div>`;
    }

    // ── Unhábits: botón "Ocurrió" ──
    if (unhábits.length) {
      unhábits.forEach(h => {
        const relapses = (h.type_data && h.type_data.relapse_dates) || [];
        const relapedToday = relapses.includes(today);
        const cleanDays = Habits.cleanDays(h.id);
        html += `
          <div class="focus-day-item unhabit-item ${relapedToday ? 'relapsed' : ''}"
               data-habit-id="${h.id}" data-habit-type="unhabit">
            <div class="focus-day-check">${relapedToday ? '!' : ''}</div>
            <span class="focus-day-name">${h.name}</span>
            ${!relapedToday
              ? `<span class="unhabit-clean-days">${cleanDays}d limpios</span>`
              : `<span class="focus-day-type-badge">recaída</span>`
            }
            <button class="focus-day-relapse-btn ${relapedToday ? 'relapsed' : ''}"
                    data-habit-id="${h.id}" data-relapsed="${relapedToday}">
              ${relapedToday ? 'Deshacer' : 'Ocurrió'}
            </button>
          </div>`;
      });
    }

    // ── Tareas con fecha de hoy ──
    if (todayTasks.length) {
      html += `<div class="focus-day-separator"><span class="focus-day-separator-label">TAREAS DE HOY</span></div>`;
      todayTasks.forEach(task => {
        html += `
          <div class="focus-day-item focus-day-task ${task.completed ? 'done' : ''}" data-task-id="${task.id}">
            <div class="focus-day-check">${task.completed ? '✓' : ''}</div>
            <span class="focus-day-name">${task.name}</span>
            <button class="focus-day-task-delete" type="button" data-delete-task-id="${task.id}" aria-label="Eliminar ${task.name}" title="Eliminar tarea">×</button>
          </div>`;
      });
    }

    list.innerHTML = html;

    // Toggle hábitos normales
    list.querySelectorAll('[data-habit-type="normal"]').forEach(item => {
      item.addEventListener('click', () => {
        const activeCount = habits.length;
        Logs.toggleHabit(item.dataset.habitId, today, activeCount);
        renderFocusDay();
        refreshCanvas();
      });
    });

    // Habitóds: clic = hecho / deshacer (solo hoy)
    list.querySelectorAll('[data-habit-type="habitod"]').forEach(item => item.addEventListener('click', () => {
      if (item.dataset.done === 'true') Habits.undoHabitod(item.dataset.habitId); else Habits.completeHabitod(item.dataset.habitId);
      renderFocusDay(); refreshCanvas(); if (Dashboard) Dashboard.render();
    }));

    // Toggle y eliminación de tareas del día
    list.querySelectorAll('.focus-day-task').forEach(item => {
      item.addEventListener('click', event => {
        if (event.target.closest('[data-delete-task-id]')) return;
        Tasks.toggle(item.dataset.taskId, today);
        renderFocusDay();
        if (Dashboard) Dashboard.render();
        if (Calandrier) Calandrier.render();
      });
    });
    list.querySelectorAll('[data-delete-task-id]').forEach(button => {
      button.addEventListener('click', event => {
        event.stopPropagation();
        confirmDeleteTask(button.dataset.deleteTaskId);
      });
    });

    // Botones Ocurrió / Deshacer en unhábits
    list.querySelectorAll('.focus-day-relapse-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.habitId;
        const wasRelapsed = btn.dataset.relapsed === 'true';
        if (wasRelapsed) {
          Habits.removeRelapse(id, today);
        } else {
          Habits.addRelapse(id, today);
        }
        renderFocusDay();
        refreshCanvas();
      });
    });
  }

  /* ============================================
     TUTORIAL
     ============================================ */
  function bindTutorial() {
    const next1 = el('tutorial-next-1');
    const next2 = el('tutorial-next-2');
    const finish = el('tutorial-finish');

    if (next1) next1.onclick = () => {
      hide('tutorial-step-1');
      show('tutorial-step-2');
    };

    if (next2) next2.onclick = () => {
      hide('tutorial-step-2');
      show('tutorial-step-3');
    };

    if (finish) finish.onclick = () => {
      hide('canvas-tutorial');
      localStorage.setItem('habitos_tutorial_seen', '1');
    };
  }

  /* ============================================
     BLOCK FORM
     ============================================ */
  /* Estado interno del modal de bloque */
  let _blockEditId = null;          // id del bloque que se está editando (null = nuevo)
  let _blockPendingHabits = [];     // hábitos pendientes (aún no guardados en storage)

  function openBlockForm(block) {
    _blockEditId = block ? block.id : null;
    _blockPendingHabits = block ? Habits.byBlock(block.id).map(h => ({ ...h })) : [];

    el('block-edit-id').value = block ? block.id : '';
    el('block-name').value = block ? block.name : '';
    hide('block-name-error');
    setText('modal-block-title', block ? 'Editar Bloque' : 'Nuevo Bloque');
    setText('btn-save-block', block ? 'Guardar Cambios' : 'Crear Bloque');

    renderBlockHabitsList();
    bindBlockModal();
    openModal('modal-block');
  }

  function renderBlockHabitsList() {
    const list = el('block-habits-list');
    const empty = el('block-habits-empty');
    const count = el('block-habits-count');
    if (!list) return;

    const n = _blockPendingHabits.length;
    if (count) count.textContent = `(${n}/3)`;

    // Botón añadir: deshabilitado si ya hay 3
    const btnAdd = el('btn-add-habit-to-block');
    if (btnAdd) btnAdd.disabled = n >= 3;

    if (!n) {
      if (empty) empty.classList.remove('hidden');
      list.innerHTML = '';
      if (empty) list.appendChild(empty);
      return;
    }

    if (empty) empty.classList.add('hidden');

    list.innerHTML = _blockPendingHabits.map((h, i) => {
      const typeLabel = h.type === 'habitor' ? 'Habitór' : h.type === 'habitod' ? 'Habitód' : 'Habitó';
      return `
        <div class="block-habit-row">
          <span class="block-habit-type ${h.type}">${typeLabel}</span>
          <span class="block-habit-name">${h.name || 'Sin nombre'}</span>
          <button class="block-habit-remove" data-index="${i}" title="Eliminar">✕</button>
        </div>`;
    }).join('');

    list.querySelectorAll('.block-habit-remove').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index);
        // Si el hábito ya existe en storage, lo eliminamos al guardar el bloque
        _blockPendingHabits.splice(idx, 1);
        renderBlockHabitsList();
      });
    });
  }

  function bindBlockModal() {
    const btnAdd = el('btn-add-habit-to-block');
    if (btnAdd) {
      // Remover listener previo para evitar duplicados
      btnAdd.replaceWith(btnAdd.cloneNode(true));
      el('btn-add-habit-to-block').addEventListener('click', () => {
        if (_blockPendingHabits.length >= 3) return;
        openHabitTypeSelector();
      });
    }

    const btnSave = el('btn-save-block');
    if (btnSave) {
      btnSave.replaceWith(btnSave.cloneNode(true));
      el('btn-save-block').addEventListener('click', saveBlock);
    }
  }

  function saveBlock() {
    const name = el('block-name').value.trim();
    if (!name) { show('block-name-error'); return; }
    hide('block-name-error');

    let blockId = _blockEditId;

    if (blockId) {
      // Editar bloque existente
      Blocks.update(blockId, { name });

      // Eliminar hábitos del bloque que ya no están en _blockPendingHabits
      const existingIds = _blockPendingHabits.filter(h => h.id).map(h => h.id);
      Habits.byBlock(blockId).forEach(h => {
        if (!existingIds.includes(h.id)) Habits.remove(h.id);
      });
    } else {
      // Nuevo bloque: posición en centro del canvas visible
      const cam = engine ? engine.getCamera() : { x: 0, y: 0, scale: 1 };
      const container = el('canvas-container');
      const cx = container ? container.clientWidth / 2 : 300;
      const cy = container ? container.clientHeight / 2 : 200;
      const wx = (cx - cam.x) / cam.scale;
      const wy = (cy - cam.y) / cam.scale;
      const newBlock = Blocks.create({ name, x: wx - BLOCK_W / 2, y: wy - BLOCK_H / 2 });
      blockId = newBlock.id;
    }

    // Guardar hábitos nuevos (sin id) y actualizar los existentes (con id)
    _blockPendingHabits.forEach(h => {
      if (h.id) {
        Habits.update(h.id, { ...h, block_id: blockId });
      } else {
        Habits.create({ ...h, block_id: blockId, active: true });
      }
    });

    closeModal('modal-block');
    refreshCanvas();
    renderFocusDay();
    if (Dashboard) Dashboard.render();
    if (Calandrier) Calandrier.render();
  }

  function openHabitTypeSelector() {
    openModal('modal-habit-type');

    // Bind type cards
    qsa('.type-card').forEach(card => {
      card.replaceWith(card.cloneNode(true));
    });
    qsa('.type-card').forEach(card => {
      card.addEventListener('click', () => {
        closeModal('modal-habit-type');
        openHabitForm(null, card.dataset.type);
      });
    });
  }

  /* Estado interno del formulario de hábito */
  let _habitFormType = 'habito';
  let _habitorItems = [];   // [{ id, label }]

  function openHabitForm(habit, type) {
    _habitFormType = type || (habit ? habit.type : 'habito');
    _habitorItems = habit && habit.type_data && habit.type_data.items
      ? [...habit.type_data.items]
      : [];

    el('habit-edit-id').value = habit ? (habit.id || '') : '';
    el('habit-type-hidden').value = _habitFormType;
    el('habit-name').value = habit ? habit.name : '';

    // Campos Habitó
    el('habit-purpose').value = (habit && habit.purpose) || '';
    el('habit-benefit').value = (habit && habit.benefit) || '';
    el('habit-frequency').value = (habit && habit.frequency) || 'daily';
    el('habit-priority').value = (habit && habit.priority) || 'medium';
    el('habit-difficulty').value = (habit && habit.difficulty) || 'moderate';
    el('habit-time').value = (habit && habit.schedule_time) || '';

    // Custom days
    const selectedDays = (habit && habit.custom_days) || [];
    qsa('.day-btn').forEach(btn => {
      btn.classList.toggle('active', selectedDays.includes(parseInt(btn.dataset.day)));
    });
    toggleCustomDays(el('habit-frequency').value);

    // Campos Habitór
    el('habitor-rotation-days').value = (habit && habit.type_data && habit.type_data.rotation_days) || 1;
    renderHabitorItems();

    // Campos Habitód
    const htd = (habit && habit.type_data) || {};
    el('habitod-every-days').value = htd.every_days || 7;
    el('habitod-message').value = htd.message || '';
    el('habitod-persist-days').value = (htd.persist_days === undefined || htd.persist_days === null) ? 3 : htd.persist_days;
    el('habitod-mode').value = htd.schedule_mode === 'weekdays' ? 'weekdays' : 'interval';
    el('habitod-start-date').value = htd.start_date || todayStr();
    const habitodDays = htd.weekdays || [];
    qsa('.hday-btn').forEach(btn => btn.classList.toggle('active', habitodDays.includes(parseInt(btn.dataset.day, 10))));
    toggleHabitodMode(el('habitod-mode').value);

    // Campos Unhabit
    const unhabitDesc = el('unhabit-description');
    if (unhabitDesc) {
      unhabitDesc.value = (habit && habit.type_data && habit.type_data.description) || '';
    }

    // Mostrar campos según tipo
    switchHabitTypeFields(_habitFormType);

    // Badge de tipo
    const badge = el('habit-type-badge');
    if (badge) {
      const labels = { habito: 'HABITÓ', habitor: 'HABITÓR', habitod: 'HABITÓD', unhabit: 'UNHABIT' };
      badge.textContent = labels[_habitFormType] || 'HABITÓ';
      badge.className = 'habit-type-badge ' + _habitFormType;
    }

    setText('modal-habit-title', habit ? 'Editar Hábito' : 'Nuevo Hábito');
    hide('habit-error');
    bindHabitForm();
    openModal('modal-habit');
  }

  function switchHabitTypeFields(type) {
    ['habito', 'habitor', 'habitod', 'unhabit'].forEach(t => {
      const fields = el('fields-' + t);
      if (fields) fields.classList.toggle('hidden', t !== type);
    });
  }

  function toggleHabitodMode(mode) {
    const interval = el('habitod-interval-group');
    const weekdays = el('habitod-weekdays-group');
    if (interval) interval.classList.toggle('hidden', mode === 'weekdays');
    if (weekdays) weekdays.classList.toggle('hidden', mode !== 'weekdays');
  }

  function toggleCustomDays(freq) {
    const g = el('custom-days-group');
    if (g) g.classList.toggle('hidden', freq !== 'custom');
  }

  function renderHabitorItems() {
    const list = el('habitor-items-list');
    if (!list) return;
    list.innerHTML = _habitorItems.map((item, i) => `
      <span class="habitor-item-tag">
        ${item.label}
        <button class="habitor-item-remove" data-index="${i}">✕</button>
      </span>`).join('');

    list.querySelectorAll('.habitor-item-remove').forEach(btn => {
      btn.addEventListener('click', () => {
        _habitorItems.splice(parseInt(btn.dataset.index), 1);
        renderHabitorItems();
      });
    });
  }

  function bindHabitForm() {
    // Frecuencia
    const freqSel = el('habit-frequency');
    if (freqSel) freqSel.onchange = () => toggleCustomDays(freqSel.value);

    // Day buttons
    qsa('.day-btn').forEach(btn => {
      btn.onclick = () => btn.classList.toggle('active');
    });

    // Habitód: modo de programación y días de la semana
    const habitodModeSel = el('habitod-mode');
    if (habitodModeSel) habitodModeSel.onchange = () => toggleHabitodMode(habitodModeSel.value);
    qsa('.hday-btn').forEach(btn => { btn.onclick = () => btn.classList.toggle('active'); });

    // Añadir ítem Habitór
    const btnAddItem = el('btn-add-habitor-item');
    if (btnAddItem) {
      btnAddItem.replaceWith(btnAddItem.cloneNode(true));
      el('btn-add-habitor-item').addEventListener('click', addHabitorItem);
    }
    const itemInput = el('habitor-new-item');
    if (itemInput) {
      itemInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addHabitorItem(); } };
    }

    // Guardar hábito
    const btnSave = el('btn-save-habit');
    if (btnSave) {
      btnSave.replaceWith(btnSave.cloneNode(true));
      el('btn-save-habit').addEventListener('click', saveHabit);
    }
  }

  function addHabitorItem() {
    const input = el('habitor-new-item');
    const val = input ? input.value.trim() : '';
    if (!val) return;
    _habitorItems.push({ id: Date.now().toString(36), label: val });
    if (input) input.value = '';
    renderHabitorItems();
  }

  function saveHabit() {
    const name = el('habit-name').value.trim();
    if (!name) { show('habit-error'); el('habit-error').textContent = 'Nombre requerido.'; return; }

    const type = el('habit-type-hidden').value || 'habito';
    let type_data = {};

    if (type === 'habitor') {
      if (!_habitorItems.length) {
        show('habit-error');
        el('habit-error').textContent = 'Añade al menos un ítem al repositorio.';
        return;
      }
      // Al EDITAR se conserva el ítem actual (y su fecha) si sigue existiendo; al CREAR se sortea uno
      const prev = el('habit-edit-id').value ? Habits.find(el('habit-edit-id').value) : null;
      const prevTd = (prev && prev.type_data) || {};
      const keep = _habitorItems.find(it => it.id === prevTd.current_item_id);
      const current = keep || Habits.pickHabitorItem(_habitorItems, null);
      type_data = {
        items: _habitorItems,
        rotation_days: parseInt(el('habitor-rotation-days').value) || 1,
        current_item_id: current ? current.id : null,
        current_item_set_date: keep ? (prevTd.current_item_set_date || todayStr()) : todayStr(),
      };
    } else if (type === 'habitod') {
      const msg = el('habitod-message').value.trim();
      if (!msg) { show('habit-error'); el('habit-error').textContent = 'El mensaje de notificación es obligatorio.'; return; }
      const mode = el('habitod-mode').value === 'weekdays' ? 'weekdays' : 'interval';
      const weekdays = qsa('.hday-btn.active').map(b => parseInt(b.dataset.day, 10)).sort();
      if (mode === 'weekdays' && !weekdays.length) { show('habit-error'); el('habit-error').textContent = 'Elige al menos un día de la semana.'; return; }
      const every = Math.max(1, parseInt(el('habitod-every-days').value, 10) || 7);
      const rawPersist = parseInt(el('habitod-persist-days').value, 10);
      const persist = Number.isNaN(rawPersist) ? 3 : Math.max(0, Math.min(14, rawPersist));
      const today = todayStr();
      let start = el('habitod-start-date').value || today;
      if (start < today) start = today;
      const prev = el('habit-edit-id').value ? Habits.find(el('habit-edit-id').value) : null;
      const ptd = (prev && prev.type_data) || {};
      const sameSchedule = !!prev && !!ptd.next_due && ptd.schedule_mode === mode && (mode === 'weekdays'
        ? JSON.stringify((ptd.weekdays || []).slice().sort()) === JSON.stringify(weekdays)
        : parseInt(ptd.every_days, 10) === every && ptd.start_date === start);
      type_data = { schedule_mode: mode, every_days: every, weekdays: mode === 'weekdays' ? weekdays : [], message: msg, persist_days: persist, start_date: start,
        next_due: sameSchedule ? ptd.next_due : habitodFirstDue({ schedule_mode: mode, weekdays }, start),
        done_dates: ptd.done_dates || [], missed_dates: ptd.missed_dates || [], last_done: ptd.last_done || null };
    } else if (type === 'unhabit') {
      const desc = el('unhabit-description') ? el('unhabit-description').value.trim() : '';
      // Al EDITAR un Unhabit se conservan sus recaídas (antes se reiniciaban a [])
      const prev = el('habit-edit-id').value ? Habits.find(el('habit-edit-id').value) : null;
      type_data = {
        description: desc,
        relapse_dates: (prev && prev.type_data && prev.type_data.relapse_dates) || [],
      };
    }

       // --- Obtener frecuencia y días personalizados ---
  const frequency = (el('habit-frequency') && el('habit-frequency').value) || 'daily';
  // Si es custom, tomar botones con clase .day-btn que tengan la clase 'active'
  const custom_days = [];
  if (frequency === 'custom') {
    qsa('.day-btn').forEach(b => {
      if (b.classList.contains('active')) custom_days.push(parseInt(b.dataset.day, 10));
    });
  }

    const habitData = {
      name,
      type,
      type_data,
      purpose: el('habit-purpose').value.trim(),
      benefit: el('habit-benefit').value.trim(),
      frequency,
      custom_days,
      priority: el('habit-priority').value,
      difficulty: el('habit-difficulty').value,
      schedule_time: el('habit-time').value,
      active: true,
    };

    const editId = el('habit-edit-id').value;

    if (editId) {
      // Actualizar hábito existente en storage directamente
      Habits.update(editId, habitData);
      closeModal('modal-habit');
      refreshCanvas();
      renderFocusDay();
      if (Dashboard) Dashboard.render();
      if (Calandrier) Calandrier.render();
    } else {
      // Hábito nuevo: añadir a _blockPendingHabits (se guarda al guardar el bloque)
      _blockPendingHabits.push({ ...habitData, id: null });
      closeModal('modal-habit');
      renderBlockHabitsList();
      openModal('modal-block');
    }

    hide('habit-error');
  }

  /* ============================================
     IDENTITY FORM
     ============================================ */
  /* ============================================
     IDENTITY FORM + SELECTOR DE ICONOS (Iconify)
     ============================================ */
  let _identityIcon = null;        // { id, body, width, height } | null
  let _iconSearchTouched = false;  // true si el usuario escribió en el buscador de iconos
  let _iconSearchTimer = null;
  let _iconSearchAbort = null;

  function iconCell(ic) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-cell' + (_identityIcon && _identityIcon.id === ic.id ? ' active' : '');
    btn.title = ic.id;
    btn.dataset.iconId = ic.id;
    const img = document.createElement('img');           // SIEMPRE <img>, nunca innerHTML con SVG externo
    img.alt = ic.id;
    img.src = IconifyIcons.dataUrl(ic, '#d9d9d9');
    btn.appendChild(img);
    btn.addEventListener('click', () => {
      _identityIcon = { id: ic.id, body: ic.body, width: ic.width, height: ic.height };
      IconifyIcons.addRecent(_identityIcon);
      renderIconPreview();
      markActiveIcon();
      renderRecentIcons();
    });
    return btn;
  }

  function markActiveIcon() {
    qsa('.icon-cell').forEach(c => {
      c.classList.toggle('active', !!_identityIcon && c.dataset.iconId === _identityIcon.id);
    });
  }

  function renderIconPreview() {
    const box = el('icon-picker-selected');
    if (!box) return;
    const thumb = document.createElement('div');
    thumb.className = 'icon-picker-thumb';
    if (_identityIcon) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = IconifyIcons.dataUrl(_identityIcon, '#d9d9d9');
      thumb.appendChild(img);
    } else {
      thumb.textContent = '◈';
    }
    const label = document.createElement('span');
    label.className = 'icon-picker-label';
    label.textContent = _identityIcon ? _identityIcon.id : 'Sin icono';
    const nodes = [thumb, label];
    if (_identityIcon) {
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'btn btn-ghost btn-xs';
      rm.textContent = 'Quitar';
      rm.addEventListener('click', () => {
        _identityIcon = null;
        renderIconPreview();
        markActiveIcon();
      });
      nodes.push(rm);
    }
    box.replaceChildren(...nodes);
  }

  async function renderRecentIcons() {
    const wrap = el('icon-recent');
    const title = el('icon-recent-title');
    if (!wrap) return;
    const ids = IconifyIcons.getRecent();
    if (!ids.length) { wrap.replaceChildren(); if (title) title.classList.add('hidden'); return; }
    try {
      const data = await IconifyIcons.getIcons(ids);   // casi siempre sale de la caché local
      const icons = ids.map(id => data[id] ? { id, ...data[id] } : null).filter(Boolean);
      wrap.replaceChildren(...icons.map(iconCell));
      if (title) title.classList.toggle('hidden', !icons.length);
    } catch (e) {
      wrap.replaceChildren();
      if (title) title.classList.add('hidden');
    }
  }

  async function runIconSearch(query) {
    const status = el('icon-picker-status');
    const grid = el('icon-grid');
    if (!status || !grid) return;
    if (_iconSearchAbort) _iconSearchAbort.abort();
    if (!IconifyIcons.normalizeQuery(query)) {
      grid.replaceChildren();
      status.textContent = 'Escribe una palabra para buscar iconos.';
      return;
    }
    _iconSearchAbort = new AbortController();
    const signal = _iconSearchAbort.signal;
    status.textContent = 'Buscando…';
    try {
      const ids = await IconifyIcons.search(query, signal);
      if (!ids.length) {
        grid.replaceChildren();
        status.textContent = 'Sin resultados. Prueba otra palabra (también funciona en inglés).';
        return;
      }
      const data = await IconifyIcons.getIcons(ids, signal);
      const icons = ids.map(id => data[id] ? { id, ...data[id] } : null).filter(Boolean);
      grid.replaceChildren(...icons.map(iconCell));
      status.textContent = '';
    } catch (e) {
      if (e && e.name === 'AbortError') return;      // llegó una búsqueda más nueva
      grid.replaceChildren();
      status.textContent = 'No se pudo conectar. Puedes elegir entre tus iconos recientes.';
    }
  }

  function scheduleIconSearch(query, immediate) {
    clearTimeout(_iconSearchTimer);
    if (immediate) { runIconSearch(query); return; }
    _iconSearchTimer = setTimeout(() => runIconSearch(query), 350);
  }

  function openIdentityForm(identity) {
    el('identity-edit-id').value = identity ? identity.id : '';
    el('identity-label').value = identity ? identity.label : '';
    hide('identity-error');
    setText('modal-identity-title', identity ? 'Editar Identidad' : 'Nueva Identidad');
    setText('btn-save-identity', identity ? 'Guardar Cambios' : 'Crear Identidad');

    _identityIcon = (identity && identity.icon) ? { ...identity.icon } : null;
    _iconSearchTouched = false;
    renderIconPreview();
    renderRecentIcons();

    const nameInput = el('identity-label');
    const searchInput = el('icon-search');
    if (searchInput) searchInput.value = identity ? identity.label : '';
    const grid = el('icon-grid');
    if (grid) grid.replaceChildren();
    const status = el('icon-picker-status');
    if (status) status.textContent = '';

    // Mientras el usuario no use el buscador de iconos, el nombre de la identidad lo alimenta
    nameInput.oninput = () => {
      if (_iconSearchTouched || !searchInput) return;
      searchInput.value = nameInput.value;
      scheduleIconSearch(nameInput.value);
    };
    if (searchInput) {
      searchInput.oninput = () => {
        _iconSearchTouched = searchInput.value.trim().length > 0;
        scheduleIconSearch(searchInput.value);
      };
    }
    if (identity && identity.label) scheduleIconSearch(identity.label, true);

    // Bind guardar
    const btnSave = el('btn-save-identity');
    if (btnSave) {
      btnSave.replaceWith(btnSave.cloneNode(true));
      el('btn-save-identity').addEventListener('click', () => {
        const label = el('identity-label').value.trim();
        if (!label) { show('identity-error'); return; }
        hide('identity-error');

        if (identity) {
          Identities.update(identity.id, { label, icon: _identityIcon });
        } else {
          const cam = engine ? engine.getCamera() : { x: 0, y: 0, scale: 1 };
          const container = el('canvas-container');
          const cx = container ? container.clientWidth / 2 : 300;
          const cy = container ? container.clientHeight / 2 : 200;
          const wx = (cx - cam.x) / cam.scale;
          const wy = (cy - cam.y) / cam.scale + 160;
          Identities.create({ label, icon: _identityIcon, x: wx - IDENTITY_W / 2, y: wy });
        }

        closeModal('modal-identity');
        refreshCanvas();
      });
    }

    openModal('modal-identity');
  }

  /* ============================================
     CONNECT MODAL
     ============================================ */
  let _connectFromId = null;
  let _connectSelectedTargetId = null;
  let _connectSelectedType = null;

  function openConnectModal(fromId) {
    _connectFromId = fromId;
    _connectSelectedTargetId = null;
    _connectSelectedType = null;
    hide('connect-error');

    const blocks = Blocks.list();
    const identities = Identities.list();
    const fromBlock = Blocks.find(fromId);
    const fromIdentity = Identities.find(fromId);
    const fromName = fromBlock ? fromBlock.name : fromIdentity ? fromIdentity.label : '?';

    const hint = el('connect-modal-hint');
    if (hint) hint.textContent = `Conectar "${fromName}" a:`;

    let options = [];
    if (fromBlock) {
      options = [
        ...blocks.filter(b => b.id !== fromId).map(b => ({ id: b.id, type: 'block', label: b.name })),
        ...identities.map(id => ({ id: id.id, type: 'identity', label: id.label, emoji: id.emoji })),
      ];
    } else if (fromIdentity) {
      options = [{ id: 'silhouette', type: 'silhouette', label: 'Silueta — Tú', emoji: '◈' }];
    }

    if (!options.length) {
      const optList = el('connect-options-list');
      if (optList) optList.innerHTML = '<p class="items-empty">No hay nodos disponibles. Crea bloques o identidades primero.</p>';
      openModal('modal-connect');
      return;
    }

    const optList = el('connect-options-list');
    if (optList) {
      optList.innerHTML = options.map(o => `
        <button class="connect-option-btn" data-target-id="${o.id}" data-target-type="${o.type}">
          <span>${o.emoji || ''} ${o.label}</span>
          <span class="connect-option-type">${o.type}</span>
        </button>`).join('');

      optList.querySelectorAll('.connect-option-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          optList.querySelectorAll('.connect-option-btn').forEach(b => b.classList.remove('selected'));
          btn.classList.add('selected');
          _connectSelectedTargetId = btn.dataset.targetId;
          _connectSelectedType = btn.dataset.targetType;
        });
      });
    }

    // Bind guardar conexión
    const btnSave = el('btn-save-connect');
    if (btnSave) {
      btnSave.replaceWith(btnSave.cloneNode(true));
      el('btn-save-connect').addEventListener('click', () => {
        if (!_connectSelectedTargetId) { show('connect-error'); return; }
        hide('connect-error');

        const fromType = fromBlock ? 'block' : 'identity';
        Connections.create({
          from_id: _connectFromId,
          from_type: fromType,
          to_id: _connectSelectedTargetId,
          to_type: _connectSelectedType,
        });

        closeModal('modal-connect');
        refreshCanvas();
      });
    }

    openModal('modal-connect');
  }

  /* ============================================
     DELETE NODE
     ============================================ */
  function confirmDeleteNode(id) {
    const block = Blocks.find(id);
    const identity = Identities.find(id);
    const label = block ? block.name : identity ? identity.label : id;

    setText('confirm-text', block
      ? `¿Eliminar "${label}"? Sus hábitos y conexiones también se eliminarán.`
      : `¿Eliminar "${label}"? Sus conexiones también se eliminarán.`);
    Habitos._pendingDeleteFn = () => {
      if (block) Blocks.remove(id);
      else if (identity) Identities.remove(id);
      refreshCanvas();
      renderFocusDay();
      if (Dashboard) Dashboard.render();
      if (Calandrier) Calandrier.render();
    };
    openModal('modal-confirm');
  }

  /* ============================================
     TASK FORM
     ============================================ */
  function openTaskForm(task) {
    el('task-edit-id').value = task ? task.id : '';
    el('task-name').value = task ? task.name : '';
    el('task-purpose').value = task ? task.purpose : '';
    el('task-date').value = task ? (task.due_date || todayStr()) : todayStr();
    el('task-priority').value = task ? task.priority : 'medium';
    hide('task-error');
    setText('modal-task-title', task ? 'Editar Tarea' : 'Nueva Tarea');
    setText('btn-save-task', task ? 'Guardar Cambios' : 'Crear Tarea');
    openModal('modal-task');
  }

  function confirmDeleteTask(id) {
    const task = Tasks.find(id);
    if (!task || !Tasks.canEdit(id)) return;
    setText('confirm-text', `¿Eliminar la tarea "${task.name}"?`);
    Habitos._pendingDeleteFn = () => {
      if (!Tasks.remove(id)) return;
      renderFocusDay();
      refreshCanvas();
      if (Dashboard) Dashboard.render();
      if (Calandrier) Calandrier.render();
    };
    openModal('modal-confirm');
  }

  function refreshTaskViews() {
    renderFocusDay();
    if (Dashboard) Dashboard.render();
    if (Calandrier) Calandrier.render();
  }

  function bindTaskModal() {
    const btnSaveTask = el('btn-save-task');
    if (btnSaveTask) {
      btnSaveTask.onclick = () => {
        const name = el('task-name').value.trim();
        const purpose = el('task-purpose').value.trim();
        if (!name) { showTaskError('Nombre requerido.'); return; }
        if (!purpose) { showTaskError('Propósito obligatorio.'); return; }
        const data = {
          name, purpose,
          due_date: el('task-date').value,
          priority: el('task-priority').value,
        };
        const editId = el('task-edit-id').value;
        if (editId) Tasks.update(editId, data);
        else Tasks.create(data);
        closeModal('modal-task');
        refreshTaskViews();
      };
    }

    const btnConfirm = el('btn-confirm-delete');
    if (btnConfirm) {
      btnConfirm.onclick = () => {
        if (Habitos._pendingDeleteFn) { Habitos._pendingDeleteFn(); Habitos._pendingDeleteFn = null; }
        closeModal('modal-confirm');
      };
    }
  }

  function showTaskError(msg) {
    const e = el('task-error');
    if (e) { e.textContent = msg; e.classList.remove('hidden'); }
  }

  return { render, refreshCanvas, confirmDeleteTask, _pendingDeleteFn: null };
})();
