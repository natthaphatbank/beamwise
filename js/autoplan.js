// Auto-planner dialog, laid out like Ekahau's AI Auto-Planner: a short first page (AP model,
// what the plan covers, transmit power) and Advanced settings (AP type, transmit power per
// band, antenna height, areas, capacity, mobile devices, channels per band, network
// configuration). Create runs the placement search (optimizer.js autoPlace), then the capacity
// step and the channel plan. Every choice is saved in project.settings.auto.
// Loaded just before app.js (its strings are needed when the page is first drawn); the code
// runs only when the dialog is opened.

const UNII5 = [["U-NII 1", 36, 48], ["U-NII 2", 52, 64], ["U-NII 2E", 100, 144], ["U-NII 3", 149, 165]];
const UNII6 = [["U-NII 5", 1, 93], ["U-NII 6", 97, 113], ["U-NII 7", 117, 185], ["U-NII 8", 189, 233]];

let planPage = "main";
function openAutoPlanner(page = "main") {
  planPage = page;
  openModal(`<div id="apPlanner"></div>`, null, "wide auto-planner");
  renderAutoPlanner();
  setTimeout(() => $('#apPlanner [data-pl="create"]')?.focus(), 0);
}

// Starting power, as Ekahau's AI Auto-Planner: 2.4 GHz 6.31 mW (8 dBm), 5 and 6 GHz 25 mW
// (13.98 dBm), never above the model's own maximum. Low power keeps cells small, which is what
// a dense design wants; the planner then adds APs instead of shouting louder.
const PLAN_TX = { "2.4": 8, "5": 13.98, "6": 13.98 };
// Power the new APs will use on a band: the planner's own value, else PLAN_TX (0 = no radio).
function planTx(b) {
  const o = autoOpts(), spec = AP_BY_ID[project.newApModel] || AP_BY_ID["generic-ax"];
  const own = o["tx" + BK[b]], m = +spec["tx" + BK[b]] || 0;
  return m > 0 ? (own ?? Math.min(m, PLAN_TX[b])) : 0;
}
const planHeight = () => autoOpts().h ?? mountForModel(AP_BY_ID[project.newApModel] || AP_BY_ID["generic-ax"]).h;
// Chosen 5 / 6 GHz channels, or every allowed one (DFS on 5 GHz only with the DFS setting).
function planChans(b) {
  const l = autoOpts()["c" + BK[b]];
  if (Array.isArray(l)) return new Set(l);
  const ok = regChannels(b);
  return new Set(b === "5" ? ok.filter(c => project.settings.dfs || !isDfs(c)) : ok);
}
const planWidth = b => { const w = autoOpts()["w" + BK[b]]; return w === "keep" || w == null ? DEFAULT_WIDTH[b] : w; };

function renderAutoPlanner() {
  const box = $("#apPlanner");
  if (!box) return;
  const o = autoOpts(), spec = AP_BY_ID[project.newApModel] || AP_BY_ID["generic-ax"];
  const floor = project.floors?.[project.floorIdx || 0];
  const txLine = BAND_LIST.filter(b => planTx(b) > 0).map(b => `${b} GHz <b>${mwText(planTx(b))} mW</b>`).join(", ");
  const head = `<h2 class="ap-plan-h">${t("plTitle")}</h2>`;
  const foot = `<div class="btns inline"><button type="button" data-pl="close">${t("plClose")}</button><button type="button" class="primary" data-pl="create">${t("plCreate")}</button></div>
    <div class="progress" id="plProgress" hidden><div></div></div>`;
  if (planPage === "main") {
    box.innerHTML = `${head}
      <p class="ap-plan-lead">${t("plLead")}</p>
      <div class="ap-plan-main">
        <label class="ap-plan-lbl" for="plModel">${t("plModelH")}</label>
        <select id="plModel">${modelOptions(project.newApModel, false)}</select>
        <div id="plModelSearchBox">${modelSearchHtml("plModelSearch")}</div>
        <p class="unit">• ${tf("plCoverOne", { f: esc(floor?.name || "1") })}</p>
        <p>${tf("plTxLine", { v: txLine || "—" })}</p>
        <button type="button" class="link-btn" data-pl="adv">${t("plAdvLink")}</button>
      </div>${foot}`;
  } else {
    const areas = projectAreas(project);
    const reqOf = a => a.req === "auto" || a.req == null ? reqText() : `≥ ${a.req} dBm`;
    const rows = areas.length ? areas.map((a, i) => `<tr><td>${esc(a.name || `Area-${i + 1}`)}</td><td>${esc(floor?.name || "1")}</td><td>${esc(reqOf(a))}</td><td>${+a.devices || 0}</td>
        <td><button type="button" class="link-btn" data-area="${esc(a.id)}">${t("plConfigure")}</button></td></tr>`).join("")
      : `<tr><td>${t("plWholeFloor")}</td><td>${esc(floor?.name || "1")}</td><td>${esc(reqText())}</td><td>0</td><td><button type="button" class="link-btn" data-pl="area-new">${t("plConfigure")}</button></td></tr>`;
    const txCell = b => { const k = BK[b], m = +spec["tx" + k] || 0, v = planTx(b);
      const e = m > 0 ? apEirp({ ...spec, ["tx" + k]: v, ch5: 36, ch6: 1 }, b, project.settings.capNbtc) : -Infinity;
      return `<div class="pl-tx"><span class="pl-band">${b} GHz</span>
        <input type="number" data-tx="${b}" min="1.26" max="3981" step="any" value="${m > 0 ? mwText(v) : ""}" ${m > 0 ? "" : "disabled"}>
        <small>${m > 0 ? `= ${+v.toFixed(1)} dBm · EIRP ${Number.isFinite(e) ? +e.toFixed(1) : "—"} dBm` : t("plEirpOff")}</small></div>`; };
    const sw = (key, on) => `<button type="button" class="switch${on ? " on" : ""}" role="switch" aria-checked="${on}" data-sw="${key}"><span></span></button><span class="sw-lbl">${on ? t("plOn") : t("plOff")}</span>`;
    const chipRow = (b, [name, lo, hi], sel) => {
      const ok = regChannels(b), list = CH_ALL[b].filter(c => c >= lo && c <= hi);
      if (!list.length) return "";
      return `<div class="pl-unii"><span class="pl-unii-n">${name}</span><div class="pl-chips">${list.map(c => {
        const allowed = ok.includes(c);
        return `<button type="button" class="ch-chip${allowed && sel.has(c) ? " on" : ""}" data-ch="${b}:${c}" ${allowed ? "" : "disabled"} title="${b === "5" && isDfs(c) ? "DFS" : ""}">${c}</button>`;
      }).join("")}</div></div>`;
    };
    const widthRow = b => `<div class="seg pl-w">${WIDTHS[b].map(w => `<button type="button" data-w="${b}:${w}" class="${planWidth(b) === w ? "active" : ""}">${w} MHz</button>`).join("")}</div>`;
    const ok24 = regChannels("2.4");
    const has = b => +spec["tx" + BK[b]] > 0;
    const sel5 = planChans("5"), sel6 = planChans("6");
    const opt = (v, lbl, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${lbl}</option>`;
    box.innerHTML = `${head}
      <div class="pl-sub"><button type="button" class="pl-back" data-pl="back" aria-label="${esc(t("plBack"))}">‹</button><h3>${t("plAdvH")}</h3></div>
      <div class="pl-grid">
        <span class="pl-k">${t("plType")}</span>
        <div><select id="plModel">${modelOptions(project.newApModel, false)}</select><div id="plModelSearchBox">${modelSearchHtml("plModelSearch")}</div></div>
        <span class="pl-k">${t("plTx")}</span>
        <div class="pl-txs">${BAND_LIST.map(txCell).join("")}</div>
        <span class="pl-k">${t("plHeight")}</span>
        <div class="pl-inline"><input type="number" id="plH" min="0" max="30" step="0.1" value="${planHeight()}"> <span>${t("plHeightU")}</span></div>
        <span class="pl-k">${t("plAreas")}</span>
        <div class="tbl-wrap"><table class="pl-areas"><thead><tr><th>${t("plColArea")}</th><th>${t("plColFloor")}</th><th>${t("plColReq")}</th><th>${t("plColDev")}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        <span class="pl-k">${t("plOptCap")}</span>
        <div class="pl-inline">${sw("cap", o.cap)}<small class="unit">${t("plOptCapD")}</small></div>
        <span class="pl-k">${t("plOptMob")}</span>
        <div class="pl-inline">${sw("mob", o.k === 2)}<small class="unit">${t("plOptMobD")}</small></div>
        <span class="pl-k">${t("plChannels")}</span>
        <div class="pl-chans">
          ${has("2.4") ? `<h4>2.4 GHz</h4><div class="pl-unii"><span class="pl-unii-n">ISM</span><div class="pl-radios">${P24_PLANS.map(p => {
            const okp = p.split(",").every(c => ok24.includes(+c));
            return `<label><input type="radio" name="plP24" value="${p}" ${o.p24 === p ? "checked" : ""} ${okp ? "" : "disabled"}> ${p}</label>`; }).join("")}</div></div>` : ""}
          ${has("5") ? `<h4>5 GHz</h4><div class="pl-selall"><button type="button" class="link-btn" data-all="5">${t("plSelAll")}</button><button type="button" class="link-btn" data-none="5">${t("plSelNone")}</button></div>
            ${UNII5.map(u => chipRow("5", u, sel5)).join("")}${widthRow("5")}` : ""}
          ${has("6") ? `<h4>6 GHz</h4><div class="pl-selall"><button type="button" class="link-btn" data-all="6">${t("plSelAll")}</button><button type="button" class="link-btn" data-none="6">${t("plSelNone")}</button></div>
            ${UNII6.map(u => chipRow("6", u, sel6)).join("")}${widthRow("6")}` : ""}
        </div>
        <span class="pl-k">${t("plNetCfg")}</span>
        <div><button type="button" class="link-btn" data-pl="netcfg">${t("plConfigure")}</button> <small class="unit">${esc(t("ctyLbl"))}: ${esc(t("cty_" + (project.settings.country || "TH")))}</small></div>
        <span class="pl-k">${t("plPlacement")}</span>
        <div class="pl-place">
          <label class="row"><span>${t("autoBand")}</span><select data-o="band">${opt("view", tf("autoBandView", { b: project.settings.band }), o.band)}${BAND_LIST.map(b => opt(b, `${b} GHz`, o.band)).join("")}</select></label>
          <label class="row"><span>${t("autoSig")}</span><select data-o="sig">${opt("auto", tf("autoSigReq", { r: reqDbm() }), o.sig)}${AUTO_SIGS.map(v => opt(v, `${v} dBm`, o.sig)).join("")}</select></label>
          <label class="row"><span>${t("aiTarget")}</span><select data-o="target">${[0.8, 0.9, 0.95, 0.99].map(v => opt(v, Math.round(v * 100) + "%", o.target)).join("")}</select></label>
          <label class="row"><span>${t("aiMaxAps")}</span><input type="number" data-o="maxAps" min="1" max="50" value="${o.maxAps}"></label>
          <label class="row"><span>${t("autoSpacing")}</span><select data-o="spacing">${AUTO_SPACINGS.map(v => opt(v, v === "auto" ? t("autoShort") : v ? `${v} m` : t("autoOff"), o.spacing)).join("")}</select></label>
          <label class="row"><span>${t("autoGap")}</span><select data-o="wallGap">${AUTO_GAPS.map(v => opt(v, v === "auto" ? t("autoShort") : v ? `${v} m` : t("autoOff"), o.wallGap)).join("")}</select></label>
          <label class="row check"><span>${t("aiKeep")}</span><input type="checkbox" data-o="keep" ${o.keep ? "checked" : ""}></label>
          <label class="row check"><span>${t("autoChans")}</span><input type="checkbox" data-o="chans" ${o.chans ? "checked" : ""}></label>
        </div>
      </div>${foot}`;
  }
  wirePlanner(box);
}

function wirePlanner(box) {
  const o = autoOpts(), save = () => scheduleAutosave();
  const sel = box.querySelector("#plModel");
  wireModelSearch(box.querySelector("#plModelSearch"), sel, () => project.newApModel, false);
  sel.addEventListener("change", () => {
    project.newApModel = sel.value;
    for (const b of BAND_LIST) o["tx" + BK[b]] = null;              // new model: its own power and height
    o.h = null;
    renderAiModel(); save(); renderAutoPlanner();
  });
  box.querySelectorAll("[data-pl]").forEach(btn => btn.addEventListener("click", () => {
    const a = btn.dataset.pl;
    if (a === "close") closeModal();
    else if (a === "adv") { planPage = "adv"; renderAutoPlanner(); }
    else if (a === "back") { planPage = "main"; renderAutoPlanner(); }
    else if (a === "create") runAutoPlan();
    else if (a === "netcfg") { closeModal(); selection = null; openPanel(); setPanelTab("settings"); const d = $("#advBox"); if (d) d.open = true; renderPanel(); }
    else if (a === "area-new") { closeModal(); setTool("area"); flash(t("plDrawArea")); }
  }));
  box.querySelectorAll("[data-area]").forEach(btn => btn.addEventListener("click", () => {
    closeModal(); setTool("select"); selection = { type: "area", id: btn.dataset.area }; renderPanel(); requestRender();
  }));
  box.querySelectorAll("[data-tx]").forEach(inp => inp.addEventListener("change", () => {
    const mw = parseFloat(inp.value);                      // typed in mW, kept in dBm (0.01 dB steps)
    o["tx" + BK[inp.dataset.tx]] = Number.isFinite(mw) && mw > 0 ? Math.min(36, Math.max(1, Math.round(1000 * Math.log10(mw)) / 100)) : null;
    save(); renderAutoPlanner();
  }));
  box.querySelector("#plH")?.addEventListener("change", e => { const v = parseFloat(e.target.value); o.h = Number.isFinite(v) ? Math.min(30, Math.max(0, v)) : null; save(); });
  box.querySelectorAll("[data-sw]").forEach(btn => btn.addEventListener("click", () => {
    if (btn.dataset.sw === "cap") o.cap = !o.cap; else o.k = o.k === 2 ? 1 : 2;
    save(); renderAutoPlanner();
  }));
  box.querySelectorAll("input[name=plP24]").forEach(r => r.addEventListener("change", () => { o.p24 = r.value; save(); }));
  box.querySelectorAll("[data-ch]").forEach(btn => btn.addEventListener("click", () => {
    const [b, c] = btn.dataset.ch.split(":"), s = planChans(b);
    s.has(+c) ? s.delete(+c) : s.add(+c);
    o["c" + BK[b]] = [...s].sort((x, y) => x - y);
    save(); renderAutoPlanner();
  }));
  box.querySelectorAll("[data-all]").forEach(btn => btn.addEventListener("click", () => { o["c" + BK[btn.dataset.all]] = regChannels(btn.dataset.all).slice(); save(); renderAutoPlanner(); }));
  box.querySelectorAll("[data-none]").forEach(btn => btn.addEventListener("click", () => { o["c" + BK[btn.dataset.none]] = []; save(); renderAutoPlanner(); }));
  box.querySelectorAll("[data-w]").forEach(btn => btn.addEventListener("click", () => {
    const [b, w] = btn.dataset.w.split(":"); o["w" + BK[b]] = +w; save(); renderAutoOpts(); renderAutoPlanner();
  }));
  box.querySelectorAll("[data-o]").forEach(inp => inp.addEventListener("change", () => {
    const k = inp.dataset.o;
    if (inp.type === "checkbox") o[k] = inp.checked;
    else if (k === "band") o.band = inp.value;
    else if (k === "sig") o.sig = inp.value === "auto" ? "auto" : +inp.value;
    else if (k === "spacing" || k === "wallGap") o[k] = inp.value === "auto" ? "auto" : +inp.value;
    else if (k === "maxAps") o.maxAps = Math.max(1, Math.min(50, Math.round(+inp.value) || 12));
    else o[k] = +inp.value;
    save(); renderAutoOpts();
  }));
}

// Create: place APs for coverage, then (optionally) for capacity, then plan channels.
async function runAutoPlan() {
  if (aiBusy) return;
  if (!project.walls.length) { flash(t("aiNeedWalls")); return; }
  const o = autoOpts(), band = autoBand(), spec = AP_BY_ID[project.newApModel] || AP_BY_ID["generic-ax"];
  if (!(planTx(band) > 0)) { flash(tf("autoNoBand", { m: spec.model, b: band })); return; }
  const empty = ["5", "6"].find(b => Array.isArray(o["c" + BK[b]]) && !o["c" + BK[b]].length && planTx(b) > 0);
  if (empty) { flash(tf("plNoChans", { b: empty })); return; }
  aiBusy = true;
  const bar = $("#plProgress"), btns = $("#apPlanner")?.querySelectorAll("button") || [];
  btns.forEach(b => { b.disabled = true; });
  if (bar) { bar.hidden = false; bar.firstElementChild.style.width = "0"; }
  const over = { tx24: planTx("2.4") || null, tx5: planTx("5") || null, tx6: planTx("6") || null, h: o.h };
  const dress = ap => {                              // the planner's power, height and widths on a new AP
    for (const b of BAND_LIST) { const k = BK[b]; if (ap["tx" + k] > 0 && planTx(b) > 0) ap["tx" + k] = planTx(b); }
    if (o.h != null) ap.h = o.h;
    if (o.w5 !== "keep") ap.w5 = o.w5;
    if (o.w6 !== "keep" && o.w6 != null) ap.w6 = o.w6;
    return ap;
  };
  try {
    const fixed = o.sig !== "auto";
    const res = await autoPlace(project, {
      band, req: fixed ? o.sig : reqDbm(), reqAt: fixed ? null : areaReqAt, target: o.target,
      maxAps: o.maxAps, keep: o.keep, modelId: project.newApModel, k: o.k, over,
      spacing: o.spacing === "auto" ? "auto" : o.spacing / project.mPerPx, wallGap: o.wallGap === "auto" ? "auto" : o.wallGap / project.mPerPx,
    }, p => { if (bar) bar.firstElementChild.style.width = (p * (o.cap ? 70 : 100)).toFixed(0) + "%"; });
    if (!res.aps.length) { flash(t("aiNoGain")); return; }
    pushHistory();
    if (!o.keep) project.aps = [];
    for (const p of res.aps) project.aps.push(dress(makeAp(p)));
    let added = 0;
    if (o.cap && hasDemand(project)) added = await addApsForCapacity(project, band, 30, (p, s) => dress(makeAp(p, s)));
    if (o.chans) assignChannelsAllFloors();
    selection = null;
    closeModal();
    changed();
    const msg = tf(o.k === 2 ? "autoPlaced2" : "aiPlaced", { n: res.aps.length, p: Math.round(res.coverage * 100), r: autoSigText() });
    flash(added ? `${msg} • ${tf("aiCapAdded", { n: added })}` : msg);
  } finally {
    aiBusy = false;
    btns.forEach(b => { b.disabled = false; });
    if (bar) setTimeout(() => { bar.hidden = true; }, 600);
  }
}

const I18N_PLAN = {
  th: {
    plOpen: "วางแผน AP อัตโนมัติ…", plTitle: "วางแผน AP อัตโนมัติ", plLead: "สร้างแบบเครือข่ายใหม่จากความต้องการด้านสัญญาณและความจุของพื้นที่นี้ ระบบจะลองตำแหน่ง AP หลายร้อยแบบ แล้วเลือกจำนวน AP น้อยที่สุดที่ผ่านเกณฑ์",
    plModelH: "รุ่น Access Point", plCoverOne: "แผนนี้ครอบคลุมแผนที่เดียว (ชั้น {f})", plTxLine: "กำลังส่ง: {v}", plAdvLink: "ตัวเลือกขั้นสูง",
    plAdvH: "ตั้งค่าขั้นสูง", plBack: "กลับ", plType: "ชนิด Access Point", plTx: "กำลังส่ง (mW)", plEirpOff: "EIRP: ปิด",
    plHeight: "ความสูงเสาอากาศ", plHeightU: "เมตรจากระดับพื้น", plAreas: "พื้นที่", plColArea: "พื้นที่", plColFloor: "ชั้น", plColReq: "เกณฑ์", plColDev: "จำนวนอุปกรณ์",
    plConfigure: "ตั้งค่า", plWholeFloor: "ทั้งชั้น", plDrawArea: "วาดขอบเขตพื้นที่แล้วตั้งเกณฑ์และจำนวนอุปกรณ์ในแผงด้านข้าง",
    plOptCap: "ปรับตามความจุ", plOptCapD: "เพิ่ม AP ตรงที่อุปกรณ์ในพื้นที่ทำให้ AP รับไม่ไหว", plOptMob: "ปรับสำหรับอุปกรณ์มือถือ", plOptMobD: "ทุกจุดได้ยิน 2 AP มือถือจะ roam ได้",
    plOn: "เปิด", plOff: "ปิด", plChannels: "ช่องสัญญาณ", plSelAll: "เลือกทั้งหมด", plSelNone: "ไม่เลือก", plNetCfg: "การตั้งค่าเครือข่าย", plPlacement: "การวาง AP",
    plClose: "ปิด", plCreate: "สร้าง", plNoChans: "ยังไม่ได้เลือกช่อง {b} GHz",
  },
  en: {
    plOpen: "Auto-plan APs…", plTitle: "Auto-planner", plLead: "Create a new network design from the coverage and capacity requirements of this space. The planner tries hundreds of AP positions and keeps the fewest APs that meet them.",
    plModelH: "Access point model", plCoverOne: "Plan will cover one map (floor {f})", plTxLine: "TX power: {v}", plAdvLink: "Advanced options",
    plAdvH: "Advanced settings", plBack: "Back", plType: "Access point type", plTx: "Transmit power (mW)", plEirpOff: "EIRP: disabled",
    plHeight: "Antenna height", plHeightU: "m from the floor level", plAreas: "Areas", plColArea: "Area", plColFloor: "Floor", plColReq: "Requirement", plColDev: "No. devices",
    plConfigure: "Configure", plWholeFloor: "Whole floor", plDrawArea: "Draw the area's boundary, then set its requirement and devices in the side panel",
    plOptCap: "Optimize with capacity", plOptCapD: "Adds APs where the devices in an area overload one", plOptMob: "Optimize for mobile devices", plOptMobD: "Every spot hears 2 APs, so phones can roam",
    plOn: "On", plOff: "Off", plChannels: "Channels", plSelAll: "Select all", plSelNone: "Select none", plNetCfg: "Network configuration", plPlacement: "Placement",
    plClose: "Close", plCreate: "Create", plNoChans: "No {b} GHz channels are selected",
  },
  zh: {
    plOpen: "自动规划 AP…", plTitle: "自动规划", plLead: "根据此空间的覆盖与容量需求创建新的网络设计。规划器会尝试数百种 AP 位置，并保留满足需求的最少 AP 数量。",
    plModelH: "AP 型号", plCoverOne: "规划覆盖一张地图（楼层 {f}）", plTxLine: "发射功率：{v}", plAdvLink: "高级选项",
    plAdvH: "高级设置", plBack: "返回", plType: "AP 类型", plTx: "发射功率 (mW)", plEirpOff: "EIRP：已禁用",
    plHeight: "天线高度", plHeightU: "米（距地面）", plAreas: "区域", plColArea: "区域", plColFloor: "楼层", plColReq: "要求", plColDev: "设备数",
    plConfigure: "配置", plWholeFloor: "整层", plDrawArea: "绘制区域边界，然后在侧栏设置要求和设备数",
    plOptCap: "按容量优化", plOptCapD: "在设备过多导致 AP 过载的位置增加 AP", plOptMob: "为移动设备优化", plOptMobD: "每个位置都能听到 2 个 AP，便于手机漫游",
    plOn: "开", plOff: "关", plChannels: "信道", plSelAll: "全选", plSelNone: "全不选", plNetCfg: "网络配置", plPlacement: "布放",
    plClose: "关闭", plCreate: "创建", plNoChans: "未选择 {b} GHz 信道",
  },
  ja: {
    plOpen: "AP を自動プラン…", plTitle: "自動プランナー", plLead: "この空間のカバレッジと容量の要件から新しいネットワーク設計を作成します。数百通りの AP 配置を試し、要件を満たす最少台数を残します。",
    plModelH: "アクセスポイントのモデル", plCoverOne: "1 枚のマップを対象にします（フロア {f}）", plTxLine: "送信出力: {v}", plAdvLink: "詳細オプション",
    plAdvH: "詳細設定", plBack: "戻る", plType: "アクセスポイントの種類", plTx: "送信出力 (mW)", plEirpOff: "EIRP: 無効",
    plHeight: "アンテナの高さ", plHeightU: "m（床面から）", plAreas: "エリア", plColArea: "エリア", plColFloor: "フロア", plColReq: "要件", plColDev: "端末数",
    plConfigure: "設定", plWholeFloor: "フロア全体", plDrawArea: "エリアの境界を描き、サイドパネルで要件と端末数を設定してください",
    plOptCap: "容量で最適化", plOptCapD: "端末が多く AP が過負荷になる場所に AP を追加", plOptMob: "モバイル端末向けに最適化", plOptMobD: "どの場所でも 2 台の AP が届き、スマートフォンがローミングできます",
    plOn: "オン", plOff: "オフ", plChannels: "チャネル", plSelAll: "すべて選択", plSelNone: "選択解除", plNetCfg: "ネットワーク設定", plPlacement: "配置",
    plClose: "閉じる", plCreate: "作成", plNoChans: "{b} GHz のチャネルが選択されていません",
  },
  ko: {
    plOpen: "AP 자동 계획…", plTitle: "자동 플래너", plLead: "이 공간의 커버리지와 용량 요구 사항으로 새 네트워크 설계를 만듭니다. 수백 가지 AP 위치를 시도하고 요구 사항을 충족하는 최소 AP 수를 남깁니다.",
    plModelH: "AP 모델", plCoverOne: "지도 1개를 대상으로 합니다(층 {f})", plTxLine: "송신 출력: {v}", plAdvLink: "고급 옵션",
    plAdvH: "고급 설정", plBack: "뒤로", plType: "AP 종류", plTx: "송신 출력 (mW)", plEirpOff: "EIRP: 꺼짐",
    plHeight: "안테나 높이", plHeightU: "m(바닥에서)", plAreas: "구역", plColArea: "구역", plColFloor: "층", plColReq: "요구 사항", plColDev: "장치 수",
    plConfigure: "설정", plWholeFloor: "층 전체", plDrawArea: "구역 경계를 그린 뒤 측면 패널에서 요구 사항과 장치 수를 설정하세요",
    plOptCap: "용량 최적화", plOptCapD: "장치가 많아 AP가 과부하되는 곳에 AP 추가", plOptMob: "모바일 장치 최적화", plOptMobD: "모든 지점에서 AP 2대가 들려 휴대폰이 로밍할 수 있음",
    plOn: "켜짐", plOff: "꺼짐", plChannels: "채널", plSelAll: "모두 선택", plSelNone: "선택 해제", plNetCfg: "네트워크 구성", plPlacement: "배치",
    plClose: "닫기", plCreate: "만들기", plNoChans: "{b} GHz 채널이 선택되지 않았습니다",
  },
  vi: {
    plOpen: "Tự lập kế hoạch AP…", plTitle: "Lập kế hoạch tự động", plLead: "Tạo thiết kế mạng mới từ yêu cầu phủ sóng và dung lượng của không gian này. Công cụ thử hàng trăm vị trí AP và giữ số AP ít nhất đạt yêu cầu.",
    plModelH: "Mẫu access point", plCoverOne: "Kế hoạch bao phủ một bản đồ (tầng {f})", plTxLine: "Công suất phát: {v}", plAdvLink: "Tùy chọn nâng cao",
    plAdvH: "Cài đặt nâng cao", plBack: "Quay lại", plType: "Loại access point", plTx: "Công suất phát (mW)", plEirpOff: "EIRP: tắt",
    plHeight: "Độ cao ăng-ten", plHeightU: "m tính từ sàn", plAreas: "Khu vực", plColArea: "Khu vực", plColFloor: "Tầng", plColReq: "Yêu cầu", plColDev: "Số thiết bị",
    plConfigure: "Cấu hình", plWholeFloor: "Cả tầng", plDrawArea: "Vẽ ranh giới khu vực, rồi đặt yêu cầu và số thiết bị ở bảng bên",
    plOptCap: "Tối ưu theo dung lượng", plOptCapD: "Thêm AP ở nơi thiết bị trong khu vực làm AP quá tải", plOptMob: "Tối ưu cho thiết bị di động", plOptMobD: "Mọi điểm nghe được 2 AP để điện thoại chuyển vùng",
    plOn: "Bật", plOff: "Tắt", plChannels: "Kênh", plSelAll: "Chọn tất cả", plSelNone: "Bỏ chọn", plNetCfg: "Cấu hình mạng", plPlacement: "Bố trí",
    plClose: "Đóng", plCreate: "Tạo", plNoChans: "Chưa chọn kênh {b} GHz",
  },
  lo: {
    plOpen: "ວາງແຜນ AP ອັດຕະໂນມັດ…", plTitle: "ວາງແຜນ AP ອັດຕະໂນມັດ", plLead: "ສ້າງແບບເຄືອຂ່າຍໃໝ່ຈາກຄວາມຕ້ອງການດ້ານສັນຍານ ແລະ ຄວາມຈຸຂອງພື້ນທີ່ນີ້. ລະບົບຈະລອງຕຳແໜ່ງ AP ຫຼາຍຮ້ອຍແບບ ແລ້ວເລືອກຈຳນວນ AP ໜ້ອຍທີ່ສຸດທີ່ຜ່ານເກນ.",
    plModelH: "ລຸ້ນ Access Point", plCoverOne: "ແຜນນີ້ຄອບຄຸມແຜນທີ່ດຽວ (ຊັ້ນ {f})", plTxLine: "ກຳລັງສົ່ງ: {v}", plAdvLink: "ຕົວເລືອກຂັ້ນສູງ",
    plAdvH: "ຕັ້ງຄ່າຂັ້ນສູງ", plBack: "ກັບຄືນ", plType: "ຊະນິດ Access Point", plTx: "ກຳລັງສົ່ງ (mW)", plEirpOff: "EIRP: ປິດ",
    plHeight: "ຄວາມສູງເສົາອາກາດ", plHeightU: "ແມັດຈາກລະດັບພື້ນ", plAreas: "ພື້ນທີ່", plColArea: "ພື້ນທີ່", plColFloor: "ຊັ້ນ", plColReq: "ເກນ", plColDev: "ຈຳນວນອຸປະກອນ",
    plConfigure: "ຕັ້ງຄ່າ", plWholeFloor: "ທັງຊັ້ນ", plDrawArea: "ແຕ້ມຂອບເຂດພື້ນທີ່ ແລ້ວຕັ້ງເກນ ແລະ ຈຳນວນອຸປະກອນໃນແຖບດ້ານຂ້າງ",
    plOptCap: "ປັບຕາມຄວາມຈຸ", plOptCapD: "ເພີ່ມ AP ບ່ອນທີ່ອຸປະກອນເຮັດໃຫ້ AP ຮັບບໍ່ໄຫວ", plOptMob: "ປັບສຳລັບອຸປະກອນມືຖື", plOptMobD: "ທຸກຈຸດໄດ້ຍິນ 2 AP ມືຖືຈະ roam ໄດ້",
    plOn: "ເປີດ", plOff: "ປິດ", plChannels: "ຊ່ອງສັນຍານ", plSelAll: "ເລືອກທັງໝົດ", plSelNone: "ບໍ່ເລືອກ", plNetCfg: "ການຕັ້ງຄ່າເຄືອຂ່າຍ", plPlacement: "ການວາງ AP",
    plClose: "ປິດ", plCreate: "ສ້າງ", plNoChans: "ຍັງບໍ່ໄດ້ເລືອກຊ່ອງ {b} GHz",
  },
  my: {
    plOpen: "AP အလိုအလျောက် စီစဉ်…", plTitle: "AP အလိုအလျောက် စီစဉ်", plLead: "ဤနေရာ၏ လွှမ်းခြုံမှုနှင့် စွမ်းရည် လိုအပ်ချက်များမှ ကွန်ရက်ဒီဇိုင်းအသစ် ဖန်တီးသည်။ AP နေရာ ရာနှင့်ချီ စမ်းပြီး လိုအပ်ချက်ပြည့်မီသော အနည်းဆုံး AP အရေအတွက်ကို ထားသည်။",
    plModelH: "Access point မော်ဒယ်", plCoverOne: "မြေပုံတစ်ခုကို စီစဉ်မည် (အထပ် {f})", plTxLine: "ထုတ်လွှင့်ပါဝါ: {v}", plAdvLink: "အဆင့်မြင့် ရွေးချယ်စရာ",
    plAdvH: "အဆင့်မြင့် ဆက်တင်", plBack: "နောက်သို့", plType: "Access point အမျိုးအစား", plTx: "ထုတ်လွှင့်ပါဝါ (mW)", plEirpOff: "EIRP: ပိတ်",
    plHeight: "အင်တာနာ အမြင့်", plHeightU: "မီတာ (ကြမ်းပြင်မှ)", plAreas: "နေရာများ", plColArea: "နေရာ", plColFloor: "အထပ်", plColReq: "လိုအပ်ချက်", plColDev: "စက်အရေအတွက်",
    plConfigure: "ပြင်ဆင်", plWholeFloor: "အထပ်တစ်ခုလုံး", plDrawArea: "နေရာ နယ်နိမိတ်ဆွဲပြီး ဘေးဘောင်တွင် လိုအပ်ချက်နှင့် စက်အရေအတွက် သတ်မှတ်ပါ",
    plOptCap: "စွမ်းရည်အလိုက် ချိန်ညှိ", plOptCapD: "စက်များကြောင့် AP ဝန်ပိုသောနေရာတွင် AP ထပ်ထည့်", plOptMob: "မိုဘိုင်းစက်အတွက် ချိန်ညှိ", plOptMobD: "နေရာတိုင်းတွင် AP ၂ လုံး ကြားရ၍ ဖုန်းများ roam လုပ်နိုင်",
    plOn: "ဖွင့်", plOff: "ပိတ်", plChannels: "ချန်နယ်များ", plSelAll: "အားလုံးရွေး", plSelNone: "မရွေး", plNetCfg: "ကွန်ရက် ပြင်ဆင်မှု", plPlacement: "နေရာချထားမှု",
    plClose: "ပိတ်", plCreate: "ဖန်တီး", plNoChans: "{b} GHz ချန်နယ် မရွေးရသေး",
  },
};
for (const [code, extra] of Object.entries(I18N_PLAN)) if (I18N[code]) Object.assign(I18N[code], extra);
