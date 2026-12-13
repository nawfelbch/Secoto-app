// 189 : les commandes en ligne en recherche de transporteur apparaissent dans « Missions publiées ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

test("189 : chargement des commandes en recherche côté admin", () => {
  assert.match(app, /adminOD\.orders\("searching_partner"\)/);
  assert.match(app, /setCommandesEnRecherche\(Array\.isArray\(rows\) \? rows : \[\]\)/);
});

test("189 : compteur et liste « Publiées » incluent ces commandes", () => {
  assert.match(app, /published: publishedMissions\.length \+ commandesEnRecherche\.length/);
  assert.match(app, /count: publishedMissions\.length \+ commandesEnRecherche\.length/);
  assert.match(app, /Commandes en ligne en recherche de transporteur/);
  assert.match(app, /Paiement à garantir par le client/);
  assert.match(app, /publishedMissions\.length === 0 && commandesEnRecherche\.length === 0/);
});
