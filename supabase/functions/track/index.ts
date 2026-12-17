// 匿名瀏覽統計：Supabase Edge Function（Deno）
// 估價師考試學習平台每換一頁送來 { path, ref }，這裡寫進 exam.pageviews 一筆。
// 不存 IP、不用 cookie。訪客代碼＝HMAC(金鑰, 日期｜IP｜瀏覽器) 取前 16 碼：同一人當天算一位，隔天換新代碼，無法還原成 IP。
// 資料表與檢視的定義在 supabase/migrations/20261217_exam_pageviews.sql。
//
// 部署：supabase functions deploy track --no-verify-jwt（公開網站沒有登入，改以來源網域把關）
// 之後把函式網址填進 public/config.js 的 trackEndpoint。
import postgres from "npm:postgres@3.4.5";

const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://zonetai.github.io,http://localhost:3000")
  .split(",").map((s) => s.trim()).filter(Boolean);
const HOURLY_LIMIT = Number(Deno.env.get("TRACK_HOURLY_LIMIT_PER_IP") ?? "300");
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python|scrapy|httpclient/i;

// exam schema 沒有開放給 API，所以直接連資料庫。連線留在執行個體裡重複使用。
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, idle_timeout: 20, prepare: false });

const enc = new TextEncoder();
const keyPromise = crypto.subtle.importKey(
  "raw", enc.encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_DB_URL") ?? ""),
  { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
);
async function visitorCode(day: string, ip: string, ua: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await keyPromise, enc.encode(`${day}|${ip}|${ua}`));
  return [...new Uint8Array(sig)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 盡力而為的每 IP 限流（同一執行個體內有效），避免有人灌假資料
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (arr.length >= HOURLY_LIMIT) { hits.set(ip, arr); return true; }
  arr.push(now); hits.set(ip, arr);
  return false;
}

function cors(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const headers = cors(origin);
  const done = (status = 204) => new Response(null, { status, headers });
  if (req.method === "OPTIONS") return done();
  if (req.method !== "POST") return done(405);
  if (!origin || !ALLOWED.includes(origin)) return done(403);

  const ua = req.headers.get("user-agent") ?? "";
  if (!ua || BOT.test(ua)) return done(); // 爬蟲不算
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) return done();

  let body: { path?: unknown; ref?: unknown };
  try {
    const text = await req.text();
    if (text.length > 600) return done(413);
    body = JSON.parse(text);
  } catch { return done(400); }

  const path = typeof body.path === "string" && /^\/[A-Za-z0-9_\-\/]{0,60}$/.test(body.path) ? body.path : null;
  if (!path) return done(400);
  const ref = typeof body.ref === "string" && /^[A-Za-z0-9.\-]{1,100}$/.test(body.ref) ? body.ref.toLowerCase() : null;
  const day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10); // 臺北時間
  const device = /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop";

  try {
    const visitor = await visitorCode(day, ip, ua);
    await sql`insert into exam.pageviews (day, path, visitor, ref_host, device) values (${day}, ${path}, ${visitor}, ${ref}, ${device})`;
  } catch (e) {
    console.error("寫入失敗：", e instanceof Error ? e.message : e);
    return done(500);
  }
  return done();
});
