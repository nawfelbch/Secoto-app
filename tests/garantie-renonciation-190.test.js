// 190 — « Garantir mon paiement » (groupe carte plus tard) : la case de
// rétractation est demandée avant l'ouverture du paiement, et l'erreur reste
// visible sous le bouton (le rechargement effaçait l'erreur du haut).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/ondemand/MyOrdersPanel.jsx", import.meta.url), "utf8");
const bloc = src.slice(src.indexOf("carteDemandeePlusTard(order) && order.status"), src.indexOf("172 : transporteur validé"));

test("190 : la garantie affiche la case de rétractation", () => {
  assert.match(bloc, /<RenonciationRetractation/);
  assert.match(bloc, /renonciations\[order\.id\] === true/);
});

test("190 : la renonciation est enregistrée avant l'ouverture du paiement", () => {
  const i = bloc.indexOf("acceptPaymentWaiver(order.payment_id)");
  const j = bloc.indexOf("payNow(order.payment_id)");
  assert.ok(i > 0 && j > i);
  assert.match(bloc, /waiverRequired && !paiement\.waiverAccepted/);
});

test("190 : l'erreur est affichée sous le bouton, pas dans l'alerte du haut", () => {
  assert.match(bloc, /setErreursGarantie/);
  assert.match(bloc, /erreursGarantie\[order\.id\] && <div className="alert error"/);
  assert.doesNotMatch(bloc, /setError\(humanizeError\(e\)\)/);
});
