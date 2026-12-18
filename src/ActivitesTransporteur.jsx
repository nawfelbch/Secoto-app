import { useState } from "react";
import { supabase } from "./supabaseClient";
import { humanizeError } from "./lib/humanError";
import { libellesActivites } from "./lib/transporteursAdmin";

// ============================================================================
// SECOTO 194 — Admin › Transporteurs : activités d'un transporteur.
// Type principal + activités en plus (convoyage, camion plateau, apporteur).
// Seul l'admin les règle ; la diffusion des missions en tient compte.
// ============================================================================
const TYPES = [
  { value: "convoyeur", label: "Convoyeur" },
  { value: "vl", label: "Plateau VL" },
  { value: "pl", label: "Porte-voitures PL" },
];

export default function ActivitesTransporteur({ transporteur, onEnregistre }) {
  const [ouvert, setOuvert] = useState(false);
  const [type, setType] = useState(transporteur.transporterType || "vl");
  const [aussiConvoyage, setAussiConvoyage] = useState(Boolean(transporteur.aussiConvoyage));
  const [aussiPlateau, setAussiPlateau] = useState(transporteur.aussiPlateau || "");
  const [apporteur, setApporteur] = useState(Boolean(transporteur.apporteur));
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState("");

  function ouvrir() {
    setType(transporteur.transporterType || "vl");
    setAussiConvoyage(Boolean(transporteur.aussiConvoyage));
    setAussiPlateau(transporteur.aussiPlateau || "");
    setApporteur(Boolean(transporteur.apporteur));
    setMessage("");
    setOuvert(true);
  }

  async function enregistrer() {
    setOccupe(true); setMessage("");
    const { error } = await supabase.rpc("secoto_admin_transporteur_activites", {
      p_id: transporteur.id, p_type: type,
      p_aussi_convoyage: type !== "convoyeur" && aussiConvoyage,
      p_aussi_plateau: type === "convoyeur" ? (aussiPlateau || null) : null,
      p_apporteur: apporteur,
    });
    setOccupe(false);
    if (error) { setMessage(humanizeError(error)); return; }
    setOuvert(false);
    onEnregistre?.();
  }

  const libelles = libellesActivites(transporteur);
  return (
    <div className="activites-transporteur">
      <p style={{ margin: "6px 0" }}>
        <strong>Activités :</strong> {libelles.length ? libelles.join(" · ") : "—"}
      </p>
      {!ouvert && (
        <button type="button" className="btn ghost small" onClick={ouvrir}>Modifier les activités</button>
      )}
      {ouvert && (
        <div className="card-section">
          <label className="field"><span>Activité principale</span>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          {type === "convoyeur" ? (
            <label className="field"><span>A aussi un camion plateau</span>
              <select value={aussiPlateau} onChange={(e) => setAussiPlateau(e.target.value)}>
                <option value="">Non</option>
                <option value="vl">Oui, plateau VL</option>
                <option value="pl">Oui, porte-voitures PL</option>
              </select>
            </label>
          ) : (
            <label className="preference-card">
              <input type="checkbox" checked={aussiConvoyage} onChange={(e) => setAussiConvoyage(e.target.checked)} />
              <span>Fait aussi du convoyage</span>
            </label>
          )}
          <label className="preference-card">
            <input type="checkbox" checked={apporteur} onChange={(e) => setApporteur(e.target.checked)} />
            <span>Apporteur d'affaires (espace apporteur validé)</span>
          </label>
          {message && <p className="alert error" role="alert">{message}</p>}
          <div className="actions-row">
            <button type="button" className="btn primary small" disabled={occupe} onClick={enregistrer}>
              {occupe ? "Enregistrement…" : "Enregistrer"}
            </button>
            <button type="button" className="btn ghost small" disabled={occupe} onClick={() => setOuvert(false)}>Annuler</button>
          </div>
        </div>
      )}
    </div>
  );
}
