export interface Env {
  DB: D1Database;
  API_KEY: string;
}

// how long an id stays muted after the owner views it
const QUIET_MS = 45_000;
// Google's proxy usually hits us a moment before the extension says "that was me"
const LOOKBACK_MS = 10_000;

const GIF = Uint8Array.from(
  atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (c) => c.charCodeAt(0),
);

const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS },
  });
}

function pixel(): Response {
  return new Response(GIF, {
    headers: {
      "content-type": "image/gif",
      "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
      expires: "0",
    },
  });
}

function authed(req: Request, env: Env): boolean {
  const key = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return !!env.API_KEY && key === env.API_KEY;
}

async function logOpen(env: Env, id: string, req: Request) {
  const now = Date.now();
  const email = await env.DB.prepare("SELECT id FROM emails WHERE id = ?").bind(id).first();
  if (!email) return;
  const quiet = await env.DB.prepare("SELECT until FROM quiet WHERE email_id = ?")
    .bind(id)
    .first<{ until: number }>();
  if (quiet && quiet.until > now) return;
  const ua = (req.headers.get("user-agent") || "").slice(0, 200);
  await env.DB.prepare("INSERT INTO opens (email_id, at, ua) VALUES (?, ?, ?)").bind(id, now, ua).run();
}

async function register(env: Env, body: any) {
  const id = String(body?.id || "");
  if (!ID_RE.test(id)) return json({ error: "bad id" }, 400);
  const subject = body.subject == null ? null : String(body.subject).slice(0, 300);
  const recipients = body.recipients == null ? null : String(body.recipients).slice(0, 1000);
  const sentAt = typeof body.sentAt === "number" ? body.sentAt : null;
  await env.DB.prepare(
    `INSERT INTO emails (id, subject, recipients, created_at, sent_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(id) DO UPDATE SET
       subject = COALESCE(?2, subject),
       recipients = COALESCE(?3, recipients),
       sent_at = COALESCE(?5, sent_at)`,
  )
    .bind(id, subject, recipients, Date.now(), sentAt)
    .run();
  return json({ ok: true });
}

// owner is looking at these ids: mute them for a bit and drop the open their view just caused
async function seen(env: Env, body: any) {
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string" && ID_RE.test(x)) : [];
  if (!ids.length) return json({ ok: true });
  const now = Date.now();
  // a view that's already muted didn't log anything, so only trim on the first one
  const stmts = ids.slice(0, 50).flatMap((id) => [
    env.DB.prepare(
      `DELETE FROM opens WHERE id = (SELECT id FROM opens WHERE email_id = ?1 AND at > ?2 ORDER BY at DESC LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM quiet WHERE email_id = ?1 AND until > ?3)`,
    ).bind(id, now - LOOKBACK_MS, now),
    env.DB.prepare(
      "INSERT INTO quiet (email_id, until) VALUES (?1, ?2) ON CONFLICT(email_id) DO UPDATE SET until = ?2",
    ).bind(id, now + QUIET_MS),
  ]);
  await env.DB.batch(stmts);
  return json({ ok: true });
}

async function list(env: Env, url: URL) {
  const ids = (url.searchParams.get("ids") || "").split(",").filter((x) => ID_RE.test(x)).slice(0, 100);
  const where = ids.length ? `WHERE e.id IN (${ids.map(() => "?").join(",")})` : "";
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.subject, e.recipients, e.created_at AS createdAt, e.sent_at AS sentAt,
            COUNT(o.id) AS opens, MIN(o.at) AS firstOpen, MAX(o.at) AS lastOpen
     FROM emails e
     LEFT JOIN opens o ON o.email_id = e.id AND (e.sent_at IS NULL OR o.at >= e.sent_at)
     ${where}
     GROUP BY e.id
     ORDER BY COALESCE(e.sent_at, e.created_at) DESC
     LIMIT 100`,
  )
    .bind(...ids)
    .all();
  return json({ emails: results });
}

async function activity(env: Env, url: URL) {
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
  const { results } = await env.DB.prepare(
    `SELECT o.at, e.id, e.subject, e.recipients
     FROM opens o JOIN emails e ON e.id = o.email_id
     WHERE e.sent_at IS NULL OR o.at >= e.sent_at
     ORDER BY o.at DESC
     LIMIT ?`,
  )
    .bind(limit)
    .all();
  return json({ activity: results });
}

async function detail(env: Env, id: string) {
  const { results } = await env.DB.prepare("SELECT at, ua FROM opens WHERE email_id = ? ORDER BY at DESC LIMIT 200")
    .bind(id)
    .all();
  return json({ opens: results });
}

async function remove(env: Env, id: string) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM opens WHERE email_id = ?").bind(id),
    env.DB.prepare("DELETE FROM quiet WHERE email_id = ?").bind(id),
    env.DB.prepare("DELETE FROM emails WHERE id = ?").bind(id),
  ]);
  return json({ ok: true });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    const px = path.match(/^\/o\/([A-Za-z0-9_-]+)\.gif$/);
    if (px && req.method === "GET") {
      if (ID_RE.test(px[1])) ctx.waitUntil(logOpen(env, px[1], req).catch(() => {}));
      return pixel();
    }

    if (!path.startsWith("/api/")) return new Response("not found", { status: 404 });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (!authed(req, env)) return json({ error: "unauthorized" }, 401);

    if (path === "/api/emails" && req.method === "GET") return list(env, url);
    if (path === "/api/emails" && req.method === "POST") return register(env, await req.json().catch(() => null));
    if (path === "/api/activity" && req.method === "GET") return activity(env, url);
    if (path === "/api/seen" && req.method === "POST") return seen(env, await req.json().catch(() => null));

    const one = path.match(/^\/api\/emails\/([A-Za-z0-9_-]+)$/);
    if (one && ID_RE.test(one[1])) {
      if (req.method === "GET") return detail(env, one[1]);
      if (req.method === "DELETE") return remove(env, one[1]);
    }
    return json({ error: "not found" }, 404);
  },
};
