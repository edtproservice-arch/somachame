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

/** Télécharge un fichier produit, sous son nom d'origine. */
export async function telecharger(jeton, quoi, nom) {
  const r = await fetch(`/api/telecharger/${jeton}/${quoi}`);
  if (!r.ok) throw new Error(await erreurDe(r));
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
