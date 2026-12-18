import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { apporteurApi, euros, libelleType } from "../lib/apporteur";
import { createShortSignedUrl } from "../lib/privateFiles";
import { randomIdempotencyKey } from "../lib/fileSafety";

// ============================================================================
// SECOTO 184 — Admin › Apporteurs : liste, carnets, réglages (commission,
// durée et part du rattachement, fenêtre de priorité), suspension.
// 189 : double activité (activer un transporteur), documents à valider,
// missions et versements de marge de chaque apporteur.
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
        <label className="field"><span>Commission SECOTO par course (%)</span><input type="number" min="0" max="20" step="0.1" value={f.commission_pct} onChange={maj("commission_pct")} /></label>
        <label className="field"><span>Durée du rattachement (jours)</span><input type="number" min="0" max="730" step="1" value={f.rattachement_jours} onChange={maj("rattachement_jours")} /></label>
        <label className="field"><span>Part de l'apporteur sur les courses de ses rattachés (%)</span><input type="number" min="0" max="5" step="0.1" value={f.rattachement_pct} onChange={maj("rattachement_pct")} /></label>
        <label className="check-line"><input type="checkbox" checked={f.priority_window} onChange={maj("priority_window")} /> Fenêtre de priorité au carnet (désactivée par défaut)</label>
      </div>
      {msg && <p className={`alert ${msg.ok ? "success" : "error"}`}>{msg.t}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "…" : "Enregistrer"}</button>
    </form>
  );
}

const TYPES_DOC = { kbis_siren: "Kbis / SIRENE", assurance_rc_pro: "Assurance RC pro", piece_identite: "Pièce d'identité", autre: "Autre", carnet_kbis: "Kbis d'un transporteur du carnet", carnet_assurance: "Assurance d'un transporteur du carnet" };
const STATUTS_DOC = { uploaded: "À vérifier", validated: "Validé", rejected: "Refusé" };

function DetailsApporteur({ id, onChange }) {
  const [d, setD] = useState(null);
  const [erreur, setErreur] = useState("");
  const [busy, setBusy] = useState(false);
  const charger = () => apporteurApi.adminDetails(supabase, id).then(setD).catch((err) => setErreur(humanizeError(err, "Détails indisponibles.")));
  useEffect(() => { queueMicrotask(charger); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function statut(doc, s) {
    setBusy(true); setErreur("");
    try {
      const { error } = await supabase.rpc("secoto_admin_set_document_status", { p_document_id: doc.id, p_status: s, p_idempotency_key: randomIdempotencyKey() });
      if (error) throw error;
      await charger();
      onChange();
    } catch (err) {
      setErreur(humanizeError(err, "Mise à jour impossible."));
    } finally {
      setBusy(false);
    }
  }
  async function ouvrir(doc) {
    try {
      const url = await createShortSignedUrl("documents", doc.file_path, 120);
      if (url) window.open(url, "_blank", "noopener");
    } catch (err) {
      setErreur(humanizeError(err, "Document indisponible."));
    }
  }

  if (!d) return erreur ? <p className="alert error">{erreur}</p> : <p className="muted">Chargement…</p>;
  return (
    <div className="applications-box">
      {erreur && <p className="alert error">{erreur}</p>}
      <h4>Documents</h4>
      {d.documents.length === 0 && <p className="muted">Aucun document envoyé (Kbis et assurance RC pro obligatoires).</p>}
      {d.documents.map((doc) => (
        <div className="actions-row" key={doc.id}>
          <span>{TYPES_DOC[doc.type] || doc.type} · {STATUTS_DOC[doc.status] || doc.status} · {dateFr(doc.created_at)}</span>
          <button className="btn small ghost" type="button" onClick={() => ouvrir(doc)}>Ouvrir</button>
          {doc.status !== "validated" && <button className="btn small primary" type="button" disabled={busy} onClick={() => statut(doc, "validated")}>Valider</button>}
          {doc.status !== "rejected" && <button className="btn small ghost" type="button" disabled={busy} onClick={() => statut(doc, "rejected")}>Refuser</button>}
        </div>
      ))}
      <h4>Missions</h4>
      {d.missions.length === 0 && <p className="muted">Aucune mission.</p>}
      {d.missions.map((m) => (
        <p className="muted" key={m.ref}>
          {m.ref} · {m.statut}{m.propre ? " · sa mission" : ""} · transporteur {euros(m.transporteur_cents)}{m.transporteur ? ` (${m.transporteur})` : ""}
          {" · "}marge apporteur {euros(m.marge_apporteur_cents)} · part SECOTO {euros(m.part_secoto_cents)}
        </p>
      ))}
      <h4>Versements de marge</h4>
      {d.versements.length === 0 && <p className="muted">Aucun versement.</p>}
      {d.versements.map((v) => (
        <p className="muted" key={v.id}>{v.ref} · {euros(v.montant_cents)} · {v.statut}{v.erreur ? ` · ${v.erreur}` : ""}</p>
      ))}
    </div>
  );
}

function ActiverTransporteur({ onFait }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function activer(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await apporteurApi.adminActiver(supabase, email.trim(), true);
      setMsg({ ok: true, t: `${r?.nom || "Compte"} a maintenant l'activité apporteur (il garde son espace transporteur).` });
      setEmail("");
      onFait();
    } catch (err) {
      setMsg({ ok: false, t: humanizeError(err, "Activation impossible.") });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel" onSubmit={activer}>
      <h3>Donner l'activité apporteur à un transporteur</h3>
      <p className="muted">Le transporteur garde ses missions et bascule vers son espace apporteur avec le bouton « Espace apporteur ».</p>
      <div className="actions-row">
        <input type="email" aria-label="E-mail du transporteur" value={email} placeholder="E-mail du transporteur" onChange={(e) => setEmail(e.target.value)} />
        <button className="btn small primary" type="submit" disabled={busy || !email.includes("@")}>Activer</button>
      </div>
      {msg && <p className={`alert ${msg.ok ? "success" : "error"}`}>{msg.t}</p>}
    </form>
  );
}

function FicheApporteur({ a, onChange }) {
  const [carnet, setCarnet] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  const [taux, setTaux] = useState(a.commission_pct ?? "");
  const [details, setDetails] = useState(false);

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
        <span className={`od-pill ${a.documents_ok ? "is-ok" : "is-warn"}`}>{a.documents_ok ? "Documents validés" : "Documents à valider"}</span>
        {a.est_transporteur && <span className="od-pill">Aussi transporteur</span>}
        {!a.paiements_actifs && <span className="od-pill is-warn">Paiements Stripe à activer</span>}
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
        <button className="btn small ghost" type="button" onClick={() => setDetails((v) => !v)}>{details ? "Masquer documents et missions" : "Documents et missions"}</button>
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
      {details && <DetailsApporteur id={a.id} onChange={onChange} />}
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
    <div className="apporteur-admin">
      <div className="panel panel-full">
        <h2>Apporteurs d'affaires</h2>
        <p className="muted">Comptes apporteurs, leurs carnets de transporteurs et les rattachements (par SIRET).</p>
      </div>
      {erreur && <p className="alert error">{erreur}</p>}
      {!data && !erreur && <p className="alert">Chargement…</p>}
      {data && <Reglages key={JSON.stringify(data.reglages)} reglages={data.reglages} onSaved={recharger} />}
      {data && <ActiverTransporteur onFait={recharger} />}
      {data?.apporteurs?.length === 0 && <div className="panel"><p>Aucun apporteur inscrit pour l'instant.</p></div>}
      {data?.apporteurs?.map((a) => <FicheApporteur key={a.id} a={a} onChange={recharger} />)}
    </div>
  );
}
