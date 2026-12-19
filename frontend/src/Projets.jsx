import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  FileSpreadsheet,
  LayoutGrid,
  List,
  Loader2,
  Sheet,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

import { Avatar } from '@/components/avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { estBureau, exporterListeProjets, fichierProjet, listerProjets, supprimerProjet, telecharger } from '@/lib/api';
import { COULEUR_FICHIER, teinte } from '@/lib/couleurs';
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

  const projets = donnees?.projets ?? [];
  const visibles = projets;
  const afficherEtat = donnees?.base === 'poste' && !!donnees?.synchro?.active;

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Projets</h1>
        <p className="text-sm text-muted-foreground">
          Chaque OF converti est enregistré avec son fichier et ses deux canevas.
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
          <div className="space-y-4">
            <BarreOutils
              nombre={visibles.length}
              vue={vue}
              setVue={setVue}
              recherche={recherche}
              setRecherche={setRecherche}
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

function BarreOutils({ nombre, vue, setVue, recherche, setRecherche }) {
  const [exporte, setExporte] = useState(false);

  async function exporter() {
    setExporte(true);
    try {
      const f = await exporterListeProjets(recherche);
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
        <Input
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher…"
          className="h-8 pl-8"
        />
      </div>
      <Button size="sm" variant="outline" onClick={exporter} disabled={exporte || !nombre} title="Exporter la liste affichée en Excel">
        {exporte ? <Loader2 className="animate-spin text-emerald-600" /> : <Sheet className="text-emerald-600" />}
        Exporter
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
      className={cn(compact && 'h-auto min-w-0 flex-col gap-1 px-1 py-2 text-[11px]')}
      onClick={() => recuperer(quoi)}
      disabled={!!occupe}
      title={`Télécharger : ${libelle}`}
    >
      {occupe === quoi ? (
        <Loader2 className={cn('animate-spin', COULEUR_FICHIER[quoi])} />
      ) : (
        <FileSpreadsheet className={COULEUR_FICHIER[quoi]} />
      )}
      <span className="truncate">{compact && quoi === 'nomenclature' ? 'Nomencl.' : libelle}</span>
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

/** Badge « importé par » : avatar aux initiales et nom affiché. */
function BadgeAuteur({ p }) {
  if (!p.auteur) return <span className="text-muted-foreground">—</span>;
  const nom = p.auteur_nom || p.auteur;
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

function TableProjets({ projets, afficherEtat, onChange }) {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="px-5 py-3 font-medium">Document</th>
            <th className="px-4 py-3 font-medium">Affaire</th>
            <th className="px-4 py-3 font-medium">Date</th>
            <th className="px-4 py-3 font-medium">Importé par</th>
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
        <span className={cn('inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ring-1', teinte(p.code_affaire))}>
          {p.code_affaire}
        </span>
        {p.client && <p className="mt-1 max-w-40 truncate text-xs text-muted-foreground">{p.client}</p>}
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
        <span className={cn('inline-flex rounded-md px-2 py-0.5 text-xs font-medium ring-1', teinte(p.code_affaire))}>
          Affaire {p.code_affaire}
        </span>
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
