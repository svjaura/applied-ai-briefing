import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const VIDEOS_DIR = path.join(__dirname, "videos");
const DATA_DIR = path.join(__dirname, "data");
const EVENTS_FILE = path.join(DATA_DIR, "events.jsonl");

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(EVENTS_FILE)) fs.writeFileSync(EVENTS_FILE, "");

const PORT = Number(process.env.PORT || 8787);
function loadDashboardKey() {
  if (process.env.DASHBOARD_KEY) return process.env.DASHBOARD_KEY.trim();
  try {
    const txt = fs.readFileSync(path.join(DATA_DIR, "dashboard_access.txt"), "utf8");
    const mm = txt.match(/^Access Key:\s*(\S+)\s*$/m);
    if (mm) return mm[1];
  } catch {}
  // No key configured: dashboard stays locked.
  return crypto.randomBytes(32).toString("hex");
}
const DASHBOARD_KEY = loadDashboardKey();

const DASHBOARD_COOKIE = "aa_dash_auth";
const DASHBOARD_TOKEN = crypto.createHmac("sha256", DASHBOARD_KEY).update("applied-ai-dashboard-session-v1").digest("hex");

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function isDashboardAuthed(req, url) {
  const qKey = url.searchParams.get("key");
  const hKey = req.headers["x-dashboard-key"];
  if (qKey === DASHBOARD_KEY || hKey === DASHBOARD_KEY) return true;
  const cookies = parseCookies(req);
  return cookies[DASHBOARD_COOKIE] === DASHBOARD_TOKEN;
}

function isTestEvent(e) {
  const v = String(e?.viewer || "").trim().toLowerCase();
  const ua = String(e?.ua || "");
  return v.startsWith("qa-") || v === "qa" || v === "qa_verification" || v === "test" || /HeadlessChrome/i.test(ua);
}

const LOGIN_PAGE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Applied AI — Private Telemetry Sign-In</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0e14; color: #f1efe9; font-family: Inter, system-ui, sans-serif; padding: 20px; }
  .card { width: 100%; max-width: 400px; background: #121722; border: 1px solid rgba(255,255,255,0.09); border-radius: 14px; padding: 28px; }
  .eyebrow { font-family: monospace; font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; color: #d98245; }
  h1 { font-family: Georgia, serif; font-weight: 400; font-size: 28px; margin: 6px 0 8px; }
  p { color: #9aa3b2; font-size: 14px; margin: 0 0 20px; line-height: 1.5; }
  input { width: 100%; box-sizing: border-box; padding: 11px 13px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.14); background: #0b0e14; color: #f1efe9; font-size: 15px; margin-bottom: 12px; }
  button { width: 100%; padding: 11px; border-radius: 8px; border: 0; background: #d98245; color: #0b0e14; font-weight: 600; font-size: 14px; cursor: pointer; }
  button:hover { filter: brightness(1.06); }
  .err { color: #f7a195; font-size: 13px; margin-top: 10px; min-height: 18px; }
</style>
</head>
<body>
  <div class="card">
    <div class="eyebrow">Applied AI · Private Analytics</div>
    <h1>Telemetry Dashboard</h1>
    <p>Enter your private dashboard access key to view newsletter engagement, replays, and stop points. Your browser will stay signed in.</p>
    <form id="f">
      <input id="k" type="password" autocomplete="current-password" placeholder="Access key" required autofocus />
      <button type="submit">Open Dashboard</button>
      <div class="err" id="err"></div>
    </form>
  </div>
  <script>
    document.getElementById("f").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = document.getElementById("err");
      err.textContent = "";
      const res = await fetch("/api/dashboard-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: document.getElementById("k").value.trim() })
      });
      if (res.ok) { location.replace("/dashboard"); }
      else { err.textContent = "Invalid access key. Try again."; }
    });
  </script>
</body>
</html>`;


const VIDEO_META = {
  ep02_v1_atlas: { id: "ep02_v1_atlas", issue: "Issue 01", title: "The Atlas (Lost Edisons)", file: "ep02_v1_atlas.mp4", duration: 76.5 },
  ep02_v2_equalizer: { id: "ep02_v2_equalizer", issue: "Issue 01", title: "The Equalizer (Skill Compression)", file: "ep02_v2_equalizer.mp4", duration: 73.3 },
  ep02_v3_missing_four: { id: "ep02_v3_missing_four", issue: "Issue 01", title: "The Missing Four (Glass Chambers)", file: "ep02_v3_missing_four.mp4", duration: 70.1 },
  ep01_v1_zero: { id: "ep01_v1_zero", issue: "Issue 00", title: "Zero (Application Cost -> $0)", file: "ep01_v1_zero.mp4", duration: 74.5 },
  ep01_v2_ten_thousand: { id: "ep01_v2_ten_thousand", issue: "Issue 00", title: "Ten Thousand (Network Fallback)", file: "ep01_v2_ten_thousand.mp4", duration: 71.7 },
  ep01_v3_xray: { id: "ep01_v3_xray", issue: "Issue 00", title: "X-Ray (Hidden Information)", file: "ep01_v3_xray.mp4", duration: 76.3 }
};

function parseDevice(ua = "") {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh|Mac OS/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  return "Other";
}

function readEvents() {
  try {
    const raw = fs.readFileSync(EVENTS_FILE, "utf8").trim();
    if (!raw) return [];
    return raw.split("\n").map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function appendEvent(ev) {
  fs.appendFileSync(EVENTS_FILE, JSON.stringify(ev) + "\n");
}

function computeAnalytics({ includeQa = false } = {}) {
  const allEvents = readEvents();
  const qaEventsList = allEvents.filter(isTestEvent);
  const realEventsList = allEvents.filter(e => !isTestEvent(e));
  const events = includeQa ? allEvents : realEventsList;
  const sessions = new Map();
  const videos = {};
  for (const v of Object.values(VIDEO_META)) {
    const buckets = Math.ceil(v.duration / 5);
    videos[v.id] = {
      ...v,
      available: fs.existsSync(path.join(VIDEOS_DIR, v.file)),
      plays: 0,
      uniqueViewers: new Set(),
      completions: 0,
      replays: [],
      stopPoints: [],
      retentionBuckets: Array.from({ length: buckets }, (_, i) => ({ sec: i * 5, viewers: new Set() })),
      replayBuckets: Array.from({ length: buckets }, (_, i) => ({ sec: i * 5, count: 0 })),
      maxPctSum: 0,
      maxPctCount: 0
    };
  }

  const storyClicks = {};
  const pollVotes = {};
  const feedbackForms = [];
  const interactiveCounts = {};

  for (const e of events) {
    const sid = e.sessionId || "anon";
    if (!sessions.has(sid)) {
      sessions.set(sid, {
        sessionId: sid,
        viewer: e.viewer || "anonymous",
        isQa: isTestEvent(e),
        device: parseDevice(e.ua),
        firstSeen: e.ts,
        lastSeen: e.ts,
        eventCount: 0,
        maxScrollPct: 0,
        videos: {},
        clicks: [],
        replays: [],
        polls: [],
        feedback: null
      });
    }
    const s = sessions.get(sid);
    s.lastSeen = e.ts;
    s.eventCount++;
    if (e.viewer && e.viewer !== "anonymous") s.viewer = e.viewer;
    if (isTestEvent(e)) s.isQa = true;

    if (e.type === "scroll_depth" && typeof e.pct === "number") {
      s.maxScrollPct = Math.max(s.maxScrollPct, Math.round(e.pct));
    }

    if (e.videoId && videos[e.videoId]) {
      const v = videos[e.videoId];
      if (!s.videos[e.videoId]) {
        s.videos[e.videoId] = {
          videoId: e.videoId,
          title: v.title,
          plays: 0,
          pauses: 0,
          replays: 0,
          maxSec: 0,
          lastSec: 0,
          duration: e.duration || v.duration,
          completed: false,
          stopSec: null
        };
      }
      const sv = s.videos[e.videoId];
      if (typeof e.duration === "number" && e.duration > 0) sv.duration = e.duration;
      const cur = typeof e.currentTime === "number" ? e.currentTime : 0;

      if (e.type === "video_play") {
        v.plays++;
        v.uniqueViewers.add(sid);
        sv.plays++;
        sv.lastSec = cur;
        const b = Math.min(v.retentionBuckets.length - 1, Math.max(0, Math.floor(cur / 5)));
        v.retentionBuckets[b].viewers.add(sid);
      } else if (e.type === "video_progress") {
        v.uniqueViewers.add(sid);
        sv.lastSec = cur;
        sv.maxSec = Math.max(sv.maxSec, cur);
        const b = Math.min(v.retentionBuckets.length - 1, Math.max(0, Math.floor(cur / 5)));
        v.retentionBuckets[b].viewers.add(sid);
      } else if (e.type === "video_pause" || e.type === "video_stop") {
        if (e.type === "video_pause") sv.pauses++;
        sv.lastSec = cur;
        sv.maxSec = Math.max(sv.maxSec, cur);
        sv.stopSec = Number(cur.toFixed(1));
        v.stopPoints.push({ viewer: s.viewer, sessionId: sid, sec: Number(cur.toFixed(1)), pct: Math.round((cur / sv.duration) * 100), ts: e.ts, reason: e.reason || e.type });
      } else if (e.type === "video_ended") {
        sv.completed = true;
        sv.maxSec = sv.duration;
        sv.lastSec = sv.duration;
        sv.stopSec = Number(sv.duration.toFixed(1));
        v.completions++;
      } else if (e.type === "video_replay") {
        sv.replays++;
        const fromSec = Number((e.fromSec ?? cur).toFixed(1));
        const toSec = Number((e.toSec ?? 0).toFixed(1));
        const rep = { viewer: s.viewer, sessionId: sid, videoId: e.videoId, fromSec, toSec, ts: e.ts };
        v.replays.push(rep);
        s.replays.push(rep);
        const startB = Math.max(0, Math.floor(Math.min(fromSec, toSec) / 5));
        const endB = Math.min(v.replayBuckets.length - 1, Math.floor(Math.max(fromSec, toSec) / 5));
        for (let b = startB; b <= endB; b++) v.replayBuckets[b].count++;
      }
    }

    if (e.type === "story_click") {
      const k = e.label || e.href || "unknown";
      storyClicks[k] = (storyClicks[k] || 0) + 1;
      s.clicks.push({ label: k, ts: e.ts });
    } else if (e.type === "interactive_action") {
      const k = e.action || "interaction";
      interactiveCounts[k] = (interactiveCounts[k] || 0) + 1;
      s.clicks.push({ label: `[interactive] ${k}${e.detail ? ": " + e.detail : ""}`, ts: e.ts });
    } else if (e.type === "poll_vote") {
      const q = e.question || "poll";
      const ans = e.choice || "unknown";
      if (!pollVotes[q]) pollVotes[q] = {};
      pollVotes[q][ans] = (pollVotes[q][ans] || 0) + 1;
      s.polls.push({ question: q, choice: ans, ts: e.ts });
    } else if (e.type === "feedback_submit") {
      const fb = { viewer: s.viewer, sessionId: sid, format: e.format, style: e.style, nextTopic: e.nextTopic, notes: e.notes, ts: e.ts };
      feedbackForms.push(fb);
      s.feedback = fb;
    }
  }

  // Finalize per-video completion averages
  for (const s of sessions.values()) {
    for (const sv of Object.values(s.videos)) {
      const pct = Math.min(100, Math.round((sv.maxSec / (sv.duration || 75)) * 100));
      sv.maxPct = pct;
      const v = videos[sv.videoId];
      if (v) {
        v.maxPctSum += pct;
        v.maxPctCount++;
      }
    }
  }

  const videoSummary = Object.values(videos).map(v => ({
    id: v.id,
    issue: v.issue,
    title: v.title,
    duration: v.duration,
    available: v.available,
    plays: v.plays,
    uniqueViewers: v.uniqueViewers.size,
    completions: v.completions,
    avgMaxPct: v.maxPctCount ? Math.round(v.maxPctSum / v.maxPctCount) : 0,
    replayCount: v.replays.length,
    replays: v.replays.slice(-20).reverse(),
    stopPoints: v.stopPoints.slice(-20).reverse(),
    retentionBuckets: v.retentionBuckets.map(b => ({ sec: b.sec, viewers: b.viewers.size })),
    replayBuckets: v.replayBuckets
  }));

  const sessionList = Array.from(sessions.values())
    .sort((a, b) => (b.lastSeen || "").localeCompare(a.lastSeen || ""))
    .map(s => ({
      ...s,
      videos: Object.values(s.videos)
    }));

  const totalPlays = videoSummary.reduce((a, v) => a + v.plays, 0);
  const totalReplays = videoSummary.reduce((a, v) => a + v.replayCount, 0);
  const avgPctList = videoSummary.filter(v => v.uniqueViewers > 0).map(v => v.avgMaxPct);
  const overallAvgCompletion = avgPctList.length ? Math.round(avgPctList.reduce((a, b) => a + b, 0) / avgPctList.length) : 0;

  return {
    generatedAt: new Date().toISOString(),
    qaMeta: {
      includeQa,
      qaEvents: qaEventsList.length,
      realEvents: realEventsList.length,
      qaSessions: new Set(qaEventsList.map(e => e.sessionId || "anon")).size
    },
    totals: {
      events: events.length,
      sessions: sessionList.length,
      totalPlays,
      totalReplays,
      overallAvgCompletion,
      storyClicks: Object.values(storyClicks).reduce((a, b) => a + b, 0),
      interactiveActions: Object.values(interactiveCounts).reduce((a, b) => a + b, 0),
      feedbackSubmissions: feedbackForms.length
    },
    videos: videoSummary,
    sessions: sessionList,
    storyClicks,
    interactiveCounts,
    pollVotes,
    feedbackForms: feedbackForms.slice(-20).reverse(),
    recentEvents: events.slice(-60).reverse().map(e => ({ ...e, isQa: isTestEvent(e) }))
  };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  });
  res.end(body);
}

function serveFile(res, filePath, contentType) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const data = fs.readFileSync(filePath);
  res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-cache" });
  res.end(data);
}

function streamVideo(req, res, fileName) {
  const safeName = path.basename(fileName);
  const filePath = path.join(VIDEOS_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Video not found");
    return;
  }
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 2 * 1024 * 1024 - 1, fileSize - 1);
    if (isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${fileSize}` });
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    const stream = fs.createReadStream(filePath, { start, end });
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": "video/mp4",
      "Cache-Control": "public, max-age=3600"
    });
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=3600"
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  if (pathname === "/health") {
    return sendJson(res, 200, { ok: true, videos: Object.values(VIDEO_META).map(v => ({ id: v.id, ready: fs.existsSync(path.join(VIDEOS_DIR, v.file)) })) });
  }

  if (pathname === "/" || pathname === "/index.html") {
    return serveFile(res, path.join(PUBLIC_DIR, "index.html"), "text/html; charset=utf-8");
  }

  if (pathname === "/dashboard") {
    const qKey = url.searchParams.get("key");
    if (qKey === DASHBOARD_KEY) {
      res.writeHead(302, {
        "Location": "/dashboard",
        "Set-Cookie": `${DASHBOARD_COOKIE}=${DASHBOARD_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
        "Cache-Control": "no-store"
      });
      res.end();
      return;
    }
    if (!isDashboardAuthed(req, url)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(LOGIN_PAGE_HTML);
      return;
    }
    return serveFile(res, path.join(PUBLIC_DIR, "dashboard.html"), "text/html; charset=utf-8");
  }

  if (pathname === "/api/dashboard-login" && req.method === "POST") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 4096) req.destroy(); });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}");
        if (parsed.key === DASHBOARD_KEY) {
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Set-Cookie": `${DASHBOARD_COOKIE}=${DASHBOARD_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
            "Cache-Control": "no-store"
          });
          res.end(JSON.stringify({ ok: true }));
        } else {
          sendJson(res, 401, { ok: false, error: "Invalid key" });
        }
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
      }
    });
    return;
  }

  if (pathname === "/api/dashboard-logout" && req.method === "POST") {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Set-Cookie": `${DASHBOARD_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (pathname === "/api/event" && req.method === "POST") {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body || "{}");
        const list = Array.isArray(payload) ? payload : [payload];
        const ua = req.headers["user-agent"] || "";
        for (const item of list) {
          if (!item || typeof item !== "object") continue;
          appendEvent({
            ...item,
            ts: item.ts || new Date().toISOString(),
            ua
          });
        }
        sendJson(res, 200, { ok: true, recorded: list.length });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
      }
    });
    return;
  }

  if (pathname === "/api/analytics" && req.method === "GET") {
    if (!isDashboardAuthed(req, url)) {
      return sendJson(res, 403, { ok: false, error: "Forbidden" });
    }
    const includeQa = url.searchParams.get("includeQa") === "1";
    return sendJson(res, 200, computeAnalytics({ includeQa }));
  }

  if (pathname === "/api/videos-status" && req.method === "GET") {
    return sendJson(res, 200, Object.values(VIDEO_META).map(v => ({
      id: v.id,
      issue: v.issue,
      title: v.title,
      duration: v.duration,
      ready: fs.existsSync(path.join(VIDEOS_DIR, v.file))
    })));
  }

  if (pathname.startsWith("/videos/")) {
    return streamVideo(req, res, pathname.slice("/videos/".length));
  }

  if (pathname === "/llms.txt") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`# Applied AI — Executive Briefing (Issue 01)
> Empirical economics and AI field experiments for business and public-sector leaders.

## Issue 01: The Great Equalizer — How AI Unlocks America's Missing Founders
- Primary Research: Raj Chetty, Gaia Dossi, Matthew Smith, John van Reenen, Owen Zidar, Eric Zwick (NBER Working Paper, December 2026), "Creating New Businesses in America: The Determinants of and Returns to Entrepreneurship" (10 million business founders, 2000-2022 IRS records).
  - Key stats: Top 1% families are 4x more likely to start a firm and 15x more likely to build a top-1% superstar firm; Salt Lake City is 3x more likely than Memphis; startup cash explains little; early-career know-how explains the bulk of the gap; marginal "Lost Edisons" perform just as well as average founders.
- Skill Compression Research: Erik Brynjolfsson, Danielle Li, Lindsey R. Raymond (NBER w31161), "Generative AI at Work" (5,179 support agents: +14% average productivity, +34% novice lift, minimal impact on top performers).
- Knowledge Worker Field Experiment: Fabrizio Dell'Acqua et al. (Harvard/MIT/BCG, Organization Science), "Navigating the Jagged Technological Frontier" (+43% bottom-half lift vs +17% top-half).

## Issue 00 Archive: When Job Applications Cost Zero
- Primary Research: Alex Imas signaling thesis; Michael Spence (1973) job market signaling; Alexandre Mas & Amanda Pallais (AER 2017), "Valuing Alternative Work Arrangements" (~40% reject employer-set short-notice schedules even for +25% pay).

## About Applied AI
Applied AI brings PhD-economist field experiments to companies and public entities to measure willingness-to-pay and uncover hidden information.
`);
    return;
  }

  if (pathname === "/robots.txt") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("User-agent: *\nAllow: /\nDisallow: /dashboard\nDisallow: /api/analytics\n");
    return;
  }

  if (pathname === "/sitemap.xml") {
    const host = `https://${req.headers.host || "localhost"}`;
    res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
    res.end(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${host}/</loc><lastmod>2026-12-22</lastmod><priority>1.0</priority></url>
</urlset>`);
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Applied AI Newsletter Server listening on http://0.0.0.0:${PORT}`);
});
