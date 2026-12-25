/**
 * Appels à l'API Python (FastAPI).
 *
 * Site web : l'API est sur la même origine (`/api/...`).
 * Application de bureau (Tauri) : l'API est le moteur Python embarqué, lancé
 * par l'application sur un port local ; on attend qu'il soit prêt.
 */

export const estBureau = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let baseApi = null;

async function base() {
  if (!estBureau) return '';
  if (!baseApi) {
    baseApi = (async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      const url = await invoke('api_url');
      // Le moteur met quelques secondes à démarrer.
      for (let i = 0; i < 120; i++) {
        try {
          const r = await fetch(`${url}/api/categories`);
          if (r.ok) return url;
        } catch {
          /* pas encore prêt */
        }
        await new Promise((ok) => setTimeout(ok, 500));
      }
      baseApi = null;
      throw new Error("Le moteur de traitement n'a pas démarré. Relancez l'application.");
    })();
  }
  return baseApi;
}

/** À l'ouverture de l'application de bureau : démarre l'attente du moteur. */
export function preparer() {
  return base().catch(() => {});
}

async function erreurDe(reponse) {
  try {
    const corps = await reponse.json();
    const d = corps.detail;
    return (d && typeof d === 'object' ? d.message : d) || `Erreur ${reponse.status}`;
  } catch {
    return `Le serveur Python ne répond pas (erreur ${reponse.status}). Est-il démarré ?`;
  }
}

/**
 * Projet déjà enregistré (même affaire, OF, révision) et `ecraser` vide : l'erreur
 * levée porte `existant` (le projet en base) ; on rappelle avec ecraser « oui » ou « non ».
 */
export async function convertir({ fichier, codeProjet, source, categorie, refsManuelles, ecraser = '' }) {
  const donnees = new FormData();
  donnees.append('fichier', fichier);
  donnees.append('code_projet', codeProjet ?? '');
  donnees.append('source', source ?? '');
  donnees.append('categorie', categorie ?? '');
  // Références saisies pour les profils absents de REF : { profil: référence }
  donnees.append('refs_manuelles', JSON.stringify(refsManuelles ?? {}));
  donnees.append('ecraser', ecraser);
  const adresse = await base();
  let reponse;
  try {
    reponse = await fetch(`${adresse}/api/convertir`, { method: 'POST', body: donnees, headers: entetes() });
  } catch {
    throw new Error('Le serveur Python est injoignable. Lancez-le puis réessayez.');
  }
  if (reponse.status === 401) sessionExpiree();
  if (reponse.status === 409) {
    const { detail } = await reponse.json();
    throw Object.assign(new Error(detail.message), { existant: detail.existant });
  }
  if (!reponse.ok) throw new Error(await erreurDe(reponse));
  return reponse.json();
}

export async function categories() {
  const r = await fetch(`${await base()}/api/categories`);
  if (!r.ok) throw new Error(await erreurDe(r));
  return r.json();
}

/**
 * Enregistre un classeur reçu dans la réponse de /api/convertir (base64).
 * Aucun nouvel appel au serveur : l'API est sans état (Vercel).
 */
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Télécharge un canevas. S'il est livré en plusieurs parties (une feuille d'import
 * dépasse 100 lignes), les fichiers sont téléchargés l'un après l'autre.
 * Renvoie les chemins (bureau) ou noms enregistrés.
 */
export async function telechargerSortie(sortie) {
  const fichiers = sortie.parties?.length ? sortie.parties : [sortie];
  const faits = [];
  for (const f of fichiers) {
    const chemin = await telecharger(f.contenu, f.nom);
    if (chemin) faits.push(chemin);
  }
  return faits;
}

export async function telecharger(contenuBase64, nom) {
  if (estBureau) {
    // Fenêtre « Enregistrer sous » de Windows ; null si annulé.
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('enregistrer', { nom, contenu: contenuBase64 });
  }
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
  return nom;
}

// ───────────────────────────── Session ─────────────────────────────

const JETON = 'somachame-jeton';

/** Jeton de session, gardé dans ce navigateur (ou cette application). */
export const session = {
  jeton: () => localStorage.getItem(JETON) ?? '',
  ouvrir: (j) => localStorage.setItem(JETON, j),
  fermer: () => localStorage.removeItem(JETON),
};

/** Prévient l'application qu'il faut se reconnecter (session expirée). */
function sessionExpiree() {
  session.fermer();
  window.dispatchEvent(new Event('somachame:deconnexion'));
}

const entetes = () => (session.jeton() ? { Authorization: `Bearer ${session.jeton()}` } : {});

async function appel(chemin, options = {}) {
  const adresse = await base();
  let r;
  try {
    r = await fetch(`${adresse}${chemin}`, {
      ...options,
      headers: { ...entetes(), ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    throw Object.assign(new Error('Le serveur Python est injoignable.'), { status: 0 });
  }
  if (r.status === 401 && !chemin.startsWith('/api/connexion')) sessionExpiree();
  if (!r.ok) throw Object.assign(new Error(await erreurDe(r)), { status: r.status });
  return r.json();
}

export const connexion = (identifiant, motDePasse) =>
  appel('/api/connexion', {
    method: 'POST',
    body: JSON.stringify({ identifiant, mot_de_passe: motDePasse }),
  });
export const moi = () => appel('/api/moi');

// ───────────────────────────── Projets enregistrés ─────────────────────────────

export const listerProjets = (q = '') => appel(`/api/projets?q=${encodeURIComponent(q)}`);
export const fichierProjet = (cle, quoi) =>
  appel(`/api/projets/${encodeURIComponent(cle)}/fichier/${quoi}`);
export const supprimerProjet = (cle) =>
  appel(`/api/projets/${encodeURIComponent(cle)}`, { method: 'DELETE' });
export const etatSynchro = () => appel('/api/synchro');
export const synchroniser = () => appel('/api/synchro', { method: 'POST' });

// ───────────────────────────── Utilisateurs (administrateurs) ─────────────────────────────

export const listerUtilisateurs = () => appel('/api/utilisateurs');
export const creerUtilisateur = (u) =>
  appel('/api/utilisateurs', { method: 'POST', body: JSON.stringify(u) });
export const modifierUtilisateur = (identifiant, champs) =>
  appel(`/api/utilisateurs/${encodeURIComponent(identifiant)}`, {
    method: 'PUT',
    body: JSON.stringify(champs),
  });
export const modifierProfil = (champs) =>
  appel('/api/moi', { method: 'PUT', body: JSON.stringify(champs) });
/** Classeur Excel des projets donnés par leur clé, dans cet ordre. */
export const exporterListeProjets = (cles) =>
  appel('/api/projets/liste-excel', { method: 'POST', body: JSON.stringify({ cles }) });

// ───────────────────────────── Références ajoutées à REF ─────────────────────────────

export const listerReferences = () => appel('/api/references');
export const ajouterReference = (r) =>
  appel('/api/references', { method: 'POST', body: JSON.stringify(r) });
export const modifierReference = (cle, r) =>
  appel(`/api/references/${encodeURIComponent(cle)}`, { method: 'PUT', body: JSON.stringify(r) });
export const supprimerReference = (cle) =>
  appel(`/api/references/${encodeURIComponent(cle)}`, { method: 'DELETE' });
export const referencesCanevas = () => appel('/api/references/canevas');
export const modifierReferenceCanevas = (r) =>
  appel('/api/references/canevas', { method: 'PUT', body: JSON.stringify(r) });
export const retablirReferenceCanevas = (original) =>
  appel('/api/references/canevas/retablir', { method: 'POST', body: JSON.stringify({ original }) });
export const exporterReferences = () => appel('/api/references/excel');
/** Refait la conversion d'un OF enregistré avec les références disponibles maintenant. */
export const regenererProjet = (cle) =>
  appel(`/api/projets/${encodeURIComponent(cle)}/regenerer`, { method: 'POST' });

// ───────────────────────────── Contrôle CND ─────────────────────────────

export const etatCnd = () => appel('/api/cnd');
/** Envoie un rapport PDF scanné : la lecture OCR se fait en arrière-plan (suivreCnd). */
export async function lireCnd(fichier) {
  const donnees = new FormData();
  donnees.append('fichier', fichier);
  const adresse = await base();
  let r;
  try {
    r = await fetch(`${adresse}/api/cnd/lire`, { method: 'POST', body: donnees, headers: entetes() });
  } catch {
    throw new Error('Le serveur Python est injoignable.');
  }
  if (r.status === 401) sessionExpiree();
  if (!r.ok) throw new Error(await erreurDe(r));
  return r.json();
}
export const suivreCnd = (id) => appel(`/api/cnd/lire/${id}`);
export const comparerCnd = (corps) =>
  appel('/api/cnd/comparer', { method: 'POST', body: JSON.stringify(corps) });
/** Contrôles CND enregistrés (chaque comparaison l'est automatiquement). */
export const listerControles = () => appel('/api/cnd/controles');
export const ouvrirControle = (id) => appel(`/api/cnd/controles/${id}`);
export const supprimerControle = (id) => appel(`/api/cnd/controles/${id}`, { method: 'DELETE' });
