import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { commandesEnCours, devisAReserver, ongletAtterrissageClient } from "../src/lib/atterrissageClient.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");

test("un client avec une commande en cours atterrit sur « Mes commandes »", () => {
  assert.equal(ongletAtterrissageClient({ orders: [{ status: "searching_partner" }], quotes: [], now: NOW }), "orders");
  assert.equal(ongletAtterrissageClient({ orders: [{ status: "picked_up" }], now: NOW }), "orders");
});

test("un prix encore valable à réserver ouvre aussi « Mes commandes »", () => {
  assert.equal(ongletAtterrissageClient({ orders: [], quotes: [{ status: "priced", valid_until: "2026-12-01T10:00:00Z" }], now: NOW }), "orders");
  assert.equal(devisAReserver([{ status: "priced", valid_until: "2026-11-29T10:00:00Z" }], NOW).length, 0, "prix expiré ignoré");
});

test("rien en cours : le client reste sur « Nouveau transport »", () => {
  assert.equal(ongletAtterrissageClient({ orders: [{ status: "delivered" }, { status: "cancelled" }], quotes: [{ status: "booked" }], now: NOW }), null);
  assert.equal(ongletAtterrissageClient({}), null);
  assert.equal(commandesEnCours(null).length, 0);
});

test("App : atterrissage branché, bannière et onglets clarifiés", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /ongletAtterrissageClient\(\{ orders, quotes \}\)\) setClientTab\(\(t\) => \(t === "post" \? "orders" : t\)\)/,
    "ne déplace jamais un client qui a déjà changé d'écran");
  assert.match(app, /atterrissageFaitRef\.current = account\.id; {2}\/\/ le devis repris décide de l'écran/);
  assert.match(app, /label: "Nouveau transport"/);
  assert.match(app, /Voir mes commandes/);
  assert.match(app, /!onDemandOpen \|\| clientMissions\.length > 0/);
});
