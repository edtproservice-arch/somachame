import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  FileSpreadsheet,
  FilterX,
  KeyRound,
  LayoutGrid,
  List,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

import { Avatar } from '@/components/avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ajouterReference,
  estBureau,
  exporterListeProjets,
  fichierProjet,
  listerProjets,
  regenererProjet,
  supprimerProjet,
  telecharger,
  telechargerSortie,
} from '@/lib/api';
import { cn } from '@/lib/utils';

const dateCourte = (iso) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const FICHIERS = [
  ['of', 'OF'],
  ['produit', 'Produit'],
  ['nomenclature', 'Nomenclature'],
];

const TOUS = '__tous__';

/** Colonnes triables : clé de tri → valeur comparée. */
const TRIS = {
  date: { libelle: 'Date', valeur: (p) => p.modifie_le || '' },
  of: { libelle: 'N° OF', valeur: (p) => Number(p.num_of) || 0 },
  affaire: { libelle: 'Affaire', valeur: (p) => p.code_affaire || '' },
  auteur: { libelle: 'Importé par', valeur: (p) => (p.auteur_nom || p.auteur || '').toLowerCase() },
};

const auteurDe = (p) => p.auteur_nom || p.auteur || '';

/** État des références REF d'un OF (calculé par le serveur). */
const ETATS_REFS = {
  [TOUS]: 'Tous les états',
  complet: 'Complets',
  incomplet: 'REF manquantes',
  a_regenerer: 'À régénérer',
};

/** Périodes du filtre par date (date d'enregistrement de l'OF). */
const PERIODES = {
  [TOUS]: 'Toutes les dates',
  jour: "Aujourd'hui",
  '7j': '7 derniers jours',
  '30j': '30 derniers jours',
  mois: 'Ce mois-ci',
  annee: 'Cette année',
  libre: 'Entre deux dates…',
};

/** [début, fin[ de la période, en dates locales ; null = pas de borne. */
function bornesPeriode(periode, du, au) {
  const maintenant = new Date();
  const jour = new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate());
  const decale = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  switch (periode) {
    case 'jour':
      return [jour, null];
    case '7j':
      return [decale(jour, -6), null];
    case '30j':
      return [decale(jour, -29), null];
    case 'mois':
      return [new Date(jour.getFullYear(), jour.getMonth(), 1), null];
    case 'annee':
      return [new Date(jour.getFullYear(), 0, 1), null];
    case 'libre': {
      const local = (v) => (v ? new Date(`${v}T00:00:00`) : null);
      return [local(du), au ? decale(local(au), 1) : null];
    }
    default:
      return [null, null];
  }
}

/** Page « Projets » (accueil) : les OF convertis, en table ou en galerie. */
export default function Projets({ onImporter }) {
  const [recherche, setRecherche] = useState('');
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [charge, setCharge] = useState(true);
  const [vue, setVue] = useState(() => localStorage.getItem('somachame-vue-projets') || 'table');
  const [filtreAffaire, setFiltreAffaire] = useState(TOUS);
  const [filtreAuteur, setFiltreAuteur] = useState(TOUS);
  const [tri, setTri] = useState({ cle: 'date', sens: 'desc' });
  const [periode, setPeriode] = useState(TOUS);
  const [du, setDu] = useState('');
  const [au, setAu] = useState('');
  const [aSupprimer, setASupprimer] = useState(null);
  const [aCompleter, setACompleter] = useState(null);
  const [filtreEtat, setFiltreEtat] = useState(TOUS);

  const charger = useCallback(async (q) => {
    setCharge(true);
    try {
      setDonnees(await listerProjets(q));
      setErreur(null);
    } catch (e) {
      setErreur({ status: e.status, message: e.message });
    } finally {
      setCharge(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => charger(recherche), recherche ? 300 : 0);
    return () => clearTimeout(t);
  }, [recherche, charger]);

  useEffect(() => localStorage.setItem('somachame-vue-projets', vue), [vue]);

  const projets = useMemo(() => donnees?.projets ?? [], [donnees]);
  const affaires = useMemo(() => [...new Set(projets.map((p) => p.code_affaire))].sort(), [projets]);
  const auteurs = useMemo(() => [...new Set(projets.map(auteurDe).filter(Boolean))].sort(), [projets]);

  const visibles = useMemo(() => {
    const { valeur } = TRIS[tri.cle];
    const signe = tri.sens === 'asc' ? 1 : -1;
    const [debut, fin] = bornesPeriode(periode, du, au);
    return projets
      .filter((p) => {
        if (!debut && !fin) return true;
        const d = p.modifie_le ? new Date(p.modifie_le) : null;
        return d && (!debut || d >= debut) && (!fin || d < fin);
      })
      .filter((p) => filtreAffaire === TOUS || p.code_affaire === filtreAffaire)
      .filter((p) => filtreAuteur === TOUS || auteurDe(p) === filtreAuteur)
      .filter((p) => filtreEtat === TOUS || p.etat_refs === filtreEtat)
      .sort((a, b) => {
        const x = valeur(a);
        const y = valeur(b);
        return (x < y ? -1 : x > y ? 1 : 0) * signe;
      });
  }, [projets, filtreAffaire, filtreAuteur, filtreEtat, tri, periode, du, au]);

  const filtresActifs = filtreAffaire !== TOUS || filtreAuteur !== TOUS || periode !== TOUS || filtreEtat !== TOUS;
  const nbIncomplets = projets.filter((p) => p.etat_refs && p.etat_refs !== 'complet').length;

  function effacerFiltres() {
    setFiltreAffaire(TOUS);
    setFiltreAuteur(TOUS);
    setFiltreEtat(TOUS);
    setPeriode(TOUS);
    setDu('');
    setAu('');
  }
  const afficherEtat = donnees?.base === 'poste' && !!donnees?.synchro?.active;

  function trierPar(cle) {
    setTri((t) => (t.cle === cle ? { cle, sens: t.sens === 'asc' ? 'desc' : 'asc' } : { cle, sens: cle === 'date' ? 'desc' : 'asc' }));
  }

  async function confirmerSuppression() {
    const p = aSupprimer;
    setASupprimer(null);
    try {
      await supprimerProjet(p.cle);
      toast.success('Projet supprimé', { description: `OF ${p.num_of} · affaire ${p.code_affaire}` });
      charger(recherche);
    } catch (e) {
      toast.error('Suppression impossible', { description: e.message });
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Projets</h1>
        <p className="text-sm text-muted-foreground">Chaque OF converti est enregistré avec son fichier et ses deux canevas.</p>
      </div>

      {erreur ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Projets indisponibles</AlertTitle>
          <AlertDescription>{erreur.message}</AlertDescription>
        </Alert>
      ) : charge && !donnees ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Chargement…
        </div>
      ) : (
        <div className="space-y-4">
          {nbIncomplets > 0 && filtreEtat === TOUS && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/5 px-4 py-2.5 text-sm">
              <KeyRound className="size-4 text-warning" />
              <span>
                {nbIncomplets} OF {nbIncomplets > 1 ? 'ont' : 'a'} des références REF manquantes ou à régénérer.
              </span>
              <Button size="sm" variant="link" className="h-auto p-0" onClick={() => setFiltreEtat('incomplet')}>
                Afficher les OF incomplets
              </Button>
            </div>
          )}
          <BarreOutils
            vue={vue}
            setVue={setVue}
            recherche={recherche}
            setRecherche={setRecherche}
            visibles={visibles}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Filtre libelle="Affaire" valeur={filtreAffaire} onChange={setFiltreAffaire} options={affaires} tous="Toutes les affaires" />
            <Filtre libelle="Importé par" valeur={filtreAuteur} onChange={setFiltreAuteur} options={auteurs} tous="Tout le monde" />
            <Select value={filtreEtat} onValueChange={setFiltreEtat}>
              <SelectTrigger
                className={cn('h-8 w-auto gap-2 text-sm', filtreEtat !== TOUS && 'border-primary/50 bg-primary/5')}
                aria-label="État des références"
              >
                <KeyRound className="size-3.5 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ETATS_REFS).map(([v, libelle]) => (
                  <SelectItem key={v} value={v}>{libelle}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={periode} onValueChange={setPeriode}>
              <SelectTrigger
                className={cn('h-8 w-auto gap-2 text-sm', periode !== TOUS && 'border-primary/50 bg-primary/5')}
                aria-label="Date"
              >
                <CalendarDays className="size-3.5 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PERIODES).map(([v, libelle]) => (
                  <SelectItem key={v} value={v}>{libelle}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {periode === 'libre' && (
              <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <span>du</span>
                <Input type="date" value={du} max={au || undefined} onChange={(e) => setDu(e.target.value)} className="h-8 w-36" aria-label="Du" />
                <span>au</span>
                <Input type="date" value={au} min={du || undefined} onChange={(e) => setAu(e.target.value)} className="h-8 w-36" aria-label="Au" />
              </div>
            )}
            <Select value={`${tri.cle}:${tri.sens}`} onValueChange={(v) => { const [cle, sens] = v.split(':'); setTri({ cle, sens }); }}>
              <SelectTrigger className="h-8 w-auto gap-2 text-sm" aria-label="Trier">
                <ArrowUpDown className="size-3.5 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="date:desc">Plus récents d'abord</SelectItem>
                <SelectItem value="date:asc">Plus anciens d'abord</SelectItem>
                <SelectItem value="of:asc">N° OF croissant</SelectItem>
                <SelectItem value="of:desc">N° OF décroissant</SelectItem>
                <SelectItem value="affaire:asc">Affaire (A → Z)</SelectItem>
                <SelectItem value="affaire:desc">Affaire (Z → A)</SelectItem>
                <SelectItem value="auteur:asc">Importé par (A → Z)</SelectItem>
                <SelectItem value="auteur:desc">Importé par (Z → A)</SelectItem>
              </SelectContent>
            </Select>
            {filtresActifs && (
              <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={effacerFiltres}>
                <FilterX /> Effacer les filtres
              </Button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              {visibles.length} OF{visibles.length !== projets.length ? ` sur ${projets.length}` : ''}
            </span>
          </div>

          {visibles.length === 0 ? (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <div className="flex size-11 items-center justify-center rounded-lg bg-muted">
                <FileSpreadsheet className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">
                {recherche || filtresActifs ? 'Aucun projet ne correspond.' : 'Aucun projet enregistré pour le moment.'}
              </p>
              {!recherche && !filtresActifs && (
                <Button size="sm" onClick={onImporter}>
                  <Upload /> Importer un OF
                </Button>
              )}
            </Card>
          ) : vue === 'galerie' ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibles.map((p) => (
                <CarteProjet key={p.cle} p={p} afficherEtat={afficherEtat} onSupprimer={() => setASupprimer(p)} onCompleter={() => setACompleter(p)} />
              ))}
            </div>
          ) : (
            <TableProjets projets={visibles} afficherEtat={afficherEtat} tri={tri} trierPar={trierPar} onSupprimer={setASupprimer} onCompleter={setACompleter} />
          )}
        </div>
      )}

      {aCompleter && (
        <CompleterRefs
          p={aCompleter}
          onFermer={() => setACompleter(null)}
          onFini={() => {
            setACompleter(null);
            charger(recherche);
          }}
        />
      )}

      <AlertDialog open={!!aSupprimer} onOpenChange={(o) => !o && setASupprimer(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer l'OF {aSupprimer?.num_of} ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le projet de l'affaire {aSupprimer?.code_affaire}
              {aSupprimer?.designation ? ` (${aSupprimer.designation})` : ''} sera retiré, avec l'OF déposé et ses deux
              canevas, pour tout le monde. Les fichiers déjà téléchargés ne sont pas touchés.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={confirmerSuppression} className={buttonVariants({ variant: 'destructive' })}>
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Filtre({ libelle, valeur, onChange, options, tous }) {
  return (
    <Select value={valeur} onValueChange={onChange}>
      <SelectTrigger
        className={cn('h-8 w-auto min-w-40 gap-2 text-sm', valeur !== TOUS && 'border-primary/50 bg-primary/5')}
        aria-label={libelle}
      >
        <span className="text-muted-foreground">{libelle} :</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={TOUS}>{tous}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o} value={o}>{o}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function BarreOutils({ vue, setVue, recherche, setRecherche, visibles }) {
  const [exporte, setExporte] = useState(false);

  async function exporter() {
    setExporte(true);
    try {
      // Exactement les lignes affichées : même filtre et même ordre.
      const f = await exporterListeProjets(visibles.map((p) => p.cle));
      const chemin = await telecharger(f.contenu, f.nom);
      if (estBureau && chemin) toast.success('Liste exportée', { description: chemin });
      else if (!estBureau) toast.success('Liste exportée', { description: `${f.nombre} OF · ${f.nom}` });
    } catch (e) {
      toast.error('Export impossible', { description: e.message });
    } finally {
      setExporte(false);
    }
  }

  const vues = [
    ['table', 'Table', List],
    ['galerie', 'Galerie', LayoutGrid],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-md border p-0.5" role="group" aria-label="Affichage">
        {vues.map(([id, libelle, Icone]) => (
          <button
            key={id}
            type="button"
            onClick={() => setVue(id)}
            aria-pressed={vue === id}
            className={cn(
              'flex h-7 items-center gap-1.5 rounded px-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground',
              vue === id && 'bg-muted font-medium text-foreground',
            )}
          >
            <Icone className="size-3.5" /> {libelle}
          </button>
        ))}
      </div>

      <div className="relative ml-auto w-full sm:w-60">
        <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher…" className="h-8 pl-8" />
      </div>
      <Button size="sm" variant="outline" onClick={exporter} disabled={exporte || !visibles.length} title="Exporter la liste affichée en Excel">
        {exporte ? <Loader2 className="animate-spin text-green-600" /> : <FileSpreadsheet className="text-green-600" />}
        Exporter
      </Button>
    </div>
  );
}

/** Téléchargement des trois fichiers d'un projet. */
function useTelechargement(p) {
  const [occupe, setOccupe] = useState('');
  async function recuperer(quoi) {
    setOccupe(quoi);
    try {
      const f = await fichierProjet(p.cle, quoi);
      const faits = await telechargerSortie(f);
      if (estBureau && faits.length) toast.success('Fichier enregistré', { description: faits.join('\n') });
      else if (f.parties) toast.success(`${f.parties.length} fichiers téléchargés`, { description: f.parties.map((x) => x.nom).join('\n') });
    } catch (e) {
      toast.error('Téléchargement impossible', { description: e.message });
    } finally {
      setOccupe('');
    }
  }
  return { occupe, recuperer };
}

function BoutonsFichiers({ occupe, recuperer, compact }) {
  return FICHIERS.map(([quoi, libelle]) => (
    <Button
      key={quoi}
      size="sm"
      variant="outline"
      className={cn(compact && 'h-auto min-w-0 flex-col gap-1 px-1 py-2 text-[11px]')}
      onClick={() => recuperer(quoi)}
      disabled={!!occupe}
      title={`Télécharger : ${libelle}`}
    >
      {occupe === quoi ? <Loader2 className="animate-spin text-green-600" /> : <FileSpreadsheet className="text-green-600" />}
      <span className="truncate">{compact && quoi === 'nomenclature' ? 'Nomencl.' : libelle}</span>
    </Button>
  ));
}

function BoutonSupprimer({ p, onClick }) {
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-8 text-muted-foreground hover:text-destructive"
      onClick={onClick}
      title="Supprimer le projet"
      aria-label={`Supprimer le projet OF ${p.num_of}`}
    >
      <Trash2 />
    </Button>
  );
}

function Etat({ p }) {
  return p.en_attente ? (
    <Badge variant="outline" className="border-transparent bg-warning/15 font-normal text-warning">En attente</Badge>
  ) : (
    <Badge variant="secondary" className="font-normal">Synchronisé</Badge>
  );
}

function Titre({ p }) {
  return (
    <>
      <p className="font-semibold">
        OF {p.num_of}
        {p.revision !== '' && p.revision != null && (
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">rév. {p.revision}</span>
        )}
      </p>
      <p className="truncate text-sm text-muted-foreground" title={p.designation}>
        {p.designation || 'Sans désignation'}
      </p>
    </>
  );
}

/** Badge « importé par » : avatar aux initiales et nom affiché. */
function BadgeAuteur({ p }) {
  if (!p.auteur) return <span className="text-muted-foreground">—</span>;
  const nom = auteurDe(p);
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-background py-0.5 pl-0.5 pr-2.5 text-xs"
      title={`Importé par ${nom} (${p.auteur})`}
    >
      <Avatar nom={nom} className="size-5 text-[9px]" />
      <span className="truncate font-medium text-foreground">{nom}</span>
    </span>
  );
}

function EnTeteTri({ cle, tri, trierPar, children, className }) {
  const actif = tri.cle === cle;
  const Icone = !actif ? ArrowUpDown : tri.sens === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={cn('px-4 py-3 font-medium', className)} aria-sort={actif ? (tri.sens === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => trierPar(cle)}
        className={cn('-mx-1 inline-flex items-center gap-1 rounded px-1 uppercase tracking-wider hover:text-foreground', actif && 'text-foreground')}
      >
        {children}
        <Icone className={cn('size-3', !actif && 'opacity-40')} />
      </button>
    </th>
  );
}

function TableProjets({ projets, afficherEtat, tri, trierPar, onSupprimer, onCompleter }) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
          <tr>
            <EnTeteTri cle="of" tri={tri} trierPar={trierPar} className="pl-5">Document</EnTeteTri>
            <EnTeteTri cle="affaire" tri={tri} trierPar={trierPar}>Affaire</EnTeteTri>
            <EnTeteTri cle="date" tri={tri} trierPar={trierPar}>Date</EnTeteTri>
            <EnTeteTri cle="auteur" tri={tri} trierPar={trierPar}>Importé par</EnTeteTri>
            {afficherEtat && <th className="px-4 py-3 font-medium">État</th>}
            <th className="px-5 py-3 text-right font-medium">Fichiers</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {projets.map((p) => (
            <LigneProjet key={p.cle} p={p} afficherEtat={afficherEtat} onSupprimer={() => onSupprimer(p)} onCompleter={() => onCompleter(p)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LigneProjet({ p, afficherEtat, onSupprimer, onCompleter }) {
  const { occupe, recuperer } = useTelechargement(p);
  return (
    <tr className="transition-colors hover:bg-muted/30">
      <td className="px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
            <FileSpreadsheet className="size-5 text-green-600" />
          </div>
          <div className="min-w-0 max-w-72 2xl:max-w-xl">
            <Titre p={p} />
            <EtatRefs p={p} onCompleter={onCompleter} />
          </div>
        </div>
      </td>
      <td className="px-4 py-3">
        <p className="font-medium">{p.code_affaire}</p>
        {p.client && <p className="max-w-40 truncate text-xs text-muted-foreground">{p.client}</p>}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{dateCourte(p.modifie_le)}</td>
      <td className="px-4 py-3">
        <BadgeAuteur p={p} />
      </td>
      {afficherEtat && (
        <td className="px-4 py-3">
          <Etat p={p} />
        </td>
      )}
      <td className="px-5 py-3">
        <div className="flex items-center justify-end gap-1.5">
          <BoutonsFichiers occupe={occupe} recuperer={recuperer} />
          <BoutonSupprimer p={p} onClick={onSupprimer} />
        </div>
      </td>
    </tr>
  );
}

function CarteProjet({ p, afficherEtat, onSupprimer, onCompleter }) {
  const { occupe, recuperer } = useTelechargement(p);
  return (
    <Card className="flex flex-col gap-3 p-5 transition-colors hover:border-foreground/20">
      <div className="flex items-start justify-between">
        <div className="flex size-10 items-center justify-center rounded-lg bg-muted">
          <FileSpreadsheet className="size-5 text-green-600" />
        </div>
        <BoutonSupprimer p={p} onClick={onSupprimer} />
      </div>
      <div className="min-w-0">
        <Titre p={p} />
        <EtatRefs p={p} onCompleter={onCompleter} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary" className="font-normal">Affaire {p.code_affaire}</Badge>
        {afficherEtat && <Etat p={p} />}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <BadgeAuteur p={p} />
        <span>{dateCourte(p.modifie_le)}</span>
      </div>
      <div className="mt-auto grid grid-cols-3 gap-1.5 border-t pt-3">
        <BoutonsFichiers occupe={occupe} recuperer={recuperer} compact />
      </div>
    </Card>
  );
}

/** Pastille « REF manquantes » / « À régénérer » sous le titre d'un OF incomplet. */
function EtatRefs({ p, onCompleter }) {
  if (!p.etat_refs || p.etat_refs === 'complet' || !p.refs_manquantes?.length) return null;
  const manque = p.refs_manquantes.filter((m) => !m.ref);
  const aRegenerer = p.etat_refs === 'a_regenerer';
  return (
    <button
      type="button"
      onClick={onCompleter}
      title={p.refs_manquantes.map((m) => `${m.profil}${m.ref ? ` → ${m.ref}` : ' : sans référence'}`).join('\n')}
      className={cn(
        'mt-1 inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-colors',
        aRegenerer
          ? 'border-primary/30 bg-primary/5 text-primary hover:bg-primary/10'
          : 'border-warning/40 bg-warning/10 text-warning hover:bg-warning/15',
      )}
    >
      {aRegenerer ? <RotateCcw className="size-3 shrink-0" /> : <KeyRound className="size-3 shrink-0" />}
      <span className="truncate">
        {aRegenerer
          ? 'REF complétées · à régénérer'
          : `${manque.length} REF manquante${manque.length > 1 ? 's' : ''} : ${manque.map((m) => m.profil).join(', ')}`}
      </span>
    </button>
  );
}

/** Fenêtre « Références de l'OF » : saisie, enregistrement dans REF, régénération. */
function CompleterRefs({ p, onFermer, onFini }) {
  const [valeurs, setValeurs] = useState({});
  const [enCours, setEnCours] = useState(false);
  const manque = p.refs_manquantes.filter((m) => !m.ref);
  const pret = manque.every((m) => (valeurs[m.profil] || '').trim());

  async function valider(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      for (const m of manque) {
        await ajouterReference({ profil: m.profil, ref: valeurs[m.profil].trim(), nuance: m.nuances?.[0] || '' });
      }
      const r = await regenererProjet(p.cle);
      if (r.refs_manquantes.length)
        toast.warning(`OF ${p.num_of} régénéré`, { description: `Toujours manquant : ${r.refs_manquantes.join(', ')}` });
      else toast.success(`OF ${p.num_of} complet`, { description: 'Références enregistrées dans REF et canevas régénérés.' });
      onFini();
    } catch (err) {
      toast.error('Impossible de compléter', { description: err.message });
      setEnCours(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={(o) => !o && !enCours && onFermer()}>
      <AlertDialogContent>
        <form onSubmit={valider} className="space-y-4">
          <AlertDialogHeader>
            <AlertDialogTitle>Références de l'OF {p.num_of}</AlertDialogTitle>
            <AlertDialogDescription>
              {manque.length
                ? 'Saisissez la référence article des profils absents de REF. Elles sont enregistrées dans les références REF (pour tous les OF), puis les canevas de cet OF sont régénérés.'
                : 'Tous les profils ont maintenant une référence : régénérez les canevas pour les utiliser.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2.5">
            {p.refs_manquantes.map((m) => (
              <div key={m.profil} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{m.profil}</p>
                  {(m.nuances?.length > 0 || m.reperes?.length > 0) && (
                    <p className="truncate text-xs text-muted-foreground">
                      {[
                        m.nuances?.join(', '),
                        m.reperes?.length ? `${m.reperes.length} repère${m.reperes.length > 1 ? 's' : ''}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
                {m.ref ? (
                  <p className="text-sm text-muted-foreground">
                    <span className="font-mono text-foreground">{m.ref}</span> · déjà dans REF
                  </p>
                ) : (
                  <Input
                    value={valeurs[m.profil] ?? ''}
                    onChange={(e) => setValeurs((v) => ({ ...v, [m.profil]: e.target.value }))}
                    placeholder="Référence article"
                    aria-label={`Référence REF pour ${m.profil}`}
                    disabled={enCours}
                    className="h-8"
                  />
                )}
              </div>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={enCours}>
              Annuler
            </AlertDialogCancel>
            <Button type="submit" disabled={enCours || !pret}>
              {enCours ? <Loader2 className="animate-spin" /> : <RotateCcw />}
              {manque.length ? 'Enregistrer et régénérer' : 'Régénérer'}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
