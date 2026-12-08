// Migration 171 — une mission liée à une commande n'attend aucun « frais de réservation ».
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612080171_commandes_hors_reservations_a_regler.sql", import.meta.url), "utf8");
const livrable = readFileSync(new URL("../deliverables/SECOTO-171-commandes-hors-reservations-a-regler-a-coller-dans-Supabase.sql", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

test("171 : rattrapage et déclencheurs sur missions et commandes", () => {
  assert.match(sql, /set payment_status = 'not_required'\s+where m\.payment_status = 'awaiting_payment'/);
  assert.match(sql, /before insert or update of payment_status, od_order_id on public\.missions/);
  assert.match(sql, /after insert or update of mission_id on public\.transport_orders/);
  assert.match(sql, /revoke all on function secoto_private\.trg_mission_commande_sans_frais\(\) from public, anon, authenticated/);
  assert.match(sql, /revoke all on function secoto_private\.trg_commande_mission_sans_frais\(\) from public, anon, authenticated/);
});

test("171 : « Réservations à régler » ne garde que les missions à payment_status awaiting_payment", () => {
  assert.match(app, /m\.type === "plateau" && m\.paymentStatus === "awaiting_payment"/);
});

test("171 : livrable identique à la migration", () => {
  assert.equal(livrable.trim(), sql.trim());
});
