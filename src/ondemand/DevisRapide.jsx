// 166 : « Combien pour X → Y ? » — le vrai prix du barème (Standard / Express,
// part transporteur, marge SECOTO) sans rien créer, et le message à coller.
// 167 : « Créer le lien de réservation » — un vrai devis (prix du barème ou
// prix fixé), et le lien à envoyer au client. Rien n'est envoyé au client.
import { useState } from "react";
import VerifiedAddressField from "./VerifiedAddressField";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents } from "../lib/onDemand";
import { erreurDimensions, GABARITS, GABARITS_DIMENSIONS } from "../lib/gabarits";
import { centimes, dateParDefaut, messageDevis, messageLien, partenaireParDefaut, payloadDevisRapide, SOURCES_LIEN } from "../lib/adminAutonome";

export default function DevisRapide() {
  const [f, setF] = useState({ pickup: null, delivery: null, mode: "plateau", gabarit: "berline", rolling: true, date: dateParDefaut() });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copie, setCopie] = useState(false);
  const [route, setRoute] = useState(null);
  const set = (p) => { setF((x) => ({ ...x, ...p })); setRes(null); setRoute(null); };
  const dimensions = GABARITS_DIMENSIONS.includes(f.gabarit);
  // 171 : caravane et camping-car — le barème exige poids, longueur et hauteur.
  const erreurDim = erreurDimensions({ gabarit: f.gabarit, weight_kg: f.poids, length_m: f.longueur, height_m: f.hauteur });
  const pret = f.pickup?.verified && f.delivery?.verified && f.date && !erreurDim;

  async function calculer() {
    setBusy(true); setError(""); setRes(null); setCopie(false);
    try {
      const rt = { ...(await admin.route(f.pickup, f.delivery, f.mode)), computed_at: new Date().toISOString() };
      const r = await admin.devisRapide(payloadDevisRapide(f), rt);
      setRoute(rt);
      setRes(r);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setBusy(false);
    }
  }

  const message = res ? messageDevis(res, { depart: f.pickup?.city || "", arrivee: f.delivery?.city || "", formatCents }) : "";

  return (
    <section className="od-devis-rapide">
      <h3>Devis rapide</h3>
      <p className="muted">Le prix exact que verra le client sur le site. Rien n’est créé, aucun client n’est prévenu.</p>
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
              <input inputMode="numeric" value={f.poids || ""} placeholder="ex. 1300" onChange={(e) => set({ poids: e.target.value })} />
            </label>
            <label className="field"><span>Longueur (m, flèche comprise)</span>
              <input inputMode="decimal" value={f.longueur || ""} placeholder="ex. 6,5" onChange={(e) => set({ longueur: e.target.value })} />
            </label>
            <label className="field"><span>Hauteur (m)</span>
              <input inputMode="decimal" value={f.hauteur || ""} placeholder="ex. 2,6" onChange={(e) => set({ hauteur: e.target.value })} />
            </label>
          </>
        )}
        <label className="field"><span>Date de prise en charge</span>
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
      </div>
      {dimensions && erreurDim && <p className="muted">{erreurDim}</p>}
      <div className="actions-row">
        <button className="btn primary" type="button" disabled={!pret || busy} onClick={calculer}>{busy ? "Calcul…" : "Calculer le prix"}</button>
      </div>
      {error && <div className="alert error" role="alert">{error}</div>}
      {res && res.statut !== "priced" && (
        <div className="alert">Pas de prix automatique pour ce trajet (devis manuel{res.raison_manuelle ? ` : ${res.raison_manuelle}` : ""}). Distance : {Math.round(Number(res.distance_km) || 0)} km.</div>
      )}
      {res?.offres?.length > 0 && (
        <>
          <p className="muted">{Math.round(Number(res.distance_km) || 0)} km par la route.</p>
          <div className="od-scroll">
            <table className="od-table">
              <thead><tr><th>Offre</th><th>Prix client</th><th>Transporteur</th><th>SECOTO</th></tr></thead>
              <tbody>
                {res.offres.map((o) => (
                  <tr key={o.cle}>
                    <td>{o.libelle}{o.remise_cents ? ` (−${formatCents(o.remise_cents)} ${o.remise_libelle || "remise"})` : ""}</td>
                    <td><strong>{formatCents(o.client_cents)}</strong></td>
                    <td>{formatCents(o.partenaire_cents)}</td>
                    <td>{formatCents(o.commission_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="field"><span>Message pour le client</span>
            <textarea rows={8} value={message} readOnly />
          </label>
          <div className="actions-row">
            <button className="btn ghost small" type="button" onClick={() => { navigator.clipboard?.writeText(message).then(() => setCopie(true)).catch(() => {}); }}>
              {copie ? "Copié ✓" : "Copier le message"}
            </button>
          </div>
        </>
      )}
      {res && route && <LienReservation f={f} res={res} route={route} />}
    </section>
  );
}

function copier(texte, ok) {
  navigator.clipboard?.writeText(texte).then(ok).catch(() => {});
}

// 167 : crée le devis pour de vrai et donne le lien à envoyer au client.
function LienReservation({ f, res, route }) {
  const auto = res.statut === "priced" && res.offres?.length > 0;
  const std = res.offres?.find((o) => o.cle === "standard");
  const [l, setL] = useState(() => ({
    prixFixe: !auto,
    prix: std ? String((std.client_cents / 100).toFixed(2)).replace(".", ",") : "",
    part: std ? String((partenaireParDefaut(std.client_cents) / 100).toFixed(2)).replace(".", ",") : "",
    source: "sms", telephone: "", email: "", note: "",
  }));
  const [lien, setLien] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copie, setCopie] = useState("");
  const prixCents = centimes(l.prix);
  const partCents = l.part.trim() === "0" ? 0 : centimes(l.part);
  const ok = !l.prixFixe || (prixCents && partCents !== null && partCents < prixCents);

  async function creer() {
    setBusy(true); setError(""); setLien(null); setCopie("");
    try {
      const r = await admin.lienReservation(payloadDevisRapide(f), route, {
        prixCents: l.prixFixe ? prixCents : null,
        partenaireCents: l.prixFixe ? partCents : null,
        source: l.source, telephone: l.telephone.trim() || null, email: l.email.trim() || null, note: l.note.trim() || null,
      });
      setLien(r);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setBusy(false);
    }
  }

  const message = lien ? messageLien(lien, {
    depart: f.pickup?.city || "", arrivee: f.delivery?.city || "", mode: f.mode,
    distanceKm: route?.distance_km, date: f.date, source: l.source, formatCents,
  }) : "";

  return (
    <details className="applications-box" open>
      <summary><strong>Créer le lien de réservation</strong></summary>
      <p className="muted">Crée un vrai devis, visible dans « Devis à établir ». Le client réserve avec le lien, au prix indiqué. Rien ne lui est envoyé : vous copiez le message.</p>
      <div className="form-grid">
        <label className="field"><span>Prix</span>
          <select value={l.prixFixe ? "fixe" : "bareme"} onChange={(e) => { setL({ ...l, prixFixe: e.target.value === "fixe" }); setLien(null); }}>
            {auto && <option value="bareme">Prix du barème (le client choisit Standard ou Express)</option>}
            <option value="fixe">Prix fixé par SECOTO</option>
          </select>
        </label>
        {l.prixFixe && (
          <>
            <label className="field"><span>Prix client (€)</span>
              <input inputMode="decimal" value={l.prix} onChange={(e) => {
                const c = centimes(e.target.value);
                setL({ ...l, prix: e.target.value, part: c && partenaireParDefaut(c) ? String((partenaireParDefaut(c) / 100).toFixed(2)).replace(".", ",") : l.part });
                setLien(null);
              }} />
            </label>
            <label className="field"><span>Part transporteur (€)</span>
              <input inputMode="decimal" value={l.part} onChange={(e) => { setL({ ...l, part: e.target.value }); setLien(null); }} />
            </label>
          </>
        )}
        <label className="field"><span>Le client vient de</span>
          <select value={l.source} onChange={(e) => setL({ ...l, source: e.target.value })}>
            {SOURCES_LIEN.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <label className="field"><span>Téléphone du client (facultatif)</span>
          <input inputMode="tel" value={l.telephone} onChange={(e) => setL({ ...l, telephone: e.target.value })} />
        </label>
        <label className="field"><span>E-mail du client (facultatif)</span>
          <input inputMode="email" value={l.email} onChange={(e) => setL({ ...l, email: e.target.value })} />
        </label>
        <label className="field"><span>Note interne (facultatif)</span>
          <input value={l.note} maxLength={300} placeholder="François, Peugeot 106…" onChange={(e) => setL({ ...l, note: e.target.value })} />
        </label>
      </div>
      {l.prixFixe && prixCents && partCents !== null && (
        <p className="muted">Marge SECOTO : {formatCents(prixCents - partCents)}.</p>
      )}
      <div className="actions-row">
        <button className="btn primary small" type="button" disabled={busy || !ok} onClick={creer}>
          {busy ? "Création…" : "Créer le lien"}
        </button>
      </div>
      {error && <div className="alert error" role="alert">{error}</div>}
      {lien && (
        <>
          <div className="alert success" role="status">Lien créé : {formatCents(lien.prix_cents)}, valable jusqu’au {new Date(lien.valable_jusqu_au).toLocaleDateString("fr-FR")}.</div>
          <label className="field"><span>Lien de réservation</span>
            <input readOnly value={lien.url} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <label className="field"><span>Message pour le client{l.source === "leboncoin" ? " (sans lien : Leboncoin)" : ""}</span>
            <textarea rows={9} value={message} readOnly />
          </label>
          <div className="actions-row">
            <button className="btn ghost small" type="button" onClick={() => copier(lien.url, () => setCopie("lien"))}>{copie === "lien" ? "Copié ✓" : "Copier le lien"}</button>
            <button className="btn ghost small" type="button" onClick={() => copier(message, () => setCopie("message"))}>{copie === "message" ? "Copié ✓" : "Copier le message"}</button>
          </div>
        </>
      )}
    </details>
  );
}
