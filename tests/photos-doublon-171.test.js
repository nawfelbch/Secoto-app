// Photo déjà envoyée (réponse perdue) : Supabase Storage répond 400 + statusCode 409.
// L'app doit le traiter comme un succès et passer à l'étape suivante.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estDoublonStockage } from "../src/lib/stockageErreurs.js";

test("doublon : 400 avec statusCode 409 / Duplicate", () => {
  assert.equal(estDoublonStockage({ status: 400, responseText: '{"statusCode":"409","error":"Duplicate","message":"The resource already exists"}' }), true);
  assert.equal(estDoublonStockage({ status: 409 }), true);
});

test("pas un doublon : autres refus 400 et erreurs réseau", () => {
  assert.equal(estDoublonStockage({ status: 400, responseText: '{"statusCode":"403","error":"Unauthorized","message":"new row violates row-level security policy"}' }), false);
  assert.equal(estDoublonStockage({ status: 400, responseText: "" }), false);
  assert.equal(estDoublonStockage({ status: 500 }), false);
  assert.equal(estDoublonStockage(new Error("Envoi interrompu par le réseau.")), false);
});

test("l'envoi utilise bien la détection de doublon", () => {
  const src = readFileSync(new URL("../src/lib/privateFiles.js", import.meta.url), "utf8");
  assert.match(src, /if \(estDoublonStockage\(error\) && await verifyExistingObject\(bucket, path\)\)/);
});
