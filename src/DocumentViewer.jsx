import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { bucketDocument, estHeic, genreDocument, indexVoisin, zoomBorne } from "./lib/documentViewer.js";

// Visionneuse plein écran des pièces justificatives (03/12/2026).
// ----------------------------------------------------------------------------
// · URL signée de 5 minutes, créée au moment de l'affichage (bucket privé).
// · Image : <img> ajustée à l'écran, zoom au pincement, au double tap, ou + / −.
// · PDF : pages dessinées avec pdf.js (chargé seulement à l'ouverture d'un PDF),
//   car Safari iOS et Chrome Android n'affichent pas un PDF dans une iframe.
//   Si pdf.js échoue, repli sur l'iframe, puis sur le bouton « Télécharger ».
// · Fermer : croix, touche Échap, ou glisser vers le bas.
// · Admin : « Valider » / « Refuser » sans quitter la visionneuse.

const DUREE_URL_S = 300;

async function urlSignee(doc, { telechargement = false } = {}) {
  const options = telechargement ? { download: doc.fileName || "document" } : undefined;
  const { data, error } = await supabase.storage.from(bucketDocument(doc)).createSignedUrl(doc.filePath, DUREE_URL_S, options);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error("Lien sécurisé indisponible.");
  return data.signedUrl;
}

let pdfjsPromesse = null;
function chargerPdfJs() {
  if (!pdfjsPromesse) {
    pdfjsPromesse = Promise.all([
      import("pdfjs-dist/legacy/build/pdf.js"),
      import("pdfjs-dist/legacy/build/pdf.worker.min.js?url"),
    ]).then(([lib, worker]) => {
      const pdfjs = lib.default || lib;
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    }).catch((e) => { pdfjsPromesse = null; throw e; });
  }
  return pdfjsPromesse;
}

function PagesPdf({ url, largeur, onEchec }) {
  const conteneur = useRef(null);
  useEffect(() => {
    let annule = false;
    let tache = null;
    (async () => {
      try {
        const pdfjs = await chargerPdfJs();
        tache = pdfjs.getDocument({ url, isEvalSupported: false });
        const pdf = await tache.promise;
        const boite = conteneur.current;
        if (!boite || annule) return;
        boite.replaceChildren();
        // Dessinées une fois, en haute définition (marge pour le zoom) ; le zoom
        // agrandit ensuite la page en CSS, sans la redessiner.
        const ratio = Math.min(window.devicePixelRatio || 1, 2) * 1.5;
        for (let n = 1; n <= pdf.numPages && !annule; n++) {
          const page = await pdf.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const echelle = (largeur / base.width) * ratio;
          const vue = page.getViewport({ scale: echelle });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(vue.width);
          canvas.height = Math.floor(vue.height);
          canvas.className = "dv-page";
          canvas.setAttribute("aria-label", `Page ${n} sur ${pdf.numPages}`);
          boite.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext("2d"), viewport: vue }).promise;
        }
      } catch (e) {
        if (!annule) onEchec?.(e);
      }
    })();
    return () => { annule = true; tache?.destroy?.(); };
  }, [url, largeur, onEchec]);
  return <div ref={conteneur} className="dv-pdf" />;
}

export default function DocumentViewer({ docs, index: indexInitial = 0, onClose, onDecision, busyId = null }) {
  const [index, setIndex] = useState(() => Math.max(0, Math.min(indexInitial, (docs?.length || 1) - 1)));
  // URL signée et erreurs rattachées au document affiché (changer de document
  // les invalide sans remise à zéro dans un effet).
  const [charge, setCharge] = useState({ id: null, url: "", erreur: "" });
  const [erreurLocale, setErreurLocale] = useState({ id: null, texte: "" });
  const [pdfEchecId, setPdfEchecId] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [largeur, setLargeur] = useState(() => Math.min(typeof window !== "undefined" ? window.innerWidth : 800, 1000) - 24);
  const [glisse, setGlisse] = useState(0);
  const scene = useRef(null);
  const geste = useRef(null);
  const dernierTap = useRef(0);

  const doc = docs?.[index] || null;
  const url = charge.id === doc?.id ? charge.url : "";
  const erreur = !doc?.filePath ? "Chemin du document introuvable."
    : (erreurLocale.id === doc.id && erreurLocale.texte) || (charge.id === doc.id ? charge.erreur : "");
  const pdfEchec = pdfEchecId === doc?.id;
  const setErreur = (texte) => setErreurLocale({ id: doc?.id, texte });
  const genre = doc ? genreDocument(doc) : "autre";
  const total = docs?.length || 0;

  // Nouveau document : nouvelle URL signée de 5 minutes.
  useEffect(() => {
    if (!doc?.filePath) return undefined;
    let actif = true;
    const id = doc.id;
    urlSignee(doc).then((u) => { if (actif) setCharge({ id, url: u, erreur: "" }); })
      .catch(() => { if (actif) setCharge({ id, url: "", erreur: "Impossible d’ouvrir le document sécurisé. Réessayez." }); });
    return () => { actif = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, doc?.filePath]);

  const docId = doc?.id;
  const echecPdf = useCallback(() => setPdfEchecId(docId), [docId]);
  const aller = useCallback((sens) => { setZoom(1); setIndex((i) => indexVoisin(i, total, sens)); }, [total]);

  // Clavier : Échap, flèches. Défilement de la page bloqué derrière la visionneuse.
  useEffect(() => {
    const touche = (e) => {
      if (e.key === "Escape") onClose?.();
      else if (e.key === "ArrowRight") aller(1);
      else if (e.key === "ArrowLeft") aller(-1);
    };
    const redim = () => setLargeur(Math.min(window.innerWidth, 1000) - 24);
    window.addEventListener("keydown", touche);
    window.addEventListener("resize", redim);
    const avant = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", touche);
      window.removeEventListener("resize", redim);
      document.body.style.overflow = avant;
    };
  }, [onClose, aller]);

  // Gestes tactiles : pincement (zoom), double tap, glisser vers le bas (fermer).
  const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  function debut(e) {
    if (e.touches.length === 2) {
      geste.current = { type: "pince", d0: distance(e.touches), z0: zoom };
    } else if (e.touches.length === 1) {
      const enHaut = (scene.current?.scrollTop || 0) <= 0;
      geste.current = { type: "glisse", y0: e.touches[0].clientY, x0: e.touches[0].clientX, actif: zoom === 1 && enHaut };
    }
  }
  function mouvement(e) {
    const g = geste.current;
    if (!g) return;
    if (g.type === "pince" && e.touches.length === 2) {
      setZoom(zoomBorne(g.z0 * (distance(e.touches) / g.d0)));
    } else if (g.type === "glisse" && g.actif && e.touches.length === 1) {
      const dy = e.touches[0].clientY - g.y0;
      if (dy > 0 && Math.abs(dy) > Math.abs(e.touches[0].clientX - g.x0)) setGlisse(dy);
    }
  }
  function fin(e) {
    const g = geste.current;
    geste.current = null;
    if (g?.type === "glisse") {
      if (glisse > 120) { onClose?.(); return; }
      setGlisse(0);
      if (e.changedTouches?.length === 1 && genre === "image") {
        const maintenant = Date.now();
        if (maintenant - dernierTap.current < 300) { setZoom((z) => (z > 1 ? 1 : 2.5)); dernierTap.current = 0; }
        else dernierTap.current = maintenant;
      }
    }
  }

  async function telecharger() {
    try {
      const u = await urlSignee(doc, { telechargement: true });
      const a = document.createElement("a");
      a.href = u; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    } catch { setErreur("Téléchargement impossible pour le moment."); }
  }

  if (!doc) return null;
  // HEIC (photo d'iPhone) : affiché par Safari / l'app iOS ; ailleurs, l'image
  // échoue (onError) et le message propose « Télécharger ».
  const largeurContenu = Math.round(largeur * zoom);

  return (
    <div className="dv-overlay" role="dialog" aria-modal="true" aria-label={`Document : ${doc.fileName || doc.type}`}
         style={glisse ? { transform: `translateY(${glisse}px)`, opacity: Math.max(0.4, 1 - glisse / 400) } : undefined}>
      <header className="dv-tete">
        <div className="dv-titre">
          <strong>{doc.type || "Document"}</strong>
          <span>{doc.fileName}{total > 1 ? ` · ${index + 1} / ${total}` : ""}</span>
        </div>
        <button type="button" className="dv-icone" onClick={onClose} aria-label="Fermer">✕</button>
      </header>

      <div className="dv-scene" ref={scene} onTouchStart={debut} onTouchMove={mouvement} onTouchEnd={fin}>
        {erreur && <p className="dv-message">{erreur}</p>}
        {!erreur && !url && <p className="dv-message">Chargement du document…</p>}
        {!erreur && url && genre === "image" && (
          <img className="dv-image" src={url} alt={doc.type || doc.fileName || "Document"} draggable={false}
               style={zoom > 1 ? { width: largeurContenu, maxWidth: "none", maxHeight: "none" } : undefined}
               onError={() => setErreur(estHeic(doc) ? "Photo HEIC d’iPhone : ce navigateur ne sait pas l’afficher. Utilisez « Télécharger »." : "Cette image ne peut pas s’afficher ici. Utilisez « Télécharger ».")} />
        )}
        {!erreur && url && genre === "pdf" && !pdfEchec && (
          <div style={{ width: largeurContenu }}><PagesPdf url={url} largeur={largeur} onEchec={echecPdf} /></div>
        )}
        {!erreur && url && genre === "pdf" && pdfEchec && (
          <iframe className="dv-iframe" src={url} title={doc.fileName || "Document PDF"} />
        )}
        {!erreur && url && genre === "autre" && (
          <div className="dv-message">
            <p>Ce format ne peut pas s’afficher dans l’application.</p>
            <button type="button" className="btn primary small" onClick={telecharger}>Télécharger</button>
          </div>
        )}
      </div>

      {total > 1 && (
        <>
          <button type="button" className="dv-fleche dv-prec" onClick={() => aller(-1)} disabled={index === 0} aria-label="Document précédent">‹</button>
          <button type="button" className="dv-fleche dv-suiv" onClick={() => aller(1)} disabled={index === total - 1} aria-label="Document suivant">›</button>
        </>
      )}

      <footer className="dv-pied">
        <div className="dv-zoom">
          <button type="button" className="dv-icone" onClick={() => setZoom((z) => zoomBorne(z - 0.5))} disabled={zoom <= 1} aria-label="Dézoomer">−</button>
          <button type="button" className="dv-icone" onClick={() => setZoom((z) => zoomBorne(z + 0.5))} disabled={zoom >= 4} aria-label="Zoomer">+</button>
          <button type="button" className="btn ghost small dv-telecharger" onClick={telecharger}>Télécharger</button>
        </div>
        {onDecision && (
          <div className="dv-decision">
            {doc.status && <span className={`status status-${doc.status}`}>{doc.status === "validated" ? "Validé" : doc.status === "rejected" ? "Refusé" : "En attente"}</span>}
            {doc.status !== "rejected" && (
              <button type="button" className="btn danger small" disabled={busyId === doc.id} onClick={() => onDecision(doc, "rejected")}>Refuser</button>
            )}
            {doc.status !== "validated" && (
              <button type="button" className="btn primary small" disabled={busyId === doc.id} onClick={() => onDecision(doc, "validated")}>Valider</button>
            )}
          </div>
        )}
      </footer>
    </div>
  );
}
