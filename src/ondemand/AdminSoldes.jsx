// 166 : qui doit quoi, en un écran. SECOTO → transporteurs (versements à
// faire), transporteurs → SECOTO (sommes dues, retenues sinon sur le prochain
// versement), et les anomalies à vérifier. Aucun débit ni virement n'est lancé
// d'ici : on enregistre, on prévient, on trace.
import { useCallback, useEffect, useState } from "react";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents, formatDateTime } from "../lib/onDemand";
import { telephoneLisible } from "../lib/contactDevis";
import { centimes } from "../lib/adminAutonome";

const STATUT_VERSEMENT = { to_pay: "À payer", processing: "Transfert en cours", failed: "Échec" };

function Tel({ t }) {
  return t ? <> · <a href={`tel:${t}`}>{telephoneLisible(t)}</a></> : null;
}

export default function AdminSoldes() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({ order: "", montant: "", delai: "48", motif: "" });
  const [ouvert, setOuvert] = useState(null);

  const load = useCallback(() => admin.soldes().then(setData).catch((e) => setError(humanizeError(e))), []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function run(work, ok) {
    setBusy(true); setError(""); setMessage("");
    try { await work(); setMessage(ok); await load(); } catch (e) { setError(humanizeError(e)); } finally { setBusy(false); }
  }

  if (!data) return error ? <div className="alert error">{error}</div> : <p className="muted">Chargement…</p>;
  const t = data.totaux || {};
  const course = (data.courses || []).find((c) => c.order_id === form.order);

  return (
    <div className="od-soldes">
      {error && <div className="alert error" role="alert">{error}</div>}
      {message && <div className="alert success" role="status">{message}</div>}

      <div className="od-kpis">
        <div className="od-kpi"><span>SECOTO doit aux transporteurs</span><strong>{formatCents(t.secoto_doit_cents)}</strong></div>
        <div className="od-kpi"><span>Les transporteurs doivent à SECOTO</span><strong>{formatCents(t.transporteurs_doivent_cents)}</strong></div>
        <div className="od-kpi"><span>Versé sur 30 jours</span><strong>{formatCents(t.verse_30j_cents)}</strong></div>
      </div>

      <h3>À vérifier</h3>
      {!data.anomalies?.length ? <p className="muted">Rien d’anormal : tous les versements dus sont faits.</p> : (
        <ul className="od-anomalies">
          {data.anomalies.map((a, i) => (
            <li key={`${a.type}-${a.order_id}-${i}`} className={a.gravite === "1" ? "is-warn" : ""}>
              <strong>{a.public_ref}</strong> — {a.texte}
            </li>
          ))}
        </ul>
      )}

      <h3>SECOTO doit</h3>
      {!data.a_verser?.length ? <p className="muted">Aucun versement en attente.</p> : (
        <div className="cards">
          {data.a_verser.map((v) => (
            <article className="mission-card" key={v.id}>
              <div className="card-top"><span className="badge">{v.public_ref || "—"}</span><span className="od-pill is-warn">{STATUT_VERSEMENT[v.statut] || v.statut}</span></div>
              <p><strong>{formatCents(v.montant_cents)}</strong> à {v.transporteur}<Tel t={v.telephone} /></p>
              <p className="muted">Échéance {formatDateTime(v.echeance)} · paiement client : {v.paiement_client || "—"}{v.erreur ? ` · ${v.erreur}` : ""}</p>
              <div className="actions-row">
                <button className="btn ghost small" type="button" disabled={busy || v.statut === "processing"}
                  onClick={() => {
                    const ref = window.prompt(`Versement de ${formatCents(v.montant_cents)} à ${v.transporteur} fait à la main. Référence du virement ?`);
                    if (ref === null) return;
                    run(() => admin.markPayout(v.id, ref || "Virement manuel"), "Versement marqué réglé.");
                  }}>Déjà versé à la main</button>
              </div>
            </article>
          ))}
        </div>
      )}

      <h3>Les transporteurs doivent</h3>
      {!data.dettes?.length ? <p className="muted">Aucune somme due.</p> : (
        <div className="cards">
          {data.dettes.map((d) => (
            <article className="mission-card" key={d.id}>
              <div className="card-top"><span className="badge">{d.public_ref}</span><span className={`od-pill ${d.en_retard ? "is-warn" : ""}`}>{d.en_retard ? "En retard" : "À régler"}</span></div>
              <p><strong>{formatCents(d.reste_cents)}</strong> dus par {d.transporteur}<Tel t={d.telephone} /></p>
              <p className="muted">Avant le {formatDateTime(d.echeance)}{d.en_retard ? " · retenue sur son prochain versement, nouvelles missions suspendues" : " · sinon retenue sur son prochain versement"}</p>
              {d.note && <p className="muted">« {d.note} »</p>}
              <div className="actions-row">
                <button className="btn ghost small" type="button" disabled={busy}
                  onClick={() => window.confirm(`${formatCents(d.reste_cents)} bien reçus de ${d.transporteur} ?`) && run(() => admin.commissionReglee(d.id), "Somme enregistrée comme réglée. Le transporteur est prévenu.")}>Reçu</button>
                <button className="btn ghost small" type="button" disabled={busy}
                  onClick={() => {
                    const motif = window.prompt("Pourquoi annuler cette somme ? (ex. preuve de virement reçue)");
                    if (!motif || motif.trim().length < 3) return;
                    run(() => admin.detteAnnuler(d.id, motif.trim()), "Somme annulée. Le transporteur est prévenu.");
                  }}>Annuler</button>
              </div>
            </article>
          ))}
        </div>
      )}

      <details className="applications-box" open={ouvert === "dette"} onToggle={(e) => setOuvert(e.currentTarget.open ? "dette" : null)}>
        <summary><strong>Demander une somme à un transporteur</strong></summary>
        <p className="muted">
          Le transporteur reçoit une notification et voit la somme en rouge sur son écran, avec le motif, un bouton pour payer et un bouton pour envoyer sa preuve.
          Passé le délai, elle est retenue automatiquement sur son prochain versement.
        </p>
        <div className="form-grid">
          <label className="field"><span>Course</span>
            <select value={form.order} onChange={(e) => {
              const c = (data.courses || []).find((x) => x.order_id === e.target.value);
              setForm({ ...form, order: e.target.value, montant: c ? String((c.marge_cents / 100).toFixed(2)).replace(".", ",") : form.montant });
            }}>
              <option value="">Choisir une course…</option>
              {(data.courses || []).map((c) => <option key={c.order_id} value={c.order_id}>{c.public_ref} · {c.trajet} · {c.transporteur}</option>)}
            </select>
          </label>
          <label className="field"><span>Montant (€)</span><input inputMode="decimal" value={form.montant} onChange={(e) => setForm({ ...form, montant: e.target.value })} /></label>
          <label className="field"><span>Délai pour payer ou prouver</span>
            <select value={form.delai} onChange={(e) => setForm({ ...form, delai: e.target.value })}>
              <option value="24">24 h</option><option value="48">48 h</option><option value="72">3 jours</option><option value="168">7 jours</option>
            </select>
          </label>
          <label className="field"><span>Motif (affiché au transporteur)</span>
            <input value={form.motif} maxLength={300} placeholder="Marge de la course réglée en espèces, non reçue par SECOTO." onChange={(e) => setForm({ ...form, motif: e.target.value })} />
          </label>
        </div>
        {course && <p className="muted">Marge SECOTO de cette course : {formatCents(course.marge_cents)}.</p>}
        <div className="actions-row">
          <button className="btn primary small" type="button"
            disabled={busy || !form.order || !centimes(form.montant) || form.motif.trim().length < 5}
            onClick={() => window.confirm(`Demander ${form.montant} € à ${course?.transporteur || "ce transporteur"} ?`)
              && run(() => admin.detteAjouter(form.order, centimes(form.montant), Number(form.delai), form.motif.trim()), "Somme demandée : le transporteur est prévenu.")
                .then(() => setForm({ order: "", montant: "", delai: "48", motif: "" }))}>
            Demander la somme
          </button>
        </div>
      </details>
    </div>
  );
}
