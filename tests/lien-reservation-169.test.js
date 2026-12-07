// Migration 169 — lien de réservation : prix Standard remise comprise, trajet encodé.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612070169_lien_reservation_prix.sql", import.meta.url), "utf8");
const livrable = readFileSync(new URL("../deliverables/SECOTO-169-lien-reservation-prix-a-coller-dans-Supabase.sql", import.meta.url), "utf8");

test("169 : le lien et l'admin reçoivent le prix de l'offre Standard (remise comprise)", () => {
  assert.match(sql, /where e ->> 'cle' = 'standard'\), v_q\.client_price_cents\)/);
  assert.match(sql, /'&prix=' \|\| v_prix/);
  assert.match(sql, /'prix_cents', v_prix, 'partenaire_cents'/);
  assert.doesNotMatch(sql, /'&prix=' \|\| v_q\.client_price_cents/);
});

test("169 : trajet entièrement encodé (accents, flèche, espaces)", () => {
  assert.match(sql, /create or replace function secoto_private\.url_encode\(p text\)/);
  assert.match(sql, /secoto_private\.url_encode\(v_trajet\)/);
  assert.match(sql, /revoke all on function secoto_private\.url_encode\(text\) from public, anon, authenticated/);
  // Même règle qu'encodeURIComponent pour « Laërt → Carqueiranne ».
  assert.equal(encodeURIComponent("Saint-Martin-au-Laërt → Carqueiranne"), "Saint-Martin-au-La%C3%ABrt%20%E2%86%92%20Carqueiranne");
});

test("169 : droits inchangés et livrable identique à la migration", () => {
  assert.match(sql, /grant execute on function public\.secoto_admin_lien_reservation\(jsonb, jsonb, integer, integer, text, text, text, text\) to authenticated/);
  assert.equal(livrable.trim(), sql.trim());
});
