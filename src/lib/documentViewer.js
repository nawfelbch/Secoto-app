// Visionneuse des pièces justificatives (03/12/2026) — fonctions pures, testables.
// ----------------------------------------------------------------------------
// Avant : le bouton « Ouvrir » passait l'URL signée à navigator.share (feuille
// de partage iOS) au lieu d'afficher le document. Désormais le document
// s'affiche dans une visionneuse intégrée ; le partage n'est plus utilisé.

const IMAGES = new Set(["jpg", "jpeg", "jfif", "png", "webp", "gif", "heic", "heif", "bmp"]);

export function extensionDe(nom) {
  const m = String(nom || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return m ? m[1] : "";
}

/** "image" | "pdf" | "autre", d'après le type MIME puis l'extension. */
export function genreDocument({ fileName, filePath, mimeType } = {}) {
  const mime = String(mimeType || "").toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  const ext = extensionDe(fileName) || extensionDe(filePath);
  if (ext === "pdf") return "pdf";
  if (IMAGES.has(ext)) return "image";
  return "autre";
}

/** HEIC / HEIF : seul Safari (iOS, macOS) sait les afficher. */
export function estHeic({ fileName, filePath, mimeType } = {}) {
  const mime = String(mimeType || "").toLowerCase();
  const ext = extensionDe(fileName) || extensionDe(filePath);
  return mime.includes("heic") || mime.includes("heif") || ext === "heic" || ext === "heif";
}

/** Bucket privé du document (jamais public). */
export function bucketDocument(doc) {
  return doc?.docType ? "documents-pdf" : "documents";
}

/** Index suivant / précédent, borné. */
export function indexVoisin(index, total, sens) {
  const i = Number(index) + (sens < 0 ? -1 : 1);
  return Math.max(0, Math.min(Number(total) - 1, i));
}

/** Zoom borné entre 1 et 4. */
export function zoomBorne(z) {
  const n = Number(z);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(4, Math.round(n * 100) / 100));
}
