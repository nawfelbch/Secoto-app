// 167 : audit global sur une période — CA, marge, commandes réalisées ou
// abandonnées, canaux, rentabilité Google Ads (dépense saisie à la main),
// transporteurs, clients fidèles, motifs d'annulation. Lecture seule.
import { useCallback, useEffect, useState } from "react";
import { humanizeError } from "../lib/humanError";
import { admin, formatCents } from "../lib/onDemand";
import { centimes, syntheseAudit, taux } from "../lib/adminAutonome";
import { libelleSource } from "../lib/sourcesProvenance";

const CLE_PUB = "secoto:audit-pub";
const iso = (d) => d.toISOString().slice(0, 10);

function lirePub() {
  try { return JSON.parse(localStorage.getItem(CLE_PUB) || "{}"); } catch { return {}; }
}

const PERIODES = [
  { cle: "7", label: "7 jours", jours: 7 },
  { cle: "30", label: "30 jours", jours: 30 },
  { cle: "mois", label: "Ce mois-ci" },
  { cle: "90", label: "3 mois", jours: 90 },
  { cle: "annee", label: "Depuis le 1er janvier" },
];

function bornes(cle, maintenant = new Date()) {
  const fin = iso(maintenant);
  if (cle === "mois") return { debut: iso(new Date(maintenant.getFullYear(), maintenant.getMonth(), 1, 12)), fin };
  if (cle === "annee") return { debut: iso(new Date(maintenant.getFullYear(), 0, 1, 12)), fin };
  const p = PERIODES.find((x) => x.cle === cle) || PERIODES[1];
  return { debut: iso(new Date(maintenant.getTime() - p.jours * 86400000)), fin };
}

function Kpi({ label, valeur, sous }) {
  return <div className="od-kpi"><span>{label}</span><strong>{valeur}</strong>{sous && <small className="muted">{sous}</small>}</div>;
}

export default function AdminAudit() {
  const [periode, setPeriode] = useState("30");
  const [b, setB] = useState(() => bornes("30"));
  const [a, setA] = useState(null);
  const [error, setError] = useState("");
  const [pub, setPub] = useState(() => lirePub());
  const [tauxCot, setTauxCot] = useState("21,2");
  const clePub = `${b.debut}_${b.fin}`;

  const load = useCallback(() => {
    setA(null); setError("");
    admin.auditGlobal(b.debut, b.fin).then(setA).catch((e) => setError(humanizeError(e)));
  }, [b.debut, b.fin]);
  useEffect(() => { queueMicrotask(load); }, [load]);

  function majPub(v) {
    const p = { ...pub, [clePub]: v };
    setPub(p);
    try { localStorage.setItem(CLE_PUB, JSON.stringify(p)); } catch { /* navigation privée */ }
  }

  const pubCents = centimes(pub[clePub] || "") || 0;
  const s = a ? syntheseAudit(a, { pubCents, tauxCotisations: Number(String(tauxCot).replace(",", ".")) || 0 }) : null;

  return (
    <div className="od-audit">
      <div className="form-grid">
        <label className="field"><span>Période</span>
          <select value={periode} onChange={(e) => { setPeriode(e.target.value); if (e.target.value !== "perso") setB(bornes(e.target.value)); }}>
            {PERIODES.map((p) => <option key={p.cle} value={p.cle}>{p.label}</option>)}
            <option value="perso">Dates au choix</option>
          </select>
        </label>
        {periode === "perso" && (
          <>
            <label className="field"><span>Du</span><input type="date" value={b.debut} onChange={(e) => setB({ ...b, debut: e.target.value })} /></label>
            <label className="field"><span>Au</span><input type="date" value={b.fin} onChange={(e) => setB({ ...b, fin: e.target.value })} /></label>
          </>
        )}
        <label className="field"><span>Dépense Google Ads sur la période (€)</span>
          <input inputMode="decimal" value={pub[clePub] || ""} placeholder="ex. 350" onChange={(e) => majPub(e.target.value)} />
        </label>
        <label className="field"><span>Cotisations estimées (% de la marge)</span>
          <input inputMode="decimal" value={tauxCot} onChange={(e) => setTauxCot(e.target.value)} />
        </label>
      </div>
      {error && <div className="alert error" role="alert">{error}</div>}
      {!a && !error && <p className="muted">Calcul…</p>}
      {a && s && (
        <>
          <h3>Réalisé (courses livrées, prise en charge dans la période)</h3>
          <div className="od-kpis">
            <Kpi label="Chiffre d’affaires" valeur={formatCents(a.realise.ca_cents)} sous={`${a.realise.courses} course(s)`} />
            <Kpi label="Marge SECOTO" valeur={formatCents(s.marge)} sous={`moyenne ${formatCents(s.margeMoyenne)} / course`} />
            <Kpi label="Versé aux transporteurs" valeur={formatCents(a.realise.transporteurs_cents)} />
            <Kpi label="Panier moyen" valeur={formatCents(s.panierMoyen)} />
            <Kpi label="Résultat net estimé" valeur={formatCents(s.net)} sous={`marge − ${formatCents(s.cotisations)} cotisations − ${formatCents(s.pub)} pub`} />
            <Kpi label="Frais validés" valeur={formatCents(a.frais_valides_cents)} />
          </div>
          <p className="muted">Estimation : les frais de paiement et les autres charges ne sont pas déduits.</p>

          <h3>Entonnoir (créés dans la période)</h3>
          <div className="od-kpis">
            <Kpi label="Devis" valeur={a.devis} sous={`${a.devis_chiffres} avec un prix`} />
            <Kpi label="Commandes" valeur={a.commandes} sous={`${taux(a.commandes, a.devis)} des devis`} />
            <Kpi label="Livrées" valeur={a.commandes_livrees} sous={`${taux(a.commandes_livrees, a.commandes)} des commandes`} />
            <Kpi label="En cours" valeur={a.commandes_en_cours} />
            <Kpi label="Annulées / abandonnées" valeur={a.commandes_annulees} sous={taux(a.commandes_annulees, a.commandes)} />
            <Kpi label="Clients fidèles" valeur={a.clients_fideles} sous="2 courses livrées ou plus" />
          </div>

          <h3>Google Ads</h3>
          {s.pub > 0 ? (
            <div className={`alert ${s.google.rentable ? "success" : "error"}`}>
              {formatCents(s.pub)} dépensés · {s.google.devis} devis · {s.google.livrees} course(s) livrée(s) · marge {formatCents(s.google.marge)}
              {" · "}<strong>{s.google.gain >= 0 ? "gain" : "perte"} {formatCents(Math.abs(s.google.gain))}</strong>
              {s.google.coutParCourse !== null ? ` · ${formatCents(s.google.coutParCourse)} de pub par course livrée` : ""}
            </div>
          ) : (
            <p className="muted">Saisissez la dépense Google Ads de la période pour voir si elle est rentable. Google : {s.google.devis} devis, {s.google.livrees} course(s) livrée(s), marge {formatCents(s.google.marge)}.</p>
          )}

          <h3>Par canal</h3>
          <div className="od-scroll">
            <table className="od-table">
              <thead><tr><th>Canal</th><th>Devis</th><th>Commandes</th><th>Livrées</th><th>Conversion</th><th>CA livré</th><th>Marge</th></tr></thead>
              <tbody>
                {(a.sources || []).map((x) => (
                  <tr key={x.source}>
                    <td>{libelleSource(x.source)}</td><td>{x.devis}</td><td>{x.commandes}</td><td>{x.livrees}</td>
                    <td>{taux(x.commandes, x.devis)}</td><td>{formatCents(x.ca_cents)}</td><td><strong>{formatCents(x.marge_cents)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3>Par mode et par offre</h3>
          <ul className="od-anomalies">
            {(a.modes || []).map((m) => <li key={m.mode}><strong>{m.mode === "convoyage" ? "Convoyage" : "Plateau"}</strong> · {m.commandes} commande(s) · {m.livrees} livrée(s) · marge {formatCents(m.marge_cents)}</li>)}
            {(a.offres || []).map((o) => <li key={o.offre}>Offre {o.offre === "unique" ? "prix unique" : o.offre} · {o.commandes} commande(s)</li>)}
          </ul>

          <h3>Transporteurs les plus actifs</h3>
          {!a.transporteurs?.length ? <p className="muted">Aucune course livrée sur la période.</p> : (
            <ul className="od-anomalies">
              {a.transporteurs.map((t) => <li key={t.transporteur}><strong>{t.transporteur}</strong> · {t.courses} course(s) · {formatCents(t.verse_cents)}</li>)}
            </ul>
          )}

          <h3>Pourquoi les commandes sont annulées</h3>
          {!a.annulations?.length ? <p className="muted">Aucune annulation.</p> : (
            <ul className="od-anomalies">
              {a.annulations.map((x) => <li key={x.motif}>{x.motif} · <strong>{x.n}</strong></li>)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
