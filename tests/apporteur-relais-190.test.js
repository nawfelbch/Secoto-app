import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612170190_apporteur_relais_versement.sql", import.meta.url), "utf8");
const livrable = readFileSync(new URL("../deliverables/SECOTO-190-apporteur-relais-versement-a-coller-dans-Supabase.sql", import.meta.url), "utf8");

test("190 : le fichier à coller est identique à la migration", () => {
  assert.equal(livrable, sql);
});

test("190 : part du transporteur sans paiements actifs versée à l'apporteur, jamais à SECOTO", () => {
  assert.match(sql, /function secoto_private\.payout_beneficiaire/);
  assert.match(sql, /o\.broker_carrier_id = pp\.partner_id or coalesce\(o\.broker_propre, false\)/);
  assert.match(sql, /coalesce\(pp\.kind, 'mission'\) <> 'apporteur'/);
  assert.match(sql, /bp\.suspended_at is not null/);
  // Destination figée une fois choisie (même clé d'idempotence Stripe).
  assert.match(sql, /when pp\.verse_a_id is not null then pp\.verse_a_id/);
  assert.match(sql, /join public\.accounts a on a\.id = coalesce\(r\.verse_a_id, r\.partner_id\)/);
});

test("190 : notifications et virement bancaire vers le compte réellement payé", () => {
  assert.match(sql, /Rémunération versée à votre apporteur/);
  assert.match(sql, /where a\.id = coalesce\(v\.verse_a_id, v\.partner_id\)/);
});

test("190 : la marge de l'apporteur peut être créée sans numéro de mission", () => {
  assert.match(sql, /alter table public\.partner_payouts alter column mission_id drop not null/);
});
