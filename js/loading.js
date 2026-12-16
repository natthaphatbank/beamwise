// Progress window while a project or floor plan file is being opened: file name, what is
// happening now and a bar. It covers the page, so nothing is edited halfway through, and it
// stays open with the reason when a file cannot be used.

const LOADING_MIN_MS = 700;            // small files open in a blink; keep the bar readable
let loadingBusy = false, loadingSince = 0;

// An error whose message is written for the user.
function loadError(msg) { return Object.assign(new Error(msg), { userMsg: msg }); }

// Let the browser paint before heavy work blocks the page (timer: no frames in a hidden tab).
const nextPaint = () => new Promise(res => {
  const id = setTimeout(res, 150);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(id); res(); }, 0));
});

function loadingBar(frac) {
  const p = Math.round(Math.max(0, Math.min(1, frac)) * 100);
  $("#loadBar").style.transform = `scaleX(${p / 100})`;
  $("#loadTrack").setAttribute("aria-valuenow", p);
  $("#loadPct").textContent = p + "%";
}
async function loadingStep(text, frac) {
  if (!loadingBusy) {                  // first step, or back from a question to the user
    loadingBusy = true; loadingSince = performance.now();
    $("#loadBox").className = "modal loadbox";
    $("#loadBack").hidden = false;
    $("#loadBox").focus();
  }
  $("#loadStep").textContent = text;
  loadingBar(frac);
  await nextPaint();
}
// Step aside for a question (PDF page, DXF layers); the next loadingStep() brings it back.
function loadingPause() { loadingBusy = false; $("#loadBack").hidden = true; }

// Runs job() with the window open. job() calls loadingStep() as it goes and may throw loadError().
// Resolves to true when the job finished.
async function withLoading(name, job) {
  $("#loadTitle").textContent = t("loadTitle");
  $("#loadName").textContent = name || "";
  try {
    await loadingStep(t("loadRead"), 0);
    const r = await job();
    if (loadingBusy) {
      loadingBar(1);
      await new Promise(res => setTimeout(res, Math.max(200, LOADING_MIN_MS - (performance.now() - loadingSince))));
    }
    loadingPause();
    return r !== false;
  } catch (err) {
    console.warn(err);
    loadingBusy = false;
    $("#loadTitle").textContent = t("loadFail");
    $("#loadStep").textContent = err?.userMsg || t("badFile");
    $("#loadBox").className = "modal loadbox failed";
    $("#loadBack").hidden = false;
    $("#loadClose").focus();
    return false;
  }
}

// Read a file, moving the bar from 0 to `share` as the bytes arrive.
function readWithProgress(file, how, share) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onprogress = e => { if (e.lengthComputable && loadingBusy) loadingBar(share * e.loaded / e.total); };
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    how === "text" ? fr.readAsText(file) : fr.readAsArrayBuffer(file);
  });
}

// Shortcuts must not touch the project while it is being replaced. Browser keys (F5 …) still work.
window.addEventListener("keydown", e => {
  if (loadingBusy) { e.stopImmediatePropagation(); if (e.key === "Tab") e.preventDefault(); return; }
  const back = document.getElementById("loadBack");
  if (back && !back.hidden) { e.stopImmediatePropagation(); if (e.key === "Escape") back.hidden = true; }
}, true);
document.getElementById("loadClose").addEventListener("click", loadingPause);
for (const ev of ["dragover", "drop"]) document.getElementById("loadBack").addEventListener(ev, e => e.preventDefault());
