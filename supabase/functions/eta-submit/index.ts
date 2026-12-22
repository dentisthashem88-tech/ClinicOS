// Sends a prepared, signed e-invoice to the Egyptian Tax Authority (ETA) and checks its status.
// The document itself is built in the database (clinicos_eta_prepare) and signed on the clinic computer
// with the eSeal token. The clinic's ETA API credentials are read from Vault here and never reach the browser.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const svc = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ALLOWED = ["https://dentisthashem88-tech.github.io", "http://localhost:8765"];
const ENV = {
  preprod: { id: "https://id.preprod.eta.gov.eg", api: "https://api.preprod.invoicing.eta.gov.eg", portal: "https://preprod.invoicing.eta.gov.eg" },
  prod: { id: "https://id.eta.gov.eg", api: "https://api.invoicing.eta.gov.eg", portal: "https://invoicing.eta.gov.eg" },
} as const;
const tokens = new Map<string, { t: string; exp: number }>();

function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED.includes(o) ? o : ALLOWED[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

async function token(clinic: string, env: keyof typeof ENV) {
  const k = clinic + env; const c = tokens.get(k);
  if (c && c.exp > Date.now() + 60_000) return c.t;
  const { data: cred, error } = await svc.rpc("clinicos_eta_credentials", { p_clinic: clinic });
  if (error || !cred?.client_id) throw new Error("eta credentials missing");
  const r = await fetch(ENV[env].id + "/connect/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: cred.client_id, client_secret: cred.client_secret, scope: "InvoicingAPI" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("eta login failed: " + (j.error_description || j.error || r.status));
  tokens.set(k, { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token as string;
}

const MAP: Record<string, string> = { Valid: "valid", Invalid: "invalid", Submitted: "submitted", Cancelled: "cancelled", Rejected: "rejected" };

Deno.serve(async (req) => {
  const h = cors(req);
  const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...h, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  try {
    const auth = req.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ")) return out({ error: "authentication required" }, 401);
    const user = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { action, id, signature } = await req.json();
    // the row is visible only to someone allowed to see it (RLS); sending also needs claims.manage
    const { data: row } = await user.from("clinicos_einvoices").select("*").eq("id", id).maybeSingle();
    if (!row) return out({ error: "einvoice not found" }, 404);
    const { data: allowed } = await user.rpc("clinicos_has_perm", { p_clinic: row.clinic_id, p_perm: "claims.manage" });
    const env = (row.env === "prod" ? "prod" : "preprod") as keyof typeof ENV;

    if (action === "submit") {
      if (!allowed) return out({ error: "not permitted" }, 403);
      if (typeof signature !== "string" || signature.length < 100) return out({ error: "signature missing" }, 400);
      // moves the row to "submitting" under a lock: a second click or tab is refused here
      const { data: begin, error: bErr } = await user.rpc("clinicos_eta_begin_submit", { p_id: id });
      if (bErr) return out({ error: bErr.message }, 409);
      let t: string;
      try { t = await token(row.clinic_id, env); }
      catch (e) {
        await svc.rpc("clinicos_eta_record", { p_id: id, p_status: "rejected", p_submission: null, p_uuid: null, p_long: null, p_errors: { message: String((e as Error).message) } });
        return out({ status: "rejected", errors: { message: String((e as Error).message) } });
      }
      const doc = { ...begin.document, signatures: [{ signatureType: "I", value: signature }] };
      let r: Response, j: any;
      try {
        r = await fetch(ENV[env].api + "/api/v1.0/documentsubmissions", {
          method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ documents: [doc] }),
        });
        j = await r.json().catch(() => null);
      } catch (_e) {
        // the request may or may not have reached ETA: stay "submitting" so nobody sends a second copy blindly
        return out({ status: "unknown" });
      }
      const acc = j?.acceptedDocuments?.[0];
      if (r.ok && acc?.uuid) {
        await svc.rpc("clinicos_eta_record", { p_id: id, p_status: "submitted", p_submission: j.submissionId || null, p_uuid: acc.uuid, p_long: acc.longId || null, p_errors: null });
        return out({ status: "submitted", uuid: acc.uuid, longId: acc.longId, link: acc.longId ? `${ENV[env].portal}/print/documents/${acc.uuid}/share/${acc.longId}` : null });
      }
      if (r.status >= 500 || j === null) return out({ status: "unknown" });   // unclear answer: keep "submitting"
      const errors = j.rejectedDocuments?.[0]?.error || j.error || { status: r.status, body: j };
      await svc.rpc("clinicos_eta_record", { p_id: id, p_status: "rejected", p_submission: j.submissionId || null, p_uuid: null, p_long: null, p_errors: errors });
      return out({ status: "rejected", errors });
    }

    if (action === "status") {
      if (!row.eta_uuid) return out({ status: row.status, errors: row.errors });
      const t = await token(row.clinic_id, env);
      const r = await fetch(`${ENV[env].api}/api/v1.0/documents/${row.eta_uuid}/details`, { headers: { Authorization: "Bearer " + t } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return out({ status: row.status, error: "eta status unavailable", code: r.status }, 502);
      const st = MAP[j.status] || row.status;
      const errors = st === "invalid" ? (j.validationResults || null) : null;
      await svc.rpc("clinicos_eta_record", { p_id: id, p_status: st, p_submission: null, p_uuid: null, p_long: j.longId || null, p_errors: errors });
      const longId = j.longId || row.eta_long_id;
      return out({ status: st, errors, link: longId ? `${ENV[env].portal}/print/documents/${row.eta_uuid}/share/${longId}` : null });
    }
    return out({ error: "unknown action" }, 400);
  } catch (e) {
    return out({ error: String((e as Error).message || e) }, 500);
  }
});
