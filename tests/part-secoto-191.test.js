import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612170191_part_secoto_progressive.sql", import.meta.url), "utf8");
const livrable = readFileSync(new URL("../deliverables/SECOTO-191-part-secoto-progressive-a-coller-dans-Supabase.sql", import.meta.url), "utf8");

test("191 : le fichier à coller est identique à la migration", () => {
  assert.equal(livrable, sql);
});

test("191 : paliers 17 / 22 / 30 %, réglage gardé si déjà modifié", () => {
  assert.match(sql, /'jusqu_a_eur', 500, 'pct', 17/);
  assert.match(sql, /'jusqu_a_eur', 1000, 'pct', 22/);
  assert.match(sql, /jsonb_build_object\('pct', 30\)/);
  assert.match(sql, /on conflict \(key\) do nothing/);
});

test("191 : seule la part transporteur baisse, jamais le prix client", () => {
  assert.match(sql, /if v_pay > v_max then/);
  assert.match(sql, /'partenaire_cents', v_max,\s*'commission_cents', v_client - v_max/);
  assert.doesNotMatch(sql, /'client_cents', v_max/);
});

test("191 : appliqué aux offres calculées (statut priced), après les remises", () => {
  assert.match(sql, /plafonner_part_transporteur\(\s*-- 191\s*secoto_private\.appliquer_avantages\(/);
  assert.match(sql, /if new\.status = 'priced' then/);
});

// Même règle que la fonction SQL, pour vérifier les seuils sur des exemples réels.
function part(client) {
  const pct = client < 50000 ? 17 : client < 100000 ? 22 : 30;
  return Math.floor((client * (1 - pct / 100)) / 100) * 100;
}

test("191 : exemples (Stein Express, Köln → Condren)", () => {
  assert.equal(part(215500), 150800);
  assert.equal(part(59458), 46300);
  assert.equal(part(49900), 41400);
});
