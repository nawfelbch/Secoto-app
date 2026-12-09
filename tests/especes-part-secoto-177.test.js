// Migration 177 — courses réglées en espèces : plus de faux « versement à effectuer », mots plus doux.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612090177_especes_part_secoto.sql");

test("177 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-177-especes-part-secoto-a-coller-dans-Supabase.sql"), sql);
});

test("177 : un versement réglé par le client lui-même n'est ni signalé ni compté", () => {
  assert.match(sql, /\(o\.mode_reglement = 'especes' or coalesce\(p\.virement_direct, false\)\) and p\.status is distinct from 'paid'/);
  assert.match(sql, /and not secoto_private\.payout_regle_par_client\(pp\.order_id\) loop/);
  assert.match(sql, /'failed'\) and not secoto_private\.payout_regle_par_client\(order_id\)\), 0\),/);
  assert.match(sql, /'failed'\) and not secoto_private\.payout_regle_par_client\(pp\.order_id\)\), '\[\]'::jsonb\),/);
  assert.match(sql, /Ne faites aucun versement au transporteur\./);
});

test("177 : vocabulaire calme côté transporteur (« Part SECOTO »)", () => {
  const nouveaux = [...sql.matchAll(/\$n\$([\s\S]*?)\$n\$/g)].map((m) => m[1]).join("\n");
  assert.doesNotMatch(nouveaux, /dette|dû à SECOTO|dus à SECOTO|en retard|suspendues|Action requise/i);
  assert.match(nouveaux, /Part SECOTO : %s/);
  const ecran = lire("src/ondemand/PartnerOffers.jsx");
  assert.doesNotMatch(ecran, /Marge SECOTO à régler|marge SECOTO est en retard|à régler à SECOTO|alert error" role="alert">\s*Une marge/);
  assert.match(ecran, /Petit rappel : une part SECOTO reste à régler/);
  assert.match(lire("src/ondemand/AdminOnDemand.jsx"), /Soldes & parts SECOTO/);
});
