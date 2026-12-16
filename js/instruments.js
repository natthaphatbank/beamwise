// Live readout on the plan (HUD), command search (Ctrl+K) and before / after compare.
// Loaded before app.js; everything here runs on app.js globals only when called.
// The comparison point lives in memory only: closing or refreshing the page drops it.

Object.assign(I18N.th, {
  cmdSearch: "ค้นหาคำสั่ง", palPh: "พิมพ์ชื่อเครื่องมือหรือคำสั่ง เช่น ผนัง, 5 GHz, PDF", palNone: "ไม่พบคำสั่ง “{q}”",
  palKeys: "↑↓ เลื่อน • Enter ใช้คำสั่ง • Esc ปิด",
  palGrpTools: "เครื่องมือ", palGrpView: "มุมมอง", palGrpBand: "ย่านความถี่", palGrpHeat: "Heatmap", palGrpCompare: "เปรียบเทียบ", palGrpPanel: "แผงด้านข้าง",
  hudMeets: "ผ่านเกณฑ์ ≥ {r}\u00a0dBm ที่ {b}\u00a0GHz", hudMeetsArea: "ผ่านเกณฑ์ของแต่ละพื้นที่ ที่ {b}\u00a0GHz",
  hudAps: "AP ชั้นนี้", hudWeak: "สัญญาณอ่อน", hudNone: "ไม่มีสัญญาณ", hudVsPin: "เทียบกับจุดที่บันทึก", hudTitle: "ดูผลลัพธ์ทั้งหมด",
  cmpPin: "บันทึกจุดเปรียบเทียบ", cmpOpen: "เปรียบเทียบก่อน/หลัง", cmpTitle: "เปรียบเทียบก่อน/หลัง",
  cmpPinned: "บันทึกจุดเปรียบเทียบแล้ว แก้แบบต่อแล้วกดเปรียบเทียบ (หายเมื่อปิดหน้า)",
  cmpNone: "ยังไม่มีจุดเปรียบเทียบ กดบันทึกจุดเปรียบเทียบก่อนแก้แบบ",
  cmpBefore: "ก่อน", cmpNow: "ตอนนี้", cmpMetric: "ค่า", cmpDelta: "เปลี่ยน", cmpMeet: "ผ่านเกณฑ์",
  cmpRestore: "กลับไปใช้แบบก่อน", cmpRestored: "กลับไปใช้แบบที่บันทึกไว้แล้ว (Ctrl+Z เพื่อย้อน)", cmpRepin: "ใช้แบบตอนนี้เป็นจุดใหม่",
  cmpOtherFloor: "จุดเปรียบเทียบอยู่ที่ชั้น {f} สลับไปชั้นนั้นก่อน", cmpBand: "ภาพทั้งสองใช้ย่าน {b} GHz ตอนที่บันทึกและตอนนี้ตามลำดับ",
  cmpSlide: "ลากเส้นเหลืองเพื่อเทียบ",
});
Object.assign(I18N.en, {
  cmdSearch: "Search commands", palPh: "Type a tool or command, e.g. wall, 5 GHz, PDF", palNone: "No command matches “{q}”",
  palKeys: "↑↓ move • Enter run • Esc close",
  palGrpTools: "Tools", palGrpView: "View", palGrpBand: "Band", palGrpHeat: "Heatmap", palGrpCompare: "Compare", palGrpPanel: "Side panel",
  hudMeets: "meet ≥ {r}\u00a0dBm at {b}\u00a0GHz", hudMeetsArea: "meet each area's target at {b}\u00a0GHz",
  hudAps: "APs here", hudWeak: "Weak", hudNone: "No signal", hudVsPin: "vs comparison point", hudTitle: "See all results",
  cmpPin: "Save comparison point", cmpOpen: "Compare before / after", cmpTitle: "Compare before / after",
  cmpPinned: "Comparison point saved. Change the design, then compare. (Gone when you close the page.)",
  cmpNone: "No comparison point yet. Save one before you change the design.",
  cmpBefore: "Before", cmpNow: "Now", cmpMetric: "Measure", cmpDelta: "Change", cmpMeet: "Meets requirement",
  cmpRestore: "Go back to the saved design", cmpRestored: "Saved design restored (Ctrl+Z to undo)", cmpRepin: "Make now the new comparison point",
  cmpOtherFloor: "The comparison point is on floor {f}. Switch to that floor first.", cmpBand: "Pictures use the band shown when saved and now: {b} GHz.",
  cmpSlide: "Drag the yellow line to compare",
});

const BwI = (() => {
  const qs = s => document.querySelector(s);

  // ---------- live numbers for the floor shown ----------
  let last = null;                       // {meet, none, aps, req, perArea, band}
  function liveStats() {
    if (typeof heat === "undefined" || !heat || !project.aps.length) return null;
    const box = buildingBox(project), req = reqDbm();
    const cov = coverageStats(heat, effMinDbm(), heatReq || req, box, heatMask);
    return { meet: cov.meet, none: cov.none, aps: project.aps.length, walls: project.walls.length, req, perArea: !!heatReq, band: project.settings.band };
  }

  // ---------- HUD ----------
  const hud = document.createElement("button");
  hud.type = "button"; hud.className = "hud"; hud.hidden = true;
  hud.addEventListener("click", () => { openPanel(); setPanelTab("results"); });
  function renderHud() {
    if (!hud.isConnected) { const st = qs("#stage"); if (!st) return; st.appendChild(hud); }
    const s = liveStats();
    last = s;
    if (!s) { hud.hidden = true; return; }
    hud.hidden = false;
    hud.title = t("hudTitle");
    const pct = v => Math.round(v * 100);
    const meet = pct(s.meet), none = pct(s.none), weak = Math.max(0, 100 - meet - none);
    hud.className = "hud " + (s.meet >= 0.95 ? "good" : s.meet >= 0.8 ? "warn" : "bad") + (scaleIsSet() ? "" : " above-note");
    const lit = Math.round(s.meet * 20);
    const p = pinFor();
    let pinRow = "";
    if (p) {
      const d = meet - pct(p.stats.meet);
      pinRow = `<div class="hud-pin"><span>${t("hudVsPin")}</span><b class="${d > 0 ? "up" : d < 0 ? "down" : ""}">${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}%</b></div>`;
    }
    hud.innerHTML = `<div class="hud-top"><span class="hud-big">${meet}<small>%</small></span>
        <span class="hud-cap">${s.perArea ? tf("hudMeetsArea", { b: s.band }) : tf("hudMeets", { r: s.req, b: s.band })}</span></div>
      <div class="hud-meter" aria-hidden="true">${Array.from({ length: 20 }, (_, i) => `<i${i < lit ? ' class="on"' : ""}></i>`).join("")}</div>
      <div class="hud-row"><div><b>${s.aps}</b><span>${t("hudAps")}</span></div><div><b>${weak}%</b><span>${t("hudWeak")}</span></div><div><b>${none}%</b><span>${t("hudNone")}</span></div></div>
      ${pinRow}`;
  }

  // ---------- before / after ----------
  let pin = null;   // {owner, floorIdx, snap, img, stats, band}
  const pinFor = () => (pin && pin.owner === project && pin.floorIdx === project.floorIdx ? pin : null);

  function planPicture() {
    const { width: W, height: H } = project.plan;
    const k = Math.min(2, 1400 / Math.max(W, H));
    const cv = document.createElement("canvas");
    cv.width = Math.round(W * k); cv.height = Math.round(H * k);
    const c = cv.getContext("2d");
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, cv.width, cv.height);
    if (heatDirty) updateHeat();
    c.save(); c.scale(k, k);
    drawScene(c, 1 / k * Math.max(1, k * 0.8), { interactive: false, theme: "light" });
    c.restore();
    requestRender();                    // drawScene switched the canvas palette; redraw the plan in the UI theme
    return cv.toDataURL("image/png");
  }
  function savePin() {
    if (heatDirty) updateHeat();
    pin = { owner: project, floorIdx: project.floorIdx, snap: snapshot(), img: planPicture(), stats: liveStats() || { meet: 0, none: 1, aps: 0, walls: project.walls.length }, band: project.settings.band };
    pin.stats.walls = project.walls.length;
    renderHud();
    flash(t("cmpPinned"));
  }
  function openCompare() {
    if (!pin || pin.owner !== project) { pin = null; flash(t("cmpNone")); return; }
    if (pin.floorIdx !== project.floorIdx) { flash(tf("cmpOtherFloor", { f: floorName(pin.floorIdx) })); return; }
    const now = liveStats() || { meet: 0, none: 1, aps: 0 };
    now.walls = project.walls.length;
    const img = planPicture();
    const pct = v => Math.round(v * 100);
    const row = (label, a, b, unit, higherBetter) => {
      const d = b - a, cls = d === 0 ? "" : (d > 0) === higherBetter ? "up" : "down";
      return `<tr><td>${label}</td><td>${a}${unit}</td><td>${b}${unit}</td><td class="${cls}">${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}${unit}</td></tr>`;
    };
    openModal(`<h2>${t("cmpTitle")}</h2>
      <p class="cmp-note">${t("cmpSlide")}. ${tf("cmpBand", { b: pin.band === project.settings.band ? pin.band : pin.band + " / " + project.settings.band })}</p>
      <div class="cmp-stage" id="cmpStage" style="--cut:50%">
        <img src="${img}" alt="${t("cmpNow")}">
        <img class="cmp-a" src="${pin.img}" alt="${t("cmpBefore")}">
        <span class="cmp-tag l">${t("cmpBefore")}</span><span class="cmp-tag r">${t("cmpNow")}</span>
        <span class="cmp-line"></span>
        <span class="cmp-knob"><svg viewBox="0 0 24 24"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg></span>
      </div>
      <input type="range" class="cmp-range" id="cmpRange" min="0" max="100" value="50" aria-label="${t("cmpSlide")}">
      <table class="cmp-tbl"><thead><tr><th>${t("cmpMetric")}</th><th>${t("cmpBefore")}</th><th>${t("cmpNow")}</th><th>${t("cmpDelta")}</th></tr></thead><tbody>
        ${row(t("cmpMeet"), pct(pin.stats.meet), pct(now.meet), "%", true)}
        ${row(t("hudNone"), pct(pin.stats.none), pct(now.none), "%", false)}
        ${row(t("apCount"), pin.stats.aps, now.aps, "", false)}
        ${row(t("wallCount"), pin.stats.walls, now.walls, "", false)}
      </tbody></table>
      <div class="btns inline"><button data-act="restore">${t("cmpRestore")}</button><button data-act="repin">${t("cmpRepin")}</button><button data-act="close" class="primary">${t("close")}</button></div>`, null, "wide");
    const box = qs("#modalBox"), stage = qs("#cmpStage"), range = qs("#cmpRange");
    setTimeout(() => box.querySelector('[data-act="close"]')?.focus(), 0);   // Enter must not restore by accident
    const setCut = v => { v = Math.max(0, Math.min(100, v)); stage.style.setProperty("--cut", v + "%"); range.value = v; };
    range.addEventListener("input", () => setCut(+range.value));
    stage.addEventListener("pointerdown", e => {
      const r = stage.getBoundingClientRect();
      const move = ev => setCut((ev.clientX - r.left) / r.width * 100);
      move(e);
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      const up = () => { stage.removeEventListener("pointermove", move); stage.removeEventListener("pointerup", up); stage.removeEventListener("pointercancel", up); };
      stage.addEventListener("pointermove", move); stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
    });
    box.querySelector('[data-act="close"]').onclick = closeModal;
    box.querySelector('[data-act="repin"]').onclick = () => { closeModal(); savePin(); };
    box.querySelector('[data-act="restore"]').onclick = () => {
      closeModal();
      pushHistory(); restore(pin.snap); renderPanel();
      flash(t("cmpRestored"));
    };
  }

  // ---------- command search ----------
  let pal = null;
  function label(el) {
    const k = el.dataset.i18n || el.dataset.i18nTitle;
    return { text: (k ? t(k) : el.title || el.textContent).trim(), en: k ? (I18N.en[k] || "") : "" };
  }
  function commands() {
    const out = [];
    const add = (grp, text, run, extra = {}) => out.push({ grp, text, run, en: extra.en || "", hint: extra.hint || "" });
    const click = el => () => el.click();
    document.querySelectorAll("#tools [data-tool]").forEach(b => { const l = label(b); add(t("palGrpTools"), l.text, click(b), { en: l.en }); });
    for (const id of ["btnNew", "btnTemplates", "btnOpen", "btnPlan", "btnSave", "btnExportMenu"]) {
      const b = qs("#" + id); if (!b || b.hidden) continue;
      const l = label(b); add(t("fileMenu"), l.text, click(b), { en: l.en, hint: id === "btnSave" ? "Ctrl+S" : "" });
    }
    for (const [id, hint] of [["btnUndo", "Ctrl+Z"], ["btnRedo", "Ctrl+Y"], ["btnFit", ""], ["btnView3d", "3"], ["btnTheme", ""], ["btnHelp", ""]]) {
      const b = qs("#" + id); if (!b) continue;
      const l = id === "btnTheme" ? { text: b.title, en: I18N.en[uiTheme === "dark" ? "themeLight" : "themeDark"] || "" } : label(b);
      add(t("palGrpView"), l.text, click(b), { en: l.en, hint });
    }
    document.querySelectorAll("#bandSeg [data-band]").forEach(b => add(t("palGrpBand"), b.dataset.band + " GHz", click(b), { en: "band" }));
    if (!qs("#viewDock").hidden) qs("#viewSel").querySelectorAll("option").forEach(o => add(t("palGrpHeat"), o.textContent, () => {
      const s = qs("#viewSel"); s.value = o.value; s.dispatchEvent(new Event("change"));
    }, { en: I18N.en["view_" + o.value] || "" }));
    if (!qs("#aiCard").hidden) for (const id of ["btnAutoPlace", "btnChannels", "btnCapacity"]) {
      const b = qs("#" + id); const l = label(b); add(t("tabAi"), l.text, () => { openPanel(); setPanelTab("ai"); b.click(); }, { en: l.en });
    }
    if (!qs("#summaryCard").hidden) document.querySelectorAll("#summaryCard [data-open]").forEach(b => { const l = label(b); add(t("palGrpPanel"), l.text, click(b), { en: l.en }); });
    document.querySelectorAll("#pTabs [data-ptab]").forEach(b => { if (b.hidden || qs("#pTabs").hidden) return; const l = label(b); add(t("palGrpPanel"), l.text, () => { openPanel(); setPanelTab(b.dataset.ptab); }, { en: l.en }); });
    if (project.aps.length || project.walls.length) add(t("palGrpCompare"), t("cmpPin"), savePin, { en: I18N.en.cmpPin });
    if (pinFor()) add(t("palGrpCompare"), t("cmpOpen"), openCompare, { en: I18N.en.cmpOpen });
    for (const L of LANGS) add(t("language"), L.name, () => { const s = qs("#langSel"); s.value = L.code; s.dispatchEvent(new Event("change")); }, { en: "language " + L.code });
    return out;
  }
  function score(c, q) {
    if (!q) return 1;
    const hay = (c.text + " " + c.en + " " + c.grp).toLowerCase();
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let s = 0;
    for (const w of words) {
      const i = hay.indexOf(w);
      if (i < 0) return 0;
      s += i === 0 ? 3 : /[\s(/]/.test(hay[i - 1]) ? 2 : 1;
    }
    return s;
  }
  function openPalette() {
    if (pal || !qs("#modal").hidden) return;
    setMenu(false);
    const all = commands();
    const back = document.createElement("div");
    back.className = "pal-back";
    back.innerHTML = `<div class="pal" role="dialog" aria-modal="true" aria-label="${t("cmdSearch")}">
      <div class="pal-in"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
        <input type="text" role="combobox" aria-expanded="true" aria-controls="palList" autocomplete="off" spellcheck="false" placeholder="${esc(t("palPh"))}"></div>
      <ul class="pal-list" id="palList" role="listbox"></ul>
      <div class="pal-foot">${t("palKeys")}</div></div>`;
    document.body.appendChild(back);
    const input = back.querySelector("input"), list = back.querySelector(".pal-list");
    let shown = [], cur = 0;
    const render = () => {
      const q = input.value.trim();
      shown = all.map((c, i) => ({ c, s: score(c, q), i })).filter(x => x.s > 0);
      if (q) shown.sort((a, b) => b.s - a.s || a.i - b.i);
      shown = shown.map(x => x.c).slice(0, 80);
      cur = Math.min(cur, Math.max(0, shown.length - 1));
      if (!shown.length) { list.innerHTML = `<li class="pal-empty">${esc(tf("palNone", { q }))}</li>`; return; }
      let html = "", grp = null;
      shown.forEach((c, i) => {
        if (!q && c.grp !== grp) { grp = c.grp; html += `<li class="pal-grp" role="presentation">${esc(grp)}</li>`; }
        html += `<li class="pal-item" role="option" id="pal-${i}" data-i="${i}" aria-selected="${i === cur}"><span>${esc(c.text)}</span>${q ? `<small>${esc(c.grp)}</small>` : ""}${c.hint ? `<kbd>${c.hint}</kbd>` : ""}</li>`;
      });
      list.innerHTML = html;
      input.setAttribute("aria-activedescendant", "pal-" + cur);
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    };
    const run = i => { const c = shown[i]; close(); if (c) c.run(); };
    const close = () => { back.remove(); pal = null; };
    input.addEventListener("input", () => { cur = 0; render(); });
    input.addEventListener("keydown", e => {
      if (e.key === "ArrowDown") { e.preventDefault(); cur = (cur + 1) % Math.max(1, shown.length); render(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); cur = (cur - 1 + shown.length) % Math.max(1, shown.length); render(); }
      else if (e.key === "Enter") { e.preventDefault(); run(cur); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    });
    list.addEventListener("pointermove", e => { const li = e.target.closest(".pal-item"); if (li && +li.dataset.i !== cur) { cur = +li.dataset.i; list.querySelectorAll(".pal-item").forEach(x => x.setAttribute("aria-selected", String(+x.dataset.i === cur))); } });
    list.addEventListener("click", e => { const li = e.target.closest(".pal-item"); if (li) run(+li.dataset.i); });
    back.addEventListener("pointerdown", e => { if (e.target === back) close(); });
    pal = { close };
    render();
    input.focus();
  }
  window.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault(); e.stopImmediatePropagation();
      if (pal) pal.close(); else openPalette();
    }
  }, true);

  return { renderHud, savePin, openCompare, openPalette };
})();
