// Auto design, all computed locally (rule-based search, no AI model): AP auto-placement,
// channel planning, weak-area detection.

// Auto design options (project.settings.auto, cleaned by cleanAuto in app.js).
// band: "view" = the band on screen; sig: "auto" = the requirement (areas keep their own);
// k: APs that must reach it (2 = roaming / voice); spacing / wallGap in m (0 = off,
// spacing "auto" = half the radius one AP really covers here, 5..12 m; wallGap "auto" = 1 m,
// or the middle of a corridor / small room narrower than 2 m);
// w5: 5 GHz width set before channels are assigned ("keep" = each AP's own).
const AUTO_DEFAULTS = { band: "view", sig: "auto", target: 0.95, k: 1, maxAps: 12, keep: false, spacing: "auto", wallGap: "auto", chans: true, w5: "keep",
  // auto-planner dialog (autoplan.js): power / height for new APs (null = model), capacity step,
  // 2.4 GHz channel plan, allowed 5 / 6 GHz channels (null = every allowed one) and 6 GHz width
  tx24: null, tx5: null, tx6: null, h: null, cap: false, p24: "1,6,11", c5: null, c6: null, w6: "keep", v: 3 };
const AUTO_SIGS = [-60, -65, -67, -70, -72, -75];
const AUTO_SPACINGS = ["auto", 0, 5, 8, 10, 15];
const AUTO_GAPS = ["auto", 0, 0.5, 1, 2];

const tick = () => new Promise(r => setTimeout(r, 0));

/**
 * Greedy set-cover placement + one local refinement pass.
 * opts: { band, req (dBm), reqAt (optional per-point requirement), target (0..1), maxAps, keep (bool), modelId,
 *         k (1 = one AP must reach the requirement, 2 = two APs: for roaming / voice),
 *         spacing (px, minimum distance between APs, 0 = off, "auto" = from the AP's reach), wallGap (px, keep APs this far from walls, "auto" = 1 m or mid-corridor) }
 * Returns { aps: [{x, y}], coverage, evaluated }.
 */
async function autoPlace(project, opts, onProgress = () => {}) {
  const { rf, sources: existing } = modelFor(project, opts.band);
  const box = buildingBox(project);
  const spec = AP_BY_ID[opts.modelId] || AP_BY_ID["generic-ax"];
  // opts.over: the planner's own power / height for the new APs ({ tx24, tx5, tx6, h }, unset = model)
  const over = Object.fromEntries(Object.entries(opts.over || {}).filter(([, v]) => v != null));
  const probe = { ...spec, ch5: 36, ch6: 1, ...over };
  const mnt = { ...mountForModel(spec), ...(over.h != null ? { h: over.h } : {}) };
  const srcAt = (x, y) => buildSource(rf, { ...probe, ...mnt, x, y });
  // best signal per cell from a set of prepared sources
  const K = opts.k === 2 ? 2 : 1;
  // c1 / c2 = strongest and second-strongest signal per cell; the requirement applies to the K-th
  const add = (c1, c2, i, v) => { if (v > c1[i]) { c2[i] = c1[i]; c1[i] = v; } else if (v > c2[i]) c2[i] = v; };
  const kth = (c1, c2, i) => K === 1 ? c1[i] : c2[i];
  const kthWith = (c1, c2, i, v) => K === 1 ? Math.max(c1[i], v) : (v > c1[i] ? c1[i] : Math.max(c2[i], v));
  const fill = (c1, c2, srcs) => { for (const s of srcs) for (let i = 0; i < nc; i++) add(c1, c2, i, sourceRssi(rf, s, cells[2 * i], cells[2 * i + 1], K === 1 ? c1[i] : c2[i])); };
  const mpp = project.mPerPx;
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0;

  // evaluation cells (~2000) and candidate positions (~300), never finer than 0.5 m / 1 m
  const cell = Math.max(Math.sqrt((bw * bh) / 2000), 0.5 / mpp);
  const cells = [];
  for (let y = box.y0 + cell / 2; y < box.y1; y += cell) for (let x = box.x0 + cell / 2; x < box.x1; x += cell) if (inAreas(project, x, y)) cells.push(x, y);
  const nc = cells.length / 2;
  // requirement per evaluation cell (areas may have their own)
  const reqC = new Float32Array(nc);
  for (let i = 0; i < nc; i++) reqC[i] = opts.reqAt ? opts.reqAt(cells[2 * i], cells[2 * i + 1]) : opts.req;
  let reqMin = Infinity;
  for (let i = 0; i < nc; i++) reqMin = Math.min(reqMin, reqC[i]);
  const step = Math.max(Math.sqrt((bw * bh) / 300), 1 / mpp);
  const cands = [];
  const gapAuto = opts.wallGap === "auto";
  const gap = gapAuto ? 1 / mpp : Math.max(0, +opts.wallGap || 0);
  const nearWall = (x, y) => gap > 0 && project.walls.some(w => segDist(x, y, w.x1, w.y1, w.x2, w.y2) < gap);
  const seen = new Set(), keyOf = q => Math.round(q.x / (step / 3)) + "," + Math.round(q.y / (step / 3));
  for (let y = box.y0 + step / 2; y < box.y1; y += step) for (let x = box.x0 + step / 2; x < box.x1; x += step) {
    const q = gapAuto ? fitFromWalls(project.walls, x, y, gap, 0.3 / mpp) : !nearWall(x, y) && { x, y };
    if (!q || !inAreas(project, q.x, q.y)) continue;
    const key = keyOf(q);
    if (!seen.has(key)) { seen.add(key); cands.push(q); }
  }
  if (!nc || !cands.length) return { aps: [], coverage: 0, evaluated: 0, spacing: 0 };

  const hintPx = Math.max(1.5 / mpp, cell * 2);     // coarse corner-path hints: fast, close enough to rank candidates
  for (const s of existing) ensureHint(rf, s, project.plan, hintPx);

  // current best signal per cell (existing APs if kept)
  const cover = new Float32Array(nc).fill(-Infinity), cover2 = new Float32Array(nc).fill(-Infinity);
  // APs on other floors always count, this floor's APs only if kept
  const others = existing.slice(project.aps.length);
  const kept = () => opts.keep ? existing : others;
  fill(cover, cover2, kept());
  // minimum distance between APs on this floor (kept ones included)
  let spacing = Math.max(0, +opts.spacing || 0);
  const fixedXY = opts.keep ? project.aps.map(a => ({ x: a.x, y: a.y })) : [];
  const tooClose = (cd, list) => spacing > 0 && list.some(q => q !== cd && Math.hypot(q.x - cd.x, q.y - cd.y) < spacing);

  // signal map of every candidate (computed in chunks to keep the page responsive)
  const floor = reqMin - 25;
  for (let k = 0; k < cands.length; k++) {
    const v = new Float32Array(nc);
    const src = srcAt(cands[k].x, cands[k].y);
    ensureHint(rf, src, project.plan, hintPx);
    for (let i = 0; i < nc; i++) v[i] = sourceRssi(rf, src, cells[2 * i], cells[2 * i + 1], floor);
    cands[k].v = v;
    if (k % 4 === 0) { onProgress(0.85 * k / cands.length); await tick(); }
  }

  // "auto" spacing: APs closer than half the radius one AP really covers here (walls included)
  // overlap so much that the second one adds little but co-channel interference. Kept within
  // 5..12 m: never stacked side by side, never so far apart that two-AP roaming cannot work.
  if (opts.spacing === "auto") {
    const r = cands.map(cd => { let n = 0; for (let i = 0; i < nc; i++) if (cd.v[i] >= reqC[i]) n++; return Math.sqrt(n * cell * cell / Math.PI); }).sort((a, b) => a - b);
    spacing = Math.min(12 / mpp, Math.max(5 / mpp, 0.5 * r[r.length >> 1]));
  }

  const meets = (c1, c2) => { let m = 0; for (let i = 0; i < nc; i++) if (kth(c1, c2, i) >= reqC[i]) m++; return m / nc; };
  const placed = [];
  let coverage = meets(cover, cover2);

  while (coverage < opts.target && placed.length < opts.maxAps) {
    let best = null, bestScore = 0;
    for (const cd of cands) {
      if (placed.includes(cd) || tooClose(cd, placed) || tooClose(cd, fixedXY)) continue;
      let gain = 0, soft = 0;
      for (let i = 0; i < nc; i++) {
        const cur = kth(cover, cover2, i), nv = kthWith(cover, cover2, i, cd.v[i]);
        if (cur < reqC[i] && nv >= reqC[i]) gain++;
        // with 2 APs required, a cell's first AP is half the way there (else the first AP never scores)
        else if (K === 2 && cur < reqC[i] && cover[i] < reqC[i] && cd.v[i] >= reqC[i]) gain += 0.5;
        if (nv > cur) soft += Math.min(nv - cur, 10);
      }
      const score = gain + soft * 1e-4;
      if (score > bestScore) { bestScore = score; best = cd; }
    }
    if (!best || bestScore < 0.5) break;               // nothing meaningful left to gain
    placed.push(best);
    for (let i = 0; i < nc; i++) add(cover, cover2, i, best.v[i]);
    coverage = meets(cover, cover2);
  }
  onProgress(0.92); await tick();

  // refinement: nudge each new AP to a nearby candidate if total coverage improves
  if (placed.length > 1) {
    const base = new Float32Array(nc), base2 = new Float32Array(nc);
    for (let p = 0; p < placed.length; p++) {
      base.fill(-Infinity); base2.fill(-Infinity);
      fill(base, base2, kept());
      placed.forEach((q, j) => { if (j !== p) for (let i = 0; i < nc; i++) add(base, base2, i, q.v[i]); });
      const score = cd => { let m = 0; for (let i = 0; i < nc; i++) if (kthWith(base, base2, i, cd.v[i]) >= reqC[i]) m++; return m; };
      const rest = placed.filter((q, j) => j !== p);
      let cur = score(placed[p]);
      for (const cd of cands) {
        if (Math.hypot(cd.x - placed[p].x, cd.y - placed[p].y) > 3.2 * step || placed.includes(cd)) continue;
        if (tooClose(cd, rest) || tooClose(cd, fixedXY)) continue;
        const s = score(cd);
        if (s > cur) { cur = s; placed[p] = cd; }
      }
    }
    cover.fill(-Infinity); cover2.fill(-Infinity);
    fill(cover, cover2, kept());
    for (const q of placed) for (let i = 0; i < nc; i++) add(cover, cover2, i, q.v[i]);
    coverage = meets(cover, cover2);
  }
  onProgress(1);
  return { aps: placed.map(q => ({ x: q.x, y: q.y })), coverage, evaluated: cands.length, spacing };
}

// distance from a point to a segment (px)
// Wall-gap "auto" for one candidate spot: in the open, move it out to `gap` from the nearest
// wall; where the space is narrower than 2 x gap (a corridor, a small room), move it to the
// middle instead. Null when no such spot is at least `minGap` from every wall.
function fitFromWalls(walls, x, y, gap, minGap) {
  const near = (x, y) => {
    let d = Infinity, px = x, py = y;
    for (const w of walls) {
      const dx = w.x2 - w.x1, dy = w.y2 - w.y1, L = dx * dx + dy * dy;
      const k = L ? Math.max(0, Math.min(1, ((x - w.x1) * dx + (y - w.y1) * dy) / L)) : 0;
      const qx = w.x1 + k * dx, qy = w.y1 + k * dy, e = Math.hypot(x - qx, y - qy);
      if (e < d) { d = e; px = qx; py = qy; }
    }
    return { d, px, py };
  };
  // distance from (x, y) along (ux, uy) to the first wall, up to `max`
  const ray = (x, y, ux, uy, max) => {
    let t = max;
    for (const w of walls) {
      const ex = w.x2 - w.x1, ey = w.y2 - w.y1, den = ux * ey - uy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const s = ((w.x1 - x) * ey - (w.y1 - y) * ex) / den, u = ((w.x1 - x) * uy - (w.y1 - y) * ux) / den;
      if (s > 1e-6 && s < t && u >= 0 && u <= 1) t = s;
    }
    return t;
  };
  let q = { x, y };
  for (let it = 0; it < 3; it++) {                     // a corner needs a push from each wall
    const n = near(q.x, q.y);
    if (n.d >= gap * 0.98) return q;
    if (n.d < 1e-6) return null;                       // right on a wall: no side to move to
    const ux = (q.x - n.px) / n.d, uy = (q.y - n.py) / n.d;
    const across = ray(n.px + ux * 1e-3, n.py + uy * 1e-3, ux, uy, 2 * gap);
    if (across < 2 * gap) {                            // narrow: the middle of the gap
      const m = { x: n.px + ux * across / 2, y: n.py + uy * across / 2 };
      return near(m.x, m.y).d >= Math.max(minGap, across * 0.45) ? m : null;
    }
    q = { x: n.px + ux * gap, y: n.py + uy * gap };
  }
  return near(q.x, q.y).d >= gap * 0.98 ? q : null;
}

function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  const k = L ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L)) : 0;
  return Math.hypot(px - x1 - k * dx, py - y1 - k * dy);
}

/**
 * Assign channels so APs that hear each other strongly do not share spectrum.
 * Greedy colouring, strongest-interference APs first, on every band, using each radio's
 * channel width (channelPlan in radio.js; DFS channels only when settings.dfs is on).
 * Mutates ap.ch24 / ap.ch5 / ap.ch6. `all` (optional) = [{ap, floor}] across floors, with
 * `signalAt(band, i, j)` giving AP j's signal (dBm) at AP i.
 */
function assignChannels(project, all = null, signalAt = null) {
  const list = all || project.aps.map(ap => ({ ap }));
  const aps = list.map(e => e.ap);
  const dfs = !!project.settings?.dfs;
  for (const band of BAND_LIST) {
    const key = "ch" + BK[band];
    const live = aps.map((a, i) => i).filter(i => apTx(aps[i], band) > 0);
    for (const i of aps.keys()) if (!live.includes(i)) aps[i][key] = null;
    if (!live.length) continue;
    let sig = signalAt;
    if (!sig) {
      const { rf, sources } = modelFor(project, band);
      sig = (b, i, j) => sourceRssi(rf, sources[j], aps[i].x, aps[i].y);
    }
    // interference matrix in mW (linear) so strong neighbours dominate
    const I = aps.map((a, i) => aps.map((b, j) => i === j || !live.includes(i) || !live.includes(j) ? 0 : Math.pow(10, sig(band, i, j) / 10)));
    const order = live.slice().sort((i, j) => I[j].reduce((s, v) => s + v, 0) - I[i].reduce((s, v) => s + v, 0));
    const done = [];
    for (const i of order) {
      const w = apWidth(aps[i], band);
      const plan = channelPlan(band, w, dfs);
      let bestCh = plan[0], bestCost = Infinity;
      plan.forEach((ch, k) => {
        const span = chSpan(band, ch, w);
        let cost = 0;
        for (const j of done) {
          const o = overlapFrac(span, chSpan(band, aps[j][key], apWidth(aps[j], band)));
          if (o) cost += (I[i][j] + I[j][i]) * o;
        }
        cost *= 1 + k * 1e-6;                      // ties: earlier channels in the plan
        if (cost < bestCost - 1e-18) { bestCost = cost; bestCh = ch; }
      });
      aps[i][key] = bestCh;
      done.push(i);
    }
  }
}

/** Connected areas below the requirement inside the building (for the AI report). */
function weakRegions(project, heat, reqIn, limit = 6) {
  const reqDbm = typeof reqIn === "number" ? reqIn : -Infinity, reqArr = typeof reqIn === "number" ? null : reqIn;
  const below = k => heat.data[k] < (reqArr ? reqArr[k] : reqDbm);
  const box = buildingBox(project);
  const { cols, rows, cell, data } = heat;
  const c0 = Math.max(0, Math.floor(box.x0 / cell)), c1 = Math.min(cols, Math.ceil(box.x1 / cell));
  const r0 = Math.max(0, Math.floor(box.y0 / cell)), r1 = Math.min(rows, Math.ceil(box.y1 / cell));
  const mask = areaMask(project, heat);
  const seen = new Uint8Array(cols * rows);
  const mpp = project.mPerPx, cellM2 = (cell * mpp) ** 2;
  const out = [];
  for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) {
    const s = r * cols + c;
    if (seen[s] || !below(s) || (mask && !mask[s])) continue;
    let n = 0, sx = 0, sy = 0, worst = Infinity;
    const stack = [s]; seen[s] = 1;
    while (stack.length) {
      const k = stack.pop(), kr = (k / cols) | 0, kc = k % cols;
      n++; sx += kc; sy += kr; worst = Math.min(worst, data[k]);
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = kr + dr, ncc = kc + dc;
        if (nr < r0 || nr >= r1 || ncc < c0 || ncc >= c1) continue;
        const q = nr * cols + ncc;
        if (!seen[q] && below(q) && (!mask || mask[q])) { seen[q] = 1; stack.push(q); }
      }
    }
    const area = n * cellM2;
    if (area >= 1) out.push({
      x_m: +(((sx / n) + 0.5) * cell * mpp).toFixed(1),
      y_m: +(((sy / n) + 0.5) * cell * mpp).toFixed(1),
      area_m2: +area.toFixed(1),
      worst_dbm: isFinite(worst) ? Math.round(worst) : null,
    });
  }
  return out.sort((a, b) => b.area_m2 - a.area_m2).slice(0, limit);
}

/**
 * Capacity: where should one more AP go? Finds the most overloaded AP on the band (airtime over
 * 80% or more than DEVICES_PER_RADIO devices), takes the demand cells it serves, splits them in
 * two along their longer spread and returns the centre of the half farther from that AP, so
 * the new AP takes over part of the load. Null when no AP is overloaded.
 */
function capacityRelief(project, band) {
  if (!project.aps.length || !hasDemand(project)) return null;
  const { width: W, height: H } = project.plan;
  const g = computeViewGrids(project, band, Math.max(2, Math.max(W, H) / 120), "capacity");
  if (!g.loads) return null;
  let worst = -1, wv = 1;
  for (let i = 0; i < project.aps.length; i++) {
    const L = g.loads[i], v = Math.max(L.airtime / 0.8, L.devices / DEVICES_PER_RADIO);
    if (v > wv) { wv = v; worst = i; }
  }
  if (worst < 0) return null;
  const shape = g.best, aIdx = areaIndexGrid(project, shape), A = projectAreas(project);
  const pts = [];
  for (let k = 0; k < aIdx.length; k++) {
    if (g.serving[k] !== worst || aIdx[k] < 0 || !(+A[aIdx[k]].devices > 0)) continue;
    pts.push([(k % shape.cols + 0.5) * shape.cell, (Math.floor(k / shape.cols) + 0.5) * shape.cell]);
  }
  if (pts.length < 4) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const ax = x1 - x0 >= y1 - y0 ? 0 : 1, mid = ax ? (y0 + y1) / 2 : (x0 + x1) / 2;
  const halves = [pts.filter(p => p[ax] < mid), pts.filter(p => p[ax] >= mid)].filter(h => h.length);
  const cen = h => [h.reduce((s, p) => s + p[0], 0) / h.length, h.reduce((s, p) => s + p[1], 0) / h.length];
  const ap = project.aps[worst];
  const c = halves.map(cen).sort((a, b) => Math.hypot(b[0] - ap.x, b[1] - ap.y) - Math.hypot(a[0] - ap.x, a[1] - ap.y))[0];
  return { x: c[0], y: c[1], from: worst, load: wv };
}

// Add APs until none is overloaded (or `maxAdd` reached). An AP that does not lower the worst
// load is taken out again and the search stops: the area is then limited by interference
// (too many APs sharing channels), where more APs do not help; narrower channels or DFS do.
// Returns how many were added.
async function addApsForCapacity(project, band, maxAdd, makeApFn, onProgress = () => {}) {
  let added = 0, p = capacityRelief(project, band);
  while (p && added < maxAdd) {
    project.aps.push(makeApFn({ x: p.x, y: p.y }));
    const next = capacityRelief(project, band);
    if (next && next.load >= p.load * 0.97) { project.aps.pop(); break; }
    added++; p = next;
    onProgress(added / maxAdd);
    await tick();
  }
  return added;
}
