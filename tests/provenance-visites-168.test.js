// 168 — provenance des visites : groupes plus fins et classement.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPES_VISITE, libelleSource, sourceVisite } from "../src/lib/sourcesProvenance.js";
import { classementVisites } from "../src/lib/classementVisites.js";

test("168 : chaque provenance tombe dans le bon groupe", () => {
  const cas = [
    [null, "direct"],
    [{}, "direct"],
    [{ gclid: "x", utm_source: "google" }, "ads"],
    [{ utm_source: "google", utm_medium: "cpc" }, "ads"],
    [{ utm_source: "google-naturel", utm_medium: "organic" }, "naturel"],
    [{ utm_source: "chatgpt.com" }, "ia"],
    [{ utm_source: "perplexity", utm_medium: "ia" }, "ia"],
    [{ utm_source: "bing", utm_medium: "organic" }, "moteurs"],
    [{ utm_source: "facebook", utm_medium: "social", fbclid: "a" }, "social"],
    [{ utm_source: "site", utm_medium: "organic_page", fbclid: "a" }, "social"],
    [{ utm_source: "site", utm_medium: "organic_page", utm_campaign: "accueil" }, "site"],
    [{ utm_source: "autre-site", utm_medium: "referral" }, "autre"],
    [{ utm_source: "leboncoin", utm_medium: "referral" }, "autre"],
  ];
  for (const [attr, attendu] of cas) {
    assert.equal(sourceVisite(attr), attendu, JSON.stringify(attr));
    assert.ok(GROUPES_VISITE[attendu], attendu);
  }
});

test("168 : libellés lisibles", () => {
  assert.equal(libelleSource("chatgpt.com"), "ChatGPT");
  assert.equal(libelleSource("google-naturel"), "Google naturel");
  assert.equal(libelleSource("source-inedite"), "source-inedite");
});

test("168 : classement des visites sur la période", () => {
  const c = classementVisites([
    { jour: "2026-12-06", source: "ads", etapes: { arrivee: 10, prix: 4, reserver: 1 } },
    { jour: "2026-12-07", source: "ads", etapes: { arrivee: 20, prix: 8 } },
    { jour: "2026-12-07", source: "ia", etapes: { arrivee: 10, prix: 6, reserver: 2 } },
  ]);
  assert.deepEqual(c.map((x) => x.source), ["ads", "ia"]);
  assert.equal(c[0].visites, 30);
  assert.equal(c[0].part, 75);
  assert.equal(c[0].tauxPrix, 40);
  assert.equal(c[1].tauxReserver, 20);
  assert.deepEqual(classementVisites(null), []);
});

test("168 : le serveur accepte exactement les groupes de l'app", () => {
  const sql = readFileSync(new URL("../supabase/migrations/202612070168_provenance_visites.sql", import.meta.url), "utf8");
  for (const g of Object.keys(GROUPES_VISITE)) assert.match(sql, new RegExp(`''${g}''`), g);
});
