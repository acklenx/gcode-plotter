// Pen plotter logs and tests: a Cloudflare Worker in front of a D1 database (binding name DB; tables in schema.sql).
// Deployed from GitHub by Cloudflare Workers Builds on every push to main (wrangler.jsonc). Secrets set in the dashboard are kept.
//   POST /report        {"plotter","source":"plotter|app","kind":"log|selftest|result","fw","task","lines":[...]}
//                       from the plotter (on the home Wi-Fi) or the app (passing the plotter's log on over Bluetooth)
//   GET  /tasks?plotter=<id>   tests queued for that plotter (or for any): handed out once, marked taken
//   GET  /reports?plotter=&since=&limit=     reports, newest first        } only with "Authorization: Bearer <READ_KEY>",
//   POST /tasks {"plotter","test","args"}       queue a test for a plotter } READ_KEY being a secret set on this Worker
//   POST /tasks/cancel {"id"} or {"all":true}   cancel queued tests        }  (GET /tasklist lists the last 100 tasks)
// The key reaches this database only, and only these two things: no Cloudflare token is needed to read the logs.
// Limits keep a stuck or hostile sender from filling it: 64 KB a report, 30 reports a minute from one plotter.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type" };      // no Authorization: a page elsewhere cannot use the key
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...CORS } });
const ID = /^[A-Za-z0-9_-]{1,40}$/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method === "POST" && url.pathname === "/report") {
      const text = await req.text();
      if (text.length > 65536) return json({ error: "too large" }, 413);
      let r;
      try { r = JSON.parse(text); } catch { return json({ error: "not JSON" }, 400); }
      if (!ID.test(r.plotter || "")) return json({ error: "plotter id" }, 400);
      if (!["plotter", "app"].includes(r.source) || !["log", "selftest", "result"].includes(r.kind)) return json({ error: "source or kind" }, 400);
      if (!Array.isArray(r.lines) || r.lines.length > 1000) return json({ error: "lines" }, 400);
      const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE plotter = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minute')").bind(r.plotter).first();
      if (recent.n >= 30) return json({ error: "slow down" }, 429);
      const task = Number.isInteger(r.task) ? r.task : null;
      await env.DB.prepare("INSERT INTO reports (plotter, source, kind, fw, task, body) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(r.plotter, r.source, r.kind, String(r.fw || "").slice(0, 40), task, r.lines.map(l => String(l).slice(0, 400)).join("\n")).run();
      if (task !== null && r.kind === "result")
        await env.DB.prepare("UPDATE tasks SET state = 'done', done_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND (plotter = ? OR plotter = '*')").bind(task, r.plotter).run();
      return json({ ok: true });
    }
    if (req.method === "GET" && url.pathname === "/tasks") {
      const p = url.searchParams.get("plotter") || "";
      if (!ID.test(p)) return json({ error: "plotter id" }, 400);
      const { results } = await env.DB.prepare("SELECT id, test, args FROM tasks WHERE state = 'queued' AND (plotter = ? OR plotter = '*') ORDER BY id LIMIT 5").bind(p).all();
      for (const t of results) await env.DB.prepare("UPDATE tasks SET state = 'taken', taken_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(t.id).run();
      return json({ tasks: results });
    }
    // reading reports and queuing tests: the key holder only
    if (url.pathname === "/reports" || (url.pathname === "/tasks" && req.method === "POST") || url.pathname === "/tasklist" || (url.pathname === "/tasks/cancel" && req.method === "POST")) {
      const auth = req.headers.get("Authorization") || "";
      if (!env.READ_KEY || env.READ_KEY.length < 24 || auth !== "Bearer " + env.READ_KEY) return json({ error: "key" }, 403);
      if (url.pathname === "/reports") {
        const p = url.searchParams.get("plotter"), since = +(url.searchParams.get("since") || 0), limit = Math.min(+(url.searchParams.get("limit") || 50), 500);
        const q = p ? env.DB.prepare("SELECT * FROM reports WHERE plotter = ? AND id > ? ORDER BY id DESC LIMIT ?").bind(p, since, limit)
                    : env.DB.prepare("SELECT * FROM reports WHERE id > ? ORDER BY id DESC LIMIT ?").bind(since, limit);
        return json({ reports: (await q.all()).results });
      }
      if (url.pathname === "/tasklist") return json({ tasks: (await env.DB.prepare("SELECT * FROM tasks ORDER BY id DESC LIMIT 100").all()).results });
      let t;
      try { t = await req.json(); } catch { return json({ error: "not JSON" }, 400); }
      // a queued task nobody should run any more: {"id": 3}, or {"all": true} for every queued one
      if (url.pathname === "/tasks/cancel") {
        if (!t.all && !Number.isInteger(t.id)) return json({ error: "id or all" }, 400);
        const r = t.all ? await env.DB.prepare("UPDATE tasks SET state = 'cancelled' WHERE state = 'queued'").run()
                        : await env.DB.prepare("UPDATE tasks SET state = 'cancelled' WHERE state = 'queued' AND id = ?").bind(t.id).run();
        return json({ ok: true, cancelled: r.meta ? r.meta.changes : null });
      }
      if (!(t.plotter === "*" || ID.test(t.plotter || "")) || !/^[a-z][a-z0-9-]{0,30}$/.test(t.test || "")) return json({ error: "plotter or test" }, 400);
      const r = await env.DB.prepare("INSERT INTO tasks (plotter, test, args) VALUES (?, ?, ?)").bind(t.plotter, t.test, String(t.args || "").slice(0, 200)).run();
      return json({ ok: true, id: r.meta ? r.meta.last_row_id : null });
    }
    if (url.pathname === "/") return new Response("pen plotter logs\n", { headers: CORS });
    return json({ error: "not found" }, 404);
  },
};

