import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  ChevronDown,
  FileSpreadsheet,
  LayoutGrid,
  List,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { estBureau, fichierProjet, listerProjets, supprimerProjet, telecharger } from '@/lib/api';
import { cn } from '@/lib/utils';

const dateCourte = (iso) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const FICHIERS = [
  ['of', 'OF'],
  ['produit', 'Produit'],
  ['nomenclature', 'Nomenclature'],
];

/** Page « Projets » (accueil) : affaires en cartes, puis les OF en table ou en galerie. */
export default function Projets({ onImporter }) {
  const [recherche, setRecherche] = useState('');
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [charge, setCharge] = useState(true);
  const [affaire, setAffaire] = useState(null); // filtre : code affaire choisi
  const [vue, setVue] = useState(() => localStorage.getItem('somachame-vue-projets') || 'table');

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
  const groupes = useMemo(() => {
    const g = new Map();
    for (const p of projets) {
      if (!g.has(p.code_affaire)) g.set(p.code_affaire, []);
      g.get(p.code_affaire).push(p);
    }
    return [...g.entries()];
  }, [projets]);
  const visibles = affaire ? projets.filter((p) => p.code_affaire === affaire) : projets;
  const afficherEtat = donnees?.base === 'poste' && !!donnees?.synchro?.active;

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Projets</h1>
        <p className="text-sm text-muted-foreground">
          Chaque OF converti est enregistré avec son fichier et ses deux canevas, regroupé par affaire.
        </p>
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
        <>
          {groupes.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {groupes.map(([code, liste]) => (
                <CarteAffaire
                  key={code}
                  code={code}
                  projets={liste}
                  active={affaire === code}
                  onClick={() => setAffaire((a) => (a === code ? null : code))}
                />
              ))}
            </div>
          )}

          <div className="space-y-4">
            <BarreOutils
              affaire={affaire}
              onTous={() => setAffaire(null)}
              vue={vue}
              setVue={setVue}
              recherche={recherche}
              setRecherche={setRecherche}
              onImporter={onImporter}
            />

            {visibles.length === 0 ? (
              <Card className="flex flex-col items-center gap-3 py-12 text-center">
                <div className="flex size-11 items-center justify-center rounded-lg bg-muted">
                  <FileSpreadsheet className="size-5 text-muted-foreground" />
                </div>
                <p className="text-sm text-muted-foreground">
                  {recherche ? 'Aucun projet ne correspond à la recherche.' : 'Aucun projet enregistré pour le moment.'}
                </p>
                {!recherche && (
                  <Button size="sm" onClick={onImporter}>
                    <Upload /> Importer un OF
                  </Button>
                )}
              </Card>
            ) : vue === 'galerie' ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {visibles.map((p) => (
                  <CarteProjet key={p.cle} p={p} afficherEtat={afficherEtat} onChange={() => charger(recherche)} />
                ))}
              </div>
            ) : (
              <TableProjets projets={visibles} afficherEtat={afficherEtat} onChange={() => charger(recherche)} />
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Carte d'affaire : feuilles d'OF disposées en éventail, comme un classeur. */
function CarteAffaire({ code, projets, active, onClick }) {
  const client = projets.find((p) => p.client)?.client;
  const apercu = projets.slice(0, 3);
  const reste = projets.length - apercu.length;
  const angles = { 1: [0], 2: [-4, 4], 3: [-6, 0, 6] }[apercu.length];
  const depart = { 1: 3.5, 2: 1.75, 3: 0 }[apercu.length];

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'group relative flex h-48 items-stretch overflow-hidden rounded-xl border bg-card text-left transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'border-primary ring-1 ring-primary',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 py-6 pl-6 pr-2">
        <Briefcase className="mb-2 size-6 text-primary" strokeWidth={1.75} />
        <span className="whitespace-nowrap text-xl font-medium tracking-tight">Affaire {code}</span>
        <span className="truncate text-sm text-muted-foreground">
          {projets.length} OF{client ? ` · ${client}` : ''}
        </span>
      </div>

      <div className="relative mr-6 w-[11.5rem] shrink-0" aria-hidden>
        {apercu.map((p, i) => (
          <div
            key={p.cle}
            className="absolute top-7 flex h-32 w-[5.5rem] flex-col rounded-lg border bg-background p-2 shadow-sm transition-transform duration-200 group-hover:-translate-y-1"
            style={{ left: `${depart + i * 3.5}rem`, rotate: `${angles[i]}deg` }}
          >
            <FileSpreadsheet className="size-4 text-primary" />
            <span className="mt-2 text-xs font-semibold">OF {p.num_of}</span>
            <span className="line-clamp-3 text-[10px] leading-tight text-muted-foreground">{p.designation}</span>
            <span className="mt-auto space-y-1">
              <span className="block h-1 w-full rounded bg-muted" />
              <span className="block h-1 w-2/3 rounded bg-muted" />
            </span>
          </div>
        ))}
        {reste > 0 && <span className="absolute -right-2 bottom-3 text-sm font-medium">+ {reste}</span>}
      </div>

      <ChevronDown
        className={cn(
          'absolute right-4 top-4 size-5 text-muted-foreground transition-transform',
          active && 'rotate-180 text-primary',
        )}
      />
    </button>
  );
}

function BarreOutils({ affaire, onTous, vue, setVue, recherche, setRecherche, onImporter }) {
  const vues = [
    ['table', 'Table', List],
    ['galerie', 'Galerie', LayoutGrid],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={affaire ? 'ghost' : 'secondary'} onClick={onTous} className={cn(!affaire && 'border')}>
        Tous
      </Button>
      {affaire && (
        <Button size="sm" variant="secondary" className="border" onClick={onTous} title="Retirer le filtre">
          Affaire {affaire} <X />
        </Button>
      )}
      <span className="mx-1 h-6 w-px bg-border" aria-hidden />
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
        <Input
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher…"
          className="h-8 pl-8"
        />
      </div>
      <Button size="sm" variant="outline" onClick={onImporter}>
        <Upload /> Importer
      </Button>
    </div>
  );
}

/** Téléchargement des fichiers d'un projet et suppression. */
function useActions(p, onChange) {
  const [occupe, setOccupe] = useState('');

  async function recuperer(quoi) {
    setOccupe(quoi);
    try {
      const f = await fichierProjet(p.cle, quoi);
      const chemin = await telecharger(f.contenu, f.nom);
      if (estBureau && chemin) toast.success('Fichier enregistré', { description: chemin });
    } catch (e) {
      toast.error('Téléchargement impossible', { description: e.message });
    } finally {
      setOccupe('');
    }
  }

  async function supprimer() {
    if (!window.confirm(`Supprimer le projet OF ${p.num_of} (affaire ${p.code_affaire}) ?`)) return;
    try {
      await supprimerProjet(p.cle);
      toast.success('Projet supprimé');
      onChange();
    } catch (e) {
      toast.error('Suppression impossible', { description: e.message });
    }
  }

  return { occupe, recuperer, supprimer };
}

function BoutonsFichiers({ occupe, recuperer, compact }) {
  return FICHIERS.map(([quoi, libelle]) => (
    <Button
      key={quoi}
      size="sm"
      variant="outline"
      className={cn(compact && 'h-7 px-2 text-xs')}
      onClick={() => recuperer(quoi)}
      disabled={!!occupe}
      title={`Télécharger : ${libelle}`}
    >
      {occupe === quoi ? <Loader2 className="animate-spin text-primary" /> : <FileSpreadsheet className="text-primary" />}
      {libelle}
    </Button>
  ));
}

function BoutonSupprimer({ p, supprimer }) {
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-8 text-muted-foreground hover:text-destructive"
      onClick={supprimer}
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
    <Badge variant="outline" className="border-transparent bg-primary/10 font-normal text-primary">Synchronisé</Badge>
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

function TableProjets({ projets, afficherEtat, onChange }) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-5 py-3 font-medium">Document</th>
            <th className="px-4 py-3 font-medium">Affaire</th>
            <th className="px-4 py-3 font-medium">Date</th>
            <th className="px-4 py-3 font-medium">Par</th>
            {afficherEtat && <th className="px-4 py-3 font-medium">État</th>}
            <th className="px-5 py-3 text-right font-medium">Fichiers</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {projets.map((p) => (
            <LigneProjet key={p.cle} p={p} afficherEtat={afficherEtat} onChange={onChange} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LigneProjet({ p, afficherEtat, onChange }) {
  const { occupe, recuperer, supprimer } = useActions(p, onChange);
  return (
    <tr className="transition-colors hover:bg-muted/30">
      <td className="px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <FileSpreadsheet className="size-5 text-primary" />
          </div>
          <div className="min-w-0 max-w-72">
            <Titre p={p} />
          </div>
        </div>
      </td>
      <td className="px-4 py-3">
        <p className="font-medium">{p.code_affaire}</p>
        {p.client && <p className="max-w-40 truncate text-xs text-muted-foreground">{p.client}</p>}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{dateCourte(p.modifie_le)}</td>
      <td className="px-4 py-3 text-muted-foreground">{p.auteur || '—'}</td>
      {afficherEtat && (
        <td className="px-4 py-3">
          <Etat p={p} />
        </td>
      )}
      <td className="px-5 py-3">
        <div className="flex items-center justify-end gap-1.5">
          <BoutonsFichiers occupe={occupe} recuperer={recuperer} />
          <BoutonSupprimer p={p} supprimer={supprimer} />
        </div>
      </td>
    </tr>
  );
}

function CarteProjet({ p, afficherEtat, onChange }) {
  const { occupe, recuperer, supprimer } = useActions(p, onChange);
  return (
    <Card className="flex flex-col gap-3 p-5 transition-colors hover:border-primary/40">
      <div className="flex items-start justify-between">
        <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10">
          <FileSpreadsheet className="size-5 text-primary" />
        </div>
        <BoutonSupprimer p={p} supprimer={supprimer} />
      </div>
      <div className="min-w-0">
        <Titre p={p} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary" className="font-normal">Affaire {p.code_affaire}</Badge>
        {afficherEtat && <Etat p={p} />}
      </div>
      <p className="text-xs text-muted-foreground">
        {dateCourte(p.modifie_le)}
        {p.auteur && ` · ${p.auteur}`}
      </p>
      <div className="mt-auto flex flex-wrap gap-1.5 border-t pt-3">
        <BoutonsFichiers occupe={occupe} recuperer={recuperer} compact />
      </div>
    </Card>
  );
}
