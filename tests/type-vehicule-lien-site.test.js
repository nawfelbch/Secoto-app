// 02/12/2026 — une moto choisie sur le site arrivait en « Berline » dans l'app.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gabaritValide, ressembleAMoto } from "../src/lib/gabarits.js";

test("gabarit reçu du site : accepté seulement s'il existe", () => {
  assert.equal(gabaritValide("moto"), "moto");
  assert.equal(gabaritValide("MOTO "), "moto");
  assert.equal(gabaritValide("fusee"), "");
  assert.equal(gabaritValide(null), "");
});

test("modèles de moto reconnus, voitures jamais", () => {
  for (const m of ["BMW 1300 rt", "BMW R 1300 RT", "Moto", "Yamaha MT-07", "T-Max 560", "Honda CBR 600", "Vespa GTS", "Africa Twin", "scooter"]) assert.ok(ressembleAMoto(m), m);
  for (const m of ["BMW X5", "BMW 320d", "Peugeot 3008", "Honda Civic", "Clio", "Mini Cooper", "Triumph Spitfire", "Mazda MX-5 roadster", "Renault Trafic"]) assert.ok(!ressembleAMoto(m), m);
});

test("l'app lit gabarit et roulant du lien, et bascule en moto sur un modèle de moto", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const form = readFileSync(new URL("../src/ondemand/OnDemandBooking.jsx", import.meta.url), "utf8");
  assert.match(app, /gabarit: q\.get\("gabarit"\)/);
  assert.match(form, /gabaritValide\(p\?\.gabarit\)/);
  assert.match(form, /ressembleAMoto\(model\)/);
});
