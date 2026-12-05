// Pengambil data Garmin lewat Garmin Connect Personal API (resmi, hanya baca).
// Alur: API key (env GARMIN_API_KEY) -> token 24 jam -> panggil endpoint data.
// Dipakai oleh api/data.js. Nama file diawali "_" agar tidak menjadi endpoint publik.
const HOST = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

let TOKEN = null;
let TOKEN_AT = 0;

function httpError(status, where) {
  const e = new Error("Garmin " + status + " (" + where + ")");
  e.status = status;
  return e;
}

let TOKEN_INFO = null; // ringkasan balasan token (tanpa isi token) untuk diagnosa

async function getToken(key, force) {
  if (!force && TOKEN && Date.now() - TOKEN_AT < 20 * 3600e3) return TOKEN;
  const r = await fetch(HOST + TOKEN_PATH, {
    method: "POST",
    headers: { Authorization: "ApiKey " + key },
  });
  if (!r.ok) throw httpError(r.status, "token");
  // Garmin mengirim token sebagai teks biasa (JWT); jaga-jaga jika suatu saat berupa JSON.
  const txt = (await r.text()).trim();
  let t = null;
  if (txt.startsWith("{")) {
    try { const j = JSON.parse(txt); t = j.access_token || j.accessToken || j.token || null; } catch (e) { t = null; }
  } else {
    t = txt.replace(/^"+|"+$/g, "").replace(/^Bearer\s+/i, "");
  }
  TOKEN_INFO = {
    status: r.status,
    contentType: r.headers && r.headers.get ? r.headers.get("content-type") : null,
    length: txt.length,
    bentuk: txt.startsWith("{") ? "json" : "teks",
    awal: txt.slice(0, 3),
  };
  if (!t || t.length < 20) throw new Error("Garmin: token kosong (bentuk balasan: " + TOKEN_INFO.bentuk + ", " + TOKEN_INFO.length + " karakter)");
  TOKEN = t;
  TOKEN_AT = Date.now();
  return t;
}

async function gget(path, key) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = await getToken(key, attempt > 0);
    const r = await fetch(HOST + path, { headers: { Authorization: "Bearer " + t } });
    if (r.status === 401 && attempt === 0) continue; // token kedaluwarsa: tukar ulang
    if (!r.ok) throw httpError(r.status, path.split("?")[0]);
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }
  throw httpError(401, "token");
}

// Coba beberapa kandidat path/parameter (nama parameter di dokumentasi Garmin tidak selalu jelas).
async function firstOk(paths, key) {
  let last;
  for (const p of paths) {
    try {
      return { data: await gget(p, key), path: p };
    } catch (e) {
      last = e;
      if (e.status && e.status !== 400 && e.status !== 404) throw e;
    }
  }
  throw last;
}

// ---- helper pembaca JSON yang toleran ----
function findNum(obj, names, depth = 0) {
  if (obj == null || depth > 7) return null;
  if (Array.isArray(obj)) {
    for (const x of obj) { const v = findNum(x, names, depth + 1); if (v != null) return v; }
    return null;
  }
  if (typeof obj !== "object") return null;
  for (const n of names) {
    const v = obj[n];
    if (typeof v === "number" && isFinite(v)) return v;
  }
  for (const k of Object.keys(obj)) {
    if (obj[k] && typeof obj[k] === "object") { const v = findNum(obj[k], names, depth + 1); if (v != null) return v; }
  }
  return null;
}
function findStr(obj, names, depth = 0) {
  if (obj == null || depth > 7) return null;
  if (Array.isArray(obj)) {
    for (const x of obj) { const v = findStr(x, names, depth + 1); if (v != null) return v; }
    return null;
  }
  if (typeof obj !== "object") return null;
  for (const n of names) if (typeof obj[n] === "string" && obj[n]) return obj[n];
  for (const k of Object.keys(obj)) {
    if (obj[k] && typeof obj[k] === "object") { const v = findStr(obj[k], names, depth + 1); if (v != null) return v; }
  }
  return null;
}
// cari array objek yang item pertamanya punya salah satu kunci tertentu
function findArr(obj, hasKeys, depth = 0) {
  if (obj == null || depth > 5) return null;
  if (Array.isArray(obj)) {
    if (obj.length && obj[0] && typeof obj[0] === "object" && hasKeys.some((k) => k in obj[0])) return obj;
    for (const x of obj) { const v = findArr(x, hasKeys, depth + 1); if (v) return v; }
    return null;
  }
  if (typeof obj === "object") {
    for (const k of Object.keys(obj)) { const v = findArr(obj[k], hasKeys, depth + 1); if (v) return v; }
  }
  return null;
}
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}
const addDays = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ---- bagian data ----
async function getDaily(key, today, days) {
  const dates = Array.from({ length: days }, (_, i) => addDays(today, -(days - 1 - i)));
  const rows = await pool(dates, 5, async (d) => {
    try {
      const { data } = await firstOk(["/usersummary-service/usersummary/daily?calendarDate=" + d], key);
      const stress = findNum(data, ["averageStressLevel"]);
      if (stress == null || stress < 0) return null;
      return {
        date: d,
        stress,
        bbHigh: findNum(data, ["bodyBatteryHighestValue"]),
        bbLow: findNum(data, ["bodyBatteryLowestValue"]),
        bbCharged: findNum(data, ["bodyBatteryChargedValue"]),
        bbDrained: findNum(data, ["bodyBatteryDrainedValue"]),
      };
    } catch (e) { if (e.status === 401 || e.status === 403) throw e; return null; }
  });
  return rows.filter(Boolean);
}

async function getSleep(key, today, days) {
  const dates = Array.from({ length: days }, (_, i) => addDays(today, -(days - 1 - i)));
  const rows = await pool(dates, 5, async (d) => {
    try {
      const { data } = await firstOk([
        "/sleep-service/sleep/dailySleep?date=" + d,
        "/sleep-service/sleep/dailySleep?calendarDate=" + d,
        "/sleep-service/sleep/dailySleepData?date=" + d,
      ], key);
      const deep = findNum(data, ["deepSleepSeconds"]);
      const light = findNum(data, ["lightSleepSeconds"]);
      const rem = findNum(data, ["remSleepSeconds"]);
      if (deep == null && light == null && rem == null) return null;
      const ov = data && (data.dailySleepDTO || data) && ((data.dailySleepDTO || data).sleepScores || {}).overall;
      return {
        date: d,
        score: ov && typeof ov.value === "number" ? ov.value : findNum(data, ["overallScore", "sleepScore"]),
        qualifier: (ov && ov.qualifierKey) || findStr(data, ["qualifierKey"]),
        deep: deep || 0, light: light || 0, rem: rem || 0,
        awake: findNum(data, ["awakeSleepSeconds"]) || 0,
        awakeCount: findNum(data, ["awakeCount"]),
        restless: findNum(data, ["restlessMomentsCount", "restlessMomentCount"]),
      };
    } catch (e) { if (e.status === 401 || e.status === 403) throw e; return null; }
  });
  return rows.filter(Boolean);
}

async function getHrv(key, today, days) {
  const from = addDays(today, -(days - 1));
  const { data } = await firstOk([
    "/hrv-service/hrv/daily/" + from + "/" + today,
    "/hrv-service/hrv/daily/" + addDays(today, -13) + "/" + today,
  ], key);
  const arr = findArr(data, ["calendarDate"]) || [];
  return arr.filter((x) => x.calendarDate).map((x) => ({
    date: x.calendarDate,
    night: typeof x.lastNightAvg === "number" ? x.lastNightAvg : null,
    weekly: typeof x.weeklyAvg === "number" ? x.weeklyAvg : null,
    status: x.status && x.status !== "NO_STATUS" ? x.status : null,
  })).filter((x) => x.status || x.night != null);
}

async function getTe(key, today, days) {
  const since = addDays(today, -days);
  const { data } = await firstOk([
    "/activitylist-service/activities/search/activities?start=0&limit=100",
    "/activitylist-service/activities/search?start=0&limit=100",
  ], key);
  const list = Array.isArray(data) ? data : (findArr(data, ["activityId", "startTimeLocal"]) || []);
  const rows = [];
  const need = [];
  for (const a of list) {
    const start = a.startTimeLocal || a.startTime;
    if (!start || start.slice(0, 10) < since) continue;
    const aer = typeof a.aerobicTrainingEffect === "number" ? a.aerobicTrainingEffect : null;
    if (aer != null) {
      rows.push({
        start: String(start).replace("T", " ").slice(0, 19),
        name: a.activityName || "",
        aerobic: aer,
        anaerobic: typeof a.anaerobicTrainingEffect === "number" ? a.anaerobicTrainingEffect : 0,
        label: a.trainingEffectLabel || null,
      });
    } else if (a.activityId) need.push(a);
  }
  // Jika daftar tidak membawa Training Effect, ambil dari detail aktivitas (dibatasi)
  if (!rows.length && need.length) {
    const got = await pool(need.slice(0, 14), 5, async (a) => {
      try {
        const { data: d } = await firstOk(["/activity-service/activity/" + a.activityId], key);
        const aer = findNum(d, ["trainingEffect", "aerobicTrainingEffect"]);
        if (aer == null) return null;
        return {
          start: String(a.startTimeLocal || a.startTime).replace("T", " ").slice(0, 19),
          name: a.activityName || "",
          aerobic: aer,
          anaerobic: findNum(d, ["anaerobicTrainingEffect"]) || 0,
          label: findStr(d, ["trainingEffectLabel"]),
        };
      } catch (e) { return null; }
    });
    rows.push(...got.filter(Boolean));
  }
  return rows;
}

// Ambil semua bagian; satu bagian gagal tidak membatalkan yang lain.
async function fetchGarmin(key, today) {
  const out = { source: "live", live: true, generatedMs: Date.now(), daily: [], sleep: [], hrv: [], te: [], errors: [] };
  const parts = [
    ["daily", () => getDaily(key, today, 14)],
    ["sleep", () => getSleep(key, today, 14)],
    ["hrv", () => getHrv(key, today, 28)],
    ["te", () => getTe(key, today, 21)],
  ];
  // token dulu agar kegagalan kunci terdeteksi sekali saja
  await getToken(key, false);
  await Promise.all(parts.map(async ([name, fn]) => {
    try { out[name] = await fn(); if (!out[name].length) out.errors.push(name + ": kosong"); }
    catch (e) { out.errors.push(name + ": " + e.message); }
  }));
  return out;
}

// Mode diagnosa: tampilkan cuplikan respons mentah tiap endpoint (untuk mencocokkan nama field).
async function debugGarmin(key, today) {
  const probes = [
    ["usersummary/daily", "/usersummary-service/usersummary/daily?calendarDate=" + today],
    ["sleep/dailySleep", "/sleep-service/sleep/dailySleep?date=" + today],
    ["hrv/daily", "/hrv-service/hrv/daily/" + addDays(today, -6) + "/" + today],
    ["activities/search", "/activitylist-service/activities/search/activities?start=0&limit=2"],
  ];
  const out = [];
  let t;
  try { t = await getToken(key, true); out.push({ step: "token", ok: true, info: TOKEN_INFO }); }
  catch (e) { return [{ step: "token", ok: false, error: e.message, info: TOKEN_INFO }]; }
  for (const [name, path] of probes) {
    try {
      const r = await fetch(HOST + path, { headers: { Authorization: "Bearer " + t } });
      const txt = await r.text();
      out.push({ name, path, status: r.status, sample: txt.slice(0, 1500) });
    } catch (e) { out.push({ name, path, error: e.message }); }
  }
  return out;
}

module.exports = { fetchGarmin, debugGarmin, _test: { findNum, findArr } };
