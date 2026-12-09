import { useState } from "react";
import { demanderRappel, demanderRappelSansDevis, lireAnonQuote } from "../lib/onDemand";
import { etapesPaiement, MESSAGE_CONFIANCE, MOMENTS_RAPPEL, telephoneRappelValide, TELEPHONE_SECOTO, TEXTE_RAPPEL_SANS_DEVIS } from "../lib/confiance";

// ============================================================================
// SECOTO 173 — Confiance avant la réservation.
// ----------------------------------------------------------------------------
// FriseConfiance : « 0 € aujourd'hui → montant réservé → débité à la
// livraison », affichée en règlement à l'arrivée (écran de prix et carte).
// EtreRappele : le client demande un rappel ; SECOTO reçoit une alerte.
// 180 : « sansDevis » — dès le premier écran, avant tout devis (« Pas le
// temps ? »), même formulaire et même alerte admin.
// ============================================================================

export function FriseConfiance({ mode = "plateau", compact = false }) {
  const etapes = etapesPaiement(mode);
  return (
    <section className={`od-frise${compact ? " compact" : ""}`} aria-label="Quand payez-vous ?">
      <p className="od-frise-titre">{MESSAGE_CONFIANCE}</p>
      <ol>
        {etapes.map((e, i) => (
          <li key={e.quand}>
            <span className="od-frise-num" aria-hidden="true">{i + 1}</span>
            <span>
              <small>{e.quand}</small>
              <strong>{e.titre}</strong>
              {!compact && <em>{e.texte}</em>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function EtreRappele({ quoteId, token = null, telephone = "", sansDevis = false }) {
  const [ouvert, setOuvert] = useState(false);
  const [tel, setTel] = useState(telephone || "");
  const [moment, setMoment] = useState("maintenant");
  const [etat, setEtat] = useState("");
  const [erreur, setErreur] = useState("");
  if (!quoteId && !sansDevis) return null;

  async function envoyer(e) {
    e.preventDefault();
    if ((tel || sansDevis) && !telephoneRappelValide(tel)) { setErreur("Vérifiez votre numéro de téléphone."); return; }
    setEtat("envoi");
    setErreur("");
    try {
      if (sansDevis) await demanderRappelSansDevis(tel.trim(), moment);
      else await demanderRappel(quoteId, token || lireAnonQuote(), tel.trim(), moment);
      setEtat("ok");
    } catch (err) {
      setErreur(err?.message || `Appelez-nous au ${TELEPHONE_SECOTO}.`);
      setEtat("");
    }
  }

  if (etat === "ok") {
    const libelle = MOMENTS_RAPPEL.find((m) => m.cle === moment)?.libelle.toLowerCase() || "";
    return (
      <div className="od-rappel alert success" role="status">
        C’est noté : l’Équipe SECOTO vous rappelle {libelle}.
      </div>
    );
  }
  if (!ouvert && sansDevis) {
    return (
      <p className="od-rappel od-rappel-sans-devis">
        <button className="lien-discret" type="button" onClick={() => setOuvert(true)}>{TEXTE_RAPPEL_SANS_DEVIS}</button>
      </p>
    );
  }
  if (!ouvert) {
    return (
      <div className="od-rappel">
        <button className="btn ghost" type="button" onClick={() => setOuvert(true)}>📞 Une question ? Être rappelé</button>
        <small className="muted">Ou appelez-nous au <a href={`tel:${TELEPHONE_SECOTO.replace(/\s/g, "")}`}>{TELEPHONE_SECOTO}</a></small>
      </div>
    );
  }
  return (
    <form className="od-rappel od-rappel-form" onSubmit={envoyer}>
      <strong>{sansDevis ? "L’Équipe SECOTO vous rappelle avec votre prix, sans engagement" : "L’Équipe SECOTO vous rappelle, sans engagement"}</strong>
      <label>
        Votre téléphone
        <input type="tel" inputMode="tel" autoComplete="tel" value={tel} onChange={(e) => setTel(e.target.value)}
          placeholder={telephone ? "" : "06 12 34 56 78"} required={!telephone || sansDevis} />
      </label>
      <div className="od-rappel-moments" role="radiogroup" aria-label="Quand vous rappeler ?">
        {MOMENTS_RAPPEL.map((m) => (
          <button key={m.cle} type="button" role="radio" aria-checked={moment === m.cle}
            className={`btn ${moment === m.cle ? "primary" : "ghost"} small`} onClick={() => setMoment(m.cle)}>
            {m.libelle}
          </button>
        ))}
      </div>
      {erreur && <p className="alert error">{erreur}</p>}
      <button className="btn primary" type="submit" disabled={etat === "envoi"}>{etat === "envoi" ? "Envoi…" : "Être rappelé"}</button>
    </form>
  );
}
