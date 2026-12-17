import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  estRoleEquipe, euros, filtrerRecouvrement, libelleStatutRecouvrement, messageRelanceDevis,
  messageRelanceRecouvrement, prixEnCentimes, texteSmsContactTransporteur, lienSmsContactTransporteur,
} from "../src/lib/equipe.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612170192_espaces_recouvrement_commercial.sql");
const app = lire("src/App.jsx");

test("192 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-192-espaces-recouvrement-commercial-a-coller-dans-Supabase.sql"), sql);
});

test("192 : chaque fonction vérifie le rôle de son espace (l'admin voit tout)", () => {
  assert.match(sql, /if v_role = 'admin' or v_role = p_espace then return v_uid; end if;/);
  const corps = (nom) => sql.slice(sql.indexOf(`function public.${nom}(`), sql.indexOf("$$;", sql.indexOf(`function public.${nom}(`)));
  for (const f of ["secoto_recouvrement_liste", "secoto_recouvrement_marquer_paye"]) assert.match(corps(f), /assert_espace\('recouvrement'\)/, f);
  for (const f of ["secoto_commercial_devis_abandonnes", "secoto_commercial_devis_statut", "secoto_commercial_prospects",
    "secoto_commercial_prospect_enregistrer", "secoto_commercial_sans_transporteur", "secoto_commercial_proposer_transporteur",
    "secoto_commercial_mes_commissions"]) assert.match(corps(f), /assert_espace\('commercial'\)/, f);
  for (const f of ["secoto_admin_equipe", "secoto_admin_equipe_donner", "secoto_admin_equipe_retirer", "secoto_admin_equipe_reglages",
    "secoto_admin_commission_statut", "secoto_admin_proposition_statut", "secoto_admin_sms_contacts", "secoto_admin_sms_contact_envoye"])
    assert.match(corps(f), /secoto_private\.is_admin\(auth\.uid\(\)\)/, f);
});

test("192 : tables fermées (RLS sans politique, aucun droit direct)", () => {
  assert.match(sql, /revoke all on public\.equipe_relances, public\.recouvrement_missions_payees, public\.commercial_devis_suivi,\s*public\.commercial_prospects, public\.commercial_propositions, public\.commercial_commissions from anon, authenticated;/);
  assert.doesNotMatch(sql, /create policy/);
});

test("192 : seul total du recouvrement = impayés en cours ; pas de chiffre d'affaires", () => {
  const corps = sql.slice(sql.indexOf("function public.secoto_recouvrement_liste("), sql.indexOf("function public.secoto_equipe_relance("));
  assert.match(corps, /'impayes_cents', coalesce\(\(select sum\(l\.montant_cents\) from secoto_private\.recouvrement_lignes\(\) l where l\.statut = 'retard'\)/);
  assert.equal((corps.match(/sum\(/g) || []).length, 1);
});

test("192 : le commercial ne voit jamais le prix client d'une mission sans transporteur", () => {
  const corps = sql.slice(sql.indexOf("function public.secoto_commercial_sans_transporteur("), sql.indexOf("function public.secoto_commercial_proposer_transporteur("));
  assert.doesNotMatch(corps, /client_price/);
  assert.match(corps, /'budget_transporteur_cents'/);
});

test("192 : commission = % de la marge SECOTO, jamais du prix total ; « converti » exige une commande", () => {
  assert.match(sql, /v_marge := greatest\(coalesce\(v_o\.client_price_cents, 0\) - coalesce\(v_o\.partner_pay_cents, 0\), 0\);/);
  assert.match(sql, /floor\(v_marge \* v_pct \/ 100\)/);
  assert.match(sql, /Pas encore de réservation pour ce client/);
});

test("192 : marquer payé ne débite jamais la carte et refuse si un montant est encore bloqué", () => {
  assert.match(sql, /debit_a_livraison = false/);
  assert.match(sql, /if v_payment\.empreinte_statut = 'ok' then/);
});

test("192 : un rôle d'équipe ne voit que son espace (retour anticipé dans App.jsx)", () => {
  assert.match(app, /if \(estRoleEquipe\(account\.role\)\) \{\s*return \(/);
  assert.match(app, /account\.role === "recouvrement" \? <EspaceRecouvrement \/> : <EspaceCommercial \/>/);
  assert.ok(app.indexOf("if (estRoleEquipe(account.role))") < app.indexOf('if (account.role === "broker" || vueApporteurTransporteur)'));
  assert.equal(estRoleEquipe("recouvrement"), true);
  assert.equal(estRoleEquipe("admin"), false);
});

test("192 : filtres et libellés du recouvrement", () => {
  const l = [{ statut: "retard", jours_retard: 9 }, { statut: "attente", livre: false }, { statut: "paye" }];
  assert.equal(filtrerRecouvrement(l, "impayes").length, 2);
  assert.equal(filtrerRecouvrement(l, "retard").length, 1);
  assert.equal(filtrerRecouvrement(l, "payes").length, 1);
  assert.equal(libelleStatutRecouvrement(l[0]), "En retard · 9 jours");
  assert.equal(libelleStatutRecouvrement(l[1]), "Course en cours");
  assert.equal(euros(33000), "330 €");
});

test("192 : messages prêts à envoyer", () => {
  const m = messageRelanceRecouvrement({ cible: "commande", ref: "CMD-1", trajet: "A → B", montant_cents: 34915 },
    { titulaire: "T", iban: "FR76 X", bic: "B" });
  assert.match(m, /349,15 €/);
  assert.match(m, /IBAN : FR76 X/);
  assert.match(m, /Payer maintenant/);
  assert.doesNotMatch(messageRelanceRecouvrement({ cible: "mission", ref: "MIS-1" }, {}), /Payer maintenant/);
  const d = messageRelanceDevis({ trajet: "Paris → Lyon", prix_cents: 41611 });
  assert.match(d, /empreinte bancaire/);
  assert.doesNotMatch(d, /0 € à la réservation/);
  assert.equal(prixEnCentimes("450,5"), 45050);
  assert.equal(prixEnCentimes("abc"), null);
});

test("192 : SMS « contact du transporteur » pré-rempli", () => {
  assert.equal(texteSmsContactTransporteur("BAD MOTORS", "07 66 57 38 60"),
    "Bonjour, pour le suivi de votre véhicule, contactez directement votre transporteur BAD MOTORS au 07 66 57 38 60. L'équipe SECOTO");
  const lien = lienSmsContactTransporteur({ client_tel: "+33645140382", transporteur: "BAD MOTORS", transporteur_tel: "0766573860" }, { apple: true });
  assert.match(lien, /^sms:\+?33645140382&body=Bonjour/);
  assert.equal(lienSmsContactTransporteur({ client_tel: "", transporteur_tel: "1" }), null);
  assert.match(app, /<SmsContactTransporteur contact=\{smsContacts\[mission\.id\]\}/);
});
