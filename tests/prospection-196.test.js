import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CATEGORIES_PROSPECTION, dejaConnu, estMobile, noteGoogle, numerosConnus, prospectDepuisEntreprise,
  smsApresAppel, speechAppel, villeDepuisAdresse,
} from "../src/lib/prospection.js";
import { REQUETES_PROSPECTION, peutProspecter, placesVersProspects, texteRecherche } from "../netlify/functions/places-prospects.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("196 : les types d'entreprise de l'écran et du serveur sont les mêmes", () => {
  assert.deepEqual(CATEGORIES_PROSPECTION.map((c) => c.key).sort(), Object.keys(REQUETES_PROSPECTION).sort());
});

test("196 : chaque type a son propre speech (interlocuteur, besoin, question, objection)", () => {
  const questions = new Set();
  for (const c of CATEGORIES_PROSPECTION) {
    const s = speechAppel(c.key, "Garage Test");
    assert.ok(s[0].texte.includes(c.interlocuteur) && s[0].texte.includes("Garage Test"), c.key);
    assert.ok(s.some((e) => e.texte.includes(c.besoin)), c.key);
    assert.ok(s.some((e) => e.titre === c.objection[0]), c.key);
    questions.add(c.question);
    const tout = s.map((e) => e.texte).join(" ");
    assert.doesNotMatch(tout, /assur[ée]s? par SECOTO|garanti/i, c.key);
  }
  assert.equal(questions.size, CATEGORIES_PROSPECTION.length);
});

test("196 : recherche réservée au commercial et à l'admin", () => {
  assert.equal(peutProspecter({ role: "commercial" }), true);
  assert.equal(peutProspecter({ role: "admin" }), true);
  for (const role of ["client", "transporter", "broker", "recouvrement"]) assert.equal(peutProspecter({ role }), false, role);
  assert.equal(peutProspecter({ role: "commercial", status: "suspended" }), false);
  assert.equal(peutProspecter({ role: "commercial", deleted_at: "2026-12-01" }), false);
});

test("196 : texte de recherche validé", () => {
  assert.equal(texteRecherche("garage", "  Créteil "), "garage automobile Créteil");
  assert.equal(texteRecherche("inconnu", "Paris"), null);
  assert.equal(texteRecherche("garage", "P"), null);
});

test("196 : résultats Google sans téléphone, fermés ou en double écartés", () => {
  const r = placesVersProspects([
    { id: "a", displayName: { text: "Garage A" }, nationalPhoneNumber: "01 45 00 00 00", rating: 4.5, userRatingCount: 12 },
    { id: "a", displayName: { text: "Garage A" }, nationalPhoneNumber: "01 45 00 00 00" },
    { id: "b", displayName: { text: "Sans tel" } },
    { id: "c", displayName: { text: "Fermé" }, nationalPhoneNumber: "0600000000", businessStatus: "CLOSED_PERMANENTLY" },
  ]);
  assert.equal(r.length, 1);
  assert.equal(noteGoogle(r[0]), "4,5 ★ (12 avis)");
});

test("196 : déjà dans les pros, portable, ville, SMS et pré-remplissage", () => {
  const connus = numerosConnus([{ telephone: "+33 6 12 34 56 78" }]);
  assert.equal(dejaConnu({ telephone: "06 12 34 56 78" }, connus), true);
  assert.equal(dejaConnu({ telephone: "01 45 00 00 00" }, connus), false);
  assert.equal(estMobile("07 83 27 82 31"), true);
  assert.equal(estMobile("01 45 00 00 00"), false);
  assert.equal(villeDepuisAdresse("12 Rue X, 94000 Créteil, France"), "94000 Créteil");
  assert.match(smsApresAppel("Garage A"), /app\.secoto-transport\.fr[\s\S]*L'Équipe SECOTO$/);
  const p = prospectDepuisEntreprise({ nom: "Garage A", telephone: "0145000000", adresse: "Créteil", site: "https://a.fr" }, "garage");
  assert.deepEqual(p, { societe: "Garage A", telephone: "0145000000", besoin: "Garages", note: "Créteil · https://a.fr" });
});

test("196 : l'onglet Trouver est branché dans l'espace Commercial", () => {
  const ecran = lire("src/espaces/EspaceCommercial.jsx");
  assert.match(ecran, /key: "trouver", label: "Trouver"/);
  assert.match(ecran, /chercherProspects\(/);
  assert.match(lire("src/lib/onDemand.js"), /callFunction\("places-prospects"/);
});
