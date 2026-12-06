// 165 : prix proposés par les transporteurs sur les courses en recherche.
// SECOTO accepte (la proposition de CE transporteur passe à son prix ; il
// confirme ensuite la mission) ou refuse (il est prévenu, l'offre reste au
// prix affiché). Le prix client ne change jamais.
import { useCallback, useEffect, useState } from "react";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents, formatDateTime } from "../lib/onDemand";
import { telephoneLisible } from "../lib/contactDevis";

const STATUT = { en_attente: "À décider", acceptee: "Accepté", refusee: "Refusé" };

export default function AdminPrixProposes() {
  const [liste, setListe] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(() => admin.prixProposes().then((l) => { setListe(l || []); }).catch((e) => setError(humanizeError(e))), []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function decider(p, accepter) {
    if (accepter && p.marge_si_accepte_cents < 0) { setError("Ce prix dépasse le prix payé par le client."); return; }
    setBusy(p.offer_id); setError(""); setMessage("");
    try {
      await admin.deciderPrix(p.offer_id, accepter);
      setMessage(accepter
        ? `Prix de ${formatCents(p.prix_propose_cents)} accepté : ${p.transporteur} est prévenu et peut confirmer la mission.`
        : `Prix refusé : ${p.transporteur} est prévenu.`);
      await load();
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setBusy(null);
    }
  }

  if (!liste || liste.length === 0) return error ? <div className="alert error" role="alert">{error}</div> : null;
  return (
    <section className="od-prix-proposes" style={{ marginBottom: 18 }}>
      <h3>Prix proposés par les transporteurs</h3>
      {error && <div className="alert error" role="alert">{error}</div>}
      {message && <div className="alert success" role="status">{message}</div>}
      {liste.map((p) => {
        const attente = p.statut === "en_attente";
        return (
          <article className="mission-card" key={p.offer_id}>
            <div className="card-top">
              <span className="badge">{p.public_ref}</span>
              <span className={`od-pill ${attente ? "is-warn" : p.statut === "acceptee" ? "is-ok" : ""}`}>{STATUT[p.statut] || p.statut}</span>
            </div>
            <h3>{p.trajet}</h3>
            <p>{p.mode === "plateau" ? "Plateau" : "Convoyage"} · {p.vehicule || "Véhicule"} · prise en charge {formatDateTime(p.pickup_at)}</p>
            <p>
              <strong>{p.transporteur}</strong>{p.telephone ? <> · <a href={`tel:${p.telephone}`}>{telephoneLisible(p.telephone)}</a></> : null}
              {" "}propose <strong>{formatCents(p.prix_propose_cents)}</strong> (offre à {formatCents(p.offre_cents)}).
            </p>
            {p.message && <p className="muted">« {p.message} »</p>}
            <p>
              Prix client {formatCents(p.client_price_cents)} · marge si accepté{" "}
              <strong style={{ color: p.marge_si_accepte_cents < 0 ? "var(--danger, #c0392b)" : undefined }}>{formatCents(p.marge_si_accepte_cents)}</strong>
            </p>
            {attente && !p.ouverte && <p className="muted">La mission n’est plus ouverte pour ce transporteur (attribuée, annulée ou proposition expirée).</p>}
            {attente && (
              <div className="actions-row">
                <button className="btn primary small" type="button" disabled={busy === p.offer_id || !p.ouverte || p.marge_si_accepte_cents < 0} onClick={() => decider(p, true)}>Accepter ce prix</button>
                <button className="btn ghost small" type="button" disabled={busy === p.offer_id} onClick={() => decider(p, false)}>Refuser</button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
