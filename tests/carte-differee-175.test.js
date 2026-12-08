// Migration 175 — test A/B : la carte n'est demandée au particulier que lorsqu'un transporteur est disponible.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { carteDemandeePlusTard } from "../src/lib/orderCopy.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612080175_carte_quand_transporteur_disponible.sql");

test("175 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-175-carte-quand-transporteur-disponible-a-coller-dans-Supabase.sql"), sql);
});

test("175 : tirage réservé aux particuliers, interrupteur et part réglables", () => {
  assert.match(sql, /new\.business_id is not null/);
  assert.match(sql, /a\.client_type = 'pro'/);
  assert.match(sql, /abs\(hashtext\(new\.quote_id::text\)\) % 100 < coalesce\(\(v_cfg ->> 'part_pct'\)::int, 50\)/);
  assert.match(sql, /'actif', true, 'part_pct', 50, 'relance_h', 2/);
});

test("175 : un transporteur se déclare disponible, rien n'est attribué ni débité", () => {
  assert.match(sql, /return secoto_private\.od_disponible\(p_order_id, p_offer_id, p_partner\);/);
  assert.match(sql, /'result', 'disponible'/);
  // Carte enregistrée -> confirmation au premier disponible via le circuit habituel (empreinte 172).
  assert.match(sql, /order by x\.created_at loop/);
  assert.match(sql, /v_res := public\.secoto_reglement_confirmer\(p_order_id\);/);
  assert.match(sql, /v_effect := secoto_private\.od_garantie_recue\(v_order\.id\);/);
});

test("175 : textes conformes (aucun SMS, pas de « séquestre », pas de prix modifié)", () => {
  assert.doesNotMatch(sql, /sms_outbox|s[ée]questre|TTC/i);
  assert.doesNotMatch(sql, /client_price_cents\s*=/);
  assert.match(sql, /débité seulement une fois votre véhicule livré/);
  assert.match(sql, /L''Équipe SECOTO/);
});

test("175 : order_client_json reste sous la limite de 100 arguments", () => {
  assert.match(sql, /\|\| jsonb_build_object\(''carte_differee'', o\.carte_differee, ''garantie_demandee_at'', o\.garantie_demandee_at\)/);
});

test("175 : écrans client — envoi sans carte puis « Garantir mon paiement »", () => {
  const base = { carte_differee: true, debit_a_livraison: true, payment_status: "pending", funding: "card" };
  assert.equal(carteDemandeePlusTard(base), true);
  assert.equal(carteDemandeePlusTard({ ...base, payment_status: "requires_capture" }), false);
  assert.equal(carteDemandeePlusTard({ ...base, carte_differee: false }), false);
  const lib = lire("src/lib/onDemand.js");
  assert.match(lib, /Envoyez votre demande aux transporteurs — sans carte/);
  assert.match(lib, /Transporteur disponible : garantissez votre paiement/);
  const booking = lire("src/ondemand/OnDemandBooking.jsx");
  assert.match(booking, /Envoyer ma demande — sans carte/);
  assert.match(booking, /!guaranteed && !sansCarte/);
  assert.match(lire("src/ondemand/MyOrdersPanel.jsx"), /Garantir mon paiement/);
  assert.match(lire("src/ondemand/PartnerOffers.jsx"), /Je suis disponible/);
  assert.match(lire("netlify/functions/od-maintenance.js"), /secoto_carte_differee_tick/);
});
