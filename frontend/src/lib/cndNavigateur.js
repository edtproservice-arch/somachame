// Lecture des rapports de contrôle CND (PDF scannés) directement dans le navigateur :
// pdf.js dessine chaque page, Tesseract.js la lit, puis la même analyse que
// backend/cnd.py extrait le type de PV, son n°, le projet et les repères
// (avec la case cochée des PV visuels). Sert sur le site, où le serveur
// ne fait pas d'OCR.

const RE_REPERE = /^(?:\d+-)*[A-Z]{1,4}-?\d+(?:-\d+)*$/;
const RE_MATIERE = /^(?:S\d{3}(?:JR|J0|J2)?|S\d{1,2})$/;
const RE_PV = /\d{3}\.[A-Z]{2,5}\.\d{3}\.(?:VT|PT|MT|UT|RT)\.\d{3}[./]\d{2,3}/i;
const TAILLE = 2200; // plus grand côté de la page dessinée (px)

const simple = (t) =>
  (t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '')
    .toUpperCase();

/**
 * Repère lu par Tesseract, corrigé des confusions courantes du chiffre 1 :
 * « BDI-2 » → BD1-2, « BDI16-7 » / « BDI1-2 » → BD16-7 / BD1-2 (I parasite).
 */
function nettoyer(t) {
  let s = simple(t).replace(/^[.:;,'"|([]+|[.:;,'"|)\]]+$/g, '');
  s = s.replace(/^((?:\d+-)*[A-Z]{2,})[IL|](?=-)/, '$11').replace(/^((?:\d+-)*[A-Z]{2,})[IL|](?=\d)/, '$1');
  s = s.replace(/(-\d*)[IL|]/g, '$11').replace(/(-\d*)O/g, '$10');
  return s;
}

const RE_PROFIL = /^(?:HE[ABM]|IPE|IPN|UPN|UPE|UAP|PL|TN|TR|ROND|L)\d/;

/** Repère de pièce. court=true accepte aussi « PR1 », « P4 » (colonne repère d'un PV VT). */
function estRepere(t, court = false) {
  const s = nettoyer(t);
  if ((RE_REPERE.test(s) && !RE_MATIERE.test(s) && s.includes('-')) || /^[A-Z]{1,4}\d+-\d+$/.test(s)) return true;
  return court && /^[A-Z]{1,4}\d{1,3}$/.test(s) && !RE_MATIERE.test(s) && !RE_PROFIL.test(s);
}

function typePage(texte) {
  const t = simple(texte);
  if (t.includes('MAGNETOSCOPIE') || t.includes('.MT.')) return 'MT';
  if (t.includes('RESSUAGE') || t.includes('PENETRANT') || t.includes('.PT.')) return 'PT';
  if (t.includes('VISUEL') || t.includes('(VT)') || t.includes('.VT.')) return 'VT';
  return '';
}

/** Part de pixels sombres autour de (x, y). */
function noirceur(ctx, x, y, dx, dy) {
  const { data } = ctx.getImageData(Math.round(x - dx), Math.round(y - dy), Math.round(2 * dx), Math.round(2 * dy));
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if ((data[i] + data[i + 1] + data[i + 2]) / 3 < 160) n += 1;
  return n / (data.length / 4);
}

function resultatCoche(ctx, y, colonnes, echelle) {
  const scores = Object.entries(colonnes).map(([nom, x]) => [nom, noirceur(ctx, x, y, 14 * echelle, 10 * echelle)]);
  scores.sort((a, b) => b[1] - a[1]);
  const [[nom, score], [, autre]] = scores;
  return score > 0.05 && score > 2 * autre ? nom : '';
}

/** Analyse d'une page lue : mêmes règles que backend/cnd.py (lire_page). */
function analyser(lignes, ctx, numero, echelle) {
  const mots = lignes.flatMap((l, il) =>
    l.words.map((w, iw) => ({
      texte: w.text,
      x: (w.bbox.x0 + w.bbox.x1) / 2,
      y: (w.bbox.y0 + w.bbox.y1) / 2,
      il,
      iw,
    })),
  );
  const texte = lignes.map((l) => l.text).join(' ');
  const page = { numero, type: typePage(texte), pv: '', projet: '', projet_libelle: '', reperes: [] };

  const pv = mots.map((m) => simple(m.texte).match(RE_PV)).find(Boolean) || simple(texte).match(RE_PV);
  if (pv) page.pv = pv[0];
  // N° de projet : « Projet : 2685 CLEMESSY », d'abord sur la ligne « Projet », sinon ailleurs.
  const candidates = [...lignes.filter((l) => /PROJET/i.test(l.text)), ...lignes];
  for (const l of /PROJET/i.test(texte) ? candidates : []) {
    const m = l.text.match(/(?:^|[^\d/])(\d{4})\s*([A-Z][A-Z ]{3,})/);
    if (m) {
      page.projet = m[1];
      page.projet_libelle = `${m[1]} ${m[2].trim()}`;
      break;
    }
  }

  if (page.type === 'VT') {
    const entete = lignes.find((l) => simple(l.text).includes('REPERE') && simple(l.text).includes('PIECE'));
    const fin = lignes.find((l) => simple(l.text).startsWith('DESIGNATIONDESDEFAUTS'));
    const y0 = entete ? entete.bbox.y0 : 0;
    const y1 = fin ? fin.bbox.y0 : Infinity;
    // Colonnes de résultat : « Conforme », « Non conforme », « Conforme après réparation ».
    const colonnes = {};
    for (const m of mots) {
      if (!/^CO[NM]F[OR]{0,2}[MN]E?$/.test(simple(m.texte).replace(/[^A-Z]/g, ''))) continue; // tolère « Confome »
      const ligne = lignes[m.il].words;
      const avant = simple(ligne[m.iw - 1]?.text).replace(/[^A-Z]/g, '');
      const apres = simple(ligne[m.iw + 1]?.text);
      if (apres.startsWith('APR')) colonnes.conforme_apres_reparation ??= m.x;
      else if (avant === 'NON') colonnes.non_conforme ??= (m.x + (ligne[m.iw - 1].bbox.x0 + ligne[m.iw - 1].bbox.x1) / 2) / 2;
      else colonnes.conforme ??= m.x;
    }
    // Colonne « Repère de la pièce » : à gauche du tableau.
    const xMax = Object.keys(colonnes).length
      ? Math.min(...Object.values(colonnes)) - 40 * echelle
      : ctx.canvas.width * 0.3;
    for (const m of [...mots].sort((a, b) => a.y - b.y)) {
      const court = entete ? m.x < (entete.bbox.x0 + entete.bbox.x1) / 2 + 150 * echelle : m.x < ctx.canvas.width * 0.2;
      if (m.y > y0 && m.y < y1 && m.x < xMax && estRepere(m.texte, court)) {
        const resultat = Object.keys(colonnes).length === 3 ? resultatCoche(ctx, m.y, colonnes, echelle) : '';
        page.reperes.push({ repere: nettoyer(m.texte), page: numero, type: 'VT', pv: page.pv, resultat });
      }
    }
  } else if (page.type === 'PT' || page.type === 'MT') {
    // « Repère n° : 164-BD5-4 » dans le cartouche, au-dessus du tableau des soudures.
    // Les références de produits (« Ref : DP-55 », « Ref : D-100 ») ne sont pas des repères.
    const apresRef = (m) =>
      mots.some((r) => /^R[EÉ]F/.test(simple(r.texte)) && Math.abs(r.y - m.y) < 20 * echelle && r.x < m.x && m.x - r.x < 160 * echelle);
    const cartouche = mots
      .filter((m) => m.y < ctx.canvas.height * 0.45 && estRepere(m.texte) && !apresRef(m))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    if (cartouche.length)
      page.reperes.push({ repere: nettoyer(cartouche[0].texte), page: numero, type: page.type, pv: page.pv, resultat: '' });
  }
  return page;
}

/**
 * Lit tout le PDF ; surPage(page, numéro, total) est appelée après chaque page.
 * Renvoie { pages, projet, projet_libelle, total }.
 */
export async function lireRapportNavigateur(fichier, surPage, signal) {
  const [pdfjs, { default: urlWorker }, { createWorker }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    import('tesseract.js'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = urlWorker;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await fichier.arrayBuffer()) }).promise;
  const ocr = await createWorker('eng');
  // Texte épars : les tableaux quadrillés des PV sont mieux lus mot par mot.
  await ocr.setParameters({ tessedit_pageseg_mode: '11' });
  const pages = [];
  try {
    for (let i = 1; i <= pdf.numPages; i += 1) {
      if (signal?.aborted) throw new Error('Lecture annulée.');
      const p = await pdf.getPage(i);
      const base = p.getViewport({ scale: 1 });
      const scale = TAILLE / Math.max(base.width, base.height);
      const viewport = p.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await p.render({ canvas, viewport, background: 'white' }).promise;
      const { data } = await ocr.recognize(canvas, {}, { blocks: true });
      const lignes = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((pa) => pa.lines));
      // Les seuils de backend/cnd.py sont pour une page de 1600 px.
      const echelle = Math.max(canvas.width, canvas.height) / 1600;
      const page = analyser(lignes, canvas.getContext('2d', { willReadFrequently: true }), i, echelle);
      pages.push(page);
      surPage?.(page, i, pdf.numPages);
      p.cleanup();
    }
  } finally {
    await ocr.terminate();
  }
  const compte = {};
  for (const p of pages) if (p.projet) compte[p.projet] = (compte[p.projet] || 0) + 1;
  const projet = Object.entries(compte).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  return {
    pages,
    total: pdf.numPages,
    projet,
    projet_libelle: pages.find((p) => p.projet === projet)?.projet_libelle || '',
  };
}

export async function nombrePagesPdf(fichier) {
  const pdfjs = await import('pdfjs-dist');
  const { default: urlWorker } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = urlWorker;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await fichier.arrayBuffer()) }).promise;
  return pdf.numPages;
}
