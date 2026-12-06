// Migration 165 — le transporteur propose son prix sur une course.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eurosEnCentimes, texteStatutPrix } from "../src/lib/prixPropose.js";

const euros = (c) => `${(c / 100).toFixed(2).replace(".", ",")} €`;

test("165 : saisie du prix en euros → centimes", () => {
  assert.equal(eurosEnCentimes("290"), 29000);
  assert.equal(eurosEnCentimes("290,50"), 29050);
  assert.equal(eurosEnCentimes(" 290.5 € "), 29050);
  assert.equal(eurosEnCentimes("1 250"), 125000);
  for (const mauvais of ["", "abc", "0", "0,50", "-20", "12,345", "1e3", null, undefined]) {
    assert.equal(eurosEnCentimes(mauvais), null, `refusé : ${mauvais}`);
  }
});

test("165 : texte d'état du prix proposé, côté transporteur", () => {
  assert.equal(texteStatutPrix({}, euros), null);
  assert.match(texteStatutPrix({ prix_propose_statut: "en_attente", prix_propose_cents: 29000 }, euros).texte, /290,00 € a été envoyé à SECOTO/);
  const ok = texteStatutPrix({ prix_propose_statut: "acceptee", prix_propose_cents: 29000 }, euros);
  assert.equal(ok.ton, "success");
  assert.match(ok.texte, /Appuyez sur « Accepter »/);
  assert.equal(texteStatutPrix({ prix_propose_statut: "refusee", prix_propose_cents: 29000 }, euros).ton, "error");
});

test("165 : la migration garde le prix client et applique le prix de la proposition acceptée", () => {
  const sql = readFileSync(new URL("../supabase/migrations/202612060165_prix_propose_transporteur.sql", import.meta.url), "utf8");
  assert.match(sql, /prix_propose_cents > v_order\.client_price_cents/);
  assert.doesNotMatch(sql, /set\s+client_price_cents/i);
  assert.match(sql, /partner_pay_cents = coalesce\(v_offer\.partner_pay_cents, partner_pay_cents\)/);
  assert.match(sql, /perform secoto_private\.assert_admin\(\);[\s\S]*secoto_admin_offre_prix_decider|secoto_admin_offre_prix_decider[\s\S]*assert_admin/);
  for (const fn of ["secoto_offer_proposer_prix(uuid, integer, text)", "secoto_admin_offre_prix_decider(uuid, boolean)", "secoto_admin_offres_prix_proposes()"]) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon;`), `droits fermés : ${fn}`);
  }
});
