// SECOTO 110 — Où les visiteurs abandonnent-ils le formulaire de devis ?
// Visites anonymes (sans compte), par jour et par provenance.
import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { GROUPES_VISITE } from "../lib/sourcesProvenance";
import { classementVisites } from "../lib/classementVisites";

const COLONNES = [
  ["arrivee", "Arrivée"], ["interaction", "Touche la page"], ["adresse_saisie", "Tape une adresse"], ["adresse_choisie", "Choisit une adresse"], ["trajet", "Trajet validé"], ["vehicule", "Véhicule"], ["mode", "Mode"],
  ["dates", "Dates"], ["contact", "Contact"], ["prix", "Prix"], ["reserver", "Réserver"],
];
const SOURCES = GROUPES_VISITE;

/** Taux de passage de la colonne précédente à celle-ci (null si rien avant). */
function tauxPassage(etapes, i) {
  if (i === 0) return null;
  // 112 : le contact est facultatif ; le prix se compare aux visiteurs arrivés aux dates.
  const precedente = COLONNES[i][0] === "prix" ? "dates" : COLONNES[i - 1][0];
  const avant = Number(etapes?.[precedente] || 0);
  const ici = Number(etapes?.[COLONNES[i][0]] || 0);
  return avant > 0 ? Math.round((ici / avant) * 100) : null;
}

export default function EntonnoirPanel() {
  const [lignes, setLignes] = useState(null);
  const [erreur, setErreur] = useState("");
  const [jours, setJours] = useState(7);
  useEffect(() => {
    supabase.rpc("secoto_admin_entonnoir", { p_jours: jours })
      .then(({ data, error }) => { if (error) setErreur("Entonnoir indisponible (SQL 110 à coller dans Supabase ?)"); else setLignes(data || []); })
      .catch(() => setErreur("Entonnoir indisponible."));
  }, [jours]);
  if (erreur) return <p className="muted">{erreur}</p>;
  if (!lignes) return <p className="muted">Chargement…</p>;
  if (!lignes.length) return <p className="muted">Pas encore de visite comptée. Les chiffres apparaissent dès les premières visites.</p>;
  const classement = classementVisites(lignes);
  return (
    <div className="table-wrap" style={{ overflowX: "auto" }}>
      <div className="acq-periodes" role="group" aria-label="Période">
        {[7, 30, 90].map((p) => (
          <button key={p} type="button" className={jours === p ? "active" : ""} onClick={() => { setLignes(null); setJours(p); }}>{p} jours</button>
        ))}
      </div>
      <h4>Classement des visites ({jours} jours)</h4>
      <table className="entonnoir">
        <thead><tr><th>Provenance</th><th>Visites</th><th>Part</th><th>Voient un prix</th><th>Cliquent « Réserver »</th></tr></thead>
        <tbody>
          {classement.map((c) => (
            <tr key={c.source}>
              <td><strong>{SOURCES[c.source] || c.source}</strong></td>
              <td>{c.visites}</td>
              <td>{c.part} %</td>
              <td>{c.prix} <small className="muted">{c.tauxPrix != null ? `${c.tauxPrix} %` : ""}</small></td>
              <td>{c.reserver} <small className="muted">{c.tauxReserver != null ? `${c.tauxReserver} %` : ""}</small></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Depuis le 7/12, le site vitrine distingue ChatGPT, Bing, Facebook… Avant, ces visiteurs étaient comptés dans « Autres sites ».</p>
      <h4>Jour par jour</h4>
      <table className="entonnoir">
        <thead>
          <tr><th>Jour</th><th>Provenance</th>{COLONNES.map(([, l]) => <th key={l}>{l}</th>)}</tr>
        </thead>
        <tbody>
          {lignes.map((r) => (
            <tr key={`${r.jour}-${r.source}`}>
              <td>{new Date(`${r.jour}T12:00:00`).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</td>
              <td>{SOURCES[r.source] || r.source}</td>
              {COLONNES.map(([cle], i) => {
                const t = tauxPassage(r.etapes, i);
                return (
                  <td key={cle}>
                    <strong>{Number(r.etapes?.[cle] || 0)}</strong>
                    {t != null && <small className={t < 50 ? "entonnoir-fuite" : "muted"}> {t} %</small>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Visites sans compte. Le pourcentage indique la part des visiteurs de l’étape précédente qui ont atteint celle-ci (pour « Prix » : par rapport à « Dates », car le contact est facultatif ; « Contact » = coordonnées laissées) ; en rouge, plus de la moitié abandonne.{lignes.some((r) => r.etapes?.erreur_prix) ? " Des erreurs de calcul de prix ont été comptées : prévenez votre développeur." : ""}</p>
    </div>
  );
}
