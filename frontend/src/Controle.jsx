import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileScan,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';

import { Avatar } from '@/components/avatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { comparerCnd, etatCnd, lireCnd, listerControles, ouvrirControle, suivreCnd, supprimerControle } from '@/lib/api';
import { lireRapportNavigateur } from '@/lib/cndNavigateur';
import { cn } from '@/lib/utils';

const RESULTATS = {
  conforme: ['Conforme', 'bg-primary/10 text-primary'],
  conforme_apres_reparation: ['Conforme après réparation', 'bg-warning/15 text-warning'],
  non_conforme: ['Non conforme', 'bg-destructive/10 text-destructive'],
};
const TYPES = { VT: 'Visuel', PT: 'Ressuage', MT: 'Magnétoscopie' };

/** Page « Contrôle CND » : repères des rapports de contrôle comparés aux pièces des OF du projet. */
export default function Controle() {
  const [etat, setEtat] = useState(null);
  const [lecture, setLecture] = useState(null);       // suivi de la lecture OCR
  const [controles, setControles] = useState([]);     // repères contrôlés (lus ou saisis)
  const [projet, setProjet] = useState('');
  const [resultat, setResultat] = useState(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  const [ident, setIdent] = useState(null);           // contrôle enregistré affiché
  const [historique, setHistorique] = useState([]);

  const rafraichir = () => listerControles().then(setHistorique).catch((e) => setErreur(e.message));

  useEffect(() => {
    etatCnd().then(setEtat).catch((e) => setErreur(e.message));
    rafraichir();
  }, []);

  function nouveau() {
    setErreur('');
    setLecture(null);
    setControles([]);
    setProjet('');
    setResultat(null);
    setIdent(null);
  }

  /** Rouvre un contrôle enregistré, avec son résultat du jour de la comparaison. */
  async function ouvrir(id) {
    try {
      const c = await ouvrirControle(id);
      setErreur('');
      setLecture(c.nom_rapport ? {
        nom: c.nom_rapport, page: c.pages, total: c.pages, fini: true, erreur: '',
        pages: [{ reperes: c.controles }], projet: c.projet_lu, projet_libelle: c.projet_libelle,
      } : null);
      setControles(c.controles);
      setProjet(c.projet);
      setResultat(c.resultat);
      setIdent(c.id);
      setTimeout(() => document.getElementById('resultat-cnd')?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (e) {
      toast.error('Ouverture impossible', { description: e.message });
    }
  }

  async function supprimer(id) {
    try {
      await supprimerControle(id);
      if (id === ident) nouveau();
      toast.success('Contrôle supprimé');
    } catch (e) {
      toast.error('Suppression impossible', { description: e.message });
    }
    rafraichir();
  }

  // Fin de lecture (serveur ou navigateur) : repères lus et projet du rapport.
  function terminer(l) {
    const lus = l.pages.flatMap((p) => p.reperes);
    setControles(lus);
    if (l.erreur) toast.error('Lecture interrompue', { description: l.erreur });
    else toast.success('Rapport lu', { description: `${lus.length} repères contrôlés sur ${l.total} pages` });
    if (l.projet && etat?.projets.some((x) => x.code === l.projet)) setProjet(l.projet);
  }

  // Lecture par le serveur : une requête par seconde tant qu'elle n'est pas finie.
  useEffect(() => {
    if (!lecture || lecture.fini || lecture.navigateur) return undefined;
    const t = setTimeout(async () => {
      try {
        const l = await suivreCnd(lecture.id);
        setLecture(l);
        if (l.fini) terminer(l);
      } catch (e) {
        setLecture((x) => ({ ...x, fini: true, erreur: e.message }));
      }
    }, 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture, etat]);

  /** Lecture dans le navigateur (site sans OCR serveur) : pdf.js + Tesseract.js. */
  async function lireDansNavigateur(fichier) {
    let l = { navigateur: true, nom: fichier.name, page: 0, total: 0, fini: false, erreur: '', pages: [], etape: 'Préparation…' };
    setLecture(l);
    try {
      const r = await lireRapportNavigateur(fichier, (page, i, total) => {
        l = { ...l, page: i, total, pages: [...l.pages, page], etape: '' };
        setLecture(l);
      });
      l = { ...l, ...r, fini: true };
    } catch (e) {
      l = { ...l, fini: true, erreur: e.message || String(e) };
    }
    setLecture(l);
    terminer(l);
  }

  async function deposer(fichier) {
    setErreur('');
    setResultat(null);
    setControles([]);
    setIdent(null);
    if (!/\.pdf$/i.test(fichier.name)) {
      setErreur('Déposez le rapport de contrôle en PDF.');
      return;
    }
    if (etat?.ocr === false) {
      lireDansNavigateur(fichier);
      return;
    }
    try {
      setLecture(await lireCnd(fichier));
    } catch (e) {
      setErreur(e.message);
    }
  }

  async function comparer() {
    setEnCours(true);
    try {
      const { enregistrement, ...r } = await comparerCnd({
        id: ident, projet, controles, projet_lu: lecture?.projet || '', projet_libelle: lecture?.projet_libelle || '',
        nom_rapport: lecture?.nom || '', pages: lecture?.total || 0,
      });
      setResultat(r);
      if (enregistrement.id) {
        setIdent(enregistrement.id);
        toast.success(enregistrement.id === ident ? 'Contrôle mis à jour' : 'Contrôle enregistré');
        rafraichir();
      } else {
        toast.error('Contrôle non enregistré', { description: enregistrement.erreur });
      }
    } catch (e) {
      toast.error('Comparaison impossible', { description: e.message });
    } finally {
      setEnCours(false);
    }
  }

  const projetLu = lecture?.fini ? lecture.projet : '';
  const projetLuConnu = !projetLu || etat?.projets.some((x) => x.code === projetLu);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Contrôle CND</h1>
          <p className="text-sm text-muted-foreground">
            Déposez un rapport de contrôle (VT, ressuage, magnétoscopie) : ses repères sont comparés aux pièces des OF
            enregistrés du même projet. Chaque comparaison est enregistrée.
          </p>
        </div>
        {(lecture || controles.length > 0 || resultat) && (
          <Button variant="outline" size="sm" className="shrink-0" onClick={nouveau} disabled={lecture && !lecture.fini}>
            <RotateCcw /> Nouveau contrôle
          </Button>
        )}
      </div>

      {erreur && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Erreur</AlertTitle>
          <AlertDescription>{erreur}</AlertDescription>
        </Alert>
      )}

      <Historique
        liste={historique}
        ouvert={ident}
        bloque={enCours || (lecture && !lecture.fini)}
        onOuvrir={ouvrir}
        onSupprimer={supprimer}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader className="space-y-1">
            <CardTitle className="text-base">1. Rapport de contrôle</CardTitle>
            <CardDescription>
              {etat?.ocr === false
                ? 'PDF scanné : les pages sont lues dans votre navigateur par reconnaissance de texte. Gardez cet onglet ouvert pendant la lecture.'
                : 'PDF scanné : les pages sont lues par reconnaissance de texte (environ 10 s par page).'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {etat && <DepotPdf onFichier={deposer} desactive={lecture && !lecture.fini} />}
            {lecture && <SuiviLecture lecture={lecture} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="space-y-1">
            <CardTitle className="text-base">2. Projet</CardTitle>
            <CardDescription>Les repères sont recherchés dans les OF enregistrés de ce projet.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Select value={projet} onValueChange={(v) => { setProjet(v); setResultat(null); }}>
              <SelectTrigger aria-label="Projet">
                <SelectValue placeholder={etat?.projets.length ? 'Choisir le projet' : 'Aucun OF enregistré'} />
              </SelectTrigger>
              <SelectContent>
                {(etat?.projets ?? []).map((x) => (
                  <SelectItem key={x.code} value={x.code}>
                    {x.code} · {x.client || x.projet} · {x.of.length} OF
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {projetLu && (
              <VerifProjet projetLu={projetLu} libelle={lecture.projet_libelle} projet={projet} connu={projetLuConnu} />
            )}
          </CardContent>
        </Card>
      </div>

      <ListeControles controles={controles} setControles={(c) => { setControles(c); setResultat(null); }} lecture={lecture} />

      <div className="flex justify-end">
        <Button onClick={comparer} disabled={enCours || !projet || !controles.length || (lecture && !lecture.fini)}>
          {enCours ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Comparer avec les OF
        </Button>
      </div>

      {resultat && <div id="resultat-cnd" className="scroll-mt-20"><Resultat r={resultat} /></div>}
    </div>
  );
}

const dateHeure = (iso) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const NB_RECENTS = 5;

/** Contrôles enregistrés : rouvrir ou supprimer. */
function Historique({ liste, ouvert, bloque, onOuvrir, onSupprimer }) {
  const [tout, setTout] = useState(false);
  const [aSupprimer, setASupprimer] = useState(null);
  if (!liste.length) return null;
  const visibles = tout ? liste : liste.slice(0, NB_RECENTS);
  const nom = (c) => c.nom_rapport || 'Repères saisis à la main';
  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="size-4 text-muted-foreground" /> Contrôles enregistrés ({liste.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-medium">Rapport</th>
                <th className="px-3 py-2.5 font-medium">Projet</th>
                <th className="px-3 py-2.5 font-medium">Repères</th>
                <th className="px-3 py-2.5 font-medium">Poids</th>
                <th className="px-3 py-2.5 font-medium">Enregistré</th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {visibles.map((c) => (
                <tr key={c.id} className={cn('hover:bg-muted/30', c.id === ouvert && 'bg-primary/5')}>
                  <td className="px-3 py-2.5">
                    <p className="max-w-72 truncate font-medium" title={nom(c)}>{nom(c)}</p>
                    {c.en_attente && <p className="text-xs text-warning">en attente d'envoi</p>}
                  </td>
                  <td className="px-3 py-2.5">{c.projet}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{c.resume.trouves}/{c.resume.reperes} trouvés</td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={cn('rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums',
                        c.resume.atteint ? 'bg-primary/10 text-primary' : 'bg-destructive/10 text-destructive')}
                      title={`${kg(c.resume.controle)} sur ${kg(c.resume.total)}`}
                    >
                      {(c.resume.taux * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % ·{' '}
                      {c.resume.atteint ? 'atteint' : 'insuffisant'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <p className="text-muted-foreground">{dateHeure(c.modifie_le)}</p>
                    {c.auteur_nom && (
                      <p className="mt-1 flex items-center gap-1.5 text-xs">
                        <Avatar nom={c.auteur_nom} className="size-5 text-[9px]" /> {c.auteur_nom}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" disabled={bloque} onClick={() => onOuvrir(c.id)}>Ouvrir</Button>
                      <Button
                        size="icon" variant="ghost" className="size-8 text-muted-foreground hover:text-destructive"
                        disabled={bloque} onClick={() => setASupprimer(c)} aria-label={`Supprimer le contrôle ${nom(c)}`}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {liste.length > NB_RECENTS && (
          <Button variant="ghost" size="sm" onClick={() => setTout((v) => !v)}>
            {tout ? 'Afficher les plus récents' : `Tout afficher (${liste.length})`}
          </Button>
        )}
      </CardContent>
      <AlertDialog open={!!aSupprimer} onOpenChange={(o) => !o && setASupprimer(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce contrôle ?</AlertDialogTitle>
            <AlertDialogDescription>
              {aSupprimer && `${nom(aSupprimer)} · projet ${aSupprimer.projet}`} sera supprimé pour tout le monde. Les OF
              du projet ne changent pas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => onSupprimer(aSupprimer.id)}
              className={buttonVariants({ variant: 'destructive' })}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function DepotPdf({ onFichier, desactive }) {
  const ref = useRef(null);
  const [survol, setSurvol] = useState(false);
  return (
    <button
      type="button"
      disabled={desactive}
      onClick={() => ref.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
      onDragLeave={() => setSurvol(false)}
      onDrop={(e) => {
        e.preventDefault();
        setSurvol(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onFichier(f);
      }}
      className={cn(
        'flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-sm text-muted-foreground transition-colors hover:border-primary/50 disabled:opacity-60',
        survol && 'border-primary bg-primary/5',
      )}
    >
      <Upload className="size-5" />
      <span>
        <span className="font-medium text-foreground">Déposez le rapport PDF</span> ou cliquez pour le choisir
      </span>
      <input
        ref={ref}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFichier(f);
          e.target.value = '';
        }}
      />
    </button>
  );
}

function SuiviLecture({ lecture }) {
  const pct = lecture.total ? Math.round((lecture.page / lecture.total) * 100) : 0;
  const nb = lecture.pages.reduce((n, p) => n + p.reperes.length, 0);
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center gap-2 text-sm">
        {lecture.fini ? (
          lecture.erreur ? <XCircle className="size-4 text-destructive" /> : <CheckCircle2 className="size-4 text-primary" />
        ) : (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{lecture.nom}</span>
        <span className="text-xs text-muted-foreground">
          {lecture.etape || `page ${lecture.page}/${lecture.total}`} · {nb} repère{nb > 1 ? 's' : ''}
        </span>
      </div>
      {!lecture.fini && <Progress value={pct} className="h-1.5" />}
      {lecture.erreur && <p className="text-xs text-destructive">{lecture.erreur}</p>}
    </div>
  );
}

function VerifProjet({ projetLu, libelle, projet, connu }) {
  if (!connu)
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertTitle>Projet {libelle || projetLu} : aucun OF enregistré</AlertTitle>
        <AlertDescription>
          Le rapport indique le projet {projetLu}, mais aucun OF de ce projet n'est enregistré. Convertissez ses OF avant
          de comparer, ou choisissez un autre projet en connaissance de cause.
        </AlertDescription>
      </Alert>
    );
  if (projet && projet !== projetLu)
    return (
      <Alert className="border-warning/50 text-warning">
        <AlertTriangle className="size-4" />
        <AlertTitle>Projet différent du rapport</AlertTitle>
        <AlertDescription className="text-foreground">
          Le rapport indique le projet <strong>{libelle || projetLu}</strong>, vous comparez avec le projet{' '}
          <strong>{projet}</strong>.
        </AlertDescription>
      </Alert>
    );
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <CheckCircle2 className="size-4 text-primary" /> Projet lu dans le rapport : {libelle || projetLu}
    </p>
  );
}

function ListeControles({ controles, setControles, lecture }) {
  const [saisie, setSaisie] = useState('');
  function ajouter(e) {
    e.preventDefault();
    const nouveaux = saisie
      .split(/[\s,;]+/)
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean)
      .map((repere) => ({ repere, page: null, type: '', pv: '', resultat: '' }));
    if (nouveaux.length) setControles([...controles, ...nouveaux]);
    setSaisie('');
  }
  if (!controles.length && lecture && !lecture.fini) return null;
  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle className="text-base">Repères contrôlés ({controles.length})</CardTitle>
        <CardDescription>
          Vérifiez les repères lus : retirez une erreur de lecture avec ✕, ou ajoutez des repères (séparés par des
          espaces ou des virgules).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {controles.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {controles.map((c, i) => (
              <span
                key={i}
                className="inline-flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2 pr-1 text-xs"
                title={[c.type && TYPES[c.type], c.pv, c.page && `page ${c.page}`].filter(Boolean).join(' · ')}
              >
                <span className="font-mono font-medium">{c.repere}</span>
                {c.type && <span className="text-muted-foreground">{c.type}</span>}
                <button
                  type="button"
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => setControles(controles.filter((_, j) => j !== i))}
                  aria-label={`Retirer ${c.repere}`}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <form onSubmit={ajouter} className="flex gap-2">
          <Input value={saisie} onChange={(e) => setSaisie(e.target.value)} placeholder="BD16-6, BA1-2…" className="h-8" />
          <Button type="submit" size="sm" variant="outline" disabled={!saisie.trim()}>
            <Plus /> Ajouter
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** Regroupe les contrôles d'un même repère (plusieurs soudures, plusieurs PV). */
function grouper(lignes) {
  const groupes = new Map();
  for (const l of lignes) {
    const g = groupes.get(l.cle) ?? { ...l, controles: [] };
    g.controles.push(l);
    groupes.set(l.cle, g);
  }
  return [...groupes.values()];
}

const STATUTS = {
  trouve: ['Dans les OF du projet', 'bg-primary/10 text-primary', CheckCircle2],
  autre_projet: ["Dans l'OF d'un autre projet", 'bg-warning/15 text-warning', AlertTriangle],
  absent: ['Absent des OF', 'bg-destructive/10 text-destructive', XCircle],
};

function Resultat({ r }) {
  const [recherche, setRecherche] = useState('');
  const [voirNonControles, setVoirNonControles] = useState(false);
  const groupes = useMemo(() => grouper(r.lignes), [r]);
  const visibles = groupes.filter((g) => !recherche || g.repere.toLowerCase().includes(recherche.toLowerCase()));
  const s = r.resume;
  return (
    <div className="space-y-4">
      {!r.projet_coherent && (
        <Alert className="border-warning/50 text-warning">
          <AlertTriangle className="size-4" />
          <AlertTitle>Le rapport est du projet {r.projet_lu}</AlertTitle>
          <AlertDescription className="text-foreground">
            La comparaison a été faite avec les OF du projet {r.projet}.
          </AlertDescription>
        </Alert>
      )}
      <PoidsControle p={r.poids_resume} projet={r.projet} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Chiffre titre="Repères contrôlés" valeur={groupes.length} detail={`${s.controles} contrôles`} />
        <Chiffre titre="Dans les OF du projet" valeur={groupes.filter((g) => g.statut === 'trouve').length} ton="text-primary" />
        <Chiffre
          titre="Hors projet / absents"
          valeur={groupes.filter((g) => g.statut !== 'trouve').length}
          ton={groupes.some((g) => g.statut !== 'trouve') ? 'text-destructive' : ''}
        />
        <Chiffre
          titre="Assemblages contrôlés"
          valeur={`${s.assemblages_controles}/${s.assemblages_projet}`}
          detail={`OF ${r.of_du_projet.join(', ') || '—'}`}
        />
      </div>

      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold">Comparaison · projet {r.projet}</h2>
        <div className="relative ml-auto w-full sm:w-56">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher…" className="h-8 pl-8" />
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-5 py-3 font-medium">Repère contrôlé</th>
              <th className="px-4 py-3 font-medium">Contrôles</th>
              <th className="px-4 py-3 font-medium">Résultat</th>
              <th className="px-4 py-3 font-medium">Dans l'OF</th>
              <th className="px-4 py-3 text-right font-medium">Poids contrôlé</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {visibles.map((g) => {
              const [libelle, ton, Icone] = STATUTS[g.statut];
              const resultats = [...new Set(g.controles.map((c) => c.resultat).filter(Boolean))];
              return (
                <tr key={g.cle} className="align-top hover:bg-muted/30">
                  <td className="px-5 py-3">
                    <p className="font-mono font-medium">{g.repere}</p>
                    {g.of_indique && <p className="text-xs text-muted-foreground">OF {g.of_indique} indiqué</p>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {[...new Set(g.controles.map((c) => c.type).filter(Boolean))].map((t) => (
                        <Badge key={t} variant="secondary" className="font-normal" title={TYPES[t]}>
                          {t} · {g.controles.filter((c) => c.type === t).length}
                        </Badge>
                      ))}
                    </div>
                    <p className="mt-1 max-w-56 truncate text-xs text-muted-foreground" title={[...new Set(g.controles.map((c) => c.pv).filter(Boolean))].join('\n')}>
                      {[...new Set(g.controles.map((c) => c.pv || (c.page ? `page ${c.page}` : 'saisi')))].join(', ')}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {resultats.length ? (
                        resultats.map((x) => (
                          <span key={x} className={cn('rounded-md px-1.5 py-0.5 text-xs font-medium', RESULTATS[x]?.[1])}>
                            {RESULTATS[x]?.[0] ?? x}
                          </span>
                        ))
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium', ton)}>
                      <Icone className="size-3" /> {libelle}
                    </span>
                    {g.of.slice(0, 2).map((o) => (
                      <p key={`${o.num_of}-${o.repere}`} className="mt-1 text-xs text-muted-foreground">
                        {g.statut === 'autre_projet' && `Projet ${o.code_affaire} · `}OF {o.num_of} · {o.repere}
                        {o.designation && ` · ${o.designation}`}
                      </p>
                    ))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {r.poids[g.cle] ? (
                      <>
                        <p className="font-medium">{kg(r.poids[g.cle].controle)}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.poids[g.cle].pieces}/{r.poids[g.cle].qte_of} pc × {kg(r.poids[g.cle].unitaire)}
                        </p>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {r.non_controles.length > 0 && (
        <Card>
          <button
            type="button"
            onClick={() => setVoirNonControles((v) => !v)}
            className="flex w-full items-center gap-2 px-5 py-3 text-left text-sm font-medium"
          >
            <FileScan className="size-4 text-muted-foreground" />
            {r.non_controles.length} assemblage{r.non_controles.length > 1 ? 's' : ''} du projet sans contrôle dans ce rapport
            <ChevronDown className={cn('ml-auto size-4 transition-transform', voirNonControles && 'rotate-180')} />
          </button>
          {voirNonControles && (
            <CardContent className="flex flex-wrap gap-1.5 pt-0">
              {r.non_controles.map((a) => (
                <Badge key={`${a.num_of}-${a.repere}`} variant="outline" className="font-normal" title={a.designation}>
                  <span className="font-mono">{a.repere}</span>
                  <span className="ml-1 text-muted-foreground">OF {a.num_of}</span>
                </Badge>
              ))}
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}

const kg = (v) => `${(v ?? 0).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kg`;

/** Exigence : poids des pièces contrôlées ≥ 20 % du poids total du projet. */
function PoidsControle({ p, projet }) {
  const pct = (x) => `${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
  const largeur = Math.min(100, p.taux * 100);
  return (
    <Card className={cn('p-5', p.atteint ? 'border-primary/40' : 'border-destructive/40')}>
      <div className="flex flex-wrap items-start gap-4">
        <div className={cn('rounded-lg p-2', p.atteint ? 'bg-primary/10 text-primary' : 'bg-destructive/10 text-destructive')}>
          {p.atteint ? <CheckCircle2 className="size-5" /> : <XCircle className="size-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">Poids contrôlé · projet {projet}</p>
          <p className="text-2xl font-semibold tracking-tight">
            {pct(p.taux)}{' '}
            <span className="text-base font-normal text-muted-foreground">
              {kg(p.controle)} sur {kg(p.total)}
            </span>
          </p>
          <p className={cn('text-sm font-medium', p.atteint ? 'text-primary' : 'text-destructive')}>
            {!p.total
              ? 'Poids total du projet inconnu'
              : p.atteint
                ? `Exigence de ${pct(p.seuil)} atteinte`
                : `Insuffisant : il manque ${kg(p.manque)} pour atteindre ${pct(p.seuil)}`}
          </p>
        </div>
      </div>
      <div className="relative mt-4 h-2.5 rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full transition-all', p.atteint ? 'bg-primary' : 'bg-destructive')}
          style={{ width: `${largeur}%` }}
        />
        <div className="absolute -top-1 h-[18px] w-0.5 bg-foreground/70" style={{ left: `${p.seuil * 100}%` }} />
        <span className="absolute top-3 -translate-x-1/2 text-[11px] text-muted-foreground" style={{ left: `${p.seuil * 100}%` }}>
          {pct(p.seuil)}
        </span>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        Poids total : assemblages des OF du projet (liste d'expédition). Poids contrôlé : poids unitaire × pièces
        contrôlées (au plus la quantité de l'OF), pour les repères trouvés dans le projet.
      </p>
    </Card>
  );
}

function Chiffre({ titre, valeur, detail, ton }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{titre}</p>
      <p className={cn('mt-1 text-2xl font-semibold tracking-tight', ton)}>{valeur}</p>
      {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
    </Card>
  );
}
