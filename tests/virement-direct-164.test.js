// Migration 164 — virement : le client paie directement le transporteur.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const copy = await import("../src/lib/orderCopy.js");
const sql = readFileSync(new URL("../supabase/migrations/202612010164_virement_direct_transporteur.sql", import.meta.url), "utf8");
const onDemand = readFileSync(new URL("../src/lib/onDemand.js", import.meta.url), "utf8");
const panneau = readFileSync(new URL("../src/ondemand/PartnerOffers.jsx", import.meta.url), "utf8");

const base = { status: "delivered", mode_reglement: "virement", debit_a_livraison: true, payment_status: "requires_capture", client_price_cents: 29605 };

test("client : virement direct au transporteur, en attente", () => {
  const t = copy.reglementLivraisonTexte({ ...base, virement_direct: true });
  assert.match(t, /directement au transporteur/);
  assert.match(t, /296,05/);
  assert.doesNotMatch(t, /à SECOTO/);
});

test("client : virement direct confirmé, puis non reçu", () => {
  assert.match(copy.reglementLivraisonTexte({ ...base, virement_direct: true, especes_statut: "recu" }), /réglés par virement au transporteur/);
  assert.match(copy.reglementLivraisonTexte({ ...base, virement_direct: true, especes_statut: "non_recu" }), /carte sera prélevée/);
});

test("client : sans IBAN transporteur, le virement va toujours à SECOTO", () => {
  assert.match(copy.reglementLivraisonTexte({ ...base, virement_direct: false }), /Virez .* à SECOTO/);
});

test("migration : interrupteur éteint par défaut, IBAN jamais stocké en clair", () => {
  assert.match(sql, /values \('virement_transporteur', false\)/);
  assert.match(sql, /pgp_sym_decrypt\(v_b\.iban_encrypted, secoto_private\.bank_key\(\)\)/);
  assert.doesNotMatch(sql, /add column[^;]*iban/i);
  assert.match(sql, /revoke all on function secoto_private\.iban_transporteur\(uuid\) from public, anon, authenticated/);
});

test("migration : pas de prélèvement tant que le transporteur n'a pas dit « non reçu »", () => {
  assert.match(sql, /and \(not p\.virement_direct or p\.especes_statut = 'non_recu'\)/);
});

test("migration : virement reçu = aucun versement SECOTO, marge due", () => {
  const f = sql.slice(sql.indexOf("function public.secoto_reglement_virement_direct"));
  assert.match(f, /update public\.partner_payouts set status = 'cancelled'/);
  assert.match(f, /insert into public\.commissions_dues/);
  assert.match(f, /grant execute on function public\.secoto_reglement_virement_direct\(uuid, boolean\) to authenticated/);
});

test("transporteur : boutons de confirmation branchés", () => {
  assert.match(onDemand, /secoto_reglement_virement_direct/);
  assert.match(panneau, /virements_a_confirmer/);
  assert.match(panneau, /J’ai reçu le virement/);
});
