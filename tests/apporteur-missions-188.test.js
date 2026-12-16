// 188 : un apporteur voit et fait avancer les missions qui lui sont attribuées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

test("188 : l'apporteur charge ses missions attribuées et leur suivi", () => {
  const debut = app.indexOf('} else if (currentAccount.role === "broker") {');
  assert.ok(debut > 0, "branche apporteur dans loadAllData");
  const bloc = app.slice(debut, app.indexOf('} else if (currentAccount.role === "client") {', debut));
  assert.match(bloc, /secoto_missions_transporter_v2/);
  assert.match(bloc, /fetchTrackingEvents\(\)/);
  assert.match(bloc, /mission_tracking_photos/);
  // Jamais les missions publiées ni les candidatures des autres.
  assert.doesNotMatch(bloc, /fetchPublicMissions|mission_applications|mission_requests/);
});

test("188 : les données de l'apporteur ne sont plus ignorées au chargement", () => {
  assert.doesNotMatch(app, /role !== "broker"\) loadAllData/);
});

test("188 : l'espace apporteur propose l'onglet « Mes missions » avec étapes et photos", () => {
  const debut = app.indexOf('if (account.role === "broker" || vueApporteurTransporteur) {\n    return (');  // 189
  assert.ok(debut > 0);
  const bloc = app.slice(debut, app.indexOf("const isAdmin = account.role === \"admin\";", debut));
  assert.match(bloc, /Mes missions/);
  assert.match(bloc, /<EspaceApporteur \/>/);
  assert.match(bloc, /renderTrackingTimeline\(mission\)/);
  assert.match(bloc, /renderFieldActions\(mission\)/);
  assert.match(bloc, /assignedToCurrentTransporter/);
});
