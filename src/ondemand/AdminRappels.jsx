// 181 : demandes de rappel — « Pas le temps ? » (180, avant tout devis) et
// « Être rappelé » sous le prix (173). Les plus urgents en haut : « dès que
// possible » non traités d'abord. Un statut à cocher par demande.
import { useCallback, useEffect, useState } from "react";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents, formatDateTime } from "../lib/onDemand";
import { telephoneLisible } from "../lib/contactDevis";
import { aRappeler, libelleProvenance, libelleStatutRappel, MOMENT_LIBELLE, STATUTS_RAPPEL } from "../lib/rappels";

export default function AdminRappels() {
  const [liste, setListe] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => admin.rappels(60).then((d) => setListe(d || [])).catch((e) => setError(humanizeError(e))), []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function changer(id, statut) {
    setBusy(true); setError("");
    try { await admin.rappelStatut(id, statut); await load(); } catch (e) { setError(humanizeError(e)); } finally { setBusy(false); }
  }

  if (!liste) return error ? <div className="alert error">{error}</div> : <p className="muted">Chargement…</p>;
  return (
    <div className="od-rappels-admin">
      {error && <div className="alert error" role="alert">{error}</div>}
      <p className="muted">
        À rappeler : <strong>{aRappeler(liste)}</strong>. « Dès que possible » d’abord. Les demandes sans devis
        viennent du bouton « Pas le temps ? » du premier écran.
      </p>
      {liste.length === 0 && <p className="muted">Aucune demande de rappel sur les 60 derniers jours.</p>}
      <ul className="od-list">
        {liste.map((r) => (
          <li key={r.id} className={`od-card${r.statut === "a_rappeler" ? " od-card-urgent" : ""}`}>
            <div className="od-card-head">
              <strong>{MOMENT_LIBELLE[r.moment] || r.moment}</strong>
              <span className="muted">{formatDateTime(r.created_at)}</span>
            </div>
            <p>
              <a href={`tel:${r.telephone}`}>{telephoneLisible(r.telephone)}</a>
              {" · "}{libelleProvenance(r.source)}{r.gclid ? " (clic publicitaire)" : ""}
              {r.utm_campaign ? ` · campagne ${r.utm_campaign}` : ""}
              {r.canal === "app" ? " · app" : ""}
            </p>
            <p className="muted">
              {r.quote_id
                ? <>{r.devis_lie ? "Devis fait ensuite" : "Avec devis"}{r.trajet ? ` : ${r.trajet}` : ""}{r.prix_cents ? ` · ${formatCents(r.prix_cents)}` : ""} · réf. {String(r.quote_id).slice(0, 8)}</>
                : "Sans devis (prix à donner au téléphone)"}
            </p>
            <div className="od-rappel-moments" role="radiogroup" aria-label="Statut du rappel">
              {STATUTS_RAPPEL.map((s) => (
                <button key={s.cle} type="button" role="radio" aria-checked={r.statut === s.cle} disabled={busy}
                  className={`btn small ${r.statut === s.cle ? "primary" : "ghost"}`} onClick={() => changer(r.id, s.cle)}>
                  {s.libelle}
                </button>
              ))}
            </div>
            {r.traite_at && <small className="muted">{libelleStatutRappel(r.statut)} le {formatDateTime(r.traite_at)}{r.traite_par ? ` par ${r.traite_par}` : ""}</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}
