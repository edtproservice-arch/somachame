/** Appels à l'API Python (FastAPI). */

async function erreurDe(reponse) {
  try {
    const corps = await reponse.json();
    return corps.detail || `Erreur ${reponse.status}`;
  } catch {
    return `Le serveur Python ne répond pas (erreur ${reponse.status}). Est-il démarré ?`;
  }
}

export async function convertir({ fichier, codeProjet, source, categorie }) {
  const donnees = new FormData();
  donnees.append('fichier', fichier);
  donnees.append('code_projet', codeProjet ?? '');
  donnees.append('source', source ?? '');
  donnees.append('categorie', categorie ?? '');
  let reponse;
  try {
    reponse = await fetch('/api/convertir', { method: 'POST', body: donnees });
  } catch {
    throw new Error('Le serveur Python est injoignable. Lancez-le puis réessayez.');
  }
  if (!reponse.ok) throw new Error(await erreurDe(reponse));
  return reponse.json();
}

export async function categories() {
  const r = await fetch('/api/categories');
  if (!r.ok) throw new Error(await erreurDe(r));
  return r.json();
}

/**
 * Enregistre un classeur reçu dans la réponse de /api/convertir (base64).
 * Aucun nouvel appel au serveur : l'API est sans état (Vercel).
 */
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function telecharger(contenuBase64, nom) {
  const binaire = atob(contenuBase64);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([octets], { type: MIME_XLSX }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
