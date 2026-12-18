import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { apporteurApi } from "../lib/apporteur";
import { renderBonMissionHtml } from "../lib/documents";
import { enregistrerPdf } from "../lib/pdfDocument";
import { transporteurPourDocument } from "../lib/transporteurDocument";

// ============================================================================
// SECOTO 195 — Sur une mission attribuée à un apporteur : quel transporteur de
// son carnet fait la course. Le bon de mission (PDF) prend alors ce
// transporteur : nom, téléphone, adresse, SIRET, assurance.
// ============================================================================

export default function ExecutantCarnet({ mission }) {
  const [carnet, setCarnet] = useState(null);
  const [choix, setChoix] = useState(mission.executantCarnetId || "");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState(null);

  useEffect(() => {
    let actif = true;
    apporteurApi.carnet(supabase).then((l) => { if (actif) setCarnet(Array.isArray(l) ? l : []); }).catch(() => { if (actif) setCarnet([]); });
    supabase.rpc("secoto_transporteur_documents", { p_mission_id: mission.id }).then(({ data }) => {
      if (actif && data?.source === "carnet" && data.carnet_id) setChoix(data.carnet_id);
    });
    return () => { actif = false; };
  }, [mission.id]);

  async function enregistrer(id) {
    setChoix(id); setBusy("choix"); setMessage(null);
    try {
      await apporteurApi.executant(supabase, mission.id, id);
      setMessage({ ok: true, texte: id ? "Transporteur enregistré : il figure sur le bon de mission." : "Vous figurez à nouveau comme transporteur." });
    } catch (err) {
      setMessage({ ok: false, texte: humanizeError(err, "Enregistrement impossible.") });
    } finally {
      setBusy("");
    }
  }

  async function bonPdf() {
    setBusy("pdf"); setMessage(null);
    try {
      const { data, error } = await supabase.rpc("secoto_transporteur_documents", { p_mission_id: mission.id });
      if (error) throw error;
      const numero = `BM-${String(mission.publicRef || "").replace(/^MIS-/, "")}`;
      const html = renderBonMissionHtml(mission, transporteurPourDocument(data), { numero });
      await enregistrerPdf(html, numero, "Bon de mission");
    } catch (err) {
      setMessage({ ok: false, texte: humanizeError(err, "Bon de mission impossible.") });
    } finally {
      setBusy("");
    }
  }

  if (carnet === null) return null;
  return (
    <div className="applications-box executant-carnet">
      <h4>Transporteur qui fait la course</h4>
      {carnet.length === 0 ? (
        <p className="muted">Ajoutez votre transporteur dans votre carnet (espace apporteur) pour qu'il figure sur le bon de mission.</p>
      ) : (
        <select value={choix} disabled={Boolean(busy)} onChange={(e) => enregistrer(e.target.value)} aria-label="Transporteur qui fait la course">
          <option value="">Moi-même</option>
          {carnet.map((c) => <option key={c.id} value={c.id}>{c.full_name}{c.siret ? "" : " (SIRET à compléter)"}</option>)}
        </select>
      )}
      <button className="btn small primary" type="button" disabled={Boolean(busy)} onClick={bonPdf}>
        {busy === "pdf" ? "PDF en cours…" : "Bon de mission (PDF)"}
      </button>
      {message && <p className={`alert ${message.ok ? "success" : "error"}`}>{message.texte}</p>}
    </div>
  );
}
