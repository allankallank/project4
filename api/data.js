// Vercel serverless function: ambil data dari Intervals.icu dan kirim ke dashboard.
// Diperlukan Environment Variables: INTERVALS_API_KEY, DASH_PASSWORD (opsional: INTERVALS_ATHLETE_ID)
const crypto = require("crypto");

const BASE = "https://intervals.icu/api/v1";
const ACT_KEYS = ["id", "start_date_local", "type", "name", "distance", "moving_time", "average_heartrate",
  "max_heartrate", "trimp", "icu_training_load", "icu_hr_zone_times", "icu_hr_zones", "lthr", "athlete_max_hr", "icu_resting_hr"];
const WELL_KEYS = ["id", "hrv", "restingHR", "sleepSecs", "sleepScore", "vo2max", "ctl", "atl", "rampRate"];

// Data tambahan dari Garmin Connect (stres, Body Battery, fase tidur, status HRV, Training Effect).
// Diperbarui lewat Claude; file ini opsional. Jika tidak ada, dashboard tetap jalan dari Intervals.icu saja.
let GARMIN = null;
try { GARMIN = require("./_garmin.json"); } catch (e) { GARMIN = null; }
// Pengambil data Garmin otomatis (Personal API). Aktif jika env GARMIN_API_KEY diisi.
let LIVE = null;
try { LIVE = require("./_garmin_live.js"); } catch (e) { LIVE = null; }

// Gabungkan data Garmin langsung (live) dengan file cadangan: live diutamakan, file mengisi yang kosong/lebih lama.
function mergeGarmin(file, live) {
  if (!live) return file ? Object.assign({}, file, { source: "file" }) : null;
  if (live.error) {
    const base = file ? Object.assign({}, file) : { daily: [], sleep: [], hrv: [], te: [] };
    base.source = file ? "file" : "none";
    base.live = false;
    base.errors = ["live: " + live.error];
    return base;
  }
  const out = Object.assign({}, live, { errors: (live.errors || []).slice() });
  const keyOf = { daily: "date", sleep: "date", hrv: "date", te: "start" };
  for (const k of Object.keys(keyOf)) {
    const map = new Map();
    ((file && file[k]) || []).forEach((x) => map.set(x[keyOf[k]], x));
    (live[k] || []).forEach((x) => map.set(x[keyOf[k]], x));
    out[k] = Array.from(map.values()).sort((a, b) => (a[keyOf[k]] < b[keyOf[k]] ? -1 : 1));
  }
  return out;
}
function friendlyGarminError(e) {
  if (e && (e.status === 401 || e.status === 403)) return "Garmin menolak API key (kedaluwarsa atau salah). Buat key baru lalu perbarui GARMIN_API_KEY.";
  return (e && e.message) || "gagal";
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };
const sameSecret = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

async function get(path, auth) {
  const r = await fetch(BASE + path, { headers: { Authorization: auth, Accept: "application/json" } });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    const e = new Error("Intervals.icu " + r.status + " (" + path.split("?")[0] + ") " + t.slice(0, 120));
    e.status = r.status;
    throw e;
  }
  return r.json();
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const pw = process.env.DASH_PASSWORD;
  const key = process.env.INTERVALS_API_KEY;
  const aid = process.env.INTERVALS_ATHLETE_ID || "0";
  if (!pw || !key) {
    return res.status(500).json({ error: "Environment Variables INTERVALS_API_KEY / DASH_PASSWORD belum diisi di Vercel." });
  }
  if (!sameSecret(req.headers["x-dash-password"] || "", pw)) {
    await sleep(700);
    return res.status(401).json({ error: "Password salah." });
  }

  const auth = "Basic " + Buffer.from("API_KEY:" + key).toString("base64");
  const nowMs = Date.now();
  const wita = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10); // tanggal di WITA
  const today = wita(nowMs);
  const oldest = wita(nowMs - 215 * 864e5);

  const gKey = process.env.GARMIN_API_KEY;
  if (req.query && req.query.debug === "garmin") {
    if (!gKey || !LIVE) return res.status(400).json({ error: "GARMIN_API_KEY belum diisi di Vercel." });
    return res.status(200).json({ today, probes: await LIVE.debugGarmin(gKey, today) });
  }
  // Garmin berjalan paralel dengan Intervals dan tidak boleh menjatuhkan halaman
  const garminP = gKey && LIVE
    ? Promise.race([
        LIVE.fetchGarmin(gKey, today),
        new Promise((_, rej) => setTimeout(() => rej(new Error("waktu habis")), 6500)),
      ]).catch((e) => ({ error: friendlyGarminError(e) }))
    : Promise.resolve(null);

  try {
    const [acts, well] = await Promise.all([
      get("/athlete/" + aid + "/activities?oldest=" + oldest + "&newest=" + today, auth),
      get("/athlete/" + aid + "/wellness?oldest=" + oldest + "&newest=" + today, auth),
    ]);

    // Jika daftar aktivitas tidak membawa zona HR / TRIMP, ambil detailnya (dibatasi agar cepat).
    const cutoff = wita(nowMs - 45 * 864e5);
    const need = acts.filter((a) => a.icu_training_load === undefined && a.icu_hr_zone_times === undefined &&
      a.start_date_local && a.start_date_local.slice(0, 10) >= cutoff).slice(0, 40);
    for (let i = 0; i < need.length; i += 8) {
      await Promise.all(need.slice(i, i + 8).map(async (a) => {
        try { Object.assign(a, await get("/activity/" + a.id, auth)); } catch (e) { /* lewati */ }
      }));
    }

    res.status(200).json({
      source: "intervals.icu",
      today,
      nowMs,
      activities: acts.map((a) => pick(a, ACT_KEYS)),
      wellness: well.map((w) => pick(w, WELL_KEYS)),
      garmin: mergeGarmin(GARMIN, await garminP),
    });
  } catch (e) {
    const st = e.status === 401 || e.status === 403 ? 502 : 500;
    const msg = e.status === 401 || e.status === 403
      ? "API key Intervals.icu ditolak. Cek INTERVALS_API_KEY."
      : e.message;
    res.status(st).json({ error: msg });
  }
};
