import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { apporteurApi, libelleType } from "../lib/apporteur";

// ============================================================================
// SECOTO 184 — Admin › Apporteurs : liste, carnets, réglages (commission,
// durée et part du rattachement, fenêtre de priorité), suspension.
// ============================================================================

const dateFr = (v) => (v ? new Date(v).toLocaleDateString("fr-FR") : "—");

function Reglages({ reglages, onSaved }) {
  const [f, setF] = useState(() => ({
    commission_pct: reglages?.commission_pct ?? 4,
    rattachement_jours: reglages?.rattachement_jours ?? 90,
    rattachement_pct: reglages?.rattachement_pct ?? 1,
    priority_window: Boolean(reglages?.priority_window),
  }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  async function enregistrer(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const v = await apporteurApi.adminReglages(supabase, {
        commission_pct: Number(f.commission_pct),
        rattachement_jours: Number(f.rattachement_jours),
        rattachement_pct: Number(f.rattachement_pct),
        priority_window: f.priority_window,
      });
      onSaved(v);
      setMsg({ ok: true, t: "Réglages enregistrés." });
    } catch (err) {
      setMsg({ ok: false, t: humanizeError(err, "Enregistrement impossible.") });
    } finally {
      setBusy(false);
    }
  }

  const maj = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  return (
    <form className="panel" onSubmit={enregistrer}>
      <h3>Réglages apporteurs</h3>
      <div className="form-grid">
        <label>Commission SECOTO par course (%)<input type="number" min="0" max="20" step="0.1" value={f.commission_pct} onChange={maj("commission_pct")} /></label>
        <label>Durée du rattachement (jours)<input type="number" min="0" max="730" step="1" value={f.rattachement_jours} onChange={maj("rattachement_jours")} /></label>
        <label>Part de l'apporteur sur les courses de ses rattachés (%)<input type="number" min="0" max="5" step="0.1" value={f.rattachement_pct} onChange={maj("rattachement_pct")} /></label>
        <label className="check-line"><input type="checkbox" checked={f.priority_window} onChange={maj("priority_window")} /> Fenêtre de priorité au carnet (désactivée par défaut)</label>
      </div>
      {msg && <p className={`alert ${msg.ok ? "success" : "error"}`}>{msg.t}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "…" : "Enregistrer"}</button>
    </form>
  );
}

function FicheApporteur({ a, onChange }) {
  const [carnet, setCarnet] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  const [taux, setTaux] = useState(a.commission_pct ?? "");

  async function maj(patch, confirmation) {
    if (confirmation && !window.confirm(confirmation)) return;
    setBusy(true); setErreur("");
    try { await apporteurApi.adminMaj(supabase, a.id, patch); onChange(); }
    catch (err) { setErreur(humanizeError(err, "Modification impossible.")); }
    finally { setBusy(false); }
  }

  async function voirCarnet() {
    if (carnet) { setCarnet(null); return; }
    try { setCarnet(await apporteurApi.adminCarnet(supabase, a.id)); }
    catch (err) { setErreur(humanizeError(err, "Carnet indisponible.")); }
  }

  return (
    <article className="mission-card">
      <div className="card-top">
        <strong>{a.nom}</strong>
        <span className={`od-pill ${a.suspendu ? "is-bad" : a.valide ? "is-ok" : "is-warn"}`}>{a.suspendu ? "Suspendu" : a.valide ? "Validé" : "À valider"}</span>
      </div>
      <p className="muted">
        {a.email}{a.phone ? ` · ${a.phone}` : ""}{a.siret ? ` · SIRET ${a.siret}` : " · SIRET non renseigné"}
      </p>
      <p className="muted">
        Inscrit le {dateFr(a.created_at)} · CGU apporteur {a.cgu_accepted_at ? `acceptées le ${dateFr(a.cgu_accepted_at)}` : "non acceptées"}
        {" · "}Carnet {a.carnet} · inscrits {a.inscrits} · rattachés {a.rattaches} · invitations SECOTO 24 h {a.invitations_24h ?? 0}
      </p>
      <div className="actions-row">
        <label className="inline-field">Commission (%)
          <input type="number" min="0" max="20" step="0.1" value={taux} placeholder="Taux global"
            onChange={(e) => setTaux(e.target.value)} style={{ width: 110 }} />
        </label>
        <button className="btn small ghost" type="button" disabled={busy}
          onClick={() => maj({ commission_pct: taux === "" ? null : Number(taux) })}>Appliquer</button>
        {/* 185 : la validation ouvre les SMS / e-mails envoyés au nom de SECOTO. */}
        {a.valide ? (
          <button className="btn small ghost" type="button" disabled={busy}
            onClick={() => maj({ valide: false }, "Retirer la validation ? L'apporteur ne pourra plus envoyer de SMS ni d'e-mail SECOTO.")}>Retirer la validation</button>
        ) : (
          <button className="btn small primary" type="button" disabled={busy}
            onClick={() => maj({ valide: true }, "Valider cet apporteur ? Il pourra faire envoyer des SMS et e-mails d'invitation au nom de SECOTO.")}>Valider</button>
        )}
        <button className="btn small ghost" type="button" onClick={voirCarnet}>{carnet ? "Masquer le carnet" : "Voir le carnet"}</button>
        {a.suspendu ? (
          <button className="btn small primary" type="button" disabled={busy} onClick={() => maj({ suspendu: false })}>Réactiver</button>
        ) : (
          <button className="btn small danger" type="button" disabled={busy}
            onClick={() => {
              const motif = window.prompt("Motif de la suspension (visible dans l'audit) :", "");
              if (motif !== null) maj({ suspendu: true, motif });
            }}>Suspendre</button>
        )}
      </div>
      {erreur && <p className="alert error">{erreur}</p>}
      {carnet && (
        <ul className="apporteur-carnet-admin">
          {carnet.length === 0 && <li className="muted">Carnet vide.</li>}
          {carnet.map((c, i) => (
            <li key={i}>
              <strong>{c.full_name}</strong> — {libelleType(c.transport_type)}
              {c.phone ? ` · ${c.phone}` : ""}{c.email ? ` · ${c.email}` : ""}
              {c.joined_at ? ` · inscrit le ${dateFr(c.joined_at)}` : ` · invitations ${c.invite_count}/3`}
              {c.rattache_jusqu_au ? ` · rattaché jusqu'au ${dateFr(c.rattache_jusqu_au)}` : ""}
              {c.deja_inscrit ? " · déjà connu de SECOTO (pas de rattachement)" : ""}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export default function ApporteursPanel() {
  const [data, setData] = useState(null);
  const [erreur, setErreur] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vivant = true;
    apporteurApi.adminListe(supabase)
      .then((d) => { if (vivant) setData(d); })
      .catch((err) => { if (vivant) setErreur(humanizeError(err, "Liste indisponible.")); });
    return () => { vivant = false; };
  }, [version]);

  const recharger = () => setVersion((v) => v + 1);

  return (
    <>
      <div className="panel panel-full">
        <h2>Apporteurs d'affaires</h2>
        <p className="muted">Comptes apporteurs, leurs carnets de transporteurs et les rattachements (par SIRET).</p>
      </div>
      {erreur && <p className="alert error">{erreur}</p>}
      {!data && !erreur && <p className="alert">Chargement…</p>}
      {data && <Reglages key={JSON.stringify(data.reglages)} reglages={data.reglages} onSaved={recharger} />}
      {data?.apporteurs?.length === 0 && <div className="panel"><p>Aucun apporteur inscrit pour l'instant.</p></div>}
      {data?.apporteurs?.map((a) => <FicheApporteur key={a.id} a={a} onChange={recharger} />)}
    </>
  );
}
