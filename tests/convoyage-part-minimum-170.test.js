// Migration 170 — convoyage : part transporteur minimum 45 €, prix client inchangé.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612070170_convoyage_part_minimum_45.sql", import.meta.url), "utf8");
const livrable = readFileSync(new URL("../deliverables/SECOTO-170-convoyage-part-minimum-45-a-coller-dans-Supabase.sql", import.meta.url), "utf8");

test("170 : nouvelle grille convoyage avec partner_minimum_eur = 45, rejouable", () => {
  assert.match(sql, /jsonb_build_object\('partner_minimum_eur', 45\)/);
  assert.match(sql, /\(v_params ->> 'partner_minimum_eur'\)::numeric = 45 then/);
  assert.match(sql, /validate_grid_params\('convoyage', v_params\)/);
  assert.doesNotMatch(sql, /mode = 'plateau'/);
});

test("170 : contrôles — 45 € au convoyeur, prix client inchangé", () => {
  for (const attendu of ["<> 6000 or (v_prix ->> 'partner_cents')::int <> 4500", "<> 7020 or (v_prix ->> 'partner_cents')::int <> 4500",
    "<> 15500 or (v_prix ->> 'partner_cents')::int <> 5500", "<> 119000 or (v_prix ->> 'partner_cents')::int <> 55000"]) {
    assert.ok(sql.includes(attendu), attendu);
  }
});

test("170 : livrable identique à la migration", () => {
  assert.equal(livrable, sql);
});
