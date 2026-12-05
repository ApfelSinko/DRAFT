let activeTool = 'select', isPanning = false, spaceDown = false, shiftDown = false;
let panStart = { x: 0, y: 0 }, moveStart = null, pendingModalAction = null;
let constructPts = new Array();

const toolHints = {
  select: 'Перетащи точку — привязанные линии перестроятся! Двойной клик по точке — переименовать её',
  trim: 'Кликни по участку прямой или отрезка, чтобы усечь его до ближайших пересечений',
  point: 'Кликни в нужное место, чтобы поставить точку и задать ей имя',
  line: 'ЛКМ — начало отрезка, второй клик — конец',
  infline: 'Укажи 2 точки — через них пройдёт бесконечная прямая',
  poly: 'Кликай узлы ломаной • ПКМ или Enter завершают полилинию',
  rect: 'ЛКМ — первый угол прямоугольника, второй клик — противоположный угол',
  circle: 'ЛКМ — центр окружности, второй клик — радиус',
  circle3: 'Укажи 3 точки на окружности',
  arc: 'Укажи 3 точки на дуге: начало, вершину изгиба и конец',
  parallel: '1-й и 2-й клик — опорная прямая, 3-й клик — точка параллельной прямой',
  perpTo: '1-й и 2-й клик — опорная прямая, 3-й клик — точка, через которую пройдёт перпендикуляр',
  perpFrom: '1-й клик — точка восставления перпендикуляра, 2-й — направление опорной прямой',
  perp: 'Укажи 2 точки отрезка — система построит срединный перпендикуляр',
  bisector: '1-й клик — вершина угла, 2-й и 3-й — точки на его сторонах',
  tangent: '1-й клик — по окружности, 2-й клик — точка касания или внешняя точка',
  biTangent: 'Кликни по 1-й окружности, затем по 2-й (тип касательной справа)',
  fixedAngle: '1-й клик — вершина угла, 2-й клик — направление первой стороны (градусы справа)',
  arrow: 'ЛКМ — начало выноски, второй клик — остриё стрелки',
  dim: 'Укажи две точки — инструмент измерит расстояние в миллиметрах',
  angle: '1-й клик — вершина угла, 2-й и 3-й — точки на его сторонах',
  area: 'Кликай по отдельным отрезкам/сторонам между пересечениями, чтобы замкнуть контур',
  text: 'Кликни в любое место чертежа, чтобы разместить текст с символами и индексами',
  erase: 'Кликни по элементу, чтобы удалить его'
};

document.querySelectorAll('.toolbar .tool').forEach(btn => {
  btn.addEventListener('click', () => selectTool(btn.dataset.tool));
});

function selectTool(t) {
  activeTool = t; draftShape = null; constructPts = new Array();
  if (t !== 'area') areaSubSegments = new Array();
  document.querySelectorAll('.toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  document.getElementById('tool-hint').textContent = toolHints[t] || '';
  const angPanel = document.getElementById('angle-panel');
  if (angPanel) angPanel.style.display = ['angle', 'fixedAngle', 'tangent', 'biTangent'].includes(t) ? 'flex' : 'none';
  render();
}

function resetAreaSelection() {
  areaSubSegments = new Array();
  updateAreaMeasureBox();
  render();
}

function insSym(sym) {
  const inp = document.getElementById('text-input');
  const start = inp.selectionStart || inp.value.length;
  inp.value = inp.value.slice(0, start) + sym + inp.value.slice(start);
  inp.focus();
  inp.selectionStart = inp.selectionEnd = start + sym.length;
}

function trimAtPoint(wx, wy) {
  const idx = hitTest(wx, wy);
  if (idx === -1 || isLayerLocked(shapes.at(idx).layer)) return;
  const s = shapes.at(idx);
  if (s.type !== 'line' && s.type !== 'infline') return;

  const targetSeg = { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 };
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy || 1;
  const clickT = Math.max(0, Math.min(1, ((wx - s.x1) * dx + (wy - s.y1) * dy) / l2));

  const ts = new Array(0, 1);
  shapes.forEach((other, oIdx) => {
    if (oIdx === idx || !isLayerVisible(other.layer)) return;
    getShapeSegments(other).forEach(seg => {
      const hit = intersectSegs(targetSeg, seg);
      if (hit && hit.t > 1e-4 && hit.t < 1 - 1e-4) ts.push(hit.t);
    });
    if (other.type === 'circle') {
      const r = Math.hypot(other.x2 - other.x1, other.y2 - other.y1);
      intersectSegCircle(targetSeg, other.x1, other.y1, r).forEach(hit => { if (hit.t > 1e-4 && hit.t < 1 - 1e-4) ts.push(hit.t); });
    } else if (other.type === 'circle3' && other.pts.length === 3) {
      const c = circleFrom3Points(other.pts.at(0), other.pts.at(1), other.pts.at(2));
      if (c) intersectSegCircle(targetSeg, c.cx, c.cy, c.r).forEach(hit => { if (hit.t > 1e-4 && hit.t < 1 - 1e-4) ts.push(hit.t); });
    }
  });

  ts.sort((a, b) => a - b);
  if (ts.length <= 2) return;

  let tLeft = 0, tRight = 1;
  for (let i = 0; i < ts.length - 1; i++) {
    if (clickT >= ts.at(i) - 1e-4 && clickT <= ts.at(i + 1) + 1e-4) { tLeft = ts.at(i); tRight = ts.at(i + 1); break; }
  }

  saveHistory();
  shapes.splice(idx, 1);
  const ptAt = t => ({ x: s.x1 + t * dx, y: s.y1 + t * dy });
  if (tLeft > 1e-4) { const pA = ptAt(0), pB = ptAt(tLeft); shapes.push({ type: 'line', layer: s.layer, x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y, style: { ...s.style } }); }
  if (tRight < 1 - 1e-4) { const pC = ptAt(tRight), pD = ptAt(1); shapes.push({ type: 'line', layer: s.layer, x1: pC.x, y1: pC.y, x2: pD.x, y2: pD.y, style: { ...s.style } }); }
  render();
}
function getShapePoints(s) {
  if (s.pts) return s.pts;
  if (s.x2 !== undefined) return new Array({ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 });
  return new Array({ x: s.x1, y: s.y1 });
}

function rotateSelected() {
  if (selectedIdx === -1 || isLayerLocked(shapes.at(selectedIdx).layer)) return;
  saveHistory();
  const s = shapes.at(selectedIdx), pts = getShapePoints(s);
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  const rot = (px, py) => ({ x: cx - (py - cy), y: cy + (px - cx) });
  if (s.pts) s.pts = s.pts.map(p => rot(p.x, p.y));
  else if (s.x2 !== undefined) {
    const p1 = rot(s.x1, s.y1), p2 = rot(s.x2, s.y2);
    s.x1 = p1.x; s.y1 = p1.y; s.x2 = p2.x; s.y2 = p2.y;
  }
  delete s.rightMark;
  delete s.refs;
  render();
}

function mirrorSelected() {
  if (selectedIdx === -1 || isLayerLocked(shapes.at(selectedIdx).layer)) return;
  saveHistory();
  const s = shapes.at(selectedIdx), pts = getShapePoints(s);
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  if (s.pts) s.pts.forEach(p => { p.x = 2 * cx - p.x; });
  else if (s.x2 !== undefined) { s.x1 = 2 * cx - s.x1; s.x2 = 2 * cx - s.x2; }
  delete s.rightMark;
  delete s.refs;
  render();
}

function hitTest(wx, wy) {
  const tol = 10 / cam.zoom;
  const distToSeg = (px, py, x1, y1, x2, y2) => {
    const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2));
    return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
  };

  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes.at(i);
    if (!isLayerVisible(s.layer)) continue;
    if (s.type === 'point') {
      if (Math.hypot(wx - s.x1, wy - s.y1) < tol + 6) return i;
    } else if (['line', 'infline', 'arrow', 'dim'].includes(s.type)) {
      if (distToSeg(wx, wy, s.x1, s.y1, s.x2, s.y2) < tol) return i;
    } else if (s.type === 'rect') {
      const minX = Math.min(s.x1, s.x2), maxX = Math.max(s.x1, s.x2);
      const minY = Math.min(s.y1, s.y2), maxY = Math.max(s.y1, s.y2);
      if (wx >= minX - tol && wx <= maxX + tol && wy >= minY - tol && wy <= maxY + tol) return i;
    } else if (s.type === 'circle') {
      if (Math.abs(Math.hypot(wx - s.x1, wy - s.y1) - Math.hypot(s.x2 - s.x1, s.y2 - s.y1)) < tol) return i;
    } else if (s.type === 'circle3' && s.pts.length === 3) {
      const c = circleFrom3Points(s.pts.at(0), s.pts.at(1), s.pts.at(2));
      if (c && Math.abs(Math.hypot(wx - c.cx, wy - c.cy) - c.r) < tol) return i;
    } else if (s.pts) {
      for (let k = 0; k < s.pts.length - 1; k++) {
        if (distToSeg(wx, wy, s.pts.at(k).x, s.pts.at(k).y, s.pts.at(k + 1).x, s.pts.at(k + 1).y) < tol) return i;
      }
    } else if (s.type === 'text') {
      const wText = s.text.length * s.style.fontSize * 0.6;
      if (wx >= s.x1 - 5 && wx <= s.x1 + wText + 5 && wy >= s.y1 - 5 && wy <= s.y1 + s.style.fontSize + 5) return i;
    }
  }
  return -1;
}
const INF_TOOLS_2PT = new Array('infline', 'perp', 'perpFrom', 'fixedAngle');
const INF_TOOLS_3PT = new Array('parallel', 'perpTo', 'bisector');
const SHAPE_3PT = new Array('arc', 'circle3', 'angle');

canvas.addEventListener('dblclick', e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const wRaw = screenToWorld(sx, sy);
  const idx = hitTest(wRaw.x, wRaw.y);
  if (idx !== -1 && shapes.at(idx).type === 'point' && !isLayerLocked(shapes.at(idx).layer)) {
    openInputModal(sx, sy, shapes.at(idx).label || '', 'Переименовать точку', val => {
      saveHistory();
      shapes.at(idx).label = val;
      render();
    });
  }
});

canvas.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (activeTool === 'poly' && draftShape && draftShape.pts.length > 1) {
    draftShape.pts.pop();
    draftShape.refs.pts.pop();
    saveHistory();
    shapes.push(draftShape);
    draftShape = null;
    render();
  }
});

canvas.addEventListener('mousedown', e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;

  if (e.button === 1 || spaceDown) {
    isPanning = true;
    panStart = { x: e.clientX - cam.x, y: e.clientY - cam.y };
    return;
  }
  if (e.button !== 0) return;

  if (activeTool === 'select') {
    const wRaw = screenToWorld(sx, sy);
    selectedIdx = hitTest(wRaw.x, wRaw.y);
    if (selectedIdx !== -1 && !isLayerLocked(shapes.at(selectedIdx).layer)) {
      saveHistory();
      moveStart = { x: wRaw.x, y: wRaw.y };
    }
    render();
    return;
  }

  if (isLayerLocked(activeLayerId)) {
    alert('Активный слой заблокирован 🔒');
    return;
  }
  const pt = getSnappedPoint(sx, sy);
  if (activeTool === 'trim') {
    const wRaw = screenToWorld(sx, sy);
    trimAtPoint(wRaw.x, wRaw.y);
    return;
  }
  if (activeTool === 'erase') {
    const wRaw = screenToWorld(sx, sy), idx = hitTest(wRaw.x, wRaw.y);
    if (idx !== -1 && !isLayerLocked(shapes.at(idx).layer)) {
      saveHistory();
      shapes.splice(idx, 1);
      render();
    }
    return;
  }
  if (activeTool === 'area') {
    const wRaw = screenToWorld(sx, sy);
    const sub = extractSubSegmentAt(wRaw.x, wRaw.y);
    if (sub) {
      const existsIdx = areaSubSegments.findIndex(s => Math.hypot(s.x1 - sub.x1, s.y1 - sub.y1) < 1 && Math.hypot(s.x2 - sub.x2, s.y2 - sub.y2) < 1);
      if (existsIdx !== -1) areaSubSegments.splice(existsIdx, 1);
      else areaSubSegments.push(sub);
      updateAreaMeasureBox();
      render();
    }
    return;
  }
  if (activeTool === 'point') {
    const defaultLabel = getNextPointName(shapes);
    openInputModal(sx, sy, defaultLabel, 'Имя новой точки (Enter — принять)', val => {
      saveHistory();
      shapes.push({
        type: 'point',
        id: 'pt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        label: val,
        layer: activeLayerId,
        x1: pt.x,
        y1: pt.y,
        style: { ...curStyle }
      });
      render();
    });
    return;
  }
  if (activeTool === 'text') {
    openInputModal(sx, sy, '', 'Надпись (используйте символы и индексы)', val => {
      if (val) {
        saveHistory();
        shapes.push({ type: 'text', layer: activeLayerId, x1: pt.x, y1: pt.y, text: val, style: { ...curStyle } });
        render();
      }
    });
    return;
  }
  if (activeTool === 'tangent') {
    if (!constructPts.length) {
      const wRaw = screenToWorld(sx, sy), c = findCircleNear(wRaw.x, wRaw.y);
      if (c) {
        constructPts.push(c);
        document.getElementById('tool-hint').textContent = 'Теперь укажи точку касания или внешнюю точку';
      }
    } else {
      const built = buildTangentLine(constructPts.at(0), pt, { ...curStyle }, angleCfg.dir);
      if (built) { saveHistory(); built.layer = activeLayerId; shapes.push(built); }
      constructPts = new Array();
      draftShape = null;
      document.getElementById('tool-hint').textContent = toolHints.tangent;
    }
    render();
    return;
  }
  if (activeTool === 'biTangent') {
    const wRaw = screenToWorld(sx, sy), c = findCircleNear(wRaw.x, wRaw.y);
    if (!c) return;
    constructPts.push(c);
    if (constructPts.length === 1) {
      document.getElementById('tool-hint').textContent = 'Теперь кликни по второй окружности';
    } else {
      const built = buildBiTangentLine(constructPts.at(0), constructPts.at(1), { ...curStyle }, angleCfg.dir);
      if (built) { saveHistory(); built.layer = activeLayerId; shapes.push(built); }
      constructPts = new Array();
      document.getElementById('tool-hint').textContent = toolHints.biTangent;
    }
    render();
    return;
  }
  if (INF_TOOLS_2PT.includes(activeTool) || INF_TOOLS_3PT.includes(activeTool)) {
    const needed = INF_TOOLS_2PT.includes(activeTool) ? 2 : 3;
    constructPts.push(pt);
    if (constructPts.length < needed) {
      draftShape = { type: 'line', layer: activeLayerId, x1: constructPts.at(0).x, y1: constructPts.at(0).y, x2: pt.x, y2: pt.y, style: { ...curStyle, dash: 'dashed' } };
    } else {
      const built = buildConstructedLine(activeTool, constructPts, { ...curStyle }, { ...angleCfg });
      if (built) {
        saveHistory();
        built.layer = activeLayerId;
        built.constructTool = activeTool;
        built.constructCfg = { ...angleCfg };
        built.rawConstructPts = constructPts.map(p => ({ x: p.x, y: p.y }));
        built.refs = { cPts: constructPts.map(p => p.ptId || null) };
        shapes.push(built);
      }
      constructPts = new Array();
      draftShape = null;
    }
    render();
    return;
  }
  if (activeTool === 'poly') {
    if (!draftShape) {
      draftShape = { type: 'poly', layer: activeLayerId, pts: new Array({ x: pt.x, y: pt.y }, { x: pt.x, y: pt.y }), refs: { pts: new Array(pt.ptId || null, null) }, style: { ...curStyle } };
    } else {
      const last = draftShape.pts.length - 1;
      draftShape.pts.splice(last, 1, { x: pt.x, y: pt.y });
      draftShape.refs.pts.splice(last, 1, pt.ptId || null);
      draftShape.pts.push({ x: pt.x, y: pt.y });
      draftShape.refs.pts.push(null);
    }
    render();
    return;
  }
  if (SHAPE_3PT.includes(activeTool)) {
    const extra = activeTool === 'angle' ? { angleCfg: { ...angleCfg } } : {};
    if (!draftShape) {
      draftShape = { type: activeTool, layer: activeLayerId, pts: new Array({ x: pt.x, y: pt.y }, { x: pt.x, y: pt.y }), refs: { pts: new Array(pt.ptId || null, null) }, style: { ...curStyle }, ...extra };
    } else if (draftShape.pts.length === 2) {
      draftShape.pts.splice(1, 1, { x: pt.x, y: pt.y });
      draftShape.refs.pts.splice(1, 1, pt.ptId || null);
      draftShape.pts.push({ x: pt.x, y: pt.y });
      draftShape.refs.pts.push(null);
    } else {
      draftShape.pts.splice(2, 1, { x: pt.x, y: pt.y });
      draftShape.refs.pts.splice(2, 1, pt.ptId || null);
      saveHistory();
      shapes.push(draftShape);
      draftShape = null;
    }
    render();
    return;
  }
  if (!draftShape) {
    draftShape = { type: activeTool, layer: activeLayerId, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, refs: { p1: pt.ptId || null, p2: null }, style: { ...curStyle } };
  } else {
    const endPt = getSnappedPoint(sx, sy, { x: draftShape.x1, y: draftShape.y1 });
    draftShape.x2 = endPt.x;
    draftShape.y2 = endPt.y;
    draftShape.refs.p2 = endPt.ptId || null;
    saveHistory();
    shapes.push(draftShape);
    draftShape = null;
  }
  render();
});

canvas.addEventListener('mousemove', e => {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  if (isPanning) {
    cam.x = e.clientX - panStart.x;
    cam.y = e.clientY - panStart.y;
    render();
    return;
  }
  const anchor = (activeTool !== 'tangent' && activeTool !== 'biTangent' && constructPts.length)
    ? constructPts.at(-1)
    : draftShape && (draftShape.x1 !== undefined ? { x: draftShape.x1, y: draftShape.y1 } : draftShape.pts.at(-2));
  const pt = getSnappedPoint(sx, sy, anchor);

  document.getElementById('coords-readout').textContent =
    `X: ${Math.round((pt.x / GRID_STEP) * 10)} мм | Y: ${Math.round((-pt.y / GRID_STEP) * 10)} мм | Масштаб: ${Math.round(cam.zoom * 100)}%`;

  if (activeTool === 'select' && moveStart && selectedIdx !== -1) {
    const wRaw = screenToWorld(sx, sy);
    const targetPt = shapes.at(selectedIdx).type === 'point'
      ? (opts.snapGrid ? { x: Math.round(wRaw.x / GRID_STEP) * GRID_STEP, y: Math.round(wRaw.y / GRID_STEP) * GRID_STEP } : wRaw)
      : pt;
    const dx = targetPt.x - moveStart.x, dy = targetPt.y - moveStart.y, s = shapes.at(selectedIdx);
    if (s.pts) s.pts.forEach(p => { p.x += dx; p.y += dy; });
    else { s.x1 += dx; s.y1 += dy; if (s.x2 !== undefined) { s.x2 += dx; s.y2 += dy; } }
    if (s.auxPts) s.auxPts.forEach(p => { p.x += dx; p.y += dy; });
    if (s.rightMark) { s.rightMark.vx += dx; s.rightMark.vy += dy; }
    moveStart = targetPt;
    render();
    return;
  }
  if (activeTool === 'tangent' && constructPts.length === 1) {
    draftShape = buildTangentLine(constructPts.at(0), pt, { ...curStyle }, angleCfg.dir);
    if (draftShape) draftShape.layer = activeLayerId;
    render();
    return;
  }
  if (constructPts.length > 0 && activeTool !== 'biTangent') {
    const needed = INF_TOOLS_2PT.includes(activeTool) ? 2 : 3;
    if (constructPts.length === needed - 1) {
      draftShape = buildConstructedLine(activeTool, constructPts.concat(new Array(pt)), { ...curStyle }, { ...angleCfg });
      if (draftShape) draftShape.layer = activeLayerId;
    } else if (draftShape) { draftShape.x2 = pt.x; draftShape.y2 = pt.y; }
    render();
    return;
  }
  if (draftShape) {
    if (draftShape.type === 'poly' || SHAPE_3PT.includes(draftShape.type)) draftShape.pts.splice(-1, 1, { x: pt.x, y: pt.y });
    else { draftShape.x2 = pt.x; draftShape.y2 = pt.y; }
  }
  render();
});
window.addEventListener('mouseup', () => { isPanning = false; moveStart = null; });

canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect(), sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const before = screenToWorld(sx, sy);
  cam.zoom = Math.max(0.25, Math.min(5.0, cam.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
  const after = screenToWorld(sx, sy);
  cam.x += (after.x - before.x) * cam.zoom;
  cam.y += (after.y - before.y) * cam.zoom;
  render();
}, { passive: false });

function openInputModal(sx, sy, defaultVal, titleText, callback) {
  pendingModalAction = callback;
  const modal = document.getElementById('text-modal'), input = document.getElementById('text-input');
  document.getElementById('modal-title').textContent = titleText;
  modal.style.left = Math.min(canvas.width - 335, sx) + 'px';
  modal.style.top = Math.min(canvas.height - 135, sy) + 'px';
  modal.style.display = 'flex';
  input.value = defaultVal;
  setTimeout(() => { input.focus(); input.select(); }, 10);
}

function confirmText() {
  const modal = document.getElementById('text-modal'), val = document.getElementById('text-input').value.trim();
  modal.style.display = 'none';
  if (pendingModalAction) {
    const fn = pendingModalAction;
    pendingModalAction = null;
    fn(val);
  }
}

document.getElementById('text-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') confirmText();
  if (e.key === 'Escape') {
    document.getElementById('text-modal').style.display = 'none';
    pendingModalAction = null;
  }
});

window.addEventListener('keydown', e => {
  if (document.activeElement.tagName === 'INPUT') return;
  if (e.code === 'Space') spaceDown = true;
  if (e.key === 'Shift') shiftDown = true;
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selectedIdx !== -1 && !isLayerLocked(shapes.at(selectedIdx).layer)) {
      saveHistory();
      shapes.splice(selectedIdx, 1);
      selectedIdx = -1;
      render();
    }
  }
  if (e.key === 'Escape') {
    draftShape = null;
    constructPts = new Array();
    selectedIdx = -1;
    areaSubSegments = new Array();
    render();
  }
  if (e.key === 'Enter' && activeTool === 'poly' && draftShape && draftShape.pts.length > 1) {
    draftShape.pts.pop();
    draftShape.refs.pts.pop();
    saveHistory();
    shapes.push(draftShape);
    draftShape = null;
    render();
  }
});

window.addEventListener('keyup', e => {
  if (e.code === 'Space') spaceDown = false;
  if (e.key === 'Shift') shiftDown = false;
});

function saveJSON() {
  const blob = new Blob([JSON.stringify({ layers, shapes }, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = 'drawing-project.json';
  link.href = URL.createObjectURL(blob);
  link.click();
}

function loadJSON(e) {
  const file = e.target.files.item(0);
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      saveHistory();
      const data = JSON.parse(ev.target.result);
      if (Array.isArray(data)) shapes = data;
      else {
        layers = data.layers || layers;
        shapes = data.shapes || new Array();
      }
      selectedIdx = -1;
      renderLayersUI();
      render();
    } catch (err) {
      alert('Ошибка чтения файла чертежа');
    }
  };
  reader.readAsText(file);
}

function exportPNG() {
  selectedIdx = -1;
  snapIndicator = null;
  render();
  const link = document.createElement('a');
  link.download = 'drawing-draft.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
}
