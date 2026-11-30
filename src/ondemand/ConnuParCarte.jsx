import { useEffect, useState } from "react";
import { connuParADemander, enregistrerConnuPar } from "../lib/connuPar";
import { CHOIX_CONNU_PAR, reporteeCetteSession, reporterCetteSession } from "../lib/connuParChoix";

// 163 : une petite carte, une seule fois par client. « Plus tard » la masque
// jusqu'à la prochaine visite ; une réponse la masque pour de bon.
export default function ConnuParCarte() {
  const [visible, setVisible] = useState(false);
  const [merci, setMerci] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (reporteeCetteSession()) return undefined;
    let vivant = true;
    connuParADemander().then((oui) => { if (vivant) setVisible(oui); });
    return () => { vivant = false; };
  }, []);

  if (merci) return <div className="alert success connu-par">Merci pour votre réponse !</div>;
  if (!visible) return null;

  async function choisir(valeur) {
    setBusy(true);
    try {
      await enregistrerConnuPar(valeur);
      setMerci(true);
      setTimeout(() => setMerci(false), 2500);
    } catch {
      reporterCetteSession();
    } finally {
      setBusy(false);
      setVisible(false);
    }
  }

  return (
    <div className="connu-par card-section">
      <p><strong>Comment avez-vous connu SECOTO ?</strong></p>
      <div className="connu-par-choix">
        {CHOIX_CONNU_PAR.map((c) => (
          <button key={c.value} type="button" className="btn connu-par-btn" disabled={busy} onClick={() => choisir(c.value)}>{c.label}</button>
        ))}
      </div>
      <button type="button" className="connu-par-plus-tard" onClick={() => { reporterCetteSession(); setVisible(false); }}>Plus tard</button>
    </div>
  );
}
