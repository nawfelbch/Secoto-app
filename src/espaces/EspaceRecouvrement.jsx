import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { BANK_DEFAULTS } from "../lib/documents";
import { copyToClipboard } from "../lib/missionMessage";
import {
  FILTRES_RECOUVREMENT, aujourdhui, dateCourte, equipeApi, euros, filtrerRecouvrement,
  STATUTS_COMMISSION, libelleStatutRecouvrement, lienTel, messageLienPaiement, messageRelanceRecouvrement,
} from "../lib/equipe";
import { buildSmsUrl } from "../lib/missionMessage";
import { BarreBas, FeuilleBas, FormRelance } from "./EquipeUI";

// ============================================================================
// SECOTO 192 — Espace Recouvrement : ce que les clients doivent, en un coup
// d'œil. Une carte par course, impayés en haut. Seul total : les impayés en cours.
// ============================================================================
const api = equipeApi(supabase);
const MODES = [
  { key: "virement", label: "Virement" },
  { key: "especes", label: "Espèces" },
  { key: "carte", label: "Carte" },
  { key: "autre", label: "Autre" },
];

export default function EspaceRecouvrement({ embarque = false }) {
  const [donnees, setDonnees] = useState(null);
  const [filtre, setFiltre] = useState("impayes");
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");
  const [feuille, setFeuille] = useState(null);
  const [relance, setRelance] = useState({ date: aujourdhui(), note: "" });
  const [occupe, setOccupe] = useState(false);
  const [commissions, setCommissions] = useState(null);

  const charger = useCallback(async () => {
    try { setDonnees(await api.recouvrement()); setErreur(""); }
    catch (e) { setErreur(humanizeError(e)); }
  }, []);
  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t); }, [charger]);

  const lignes = useMemo(() => donnees?.lignes || [], [donnees]);
  const visibles = filtre === "commissions" ? [] : filtrerRecouvrement(lignes, filtre);
  const items = [
    ...FILTRES_RECOUVREMENT.map((f) => ({ ...f, compte: filtrerRecouvrement(lignes, f.key).length })),
    { key: "commissions", label: "Mes com." },
  ];

  // 193 — ses commissions : 10 % de la marge SECOTO des courses en retard récupérées.
  useEffect(() => {
    if (filtre !== "commissions") return undefined;
    let vivant = true;
    api.mesCommissionsRecouvrement()
      .then((r) => { if (vivant) setCommissions(r); })
      .catch((e) => { if (vivant) setErreur(humanizeError(e)); });
    return () => { vivant = false; };
  }, [filtre]);

  // 193 — lien de paiement lié à la course (carte), avec l'IBAN pour le virement.
  async function creerLien(ligne) {
    setOccupe(true); setErreur("");
    try {
      const lien = await api.lienPaiement(ligne.cible, ligne.id);
      setFeuille({ type: "lien", ligne, lien, message: messageLienPaiement(ligne, lien, BANK_DEFAULTS) });
    } catch (e) { setErreur(humanizeError(e)); }
    finally { setOccupe(false); }
  }

  async function copierTexte(texte, message) {
    const ok = await copyToClipboard(texte);
    setInfo(ok ? message : "Impossible de copier sur cet appareil.");
  }

  async function copier(ligne) {
    const ok = await copyToClipboard(messageRelanceRecouvrement(ligne, BANK_DEFAULTS));
    setInfo(ok ? "Message copié : collez-le dans un SMS ou un e-mail." : "Impossible de copier sur cet appareil.");
  }

  async function action(fn, message) {
    setOccupe(true); setErreur("");
    try { await fn(); setFeuille(null); setInfo(message); await charger(); }
    catch (e) { setErreur(humanizeError(e)); }
    finally { setOccupe(false); }
  }

  return (
    <div className={`eq-espace ${embarque ? "eq-embarque" : ""}`}>
      <section className="eq-total" aria-live="polite">
        <span className="eq-total-label">Impayés en cours</span>
        <strong className="eq-total-montant">{donnees ? euros(donnees.impayes_cents) : "…"}</strong>
        <span className="eq-total-aide">Courses livrées et non réglées après la date prévue</span>
      </section>
      {erreur && <div className="alert error" role="alert">{erreur}</div>}
      {info && <div className="alert success" role="status" onClick={() => setInfo("")}>{info}</div>}
      {!donnees && !erreur && <p className="muted eq-vide">Chargement…</p>}
      {donnees && visibles.length === 0 && (
        filtre !== "commissions" && <p className="muted eq-vide">{filtre === "payes" ? "Aucune course payée ces 90 derniers jours." : "Rien à relancer pour le moment. 🎉"}</p>
      )}
      {filtre === "commissions" && (
        <section className="eq-commissions">
          <p className="muted">
            Vous touchez {commissions ? String(commissions.pct).replace(".", ",") : "10"} % de la marge SECOTO de chaque course en retard
            que vous récupérez : marquée payée par vous, ou payée par le client avec le lien que vous lui avez envoyé.
          </p>
          {!commissions && <p className="muted eq-vide">Chargement…</p>}
          {commissions && commissions.lignes.length === 0 && <p className="muted eq-vide">Aucune commission pour le moment.</p>}
          <ul className="eq-liste">
            {(commissions?.lignes || []).map((c) => (
              <li key={c.id} className="eq-carte">
                <div className="eq-carte-haut">
                  <span className={`eq-badge eq-badge-${c.statut}`}>{STATUTS_COMMISSION[c.statut]}</span>
                  <span className="eq-ref">{c.ref} · {dateCourte(c.created_at)}</span>
                </div>
                <div className="eq-carte-ligne">
                  <span className="eq-detail">{c.origine === "lien" ? "Payée avec votre lien" : "Marquée payée par vous"}</span>
                  <strong className="eq-montant">{euros(c.montant_cents)}</strong>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ul className="eq-liste">
        {visibles.map((l) => (
          <li key={`${l.cible}-${l.id}`} className={`eq-carte eq-${l.statut}`}>
            <div className="eq-carte-haut">
              <span className={`eq-badge eq-badge-${l.statut}`}>{libelleStatutRecouvrement(l)}</span>
              <span className="eq-ref">{l.ref}</span>
            </div>
            <div className="eq-carte-ligne">
              <strong className="eq-client">{l.client || "Client"}</strong>
              <strong className="eq-montant">{euros(l.montant_cents)}</strong>
            </div>
            <p className="eq-detail">{l.trajet} · {dateCourte(l.course_le)}</p>
            <p className="eq-detail">{l.telephone || "Pas de téléphone"}{l.email ? ` · ${l.email}` : ""}</p>
            {(l.derniere_relance || l.note) && (
              <p className="eq-relance">Dernière relance : {dateCourte(l.derniere_relance)}{l.note ? ` — ${l.note}` : ""}</p>
            )}
            <div className="eq-actions">
              {lienTel(l.telephone)
                ? <a className="btn ghost eq-gros" href={lienTel(l.telephone)}>Appeler</a>
                : <button className="btn ghost eq-gros" type="button" disabled>Appeler</button>}
              {l.statut !== "paye" && <>
                <button className="btn primary eq-gros" type="button" disabled={occupe} onClick={() => creerLien(l)}>
                  Lien de paiement
                </button>
                <button className="btn ghost eq-gros" type="button" onClick={() => copier(l)}>Copier la relance</button>
                <button className="btn ghost eq-gros" type="button"
                  onClick={() => { setRelance({ date: aujourdhui(), note: "" }); setFeuille({ type: "relance", ligne: l }); }}>
                  Noter une relance
                </button>
                <button className="btn primary eq-gros" type="button" onClick={() => setFeuille({ type: "paye", ligne: l })}>
                  Marquer payé
                </button>
              </>}
            </div>
          </li>
        ))}
      </ul>

      <BarreBas label="Filtres" items={items} actif={filtre} onChoisir={setFiltre} embarque={embarque} />

      {feuille?.type === "relance" && (
        <FeuilleBas titre={`Relance · ${feuille.ligne.client}`} onFermer={() => setFeuille(null)}>
          <FormRelance valeur={relance} onChange={setRelance} occupe={occupe}
            onValider={() => action(() => api.relance(feuille.ligne.cible, feuille.ligne.id, "recouvrement", relance.date, relance.note), "Relance enregistrée.")} />
        </FeuilleBas>
      )}
      {feuille?.type === "lien" && (
        <FeuilleBas titre={`Lien de paiement · ${feuille.ligne.client || feuille.ligne.ref}`} onFermer={() => setFeuille(null)}>
          <p className="muted">
            {feuille.lien.connexion
              ? "Course réservée dans l'app : le lien ouvre « Mes commandes », le client se connecte et touche « Payer maintenant »."
              : "Lien de paiement par carte pour cette course. Une fois payée, elle passe toute seule dans « Payés »."}
            {" "}Le message contient aussi l'IBAN pour un virement.
          </p>
          <p className="eq-lien-url">{feuille.lien.url}</p>
          <div className="eq-grille">
            <button type="button" className="btn primary eq-gros"
              onClick={() => copierTexte(feuille.message, "Message copié : collez-le dans un SMS ou un e-mail.")}>
              Copier le message
            </button>
            <a className="btn ghost eq-gros" href={buildSmsUrl(feuille.ligne.telephone, feuille.message)}>Envoyer par SMS</a>
            <button type="button" className="btn ghost eq-gros"
              onClick={() => copierTexte(feuille.lien.url, "Lien copié.")}>
              Copier le lien seul
            </button>
          </div>
        </FeuilleBas>
      )}
      {feuille?.type === "paye" && (
        <FeuilleBas titre={`${euros(feuille.ligne.montant_cents)} reçus de ${feuille.ligne.client} ?`} onFermer={() => setFeuille(null)}>
          <p className="muted">Choisissez comment le client a payé. La course passera dans « Payés ».</p>
          <div className="eq-grille">
            {MODES.map((m) => (
              <button key={m.key} type="button" className="btn primary eq-gros" disabled={occupe}
                onClick={() => action(() => api.marquerPaye(feuille.ligne.cible, feuille.ligne.id, m.key), "Course marquée payée.")}>
                {m.label}
              </button>
            ))}
          </div>
        </FeuilleBas>
      )}
    </div>
  );
}
