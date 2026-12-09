// Migration 180 — page d'arrivée : bandeau cookies compact sur mobile, « Pas le temps ? »
// (rappel avant devis), mesure « interaction » dans l'entonnoir.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SEUIL_DEFILEMENT_PX, ecouterInteraction } from "../src/lib/interactionPage.js";
import { TEXTE_RAPPEL_SANS_DEVIS } from "../src/lib/confiance.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612090180_rappel_sans_devis_interaction.sql");

test("180 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-180-rappel-sans-devis-interaction-a-coller-dans-Supabase.sql"), sql);
});

test("180 point 1 : bandeau cookies court sur mobile, mêmes boutons, rien de pré-coché", () => {
  const b = lire("src/BanniereCookies.jsx");
  assert.match(b, /className="cookies-long"/);
  assert.match(b, /className="cookies-court"/);
  assert.match(b, /En savoir plus/);
  assert.match(b, /Votre prix s’affiche quel que soit votre choix/, "rappel 179 conservé");
  const boutons = [...b.matchAll(/<button type="button" className="([^"]+)" onClick=\{[^}]*\}>(Refuser|Accepter)</g)];
  assert.equal(boutons.length, 2);
  assert.equal(boutons[0][1], boutons[1][1], "Refuser et Accepter : même style");
  assert.doesNotMatch(b, /checked/);
  assert.match(b, /if \(estNatif\(\)\) return undefined;/, "jamais dans l'app");

  const css = lire("src/index.css");
  const mobile = css.slice(css.indexOf("/* 180 : sur mobile"));
  assert.match(mobile, /\.cookies-court \{ display: none; \}/, "texte court masqué sur ordinateur");
  assert.match(mobile, /@media \(max-width: 640px\)[\s\S]*\.cookies-long \{ display: none; \}[\s\S]*\.cookies-court \{ display: inline; \}/);
  // Le style des deux boutons reste commun (aucune règle propre à l'un des deux).
  assert.doesNotMatch(css, /cookies-btn:(first|last|nth)-child/);
});

test("180 point 1 : consent mode basique inchangé (aucune balise avant « Accepter »)", () => {
  const c = lire("src/lib/consentement.js");
  assert.doesNotMatch(c, /ads_data_redaction|url_passthrough/);
});

test("180 point 2 : « Pas le temps ? » au premier écran, même composant et même alerte que « Être rappelé »", () => {
  assert.equal(TEXTE_RAPPEL_SANS_DEVIS, "Pas le temps ? Laissez votre numéro, on vous rappelle avec votre prix.");
  assert.doesNotMatch(TEXTE_RAPPEL_SANS_DEVIS, /\d+\s*(min|h|heure)/, "aucun délai promis");
  const resa = lire("src/ondemand/OnDemandBooking.jsx");
  assert.match(resa, /\{step === 0 && !initialQuote && <EtreRappele sansDevis \/>\}/);
  const c = lire("src/ondemand/Confiance.jsx");
  assert.match(c, /if \(sansDevis\) await demanderRappelSansDevis\(tel\.trim\(\), moment\);/);
  assert.match(lire("src/lib/onDemand.js"), /rpc\("secoto_demande_rappel_sans_devis"/);
  assert.match(sql, /notify_admins_event\('new_request', '📞 Rappel demandé \('/, "même alerte admin que la 173");
  assert.doesNotMatch(sql, /sms_outbox/, "aucun SMS au client");
  assert.match(sql, />= 3/, "3 demandes par numéro et par jour au plus");
  assert.match(sql, />= 60/, "60 demandes par heure au plus");
});

test("180 point 3 : étape « interaction » entre « arrivee » et « adresse_saisie », JS = SQL", () => {
  assert.match(lire("src/lib/entonnoir.js"), /ETAPES = Object.freeze\(\["arrivee", "interaction", "adresse_saisie",/);
  assert.match(sql, /'arrivee', 'interaction', 'adresse_saisie',/);
  const panneau = lire("src/ondemand/EntonnoirPanel.jsx");
  assert.match(panneau, /\["arrivee", "Arrivée"\], \["interaction", "Touche la page"\], \["adresse_saisie", "Tape une adresse"\]/);
  assert.match(lire("src/ondemand/OnDemandBooking.jsx"), /ecouterInteraction\(window, \(\) => etapeFormulaire\("interaction"/);
});

function fausseFenetre() {
  const ecouteurs = new Map();
  return {
    scrollY: 0,
    addEventListener: (t, f) => ecouteurs.set(t, [...(ecouteurs.get(t) || []), f]),
    removeEventListener: (t, f) => ecouteurs.set(t, (ecouteurs.get(t) || []).filter((g) => g !== f)),
    emettre(t, e) { (ecouteurs.get(t) || []).forEach((f) => f(e)); },
    nb: () => [...ecouteurs.values()].reduce((n, l) => n + l.length, 0),
  };
}

test("180 point 3 : interaction = clic, toucher, clavier ou défilement significatif, une seule fois", () => {
  for (const evt of ["pointerdown", "touchstart", "keydown"]) {
    const w = fausseFenetre(); let n = 0;
    ecouterInteraction(w, () => { n += 1; });
    w.emettre(evt); w.emettre(evt); w.emettre("pointerdown");
    assert.equal(n, 1, evt);
    assert.equal(w.nb(), 0, "écouteurs retirés après la 1re interaction");
  }
  const w = fausseFenetre(); let n = 0;
  ecouterInteraction(w, () => { n += 1; });
  w.scrollY = SEUIL_DEFILEMENT_PX - 20; w.emettre("scroll");
  assert.equal(n, 0, "petit défilement (ou rebond) : pas compté");
  w.scrollY = SEUIL_DEFILEMENT_PX + 1; w.emettre("scroll");
  assert.equal(n, 1);
  // Clic sur « Refuser » / « Accepter » du bandeau cookies : pas une interaction avec la page.
  const w3 = fausseFenetre(); let n3 = 0;
  ecouterInteraction(w3, () => { n3 += 1; });
  w3.emettre("pointerdown", { target: { closest: (sel) => (sel === ".cookies-bandeau" ? {} : null) } });
  assert.equal(n3, 0);
  w3.emettre("pointerdown", { target: { closest: () => null } });
  assert.equal(n3, 1);
  // Démontage du composant avant toute interaction : rien ne reste branché.
  const w2 = fausseFenetre();
  const fin = ecouterInteraction(w2, () => assert.fail("ne doit pas être appelé"));
  fin();
  assert.equal(w2.nb(), 0);
  w2.emettre("pointerdown");
  assert.doesNotThrow(() => ecouterInteraction(null, () => {})());
});
