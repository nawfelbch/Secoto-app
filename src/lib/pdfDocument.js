// ============================================================================
// SECOTO 195 — Documents en VRAI PDF (devis, bon de mission, facture).
// ----------------------------------------------------------------------------
// Avant : « Télécharger » donnait un fichier .html. Sur iPhone, il s'ouvrait
// comme du texte brut. Désormais le document est rendu dans un cadre caché
// (A4, aucun script autorisé), photographié (html2canvas) puis mis en pages
// A4 dans un PDF (jsPDF). Les deux bibliothèques ne sont chargées qu'au
// moment du téléchargement : rien de plus au démarrage de l'app.
// ============================================================================

// Largeur d'une page A4 à 96 ppp : le document est mis en page comme à l'écran.
export const LARGEUR_A4_PX = 794;
const A4_MM = { largeur: 210, hauteur: 297 };

/** Nom de fichier propre, toujours en .pdf. */
export function nomFichierPdf(numero, repli = "document") {
  const base = String(numero || repli)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/\.(html?|pdf)$/i, "");
  return `${base || repli}.pdf`;
}

/**
 * Découpe une image haute de `hauteurPx` (largeur `largeurPx`) en tranches
 * d'une page A4. Renvoie la hauteur en pixels de chaque tranche.
 */
export function tranchesPages(largeurPx, hauteurPx) {
  if (!(largeurPx > 0) || !(hauteurPx > 0)) return [];
  const hauteurPage = Math.floor(largeurPx * (A4_MM.hauteur / A4_MM.largeur));
  const tranches = [];
  for (let y = 0; y < hauteurPx; y += hauteurPage) {
    const h = Math.min(hauteurPage, hauteurPx - y);
    // Une miette de quelques pixels en bas ne mérite pas une page blanche.
    if (h < 8 && tranches.length) break;
    tranches.push(h);
  }
  return tranches;
}

function attendreChargement(frame, html) {
  return new Promise((resolve, reject) => {
    const minuteur = setTimeout(() => reject(new Error("Le document met trop de temps à se préparer.")), 15000);
    frame.onload = () => { clearTimeout(minuteur); resolve(); };
    frame.srcdoc = html;
  });
}

/** Transforme le HTML d'un document SECOTO en Blob PDF (A4, multi-pages). */
export async function htmlVersPdf(html) {
  if (!html) throw new Error("Document vide.");
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const frame = document.createElement("iframe");
  // allow-same-origin seul : le document est lisible pour la capture, mais
  // aucun script qu'il contiendrait ne peut s'exécuter.
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${LARGEUR_A4_PX}px;height:1123px;border:0;visibility:hidden;`;
  document.body.appendChild(frame);
  try {
    await attendreChargement(frame, html);
    const doc = frame.contentDocument;
    if (!doc?.body) throw new Error("Document illisible.");
    try { await doc.fonts?.ready; } catch { /* polices facultatives */ }
    frame.style.height = `${Math.max(doc.documentElement.scrollHeight, 1123)}px`;
    // La feuille A4 des maquettes SECOTO (.page) ; sinon toute la page.
    const racine = doc.querySelector(".page") || doc.documentElement;
    const hauteur = Math.max(Math.ceil(racine.getBoundingClientRect().height), racine.scrollHeight, 1);

    const canvas = await html2canvas(racine, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
      logging: false,
      width: Math.min(LARGEUR_A4_PX, Math.ceil(racine.getBoundingClientRect().width) || LARGEUR_A4_PX),
      height: hauteur,
      windowWidth: LARGEUR_A4_PX,
      windowHeight: Math.max(hauteur, 1123),
    });

    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    const tranches = tranchesPages(canvas.width, canvas.height);
    const page = document.createElement("canvas");
    page.width = canvas.width;
    let y = 0;
    tranches.forEach((h, i) => {
      page.height = h;
      const ctx = page.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, page.width, h);
      ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (i > 0) pdf.addPage();
      const hauteurMm = (h * A4_MM.largeur) / canvas.width;
      pdf.addImage(page.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, A4_MM.largeur, hauteurMm);
      y += h;
    });
    return pdf.output("blob");
  } finally {
    frame.remove();
  }
}

function blobEnBase64(blob) {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(String(lecteur.result).split(",")[1] || "");
    lecteur.onerror = () => reject(lecteur.error || new Error("Lecture du PDF impossible."));
    lecteur.readAsDataURL(blob);
  });
}

/**
 * Crée le PDF puis l'enregistre :
 *  - app iPhone / Android : feuille de partage (Enregistrer dans Fichiers,
 *    WhatsApp, Mail, Imprimer…) ;
 *  - navigateur : téléchargement direct du fichier .pdf.
 * Renvoie "partage", "telecharge" ou "annule".
 */
export async function enregistrerPdf(html, numero, titre = "Document SECOTO") {
  const blob = await htmlVersPdf(html);
  const fileName = nomFichierPdf(numero);

  const { isNativePlatform } = await import("../platform/runtime");
  if (isNativePlatform()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const { uri } = await Filesystem.writeFile({
      path: fileName,
      data: await blobEnBase64(blob),
      directory: Directory.Cache,
    });
    try {
      await Share.share({ title: titre, url: uri, dialogTitle: titre });
    } catch (e) {
      if (/cancel/i.test(String(e?.message || ""))) return "annule";
      throw e;
    }
    return "partage";
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return "telecharge";
}
