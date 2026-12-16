import { useState } from "react";
import VerifiedAddressField from "../ondemand/VerifiedAddressField";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { admin } from "../lib/onDemand";
import { erreurDimensions, GABARITS, GABARITS_DIMENSIONS } from "../lib/gabarits";
import { dateParDefaut, payloadDevisRapide } from "../lib/adminAutonome";
import { apporteurApi, centimesDepuisSaisie, euros, messageClientApporteur, reglagesRepartition, repartitionPropre } from "../lib/apporteur";

// ============================================================================
// SECOTO 189 — Mission de l'apporteur pour SON client : il fixe le prix client
// et le prix du transporteur, SECOTO crée le lien de réservation. La mission
// est diffusée à tout le réseau ; l'apporteur peut aussi l'attribuer lui-même.
// ============================================================================

export default function CreerMissionApporteur({ profil }) {
  const [f, setF] = useState({ pickup: null, delivery: null, mode: "plateau", gabarit: "berline", rolling: true, date: dateParDefaut(), modele: "" });
  const [p, setP] = useState({ client: "", transporteur: "", telephone: "", email: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  const [lien, setLien] = useState(null);
  const [copie, setCopie] = useState("");
  const set = (x) => { setF((v) => ({ ...v, ...x })); setLien(null); };
  const setPrix = (x) => { setP((v) => ({ ...v, ...x })); setLien(null); };

  const dimensions = GABARITS_DIMENSIONS.includes(f.gabarit);
  const erreurDim = erreurDimensions({ gabarit: f.gabarit, weight_kg: f.poids, length_m: f.longueur, height_m: f.hauteur });
  const clientCents = centimesDepuisSaisie(p.client);
  const transporteurCents = centimesDepuisSaisie(p.transporteur);
  const rep = clientCents && transporteurCents ? repartitionPropre(clientCents, transporteurCents, reglagesRepartition(profil)) : null;
  const prixOk = clientCents >= 1000 && transporteurCents >= 100 && transporteurCents < clientCents && rep?.margeApporteurCents >= 0;
  const pret = f.pickup?.verified && f.delivery?.verified && f.date && f.modele.trim().length >= 2 && !erreurDim && prixOk;
  const operationnel = profil?.valide && profil?.documents_ok;

  async function creer() {
    setBusy(true); setErreur(""); setLien(null); setCopie("");
    try {
      const route = { ...(await admin.route(f.pickup, f.delivery, f.mode)), computed_at: new Date().toISOString() };
      const payload = payloadDevisRapide(f);
      payload.vehicle = { ...payload.vehicle, model: f.modele.trim().slice(0, 80) };
      payload.vehicles = [payload.vehicle];
      const r = await apporteurApi.creerLien(supabase, payload, route, {
        prixClientCents: clientCents, prixTransporteurCents: transporteurCents,
        telephone: p.telephone.trim() || null, email: p.email.trim() || null, note: p.note.trim() || null,
      });
      setLien(r);
    } catch (err) {
      setErreur(humanizeError(err, "Création impossible."));
    } finally {
      setBusy(false);
    }
  }

  const message = lien ? messageClientApporteur({
    url: lien.url, prixCents: lien.prix_cents, depart: f.pickup?.city || "", arrivee: f.delivery?.city || "",
  }) : "";
  const copier = (texte, cle) => navigator.clipboard?.writeText(texte).then(() => setCopie(cle)).catch(() => {});

  if (profil && !operationnel) {
    return (
      <div className="panel">
        <h3>Créer une mission pour mon client</h3>
        <p className="alert">Disponible dès que SECOTO a validé votre compte, votre Kbis et votre attestation d'assurance RC pro (onglet « Mes documents »).</p>
      </div>
    );
  }

  return (
    <div className="panel">
      <h3>Créer une mission pour mon client</h3>
      <p className="muted">
        Vous fixez le prix payé par votre client et le prix de votre transporteur. SECOTO crée le lien de réservation à envoyer à votre client.
        La mission est ensuite proposée à tout le réseau SECOTO ; vous pouvez aussi l'attribuer vous-même à un transporteur de votre carnet.
      </p>
      <div className="form-grid">
        <VerifiedAddressField label="Départ" value={f.pickup} onChange={(v) => set({ pickup: v })} required />
        <VerifiedAddressField label="Arrivée" value={f.delivery} onChange={(v) => set({ delivery: v })} required />
        <label className="field"><span>Mode</span>
          <select value={f.mode} onChange={(e) => set({ mode: e.target.value })}>
            <option value="plateau">Camion plateau</option>
            <option value="convoyage">Convoyage (chauffeur)</option>
          </select>
        </label>
        <label className="field"><span>Véhicule</span>
          <select value={f.gabarit} onChange={(e) => set({ gabarit: e.target.value })}>
            {GABARITS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
          </select>
        </label>
        <label className="field"><span>Marque et modèle</span>
          <input value={f.modele} maxLength={80} placeholder="ex. Peugeot 208" onChange={(e) => set({ modele: e.target.value })} />
        </label>
        {f.mode === "plateau" && (
          <label className="field"><span>Le véhicule roule ?</span>
            <select value={f.rolling ? "oui" : "non"} onChange={(e) => set({ rolling: e.target.value === "oui" })}>
              <option value="oui">Oui</option>
              <option value="non">Non (treuil)</option>
            </select>
          </label>
        )}
        {dimensions && (
          <>
            <label className="field"><span>Poids (kg, PTAC)</span>
              <input inputMode="numeric" value={f.poids || ""} onChange={(e) => set({ poids: e.target.value })} />
            </label>
            <label className="field"><span>Longueur (m)</span>
              <input inputMode="decimal" value={f.longueur || ""} onChange={(e) => set({ longueur: e.target.value })} />
            </label>
            <label className="field"><span>Hauteur (m)</span>
              <input inputMode="decimal" value={f.hauteur || ""} onChange={(e) => set({ hauteur: e.target.value })} />
            </label>
          </>
        )}
        <label className="field"><span>Date de prise en charge</span>
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="field"><span>Prix payé par votre client (€)</span>
          <input inputMode="decimal" value={p.client} placeholder="ex. 900" onChange={(e) => setPrix({ client: e.target.value })} />
        </label>
        <label className="field"><span>Prix pour le transporteur (€)</span>
          <input inputMode="decimal" value={p.transporteur} placeholder="ex. 650" onChange={(e) => setPrix({ transporteur: e.target.value })} />
        </label>
        <label className="field"><span>Téléphone du client (facultatif)</span>
          <input inputMode="tel" value={p.telephone} onChange={(e) => setPrix({ telephone: e.target.value })} />
        </label>
        <label className="field"><span>E-mail du client (facultatif)</span>
          <input inputMode="email" value={p.email} onChange={(e) => setPrix({ email: e.target.value })} />
        </label>
        <label className="field"><span>Note pour vous (facultatif)</span>
          <input value={p.note} maxLength={300} onChange={(e) => setPrix({ note: e.target.value })} />
        </label>
      </div>
      {dimensions && erreurDim && <p className="muted">{erreurDim}</p>}
      {rep && (
        <div className="applications-box">
          <p className="muted">Part SECOTO : {euros(rep.partSecotoCents)} (commission {euros(rep.commissionCents)} + {reglagesRepartition(profil).partSecotoPct} % de votre marge)</p>
          <p className="muted">Frais de paiement par carte : {euros(rep.fraisCents)}</p>
          <p>Votre marge : <strong>{euros(rep.margeApporteurCents)}</strong>, versée sur votre compte de paiement après la livraison.</p>
          {!prixOk && <p className="alert error">Prix incohérents : le prix client doit dépasser le prix du transporteur, la part SECOTO et les frais.</p>}
        </div>
      )}
      <div className="actions-row">
        <button className="btn primary" type="button" disabled={!pret || busy} onClick={creer}>
          {busy ? "Création…" : "Créer le lien de réservation"}
        </button>
      </div>
      {erreur && <p className="alert error" role="alert">{erreur}</p>}
      {lien && (
        <>
          <p className="alert success" role="status">Lien créé : {euros(lien.prix_cents)}, valable jusqu'au {new Date(lien.valable_jusqu_au).toLocaleDateString("fr-FR")}.</p>
          <label className="field"><span>Lien de réservation</span>
            <input readOnly value={lien.url} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <label className="field"><span>Message pour votre client</span>
            <textarea rows={8} readOnly value={message} />
          </label>
          <div className="actions-row">
            <button className="btn ghost small" type="button" onClick={() => copier(lien.url, "lien")}>{copie === "lien" ? "Copié ✓" : "Copier le lien"}</button>
            <button className="btn ghost small" type="button" onClick={() => copier(message, "message")}>{copie === "message" ? "Copié ✓" : "Copier le message"}</button>
          </div>
        </>
      )}
    </div>
  );
}
