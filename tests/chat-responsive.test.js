import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = (p) => readFile(new URL(p, import.meta.url), "utf8");

// 30/11/2026 : le chat de mission débordait de l'écran sur téléphone (fiche mission admin).
test("les blocs .card-section n'ont qu'une colonne qui ne s'élargit pas au-delà de l'écran", async () => {
  const css = await source("../src/index.css");
  assert.match(css, /\.card-section \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  const od = await source("../src/ondemand/ondemand.css");
  assert.match(od, /\.chat-mission \{[^}]*min-width: 0;[^}]*max-width: 100%;/);
  assert.match(od, /\.chat-toggle \{ max-width: 100%; white-space: normal;/);
  assert.doesNotMatch(od, /:has\([^)]*chat/, "pas de :has() pour le chat (non reconnu avant iOS 15.4)");
});
