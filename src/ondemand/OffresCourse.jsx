// 167 : dans Piloter — qui a reçu la course, retirer la course à un
// transporteur précis (il n'est plus sollicité, rediffusions comprises), et
// écrire aux inscrits pas encore validés du bon type de véhicule.
import { useCallback, useEffect, useState } from "react";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents, formatDateTime } from "../lib/onDemand";
import { telephoneLisible } from "../lib/contactDevis";

const STATUT_OFFRE = {
  sent: "Proposition en cours", accepted: "Acceptée", declined: "A refusé", expired: "Sans réponse",
  lost: "Course prise par un autre", withdrawn: "Retirée", voided: "Annulée",
};

export default function OffresCourse({ order }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [nonValides, setNonValides] = useState(null);
  const [mot, setMot] = useState("");
  const recherche = ["searching_partner", "no_partner"].includes(order.status);

  const load = useCallback(() => admin.offresCourse(order.id).then(setData).catch((e) => setError(humanizeError(e))), [order.id]);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function run(work, ok) {
    setBusy(true); setError(""); setMessage("");
    try {
      const r = await work();
      setMessage(typeof ok === "function" ? ok(r) : ok);
      await load();
      return r;
    } catch (e) {
      setError(humanizeError(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  function retirer(o) {
    const motif = window.prompt(`Retirer la course à ${o.transporteur} ? Motif (interne) :`, "");
    if (motif === null || motif.trim().length < 3) return;
    const prevenir = window.confirm(`Prévenir ${o.transporteur} par notification ?\nOK = prévenir (« mission plus disponible, aucune pénalité »)\nAnnuler = retirer sans le prévenir`);
    run(() => admin.retirerPartenaire(order.id, o.partner_id, motif.trim(), prevenir),
      `Course retirée à ${o.transporteur}. Il ne la recevra plus, même en cas de rediffusion.`);
  }

  if (!data) return error ? <div className="alert error">{error}</div> : <p className="muted">Chargement des transporteurs…</p>;

  return (
    <details className="applications-box">
      <summary><strong>Transporteurs sur cette course</strong> ({data.offres?.length || 0}{data.exclus?.length ? `, ${data.exclus.length} retiré(s)` : ""})</summary>
      {error && <div className="alert error" role="alert">{error}</div>}
      {message && <div className="alert success" role="status">{message}</div>}
      {!data.offres?.length ? <p className="muted">Aucun transporteur n’a encore reçu cette course.</p> : (
        <ul className="od-anomalies">
          {data.offres.map((o) => (
            <li key={o.offer_id}>
              <strong>{o.transporteur}</strong>
              {o.telephone && <> · <a href={`tel:${o.telephone}`}>{telephoneLisible(o.telephone)}</a></>}
              {" · "}{STATUT_OFFRE[o.statut] || o.statut} · {formatCents(o.partenaire_cents)} · tour {o.tour}
              {o.statut === "sent" && o.expire ? ` · jusqu’au ${formatDateTime(o.expire)}` : ""}
              {o.statut !== "accepted" && o.partner_id !== order.lock_partner_id && (
                <> {" "}<button className="btn ghost small" type="button" disabled={busy} onClick={() => retirer(o)}>Retirer la course</button></>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.exclus?.length > 0 && (
        <>
          <h4>Retirés de cette course</h4>
          <ul className="od-anomalies">
            {data.exclus.map((x) => (
              <li key={x.partner_id}>
                <strong>{x.transporteur}</strong> · {formatDateTime(x.le)}{x.motif ? ` · « ${x.motif} »` : ""}{" "}
                <button className="btn ghost small" type="button" disabled={busy}
                  onClick={() => run(() => admin.retablirPartenaire(order.id, x.partner_id), `${x.transporteur} pourra de nouveau recevoir la course à la prochaine diffusion.`)}>Rétablir</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {recherche && (
        <div className="card-section">
          <h4>Inscrits pas encore validés</h4>
          <p className="muted">
            Transporteurs inscrits ({order.mode === "convoyage" ? "convoyeurs" : "plateau"}) dont le compte n’est pas encore validé.
            Ils reçoivent un e-mail avec la mission, une invitation à ajouter leurs documents et votre numéro. Un seul e-mail par transporteur et par course.
          </p>
          {!nonValides ? (
            <button className="btn ghost small" type="button" disabled={busy}
              onClick={() => run(() => admin.emailNonValides(order.id, false), (r) => `${r?.destinataires?.length || 0} inscrit(s) trouvé(s).`).then((r) => r && setNonValides(r.destinataires || []))}>
              Voir qui recevrait l’e-mail
            </button>
          ) : nonValides.length === 0 ? <p className="muted">Personne à prévenir.</p> : (
            <>
              <ul className="od-anomalies">
                {nonValides.map((d, i) => (
                  <li key={`${d.nom}-${i}`}>{d.nom || "Sans nom"} · {d.ville || "ville inconnue"} · {d.type}{d.deja_ecrit ? " · déjà prévenu" : ""}</li>
                ))}
              </ul>
              <label className="field"><span>Un mot à ajouter (facultatif)</span>
                <input value={mot} maxLength={300} onChange={(e) => setMot(e.target.value)} />
              </label>
              <button className="btn primary small" type="button" disabled={busy}
                onClick={() => window.confirm(`Envoyer l’e-mail à ${nonValides.filter((d) => !d.deja_ecrit).length} inscrit(s) ?`)
                  && run(() => admin.emailNonValides(order.id, true, mot.trim() || null), (r) => `${r?.emails || 0} e-mail(s) envoyé(s).`)
                    .then((r) => r && setNonValides(r.destinataires || []))}>
                Envoyer l’e-mail
              </button>
            </>
          )}
        </div>
      )}
    </details>
  );
}
