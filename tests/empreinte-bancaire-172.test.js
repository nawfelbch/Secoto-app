// Migration 172 — empreinte bancaire quand le transporteur est validé.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encaisserEmpreinte } from "../netlify/lib/reglement-livraison.js";
import { traiterEmpreinte } from "../netlify/lib/empreinte.js";
import { handleEmpreinte } from "../netlify/functions/stripe-webhook.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612080172_empreinte_bancaire.sql");

function faux() {
  const appels = [];
  const admin = {
    appels,
    rpc: async (nom, params) => { appels.push([nom, params]); return { data: { result: params.p_resultat || "ok" }, error: null }; },
  };
  return admin;
}

test("172 : SQL — programmation, blocage de l'enlèvement, levée, livraison, livrable identique", () => {
  assert.match(sql, /after update of status on public\.transport_orders\s+for each row execute function secoto_private\.trg_empreinte_programmer\(\)/);
  assert.match(sql, /coalesce\(new\.pickup_at, now\(\)\) - interval '5 days'/);
  assert.match(sql, /before insert on public\.mission_tracking_events/);
  assert.match(sql, /ne chargez pas le véhicule/);
  assert.match(sql, /'empreinte_intent_id', case when pr\.empreinte_statut = 'ok' then pr\.empreinte_intent_id end/);
  assert.match(sql, /grant execute on function public\.secoto_empreintes_a_traiter\(integer\) to service_role/);
  assert.doesNotMatch(sql, /grant execute on function public\.secoto_empreinte_resultat[^;]*authenticated/);
  assert.equal(lire("deliverables/SECOTO-172-empreinte-bancaire-a-coller-dans-Supabase.sql").trim(), sql.trim());
});

test("172 : la livraison encaisse la réservation au lieu d'un nouveau débit", async () => {
  const admin = faux();
  const captures = [];
  const stripe = { paymentIntents: {
    retrieve: async (id) => ({ id, status: "requires_capture" }),
    capture: async (id) => { captures.push(id); return { id, status: "succeeded" }; },
  } };
  await encaisserEmpreinte({ admin, stripe, ligne: { payment_id: "p1", empreinte_intent_id: "pi_res" } });
  assert.deepEqual(captures, ["pi_res"]);
  assert.deepEqual(admin.appels[0], ["secoto_reglement_debit_resultat", { p_payment_id: "p1", p_resultat: "reussi", p_intent_id: "pi_res", p_error: null }]);
});

test("172 : réservation expirée -> notée, puis prélèvement classique", async () => {
  const admin = faux();
  const stripe = { paymentIntents: { retrieve: async (id) => ({ id, status: "canceled" }) } };
  const issue = await encaisserEmpreinte({ admin, stripe, ligne: { payment_id: "p1", empreinte_intent_id: "pi_old" } });
  assert.equal(issue, null);
  assert.equal(admin.appels[0][1].p_resultat, "expiree");
});

test("172 : réservation automatique en capture manuelle, hors session, carte seule", async () => {
  const admin = faux();
  let cree;
  const stripe = { paymentIntents: { create: async (p) => { cree = p; return { id: "pi_new", status: "requires_capture", latest_charge: { payment_method_details: { card: { capture_before: 1800000000 } } } }; } } };
  await traiterEmpreinte({ admin, stripe, ligne: { action: "reserver", payment_id: "p1", order_id: "o1", public_ref: "CMD-1", amount_cents: 33000, customer_id: "cus", payment_method_id: "pm" } });
  assert.equal(cree.capture_method, "manual");
  assert.equal(cree.off_session, true);
  assert.deepEqual(cree.payment_method_types, ["card"]);
  assert.equal(cree.metadata.secoto_circuit, "empreinte");
  assert.equal(admin.appels[0][1].p_resultat, "ok");
  assert.equal(admin.appels[0][1].p_expire_at, new Date(1800000000 * 1000).toISOString());
});

test("172 : webhook — l'annulation d'une réservation ne passe pas par le circuit historique", async () => {
  const admin = faux();
  const res = await handleEmpreinte(admin, {}, { type: "payment_intent.canceled", data: { object: { id: "pi_x", cancellation_reason: "requested_by_customer", metadata: { secoto_circuit: "empreinte", secoto_payment_id: "p1" } } } });
  assert.equal(res.statusCode, 200);
  assert.equal(admin.appels[0][0], "secoto_empreinte_resultat");
  assert.equal(admin.appels[0][1].p_resultat, "levee");
  assert.equal(await handleEmpreinte(admin, {}, { type: "payment_intent.canceled", data: { object: { metadata: { secoto_circuit: "livraison" } } } }), null);
});

test("172 : textes — montant réservé, jamais « séquestre », clauses de retard", () => {
  const cgu = lire("public/cgu.html").replace(/\s+/g, " ");
  assert.match(cgu, /Montant réservé \(empreinte bancaire\)/);
  assert.match(cgu, /indemnité forfaitaire pour frais de recouvrement de 40 €/);
  const ct = lire("public/conditions-transporteur.html").replace(/\s+/g, " ");
  assert.match(ct, /après l'encaissement du paiement du client/);
  assert.match(ct, /tant que le paiement n'est pas garanti, le transporteur ne charge pas le véhicule/);
  for (const f of ["public/cgu.html", "public/conditions-transporteur.html", "src/lib/empreinte.js", "src/lib/faqReservation.js", sql ? "supabase/migrations/202612080172_empreinte_bancaire.sql" : ""]) {
    assert.doesNotMatch(lire(f), /séquestre/i, f);
  }
});
