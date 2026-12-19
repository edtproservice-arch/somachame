/**
 * Couleurs d'accent, attribuées de façon stable à partir d'un texte
 * (nom d'utilisateur, code affaire) : la même valeur garde toujours sa couleur.
 * Classes écrites en entier pour que Tailwind les garde.
 */
export const TEINTES = [
  'bg-emerald-100 text-emerald-700 ring-emerald-200',
  'bg-sky-100 text-sky-700 ring-sky-200',
  'bg-violet-100 text-violet-700 ring-violet-200',
  'bg-amber-100 text-amber-800 ring-amber-200',
  'bg-rose-100 text-rose-700 ring-rose-200',
  'bg-teal-100 text-teal-700 ring-teal-200',
  'bg-indigo-100 text-indigo-700 ring-indigo-200',
  'bg-orange-100 text-orange-700 ring-orange-200',
];

export function teinte(texte = '') {
  let h = 0;
  for (const c of String(texte)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TEINTES[h % TEINTES.length];
}

/** Une couleur par document : OF, canva de produit, canva nomenclature. */
export const COULEUR_FICHIER = {
  of: 'text-sky-600',
  produit: 'text-amber-600',
  nomenclature: 'text-violet-600',
};
