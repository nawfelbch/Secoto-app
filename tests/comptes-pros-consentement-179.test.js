// Migration 179 — rappel cookies avant le prix (web), Navette Pro sur le portail pro,
// SIREN facultatif à l'inscription pro, notification admin « Nouveau compte pro à valider ».
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exemplesNavettePro, sirenPropre } from "../src/lib/espacePublic.js";
import { normalizePublicSignupMetadata } from "../src/lib/domainPolicy.js";
import { CLE_COOKIES, VERSION_COOKIES, canalVisite, rappelAvantPrixRequis, rappelerChoixAvantPrix } from "../src/lib/consentement.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612090179_comptes_pros_consentement.sql");
const app = lire("src/App.jsx");

function stockage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function navigateur({ natif = false, choix = null } = {}) {
  const evenements = [];
  const local = stockage();
  if (choix) local.setItem(CLE_COOKIES, JSON.stringify({ choix, at: Date.now(), version: VERSION_COOKIES }));
  globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
  globalThis.window = {
    location: { protocol: natif ? "capacitor:" : "https:", hostname: "app.secoto-transport.fr" },
    localStorage: local,
    sessionStorage: stockage(),
    dispatchEvent: (e) => { evenements.push(e); return true; },
  };
  return evenements;
}
test.after(() => { delete globalThis.window; });

test("179 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-179-comptes-pros-consentement-a-coller-dans-Supabase.sql"), sql);
});

test("179 point 1 : rappel cookies avant le prix — une seule fois par visite, seulement sans choix", () => {
  let ev = navigateur();
  assert.equal(canalVisite(), "web");
  assert.equal(rappelAvantPrixRequis(), true);
  assert.equal(rappelerChoixAvantPrix(), true);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, "secoto:cookies-ouvrir");
  assert.equal(ev[0].detail.rappelPrix, true);
  assert.equal(rappelerChoixAvantPrix(), false, "pas deux fois dans la même visite");
  assert.equal(ev.length, 1);

  for (const choix of ["accepte", "refuse"]) {
    ev = navigateur({ choix });
    assert.equal(rappelerChoixAvantPrix(), false, `déjà ${choix}`);
    assert.equal(ev.length, 0);
  }
});

test("179 point 1 : jamais dans l'app iPhone/Android (pas de bandeau, pas de traceur, pas d'ATT)", () => {
  const ev = navigateur({ natif: true });
  assert.equal(canalVisite(), "app");
  assert.equal(rappelAvantPrixRequis(), false);
  assert.equal(rappelerChoixAvantPrix(), false);
  assert.equal(ev.length, 0);
});

test("179 point 1 : le rappel ne bloque pas le prix, boutons au même niveau, choix reporté sur le devis", () => {
  const banniere = lire("src/BanniereCookies.jsx");
  assert.match(banniere, /Votre prix s’affiche quel que soit votre choix/);
  const boutons = [...banniere.matchAll(/<button type="button" className="([^"]+)" onClick=\{[^}]*\}>(Refuser|Accepter)</g)].map((m) => [m[2], m[1]]);
  assert.equal(boutons.length, 2, "Refuser et Accepter présents");
  assert.equal(boutons[0][1], boutons[1][1], "même style pour Refuser et Accepter");
  assert.doesNotMatch(banniere, /type="checkbox"[^>]*defaultChecked|checked=\{true\}/, "aucune case pré-cochée");

  const resa = lire("src/ondemand/OnDemandBooking.jsx");
  assert.match(resa, /if \(step === 3\) rappelerChoixAvantPrix\(\)/, "rappel juste avant l'écran du prix");
  assert.match(resa, /consentementDevis\(/, "choix fait après coup reporté sur le devis");
  assert.match(lire("src/lib/onDemand.js"), /canal: canalVisite\(\)/);
  assert.match(lire("netlify/lib/attribution-serveur.js"), /secoto_canal_devis/);
  assert.match(sql, /check \(canal is null or canal in \('app', 'web'\)\)/);
  assert.match(sql, /q\.anon_token = p_token/, "un visiteur ne touche que SON devis");
});

test("179 point 2 : Consent Mode reste basique — aucune balise Google avant « Accepter »", () => {
  const c = lire("src/lib/consentement.js");
  assert.doesNotMatch(c, /ads_data_redaction|url_passthrough/, "pas de mode avancé");
});

test("179 point 3 : les exemples Navette Pro suivent les réglages, prix client seulement", () => {
  const np = {
    actif: true, libelle: "Navette Pro", fenetre_h: 168,
    axes: [
      { nom: "Paris – Lyon – Côte d'Azur", voiture_1: 555, voiture_par_vehicule_2_plus: 455, grand_1: 655, remuneration_transporteur: 999 },
      { nom: "Paris – Belgique – Allemagne", voiture_1: 595, voiture_par_vehicule_2_plus: 495 },
    ],
  };
  const e = exemplesNavettePro(np);
  assert.equal(e.fenetreJours, 7);
  assert.deepEqual(e.axes[0], { nom: "Paris – Lyon – Côte d'Azur", unVehiculeEur: 555, parVehiculeEur: 455 });
  assert.equal(JSON.stringify(e).includes("999"), false, "jamais la rémunération transporteur");
  // Réglages changés -> l'exemple change tout seul.
  const e2 = exemplesNavettePro({ ...np, fenetre_h: 240, axes: [{ ...np.axes[0], voiture_1: 610, voiture_par_vehicule_2_plus: 480 }] });
  assert.equal(e2.axes[0].unVehiculeEur, 610);
  assert.equal(e2.axes[0].parVehiculeEur, 480);
  assert.equal(e2.fenetreJours, 10);
  assert.equal(exemplesNavettePro({ ...np, actif: false }), null);
  assert.equal(exemplesNavettePro(null), null);
});

test("179 point 3 : portail pro — prix lus dans les réglages publics, jamais en dur, mentions exactes", () => {
  assert.match(app, /rpc\("secoto_bareme_v3_public"\)/);
  assert.match(app, /exemplesNavettePro\(data\?\.navette_pro\)/);
  const bloc = app.slice(app.indexOf('className="espace-pro-navette"'), app.indexOf("Votre prix exact (tarif pro"));
  assert.ok(bloc.length > 0);
  assert.doesNotMatch(bloc, /\b(555|455|595|495)\b/, "aucun prix écrit en dur");
  for (const m of ["Porte à porte", "voitures roulantes", "fenêtre de ${navettePro.fenetreJours} jours", "comptes pros uniquement"]) {
    assert.ok(bloc.includes(m), m);
  }
});

test("179 point 4 : SIREN facultatif, 9 chiffres, espaces retirés, pros seulement ; plus de Ville pour les pros", () => {
  assert.equal(sirenPropre("123 456 789"), "123456789");
  assert.equal(sirenPropre("12345678"), null);
  assert.equal(sirenPropre("12345678A"), null);
  assert.equal(sirenPropre(""), null);
  const pro = normalizePublicSignupMetadata({ role: "client", client_type: "pro", siren: "123 456 789" });
  assert.equal(pro.siren, "123456789");
  assert.equal("siren" in normalizePublicSignupMetadata({ role: "client", client_type: "pro" }), false, "inscription sans SIREN possible");
  assert.equal("siren" in normalizePublicSignupMetadata({ role: "client", client_type: "particulier", siren: "123456789" }), false);
  assert.ok(app.includes("Facultatif — nécessaire pour réserver sans carte et régler par virement après livraison"));
  assert.match(app, /city: proSignup \? "" : city/, "Ville retirée de l'inscription pro");
  assert.match(sql, /function public\.secoto_mon_siren/, "SIREN demandé plus tard depuis le compte");
  assert.match(lire("src/ondemand/OnDemandBooking.jsx"), /Envoyer mon SIREN/);
});

test("179 point 5 : notification admin vers Admin › Clients pros, une par compte, comptes de test exclus", () => {
  assert.match(sql, /'Nouveau compte pro à valider'/);
  assert.match(sql, /'SIREN non renseigné'/);
  assert.match(sql, /'compte-pro-a-valider:' \|\| new\.id/);
  assert.match(sql, /'compte-pro-siren:' \|\| new\.id/);
  assert.match(sql, /notify_admins_event\('new_request'/);
  assert.match(sql, /secoto_private\.compte_de_test\(new\.email\)/);
  assert.match(lire("src/lib/deepLinks.js"), /"clients_pros"/);
  assert.match(lire("netlify/functions/send-mission-notifications.js"), /"clients_pros"/);
  assert.match(app, /screen === "clients_pros"\) setAdminTab\("clientsPros"\)/);
  assert.match(app, /n\.pushScreen === "clients_pros"\) setAdminTab\("clientsPros"\)/);
});
