import { useState } from "react";
import SecureFilePicker from "../SecureFilePicker";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { buildPrivateFilePath, randomIdempotencyKey, validateFiles } from "../lib/fileSafety";
import { uploadPrivateFile } from "../lib/privateFiles";
import { apporteurApi } from "../lib/apporteur";

// ============================================================================
// SECOTO 195 — Infos « documents » d'un transporteur du carnet : SIRET,
// adresse, assurance RC, Kbis et attestation d'assurance. Elles remplissent le
// bon de mission quand ce transporteur fait la course.
// ============================================================================

function PieceCarnet({ c, kind, libelle, fournie, onChange, onMessage }) {
  const [fichiers, setFichiers] = useState([]);
  const [operation, setOperation] = useState(randomIdempotencyKey);
  const [busy, setBusy] = useState(false);

  async function envoyer() {
    const v = validateFiles(fichiers, { allowPdf: true, maxFiles: 1, maxSizeBytes: 12 * 1024 * 1024, minFiles: 1 });
    if (!v.ok) { onMessage(v.errors.join(" "), true); return; }
    setBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const file = fichiers[0];
      const path = await buildPrivateFilePath({ accountId: user?.id, operationId: operation, index: 0, file });
      await uploadPrivateFile({ bucket: "documents", path, file });
      await apporteurApi.carnetDocument(supabase, c.id, kind, file, path, operation);
      setFichiers([]);
      setOperation(randomIdempotencyKey());
      onMessage(`${libelle} de ${c.full_name} enregistré.`);
      onChange();
    } catch (err) {
      onMessage(humanizeError(err, "Envoi impossible. Vous pouvez réessayer sans doublon."), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="apporteur-piece">
      <span>{libelle} : {fournie ? "✓ fourni" : "à ajouter"}</span>
      <SecureFilePicker files={fichiers} onChange={(x) => { setFichiers(x.slice(0, 1)); setOperation(randomIdempotencyKey()); }} allowPdf maxFiles={1} label={fournie ? "Remplacer" : "Choisir le fichier"} />
      {fichiers.length > 0 && (
        <button className="btn small primary" type="button" disabled={busy} onClick={envoyer}>{busy ? "Envoi…" : "Envoyer"}</button>
      )}
    </div>
  );
}

export default function DocumentsCarnet({ c, onChange, onMessage }) {
  const [ouvert, setOuvert] = useState(false);
  const [f, setF] = useState(() => ({
    siret: c.siret || "",
    adresse: c.adresse || "",
    assurance_compagnie: c.assurance_compagnie || "",
    assurance_police: c.assurance_police || "",
  }));
  const [busy, setBusy] = useState(false);
  const siretModifiable = !c.joined_at;
  const complet = Boolean(c.siret && c.assurance_compagnie && c.kbis_fourni && c.assurance_fournie);

  async function enregistrer() {
    setBusy(true);
    try {
      const patch = { adresse: f.adresse, assurance_compagnie: f.assurance_compagnie, assurance_police: f.assurance_police };
      if (siretModifiable) patch.siret = f.siret;
      await apporteurApi.modifier(supabase, c.id, patch);
      onMessage(`Infos de ${c.full_name} enregistrées : elles figureront sur ses bons de mission.`);
      onChange();
    } catch (err) {
      onMessage(humanizeError(err, "Enregistrement impossible."), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="apporteur-docs" open={ouvert} onToggle={(e) => setOuvert(e.currentTarget.open)}>
      <summary>Infos pour les documents {complet ? "✓" : "(à compléter)"}</summary>
      <div className="form-grid">
        <label className="field">
          <span>SIRET</span>
          <input inputMode="numeric" value={f.siret} disabled={!siretModifiable} onChange={(e) => setF({ ...f, siret: e.target.value })} placeholder="14 chiffres" />
        </label>
        <label className="field">
          <span>Adresse</span>
          <input value={f.adresse} onChange={(e) => setF({ ...f, adresse: e.target.value })} placeholder="N°, rue, code postal, ville" />
        </label>
        <label className="field">
          <span>Assurance RC — compagnie</span>
          <input value={f.assurance_compagnie} onChange={(e) => setF({ ...f, assurance_compagnie: e.target.value })} placeholder="Ex. AXA" />
        </label>
        <label className="field">
          <span>N° de police</span>
          <input value={f.assurance_police} onChange={(e) => setF({ ...f, assurance_police: e.target.value })} />
        </label>
      </div>
      {!siretModifiable && <p className="muted">Ce transporteur est inscrit : son SIRET vient de son propre compte.</p>}
      <button className="btn small primary" type="button" disabled={busy} onClick={enregistrer}>{busy ? "…" : "Enregistrer"}</button>
      <PieceCarnet c={c} kind="kbis" libelle="Kbis" fournie={c.kbis_fourni} onChange={onChange} onMessage={onMessage} />
      <PieceCarnet c={c} kind="assurance" libelle="Attestation d'assurance" fournie={c.assurance_fournie} onChange={onChange} onMessage={onMessage} />
    </details>
  );
}
