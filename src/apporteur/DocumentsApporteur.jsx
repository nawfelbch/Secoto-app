import { useState } from "react";
import SecureFilePicker from "../SecureFilePicker";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { buildPrivateFilePath, randomIdempotencyKey, validateFiles } from "../lib/fileSafety";
import { uploadPrivateFile } from "../lib/privateFiles";
import { DOCUMENTS_APPORTEUR, documentsManquants } from "../lib/apporteur";

// ============================================================================
// SECOTO 189 — Pièces de l'apporteur : Kbis et attestation d'assurance RC pro,
// validées par SECOTO avant toute mission. Même dossier privé et même
// enregistrement que les pièces des transporteurs.
// ============================================================================

const STATUTS = { uploaded: "En cours de vérification", validated: "Validé", rejected: "Refusé" };
const TYPES = [...DOCUMENTS_APPORTEUR, { value: "piece_identite", label: "Pièce d'identité" }, { value: "autre", label: "Autre document" }];

export default function DocumentsApporteur({ profil, onChange }) {
  const [type, setType] = useState("kbis_siren");
  const [fichiers, setFichiers] = useState([]);
  const [operation, setOperation] = useState(randomIdempotencyKey);
  const [progression, setProgression] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState("");
  const [message, setMessage] = useState("");
  const manquants = documentsManquants(profil?.documents || []);

  async function envoyer() {
    const validation = validateFiles(fichiers, { allowPdf: true, maxFiles: 1, maxSizeBytes: 12 * 1024 * 1024, minFiles: 1 });
    if (!validation.ok) { setErreur(validation.errors.join(" ")); return; }
    setBusy(true); setErreur(""); setMessage("");
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const file = fichiers[0];
      const path = await buildPrivateFilePath({ accountId: user?.id, operationId: operation, index: 0, file });
      setProgression(0);
      await uploadPrivateFile({ bucket: "documents", path, file, onProgress: setProgression });
      const { error } = await supabase.rpc("secoto_register_transporter_document", {
        p_document_type: type, p_file_name: file.name, p_file_path: path,
        p_mime_type: file.type, p_size_bytes: file.size, p_idempotency_key: operation,
      });
      if (error) throw error;
      setFichiers([]);
      setOperation(randomIdempotencyKey());
      setMessage("Document envoyé : SECOTO le vérifie rapidement.");
      onChange?.();
    } catch (err) {
      setErreur(humanizeError(err, "Envoi impossible. Vous pouvez réessayer sans créer de doublon."));
    } finally {
      setBusy(false);
      setProgression(null);
    }
  }

  return (
    <div className="panel">
      <h3>Mes documents</h3>
      <p className="muted">
        Obligatoires avant votre première mission : votre extrait Kbis (ou avis SIRENE) et votre attestation d'assurance RC pro.
        Ils restent privés : seule l'Équipe SECOTO les consulte.
      </p>
      {manquants.length > 0
        ? <p className="alert">À fournir ou en attente de validation : {manquants.map((m) => m.label).join(", ")}.</p>
        : <p className="alert success">Vos documents sont validés.</p>}
      <div className="form-grid">
        <label className="field"><span>Type de document</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <SecureFilePicker
          files={fichiers}
          onChange={(f) => { setFichiers(f.slice(0, 1)); setOperation(randomIdempotencyKey()); }}
          label="Fichier PDF ou photo"
          allowPdf
          maxFiles={1}
          disabled={busy}
          progress={progression}
        />
        <button className="btn primary field-full" type="button" disabled={busy || fichiers.length !== 1} onClick={envoyer}>
          {busy ? "Envoi…" : "Envoyer le document"}
        </button>
      </div>
      {message && <p className="alert success" role="status">{message}</p>}
      {erreur && <p className="alert error" role="alert">{erreur}</p>}
      <div className="cards">
        {(profil?.documents || []).map((d) => (
          <article className="mission-card" key={d.id}>
            <div className="card-top">
              <span className="badge">{TYPES.find((t) => t.value === d.type)?.label || d.type}</span>
              <span className={`od-pill ${d.status === "validated" ? "is-ok" : d.status === "rejected" ? "is-bad" : "is-warn"}`}>{STATUTS[d.status] || d.status}</span>
            </div>
            <p className="muted">{d.file_name}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
