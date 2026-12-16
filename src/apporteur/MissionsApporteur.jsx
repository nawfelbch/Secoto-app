import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import {
  apporteurApi, centimesDepuisSaisie, correspondRecherche, euros,
  reglagesRepartition, repartitionCourse } from "../lib/apporteur";

// ============================================================================
// SECOTO 189 — Missions de l'apporteur : il voit les missions en recherche de
// transporteur, les attribue à un transporteur inscrit de son carnet au prix
// qu'il fixe, et suit ses missions (marge, versement).
// ============================================================================

const STATUTS = {
  searching_partner: "Recherche d'un transporteur",
  partner_locked: "Attribution en cours",
  partner_confirmed: "Attribuée",
  picked_up: "Véhicule enlevé",
  delivered: "Livrée",
  cancelled: "Annulée",
  no_partner: "Sans transporteur",
};
const TYPES_COMPTE = { vl: "Plateau VL", pl: "Porte-voitures PL", convoyeur: "Convoyeur" };
const VERSEMENTS = { to_pay: "Versement prévu", processing: "Versement en cours", paid: "Marge versée", failed: "Versement à vérifier", cancelled: "Annulé" };

function dateCourte(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

function Attribution({ mission, transporteurs, profil, onFait }) {
  const [q, setQ] = useState("");
  const [choix, setChoix] = useState("");
  const [prix, setPrix] = useState(() => (mission.propre ? "" : String((mission.remuneration_cents / 100).toFixed(2)).replace(".", ",")));
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  const liste = useMemo(
    () => transporteurs.filter((t) => (mission.propre || !t.moi) && correspondRecherche(t, q)),
    [transporteurs, mission.propre, q],
  );
  const prixCents = mission.propre ? mission.remuneration_cents : centimesDepuisSaisie(prix);
  const rep = !mission.propre && prixCents ? repartitionCourse(mission.remuneration_cents, prixCents, reglagesRepartition(profil)) : null;
  const prixOk = mission.propre || (prixCents && prixCents >= 100 && prixCents <= mission.remuneration_cents);

  async function valider() {
    setBusy(true); setErreur("");
    try {
      const r = await apporteurApi.attribuer(supabase, mission.id, choix, prixCents);
      onFait(r?.result === "disponible"
        ? "Transporteur positionné : la mission lui est attribuée dès que le client garantit son paiement."
        : "Mission attribuée à votre transporteur.");
    } catch (err) {
      setErreur(humanizeError(err, "Attribution impossible."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="applications-box">
      <label className="field">
        <span>Rechercher un transporteur de votre carnet</span>
        <input type="search" value={q} placeholder="Nom, téléphone…" onChange={(e) => setQ(e.target.value)} />
      </label>
      {liste.length === 0 && (
        <p className="muted">Aucun transporteur inscrit ne correspond. Ajoutez-le dans « Mon carnet » et invitez-le : il doit être inscrit et vérifié sur SECOTO.</p>
      )}
      <div className="apporteur-choix" role="radiogroup" aria-label="Transporteur">
        {liste.map((t) => (
          <label key={t.id} className={`apporteur-choix-ligne${choix === t.id ? " is-selected" : ""}`}>
            <input type="radio" name={`t-${mission.id}`} value={t.id} checked={choix === t.id} onChange={() => setChoix(t.id)} />
            <span>
              <strong>{t.moi ? "Moi-même" : t.nom}</strong>
              <small className="muted"> · {TYPES_COMPTE[t.type] || "Transporteur"}</small>
              {!t.verifie && <small className="od-pill is-warn"> Pas encore vérifié</small>}
              {!t.paiements_actifs && <small className="od-pill is-warn"> Paiements à activer : sa part vous sera versée</small>}
            </span>
          </label>
        ))}
      </div>
      {mission.propre ? (
        <p className="muted">Votre mission : le transporteur reçoit {euros(mission.remuneration_cents)}, comme fixé à la création.</p>
      ) : (
        <>
          <label className="field">
            <span>Prix pour votre transporteur (€, au plus {euros(mission.remuneration_cents)})</span>
            <input inputMode="decimal" value={prix} onChange={(e) => setPrix(e.target.value)} />
          </label>
          {rep && prixOk && (
            <p className="muted">
              Votre marge : {euros(rep.margeBruteCents)} − part SECOTO {euros(rep.partSecotoCents)} = <strong>{euros(rep.margeApporteurCents)}</strong>, versée sur votre compte de paiement après la livraison.
            </p>
          )}
          {prix && !prixOk && <p className="alert error">Le prix doit être compris entre 1 € et {euros(mission.remuneration_cents)}.</p>}
        </>
      )}
      {erreur && <p className="alert error" role="alert">{erreur}</p>}
      <div className="actions-row">
        <button className="btn primary small" type="button" disabled={busy || !choix || !prixOk} onClick={valider}>
          {busy ? "Attribution…" : "Attribuer la mission"}
        </button>
      </div>
    </div>
  );
}

export default function MissionsApporteur({ profil }) {
  const [donnees, setDonnees] = useState(null);
  const [transporteurs, setTransporteurs] = useState([]);
  const [ouverte, setOuverte] = useState("");
  const [message, setMessage] = useState("");
  const [erreur, setErreur] = useState("");

  const charger = useCallback(async () => {
    try {
      const [m, t] = await Promise.all([apporteurApi.missions(supabase), apporteurApi.transporteurs(supabase)]);
      setDonnees(m);
      setTransporteurs(t || []);
      setErreur("");
    } catch (err) {
      setErreur(humanizeError(err, "Missions indisponibles."));
    }
  }, []);
  useEffect(() => { queueMicrotask(charger); }, [charger]);

  const operationnel = profil?.valide && profil?.documents_ok;

  return (
    <>
      {message && <p className="alert success" role="status">{message}</p>}
      {erreur && <p className="alert error">{erreur}</p>}
      {profil && !operationnel && (
        <p className="alert">
          Pour attribuer une mission, SECOTO doit avoir validé votre compte, votre Kbis et votre attestation d'assurance RC pro (onglet « Mes documents »).
        </p>
      )}
      <div className="panel">
        <h3>Missions à pourvoir</h3>
        <p className="muted">Attribuez-les à un transporteur inscrit de votre carnet, au prix que vous fixez. Votre marge est la différence avec la rémunération prévue.</p>
        <div className="actions-row"><button className="btn ghost small" type="button" onClick={charger}>Actualiser</button></div>
        {donnees === null && !erreur && <p className="muted">Chargement…</p>}
        {donnees?.disponibles?.length === 0 && <p className="muted">Aucune mission à pourvoir pour le moment.</p>}
        <div className="cards">
          {donnees?.disponibles?.map((m) => (
            <article className="mission-card" key={m.id}>
              <div className="card-top">
                <span className="badge">{m.ref}</span>
                <span className="od-pill">{m.mode === "plateau" ? "Plateau" : "Convoyage"}</span>
                {m.propre && <span className="od-pill is-ok">Votre mission</span>}
                <span className={`od-pill ${m.paiement_garanti ? "is-ok" : "is-warn"}`}>{m.paiement_garanti ? "Paiement garanti" : "Paiement à garantir par le client"}</span>
              </div>
              <h3>{m.depart} {m.depart_cp ? `(${String(m.depart_cp).slice(0, 2)})` : ""} → {m.arrivee} {m.arrivee_cp ? `(${String(m.arrivee_cp).slice(0, 2)})` : ""}</h3>
              <p className="muted">
                Enlèvement {dateCourte(m.pickup_at)} · {m.vehicule || m.gabarit || "véhicule"}{m.roulant ? "" : " · non roulant"}
              </p>
              <p>Rémunération transporteur prévue : <strong>{euros(m.remuneration_cents)}</strong></p>
              {operationnel && (
                <div className="actions-row">
                  <button className="btn ghost small" type="button" onClick={() => setOuverte(ouverte === m.id ? "" : m.id)}>
                    {ouverte === m.id ? "Fermer" : "Attribuer à mon transporteur"}
                  </button>
                </div>
              )}
              {ouverte === m.id && (
                <Attribution mission={m} transporteurs={transporteurs} profil={profil}
                  onFait={(t) => { setMessage(t); setOuverte(""); charger(); }} />
              )}
            </article>
          ))}
        </div>
      </div>

      {donnees?.liens?.length > 0 && (
        <div className="panel">
          <h3>Liens envoyés, en attente de réservation</h3>
          <div className="cards">
            {donnees.liens.map((l) => (
              <article className="mission-card" key={l.id}>
                <h3>{l.depart} → {l.arrivee}</h3>
                <p className="muted">Prix client {euros(l.prix_client_cents)} · transporteur {euros(l.transporteur_cents)} · votre marge {euros(l.marge_apporteur_cents)}</p>
                <p className="muted">Valable jusqu'au {l.valable_jusqu_au ? new Date(l.valable_jusqu_au).toLocaleDateString("fr-FR") : "—"}</p>
              </article>
            ))}
          </div>
        </div>
      )}

      <div className="panel">
        <h3>Mes missions apporteur</h3>
        {donnees?.miennes?.length === 0 && <p className="muted">Aucune mission pour le moment.</p>}
        <div className="cards">
          {donnees?.miennes?.map((m) => (
            <article className="mission-card" key={m.id}>
              <div className="card-top">
                <span className="badge">{m.ref}</span>
                <span className="od-pill">{STATUTS[m.statut] || m.statut}</span>
                {m.versement && <span className={`od-pill ${m.versement === "paid" ? "is-ok" : "is-warn"}`}>{VERSEMENTS[m.versement] || m.versement}</span>}
              </div>
              <h3>{m.depart} → {m.arrivee}</h3>
              <p className="muted">
                {m.transporteur ? `Transporteur : ${m.transporteur} · ` : ""}
                {m.prix_client_cents ? `Prix client ${euros(m.prix_client_cents)} · ` : ""}
                Transporteur {euros(m.transporteur_cents)}
              </p>
              {m.marge_apporteur_cents != null && <p>Votre marge : <strong>{euros(m.marge_apporteur_cents)}</strong></p>}
            </article>
          ))}
        </div>
      </div>
    </>
  );
}
