import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { correspondRecherche, filtrerTransporteurs, libellesActivites, activitesDepuisAdmin } from "../src/lib/transporteursAdmin.js";
import { faitConvoyage, faitPlateau, typePlateau, transporterMatchesMission } from "../src/lib/luxuryRouting.js";
import { notificationRoute } from "../netlify/functions/send-mission-notifications.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612180194_transporteurs_activites_rappels_prospects.sql");
const corps = (nom) => { const i = sql.indexOf(`function ${nom}(`); assert.ok(i > 0, nom); return sql.slice(i, sql.indexOf("$$;", i)); };

const liste = [
  { id: "1", fullName: "Badis Transport", companyName: "BT SAS", city: "Créteil", phone: "+33 6 12 34 56 78", transporterType: "vl" },
  { id: "2", fullName: "Jean Convoi", city: "Lyon", phone: "07 11 22 33 44", transporterType: "convoyeur", aussiPlateau: "vl" },
  { id: "3", fullName: "PL Express", city: "Mulhouse", phone: "0699887766", transporterType: "pl", aussiConvoyage: true },
];

test("194 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-194-transporteurs-activites-rappels-prospects-a-coller-dans-Supabase.sql"), sql);
});

test("194 : recherche par nom, ville sans accent, téléphone en tout format", () => {
  assert.equal(filtrerTransporteurs(liste, "all", "badis").length, 1);
  assert.equal(filtrerTransporteurs(liste, "all", "creteil")[0].id, "1");
  assert.equal(filtrerTransporteurs(liste, "all", "0612 34")[0].id, "1");
  assert.equal(filtrerTransporteurs(liste, "all", "+33711")[0].id, "2");
  assert.equal(filtrerTransporteurs(liste, "all", "").length, 3);
  assert.equal(correspondRecherche(liste[0], "inconnu"), false);
});

test("194 : les filtres suivent les activités en plus du type principal", () => {
  assert.deepEqual(filtrerTransporteurs(liste, "convoyeur", "").map((t) => t.id), ["2", "3"]);
  assert.deepEqual(filtrerTransporteurs(liste, "vl", "").map((t) => t.id), ["1", "2"]);
  assert.deepEqual(filtrerTransporteurs(liste, "pl", "").map((t) => t.id), ["3"]);
  assert.deepEqual(libellesActivites({ ...liste[2], apporteur: true }), ["Convoyage", "Porte-voitures PL", "Apporteur d'affaires"]);
  assert.deepEqual(activitesDepuisAdmin({ aussi_convoyage: true, aussi_plateau: null, apporteur: true }),
    { aussiConvoyage: true, aussiPlateau: null, apporteur: true });
});

test("194 : routage côté app — convoyeur avec camion voit le plateau, plateau + convoyage voit le convoyage", () => {
  const base = { role: "transporter", status: "active", isVerified: true };
  assert.equal(typePlateau({ transporterType: "convoyeur", aussiPlateau: "pl" }), "pl");
  assert.equal(faitPlateau({ transporterType: "convoyeur" }), false);
  assert.equal(faitConvoyage({ transporterType: "vl", aussiConvoyage: true }), true);
  assert.equal(transporterMatchesMission({ ...base, transporterType: "vl", aussiConvoyage: true }, { type: "convoyage" }), true);
  assert.equal(transporterMatchesMission({ ...base, transporterType: "vl" }, { type: "convoyage" }), false);
  assert.equal(transporterMatchesMission({ ...base, transporterType: "convoyeur", aussiPlateau: "vl", receivesStandardPlateau: true },
    { type: "plateau", vehicle_category: "standard" }), true);
});

test("194 : seules l'admin règle les activités ; la diffusion en tient compte partout", () => {
  assert.match(corps("public.secoto_admin_transporteur_activites"), /secoto_private\.is_admin\(v_uid\)/);
  assert.match(corps("public.secoto_admin_transporteurs_activites"), /secoto_private\.is_admin\(auth\.uid\(\)\)/);
  assert.match(sql, /trg_secoto_protect_activites before update on public\.accounts/);
  for (const f of ["transporter_matches_mission", "od_partner_eligible", "od_non_valides", "carrier_eligible_for_trip",
    "carrier_sets_rates", "secoto_admin_transporteurs_a_appeler", "offre_partenaire_ok",
    "secoto_update_my_transport_preferences", "normalize_legacy_transporter_profile"]) assert.match(sql, new RegExp(f), f);
  // Rejouable : un passage déjà remplacé n'est pas remplacé deux fois.
  assert.match(corps("secoto_private.mig194_patch"), /if position\(p_new in v_d\) > 0 then return; end if;/);
});

test("194 : rappel des prospects une seule fois par jour, en journée, réservé au serveur", () => {
  const t = corps("public.secoto_commercial_rappels_tick");
  assert.match(t, /'prospects-rappel:' \|\| c\.id::text \|\| ':' \|\| v_jour/);
  assert.match(t, /not between 9 and 18/);
  assert.match(sql, /revoke all on function public\.secoto_commercial_rappels_tick\(\) from public, anon, authenticated;/);
  assert.match(lire("netlify/functions/od-maintenance.js"), /secoto_commercial_rappels_tick/);
  assert.equal(notificationRoute({ type: "new_request", push_screen: "prospects" }), "/?ecran=prospects");
  assert.match(lire("src/espaces/EspaceCommercial.jsx"), /get\("ecran"\) === "prospects" \? "pros"/);
});
