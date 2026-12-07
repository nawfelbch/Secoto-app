// 171 : Devis rapide — caravane et camping-car envoient poids et dimensions.
import test from "node:test";
import assert from "node:assert/strict";
import { payloadDevisRapide } from "../src/lib/adminAutonome.js";

const base = { pickup: { city: "Yzeure" }, delivery: { city: "Montélimar" }, mode: "plateau", rolling: true, date: "2026-12-24" };

test("171 : caravane — poids, longueur et hauteur transmis (virgule acceptée)", () => {
  const p = payloadDevisRapide({ ...base, gabarit: "caravane", poids: "1300", longueur: "6,5", hauteur: "2,6" });
  assert.equal(p.vehicle.class, "autre");
  assert.equal(p.vehicle.weight_kg, 1300);
  assert.equal(p.vehicle.length_m, 6.5);
  assert.equal(p.vehicle.height_m, 2.6);
  assert.deepEqual(p.vehicles[0], p.vehicle);
});

test("171 : voiture — aucun champ de dimensions ajouté", () => {
  const p = payloadDevisRapide({ ...base, gabarit: "berline", poids: "1300" });
  assert.equal("weight_kg" in p.vehicle, false);
});
