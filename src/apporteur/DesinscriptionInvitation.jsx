import { useState } from "react";
import { supabase } from "../supabaseClient";
import { apporteurApi } from "../lib/apporteur";

// ============================================================================
// SECOTO 186 — Page du lien « ne plus recevoir d'invitations » (e-mail
// d'invitation d'un apporteur). Aucun compte nécessaire. Le refus vaut pour
// tous les apporteurs.
// ============================================================================

export default function DesinscriptionInvitation({ token }) {
  const [etat, setEtat] = useState("question");

  async function confirmer() {
    setEtat("envoi");
    try {
      const ok = await apporteurApi.refuserInvitations(supabase, token);
      setEtat(ok ? "fait" : "invalide");
    } catch {
      setEtat("erreur");
    }
  }

  return (
    <main className="app-shell">
      <section className="panel" style={{ maxWidth: 560, margin: "48px auto" }}>
        <h1>Invitations SECOTO</h1>
        {etat === "question" && (
          <>
            <p>Vous ne souhaitez plus recevoir d'invitations à rejoindre SECOTO ?</p>
            <button className="btn primary" type="button" onClick={confirmer}>Ne plus recevoir d'invitations</button>
          </>
        )}
        {etat === "envoi" && <p>Enregistrement…</p>}
        {etat === "fait" && (
          <p className="alert success">C'est noté : vous ne recevrez plus d'invitations SECOTO, de la part d'aucun apporteur.</p>
        )}
        {etat === "invalide" && (
          <p className="alert error">Ce lien n'est plus valable. Écrivez-nous à contact.secoto@gmail.com et nous retirerons vos coordonnées.</p>
        )}
        {etat === "erreur" && (
          <>
            <p className="alert error">Enregistrement impossible pour le moment. Réessayez dans un instant.</p>
            <button className="btn ghost" type="button" onClick={confirmer}>Réessayer</button>
          </>
        )}
      </section>
    </main>
  );
}
