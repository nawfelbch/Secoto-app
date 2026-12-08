// Lecture des refus de Supabase Storage (sans dépendance : testable seule).

/** Refus « fichier déjà présent » de Supabase Storage (HTTP 409, ou 400 + statusCode 409). */
export function estDoublonStockage(error) {
  if (error?.status === 409) return true;
  if (error?.status !== 400) return false;
  const texte = String(error?.responseText || "");
  try {
    const corps = JSON.parse(texte);
    if (String(corps?.statusCode) === "409" || /duplicate/i.test(String(corps?.error || ""))) return true;
  } catch { /* corps non JSON */ }
  return /already exists|duplicate/i.test(texte);
}
