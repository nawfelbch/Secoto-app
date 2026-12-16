// Migration 188 — garantie de paiement manuelle : plus aucune tentative
// automatique sur la carte d'un client sans montant réservé.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.SUPABASE_URL ||= "https://example.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test";

const { debiterLivraison } = await import("../netlify/lib/reglement-livraison.js");

const sql = readFileSync(new URL("../supabase/migrations/202612160188_garantie_manuelle_sans_prelevement_auto.sql", import.meta.url), "utf8");
const livrable = readFileSync(new URL("../deliverables/SECOTO-188-garantie-manuelle-sans-prelevement-auto-a-coller-dans-Supabase.sql", import.meta.url), "utf8");

function stripeEspion() {
  const calls = [];
  return {
    calls,
    paymentIntents: {
      create: async (...args) => { calls.push(["create", args]); return { id: "pi_x", status: "succeeded" }; },
      retrieve: async () => ({ status: "canceled" }),
      cancel: async () => ({}),
    },
    checkout: { sessions: { retrieve: async () => ({ status: "expired" }), expire: async () => ({}) } },
  };
}
const admin = { rpc: async () => ({ data: null, error: null }), from: () => ({ update: () => ({ eq: async () => ({}) }) }) };

test("188 : sans autorisation de l'admin, aucun débit hors session à la livraison", async () => {
  const stripe = stripeEspion();
  const r = await debiterLivraison({ admin, stripe, ligne: {
    payment_id: "p1", order_id: "o1", public_ref: "CMD-1", amount_cents: 1000, currency: "eur",
    customer_id: "cus_1", payment_method_id: "pm_1", tentative: 0, debit_autorise: false,
  } });
  assert.equal(r, "pending");
  assert.equal(stripe.calls.filter(([n]) => n === "create").length, 0);
});

test("188 : les réservations ne sont plus tentées hors session, seules les levées restent", () => {
  assert.match(sql, /empreinte_statut = 'attente_client', empreinte_erreur = 'garantie_manuelle'/);
  assert.match(sql, /select p\.id, 'lever'::text as action/);
  assert.doesNotMatch(sql, /'renouveler'/);
});

test("188 : livraison = encaissement d'une réservation, ou tentative unique autorisée", () => {
  assert.match(sql, /and \(p\.empreinte_statut = 'ok'\s+or exists \(select 1 from secoto_private\.debit_manuel_autorise/);
  assert.match(sql, /'debit_autorise', exists/);
});

test("188 : garantie tombée -> chargement bloqué, alertes, e-mail urgent au client", () => {
  assert.match(sql, /p\.empreinte_statut in \('expiree', 'levee'\)/);
  assert.match(sql, /create trigger trg_empreinte_tombee/);
  assert.match(sql, /URGENT — Garantissez votre paiement/);
  assert.match(sql, /create trigger trg_notif_garantie_mail after insert on public\.notifications/);
});

test("188 : le livrable est identique à la migration", () => {
  assert.equal(livrable, sql);
});

test("188 : course annulée sans paiement -> versement transporteur annulé", () => {
  assert.match(sql, /create trigger trg_payout_course_annulee after update of status on public\.transport_orders/);
  assert.match(sql, /create trigger trg_payout_course_annulee_ins before insert or update of status on public\.partner_payouts/);
  assert.match(sql, /x\.status in \('to_pay', 'failed'\)/);
});

test("188 : la tentative autorisée par l'admin passe même après 3 refus", () => {
  assert.match(sql, /or exists \(select 1 from secoto_private\.debit_manuel_autorise dm0/);
});
