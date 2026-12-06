// Migration 166 — admin autonome : soldes & dettes, devis rapide, mode de course.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { centimes, dateParDefaut, lienPreuveVersement, messageDevis, payloadDevisRapide } from "../src/lib/adminAutonome.js";

const euros = (c) => `${(c / 100).toFixed(2).replace(".", ",")} €`;
const sql = readFileSync(new URL("../supabase/migrations/202612060166_admin_autonome.sql", import.meta.url), "utf8");

test("166 : saisie d'un montant en euros", () => {
  assert.equal(centimes("25,14"), 2514);
  assert.equal(centimes(" 25.14 € "), 2514);
  assert.equal(centimes("30"), 3000);
  for (const x of ["", "abc", "0", "-5", "1,234", null]) assert.equal(centimes(x), null);
});

test("166 : devis rapide — charge utile et message client", () => {
  const p = payloadDevisRapide({ pickup: { city: "A" }, delivery: { city: "B" }, mode: "convoyage", gabarit: "moto", rolling: false, date: "2026-12-10" });
  assert.equal(p.vehicle.class, "moto");
  assert.equal(p.vehicle.rolling, true, "un convoyage roule forcément");
  assert.equal(p.vehicles.length, 1);
  assert.equal(p.schedule.pickup_date, "2026-12-10");
  assert.equal(dateParDefaut(new Date("2026-12-06T12:00:00Z")), "2026-12-10");
  const m = messageDevis({ mode: "plateau", distance_km: 92, offres: [
    { cle: "express", client_cents: 31475 }, { cle: "standard", client_cents: 24500 }] }, { depart: "Château-Thierry", arrivee: "Noisy-le-Sec", formatCents: euros });
  assert.match(m, /245,00 €, avec un départ dans les 5 jours/);
  assert.match(m, /314,75 € en Express/);
  assert.match(m, /sans frais supplémentaires/);
  assert.match(m, /L'Équipe SECOTO$/);
  assert.doesNotMatch(m, /TTC|https?:/);
});

test("166 : preuve de versement par WhatsApp", () => {
  const l = lienPreuveVersement({ reste_cents: 2514, public_ref: "CMD-2026-045472A0" }, euros);
  assert.match(l, /^https:\/\/wa\.me\/33783278231\?text=/);
  assert.match(decodeURIComponent(l), /25,14 € pour la commande CMD-2026-045472A0/);
});

test("166 : la migration ne lance aucun mouvement d'argent et reste réservée à l'admin", () => {
  assert.doesNotMatch(sql, /stripe|transfer|refund/i);
  for (const fn of ["secoto_admin_soldes()", "secoto_admin_dette_ajouter(uuid, integer, integer, text)", "secoto_admin_dette_annuler(uuid, text)",
    "secoto_admin_devis_rapide(jsonb, jsonb)", "secoto_admin_od_relancer_email(uuid, text)"]) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon;`), `droits fermés : ${fn}`);
  }
  assert.equal((sql.match(/perform secoto_private\.assert_admin\(\);/g) || []).length, 5);
  // Le devis rapide annule tout ce qu'il a calculé.
  assert.match(sql, /raise exception using errcode = 'SA166'[\s\S]*exception when sqlstate 'SA166'/);
  // Le montant du paiement ne suit le prix que tant que rien n'est encaissé.
  assert.match(sql, /status in \('pending', 'requires_capture'\) and provider_intent_id is null/);
});
