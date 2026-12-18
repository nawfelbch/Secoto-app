import { useCallback, useEffect, useState } from "react";
import { Share } from "@capacitor/share";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { estNatif } from "../lib/consentement";
import {
  TYPES_TRANSPORT, apporteurApi, contactVersCarnet, correspondRecherche, libelleType, peutInviter,
  resumeAjout, siretValideOuVide, statutCarnet, mobileFrancais } from "../lib/apporteur";
import ConnectPayoutsPanel from "../ondemand/ConnectPayoutsPanel";
import MissionsApporteur from "./MissionsApporteur";
import CreerMissionApporteur from "./CreerMissionApporteur";
import DocumentsApporteur from "./DocumentsApporteur";
import DocumentsCarnet from "./DocumentsCarnet";

// ============================================================================
// SECOTO 184 — Espace apporteur d'affaires : carnet de transporteurs, ajout
// manuel ou depuis les contacts du téléphone (choisis un par un), invitations.
// 189 : missions à pourvoir et attribution, missions de l'apporteur pour ses
// clients, documents obligatoires et paiements (marge versée automatiquement).
// ============================================================================

// 189 : missions à pourvoir, missions de l'apporteur, documents et paiements.
const ONGLETS = [
  { key: "missions", label: "Missions" },
  { key: "creer", label: "Créer une mission" },
  { key: "carnet", label: "Mon carnet" },
  { key: "documents", label: "Mes documents" },
  { key: "paiements", label: "Paiements" },
];

const VIDE = { full_name: "", phone: "", email: "", siret: "", transport_type: "plateau_vl" };

function FormulaireAjout({ onAjoute }) {
  const [f, setF] = useState(VIDE);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  const maj = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function valider(e) {
    e.preventDefault();
    setErreur("");
    if (f.full_name.trim().length < 2) { setErreur("Indiquez le nom du transporteur."); return; }
    if (!f.phone.trim() && !f.email.trim()) { setErreur("Indiquez un téléphone ou un e-mail."); return; }
    if (!siretValideOuVide(f.siret)) { setErreur("Le SIRET comporte 14 chiffres."); return; }
    setBusy(true);
    try {
      const r = await apporteurApi.ajouter(supabase, [{ ...f, source: "manuel" }]);
      if (!r?.ajoutes) { setErreur(r?.doublons ? "Ce transporteur est déjà dans votre carnet." : "Informations incomplètes."); return; }
      setF(VIDE);
      onAjoute(resumeAjout(r));
    } catch (err) {
      setErreur(humanizeError(err, "Ajout impossible."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel apporteur-form" onSubmit={valider}>
      <h3>Ajouter un transporteur</h3>
      <div className="form-grid">
        <label className="field"><span>Nom ou société</span><input value={f.full_name} onChange={maj("full_name")} autoComplete="off" required /></label>
        <label className="field"><span>Téléphone</span><input value={f.phone} onChange={maj("phone")} inputMode="tel" autoComplete="off" /></label>
        <label className="field"><span>E-mail</span><input value={f.email} onChange={maj("email")} type="email" autoComplete="off" /></label>
        <label className="field"><span>SIRET <em className="muted">(facultatif)</em></span><input value={f.siret} onChange={maj("siret")} inputMode="numeric" autoComplete="off" /></label>
        <label className="field"><span>Type de transport</span>
          <select value={f.transport_type} onChange={maj("transport_type")}>
            {TYPES_TRANSPORT.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
      </div>
      {erreur && <p className="alert error">{erreur}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? "Ajout…" : "Ajouter au carnet"}</button>
    </form>
  );
}

// Contacts du téléphone : l'apporteur choisit chaque contact dans la fiche
// système. Jamais d'import en masse ni de lecture en arrière-plan.
function ImportContact({ onAjoute }) {
  const [type, setType] = useState("plateau_vl");
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  if (!estNatif()) return null;

  async function choisir() {
    setErreur("");
    setBusy(true);
    try {
      const { Contacts } = await import("@capacitor-community/contacts");
      const perm = await Contacts.requestPermissions();
      if (perm?.contacts !== "granted" && perm?.contacts !== "limited") {
        setErreur("Accès aux contacts refusé. Vous pouvez l'autoriser dans les réglages du téléphone, ou ajouter le transporteur à la main.");
        return;
      }
      const res = await Contacts.pickContact({ projection: { name: true, phones: true, emails: true } });
      const ligne = contactVersCarnet(res?.contact, type);
      if (!ligne) { setErreur("Ce contact n'a pas de nom ou pas de téléphone ni d'e-mail."); return; }
      const r = await apporteurApi.ajouter(supabase, [ligne]);
      onAjoute(r?.ajoutes ? `${ligne.full_name} ajouté au carnet.` : resumeAjout(r));
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (!/cancel/i.test(msg)) setErreur(humanizeError(err, "Import impossible."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel apporteur-contacts">
      <h3>Depuis mes contacts</h3>
      <p className="muted">Choisissez un contact dans votre téléphone : il est ajouté à votre carnet, rien d'autre n'est lu.</p>
      <div className="actions-row apporteur-contacts-actions">
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type de transport">
          {TYPES_TRANSPORT.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <button className="btn ghost" type="button" disabled={busy} onClick={choisir}>{busy ? "…" : "Choisir un contact"}</button>
      </div>
      {erreur && <p className="alert error">{erreur}</p>}
    </div>
  );
}

function LigneCarnet({ c, onChange, onMessage }) {
  const [busy, setBusy] = useState("");
  const statut = statutCarnet(c);
  const invitable = peutInviter(c);

  async function inviter(canal) {
    setBusy(canal);
    try {
      const r = await apporteurApi.inviter(supabase, c.id, canal);
      if (canal === "partage") {
        if (estNatif()) await Share.share({ title: "Invitation SECOTO", text: r.texte, url: r.lien, dialogTitle: "Inviter sur SECOTO" });
        else if (navigator.share) await navigator.share({ title: "Invitation SECOTO", text: r.texte });
        else { await navigator.clipboard?.writeText(r.texte); onMessage("Invitation copiée : collez-la dans votre message."); }
      } else {
        onMessage(canal === "sms" ? `SMS d'invitation envoyé à ${c.full_name}.` : `E-mail d'invitation envoyé à ${c.full_name}.`);
      }
      onChange();
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (!/cancel|abort/i.test(msg)) onMessage(humanizeError(err, "Invitation impossible."), true);
    } finally {
      setBusy("");
    }
  }

  async function retirer() {
    if (!window.confirm(`Retirer ${c.full_name} de votre carnet ?`)) return;
    setBusy("retirer");
    try { await apporteurApi.retirer(supabase, c.id); onChange(); }
    catch (err) { onMessage(humanizeError(err, "Retrait impossible."), true); }
    finally { setBusy(""); }
  }

  return (
    <article className="mission-card apporteur-ligne">
      <div className="card-top">
        <strong>{c.full_name}</strong>
        <span className={`od-pill ${statut.classe}`}>{statut.texte}</span>
      </div>
      <p className="muted">
        {libelleType(c.transport_type)}
        {c.phone ? ` · ${c.phone}` : ""}
        {c.email ? ` · ${c.email}` : ""}
        {c.siret ? ` · SIRET ${c.siret}` : ""}
      </p>
      <DocumentsCarnet c={c} onChange={onChange} onMessage={onMessage} />
      {c.rattache_jusqu_au && (
        <p className="muted">Rattaché à vous jusqu'au {new Date(c.rattache_jusqu_au).toLocaleDateString("fr-FR")}</p>
      )}
      {!c.joined_at && (
        <div className="actions-row">
          <button className="btn small primary" type="button" disabled={Boolean(busy)} onClick={() => inviter("partage")}>
            {busy === "partage" ? "…" : "Inviter depuis mon téléphone"}
          </button>
          {mobileFrancais(c.phone) && (
            <button className="btn small ghost" type="button" disabled={Boolean(busy) || !invitable} onClick={() => inviter("sms")}>
              {busy === "sms" ? "…" : "SMS SECOTO"}
            </button>
          )}
          {c.email && (
            <button className="btn small ghost" type="button" disabled={Boolean(busy) || !invitable} onClick={() => inviter("email")}>
              {busy === "email" ? "…" : "E-mail SECOTO"}
            </button>
          )}
          <button className="btn small ghost" type="button" disabled={Boolean(busy)} onClick={retirer}>Retirer</button>
        </div>
      )}
    </article>
  );
}

function Carnet({ onProfil }) {
  const [liste, setListe] = useState(null);
  const [message, setMessage] = useState(null);
  const [erreur, setErreur] = useState("");
  const [ajout, setAjout] = useState(false);
  const [recherche, setRecherche] = useState("");

  const charger = useCallback(async () => {
    try {
      setListe(await apporteurApi.carnet(supabase));
      onProfil();
    } catch (err) {
      setErreur(humanizeError(err, "Carnet indisponible."));
    }
  }, [onProfil]);

  useEffect(() => {
    let vivant = true;
    apporteurApi.carnet(supabase)
      .then((d) => { if (vivant) setListe(d); })
      .catch((err) => { if (vivant) setErreur(humanizeError(err, "Carnet indisponible.")); });
    return () => { vivant = false; };
  }, []);

  const afficher = (texte, estErreur = false) => setMessage({ texte, estErreur });

  return (
    <>
      <div className="actions-row">
        <button className="btn primary" type="button" onClick={() => setAjout((v) => !v)}>
          {ajout ? "Fermer" : "+ Ajouter un transporteur"}
        </button>
      </div>
      {ajout && (
        <>
          <FormulaireAjout onAjoute={(t) => { afficher(t); charger(); }} />
          <ImportContact onAjoute={(t) => { afficher(t); charger(); }} />
        </>
      )}
      {message && <p className={`alert ${message.estErreur ? "error" : "success"}`}>{message.texte}</p>}
      {erreur && <p className="alert error">{erreur}</p>}
      {liste === null && !erreur && <p className="alert">Chargement du carnet…</p>}
      {liste?.length === 0 && (
        <div className="panel">
          <p>Votre carnet est vide. Ajoutez vos transporteurs, puis invitez-les : ceux qui s'inscrivent avec votre lien vous sont rattachés.</p>
        </div>
      )}
      {liste?.length > 0 && (
        <label className="field">
          <span>Rechercher dans mon carnet</span>
          <input type="search" value={recherche} placeholder="Nom, téléphone, e-mail, SIRET…" onChange={(e) => setRecherche(e.target.value)} />
        </label>
      )}
      {liste?.filter((c) => correspondRecherche(c, recherche)).map((c) => <LigneCarnet key={c.id} c={c} onChange={charger} onMessage={afficher} />)}
    </>
  );
}

export default function EspaceApporteur() {
  const [onglet, setOnglet] = useState("missions");
  const [profil, setProfil] = useState(null);
  const [erreur, setErreur] = useState("");

  const chargerProfil = useCallback(() => {
    apporteurApi.profil(supabase).then(setProfil).catch((err) => setErreur(humanizeError(err, "Profil indisponible.")));
  }, []);
  useEffect(() => { chargerProfil(); }, [chargerProfil]);

  return (
    <section className="layout apporteur-espace">
      <div className="panel panel-full">
        <h2>Espace apporteur d'affaires</h2>
        {profil?.suspendu && <p className="alert error">Votre compte apporteur est suspendu. Contactez SECOTO.</p>}
        {/* 185 : SMS et e-mails SECOTO ouverts après validation par l'admin. */}
        {profil && !profil.suspendu && !profil.valide && (
          <p className="alert">Votre compte est en cours de validation par l’Équipe SECOTO. En attendant, invitez vos transporteurs avec « Inviter depuis mon téléphone ».</p>
        )}
        {profil && (
          <div className="apporteur-chiffres">
            <div><strong>{profil.carnet}</strong><span>dans le carnet</span></div>
            <div><strong>{profil.inscrits}</strong><span>inscrits</span></div>
            <div><strong>{profil.rattaches}</strong><span>rattachés</span></div>
          </div>
        )}
        {profil && (
          <p className="muted">
            Un transporteur qui s'inscrit avec votre lien vous est rattaché {profil.rattachement_jours} jours
            (reconnu par son SIRET, même s'il change d'adresse e-mail).
          </p>
        )}
        {profil && profil.valide && !profil.documents_ok && (
          <p className="alert">Ajoutez votre Kbis et votre attestation d'assurance RC pro dans « Mes documents » : SECOTO les valide avant votre première mission.</p>
        )}
        {erreur && <p className="alert error">{erreur}</p>}
        <div className="tabs apporteur-onglets" role="tablist">
          {ONGLETS.map((o) => (
            <button key={o.key} type="button" role="tab" aria-selected={onglet === o.key}
              className={onglet === o.key ? "active" : ""} onClick={() => setOnglet(o.key)}>{o.label}</button>
          ))}
        </div>
      </div>
      {onglet === "missions" && <MissionsApporteur profil={profil} />}
      {onglet === "creer" && <CreerMissionApporteur profil={profil} />}
      {onglet === "carnet" && <Carnet onProfil={chargerProfil} />}
      {onglet === "documents" && <DocumentsApporteur profil={profil} onChange={chargerProfil} />}
      {onglet === "paiements" && (
        <>
          <ConnectPayoutsPanel />
          <div className="panel">
            <p className="muted">
              Votre marge est versée automatiquement sur ce compte après chaque livraison, en même temps que la part de votre transporteur.
              Vos transporteurs activent aussi leurs paiements depuis leur espace : chacun reçoit sa part directement.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
