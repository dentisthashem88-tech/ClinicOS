// Sends pending ClinicOS notifications as Web Push messages (phones and computers).
// Called every minute by pg_cron (clinicos_notify_tick). Safe to call by anyone: it only delivers what is already queued.
// The VAPID key pair is created here on first run and stored in clinicos_push_keys (readable only by the service role).
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

async function keys(): Promise<{ public_key: string; private_key: string }> {
  const { data } = await sb.from("clinicos_push_keys").select("public_key, private_key").eq("id", 1).maybeSingle();
  if (data) return data;
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const row = { id: 1, public_key: b64u(new Uint8Array([4, ...fromB64u(jwk.x!), ...fromB64u(jwk.y!)])), private_key: jwk.d! };
  const { error } = await sb.from("clinicos_push_keys").insert(row);
  if (error) {                      // another run created it first
    const again = await sb.from("clinicos_push_keys").select("public_key, private_key").eq("id", 1).single();
    return again.data!;
  }
  return row;
}

Deno.serve(async (req) => {
  try {
    const k = await keys();
    if (new URL(req.url).searchParams.has("init")) return json({ ok: true, public_key: k.public_key });
    webpush.setVapidDetails("mailto:dentist.hashem88@gmail.com", k.public_key, k.private_key);

    // optional self-test: encrypt and post to a dummy endpoint, to prove the crypto path works
    if (new URL(req.url).searchParams.has("selftest")) {
      const p = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const raw = new Uint8Array(await crypto.subtle.exportKey("raw", p.publicKey));
      try {
        await webpush.sendNotification({ endpoint: "https://example.com/push-selftest", keys: { p256dh: b64u(raw), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } }, "test", { TTL: 60 });
        return json({ selftest: "sent" });
      } catch (e) { return json({ selftest: e.statusCode ? "encrypted-and-posted" : "failed", status: e.statusCode ?? null, error: e.statusCode ? null : String(e) }); }
    }

    const { data: notes, error } = await sb.rpc("clinicos_claim_push", { p_limit: 300 });
    if (error) return json({ error: error.message }, 500);
    if (!notes?.length) return json({ sent: 0 });
    const users = [...new Set(notes.map((n: { user_id: string }) => n.user_id))];
    const { data: subs } = await sb.from("clinicos_push_subscriptions").select("*").in("user_id", users);
    let sent = 0, gone = 0, failed = 0;
    const ok = new Set<string>();
    for (const n of notes) {
      for (const s of (subs ?? []).filter((x) => x.user_id === n.user_id)) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: n.title, body: n.body, link: n.link, id: n.id }), { TTL: 6 * 3600, urgency: "high" });
          sent++; ok.add(s.endpoint);
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) { await sb.from("clinicos_push_subscriptions").delete().eq("endpoint", s.endpoint); gone++; }
          else failed++;
        }
      }
    }
    if (ok.size) await sb.from("clinicos_push_subscriptions").update({ last_ok_at: new Date().toISOString() }).in("endpoint", [...ok]);
    return json({ notes: notes.length, sent, gone, failed });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
