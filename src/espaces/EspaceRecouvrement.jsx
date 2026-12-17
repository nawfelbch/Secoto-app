import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { BANK_DEFAULTS } from "../lib/documents";
import { copyToClipboard } from "../lib/missionMessage";
import {
  FILTRES_RECOUVREMENT, aujourdhui, dateCourte, equipeApi, euros, filtrerRecouvrement,
  libelleStatutRecouvrement, lienTel, messageRelanceRecouvrement } from "../lib/equipe";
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

  const charger = useCallback(async () => {
    try { setDonnees(await api.recouvrement()); setErreur(""); }
    catch (e) { setErreur(humanizeError(e)); }
  }, []);
  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t); }, [charger]);

  const lignes = useMemo(() => donnees?.lignes || [], [donnees]);
  const visibles = filtrerRecouvrement(lignes, filtre);
  const items = FILTRES_RECOUVREMENT.map((f) => ({ ...f, compte: filtrerRecouvrement(lignes, f.key).length }));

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
        <p className="muted eq-vide">{filtre === "payes" ? "Aucune course payée ces 90 derniers jours." : "Rien à relancer pour le moment. 🎉"}</p>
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
