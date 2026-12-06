// 166 : « Combien pour X → Y ? » — le vrai prix du barème (Standard / Express,
// part transporteur, marge SECOTO) sans rien créer, et le message à coller.
import { useState } from "react";
import VerifiedAddressField from "./VerifiedAddressField";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents } from "../lib/onDemand";
import { GABARITS } from "../lib/gabarits";
import { dateParDefaut, messageDevis, payloadDevisRapide } from "../lib/adminAutonome";

export default function DevisRapide() {
  const [f, setF] = useState({ pickup: null, delivery: null, mode: "plateau", gabarit: "berline", rolling: true, date: dateParDefaut() });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copie, setCopie] = useState(false);
  const set = (p) => { setF((x) => ({ ...x, ...p })); setRes(null); };
  const pret = f.pickup?.verified && f.delivery?.verified && f.date;

  async function calculer() {
    setBusy(true); setError(""); setRes(null); setCopie(false);
    try {
      const route = await admin.route(f.pickup, f.delivery, f.mode);
      const r = await admin.devisRapide(payloadDevisRapide(f), { ...route, computed_at: new Date().toISOString() });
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
        <label className="field"><span>Date de prise en charge</span>
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
      </div>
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
    </section>
  );
}
