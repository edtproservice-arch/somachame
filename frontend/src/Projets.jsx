import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Briefcase,
  ChevronDown,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Loader2,
  Network,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

import { Avatar } from '@/components/avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { estBureau, fichierProjet, listerProjets, supprimerProjet, telecharger } from '@/lib/api';
import { cn } from '@/lib/utils';

const dateCourte = (iso) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/** Les trois documents d'un projet : l'OF déposé et les deux canevas générés. */
const DOCUMENTS = [
  { quoi: 'of', titre: "Ordre de fabrication", Icone: ClipboardList },
  { quoi: 'produit', titre: 'Canva de produit', Icone: Boxes },
  { quoi: 'nomenclature', titre: 'Canva nomenclature', Icone: Network },
];

/** Téléchargement d'un document d'un projet ; `occupe` = « clé:quoi » en cours. */
function useTelechargement() {
  const [occupe, setOccupe] = useState('');
  async function telechargerDoc(p, quoi) {
    if (occupe) return;
    setOccupe(`${p.cle}:${quoi}`);
    try {
      const f = await fichierProjet(p.cle, quoi);
      const chemin = await telecharger(f.contenu, f.nom);
      if (estBureau && chemin) toast.success('Fichier enregistré', { description: chemin });
      else if (!estBureau) toast.success('Téléchargement lancé', { description: f.nom });
    } catch (e) {
      toast.error('Téléchargement impossible', { description: e.message });
    } finally {
      setOccupe('');
    }
  }
  return { occupe, telechargerDoc };
}

/** Page « Projets » (accueil) : une carte par affaire, ses documents en éventail. */
export default function Projets({ onImporter }) {
  const [recherche, setRecherche] = useState('');
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [charge, setCharge] = useState(true);
  const [ouverte, setOuverte] = useState(null); // affaire dépliée
  const { occupe, telechargerDoc } = useTelechargement();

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

  const groupes = useMemo(() => {
    const g = new Map();
    for (const p of donnees?.projets ?? []) {
      if (!g.has(p.code_affaire)) g.set(p.code_affaire, []);
      g.get(p.code_affaire).push(p);
    }
    return [...g.entries()];
  }, [donnees]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Projets</h1>
          <p className="text-sm text-muted-foreground">
            Cliquez sur un document pour le télécharger ; dépliez une affaire pour voir tous ses OF.
          </p>
        </div>
        <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-60">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder="Rechercher…"
              className="h-9 pl-8"
            />
          </div>
        </div>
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
      ) : groupes.length === 0 ? (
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
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {groupes.map(([code, liste]) => (
            <CarteAffaire
              key={code}
              code={code}
              projets={liste}
              ouverte={ouverte === code}
              onBasculer={() => setOuverte((o) => (o === code ? null : code))}
              occupe={occupe}
              telechargerDoc={telechargerDoc}
              onChange={() => charger(recherche)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Badge « importé par » : avatar aux initiales et nom affiché. */
function BadgeAuteur({ p, autres = 0, className }) {
  if (!p.auteur) return null;
  const nom = p.auteur_nom || p.auteur;
  return (
    <span
      className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full border bg-background py-0.5 pl-0.5 pr-2.5 text-xs', className)}
      title={`Importé par ${nom} (${p.auteur})`}
    >
      <Avatar nom={nom} className="size-5 text-[9px]" />
      <span className="truncate font-medium">{nom}</span>
      {autres > 0 && <span className="shrink-0 text-muted-foreground">+{autres}</span>}
    </span>
  );
}

/** Mini-feuille d'un document : un clic le télécharge. */
function Feuille({ p, doc, occupe, onClick, className, style, avecOf }) {
  const enCours = occupe === `${p.cle}:${doc.quoi}`;
  const { Icone } = doc;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={`Télécharger : ${doc.titre} — OF ${p.num_of}`}
      className={cn(
        'group/doc flex h-32 w-24 flex-col rounded-lg border bg-background p-2.5 text-left shadow-sm transition-all duration-200 hover:z-10 hover:-translate-y-1.5 hover:border-primary/60 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
      style={style}
    >
      <span className="flex items-center justify-between">
        <Icone className="size-4 text-primary" />
        {enCours ? (
          <Loader2 className="size-3.5 animate-spin text-primary" />
        ) : (
          <Download className="size-3.5 text-primary opacity-0 transition-opacity group-hover/doc:opacity-100" />
        )}
      </span>
      <span className="mt-2 text-[11px] font-semibold leading-tight">{doc.titre}</span>
      {avecOf && <span className="mt-0.5 text-[10px] text-muted-foreground">OF {p.num_of}</span>}
      <span className="mt-auto space-y-1">
        <span className="block h-1 w-full rounded bg-muted" />
        <span className="block h-1 w-2/3 rounded bg-muted" />
      </span>
    </button>
  );
}

function CarteAffaire({ code, projets, ouverte, onBasculer, occupe, telechargerDoc, onChange }) {
  const client = projets.find((p) => p.client)?.client;
  const recent = projets[0]; // la liste arrive du plus récent au plus ancien
  const nbDocs = projets.length * DOCUMENTS.length;
  const reste = nbDocs - DOCUMENTS.length;
  const angles = [-6, 0, 6];
  const autresAuteurs = new Set(projets.map((p) => p.auteur).filter((a) => a && a !== recent.auteur)).size;

  return (
    <Card className={cn('overflow-hidden transition-colors', ouverte ? 'border-primary/50 lg:col-span-2 2xl:col-span-3' : 'hover:border-primary/40')}>
      <div
        role="button"
        tabIndex={0}
        onClick={onBasculer}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onBasculer())}
        aria-expanded={ouverte}
        className="relative flex h-52 cursor-pointer items-stretch focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 py-6 pl-7 pr-2">
          <Briefcase className="mb-2 size-6 text-primary" strokeWidth={1.75} />
          <span className="whitespace-nowrap text-xl font-medium tracking-tight">Affaire {code}</span>
          <span className="truncate text-sm text-muted-foreground">
            {nbDocs} documents · {projets.length} OF{client ? ` · ${client}` : ''}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            Dernier : OF {recent.num_of} — {dateCourte(recent.modifie_le)}
          </span>
          <BadgeAuteur p={recent} autres={autresAuteurs} className="mt-2 self-start" />
        </div>

        {/* Les trois documents de l'OF le plus récent, en éventail. */}
        <div className="relative mr-8 w-[13.5rem] shrink-0">
          {DOCUMENTS.map((doc, i) => (
            <Feuille
              key={doc.quoi}
              p={recent}
              doc={doc}
              avecOf
              occupe={occupe}
              onClick={() => telechargerDoc(recent, doc.quoi)}
              className="absolute top-9"
              style={{ left: `${i * 4.6}rem`, rotate: `${angles[i]}deg` }}
            />
          ))}
          {reste > 0 && <span className="absolute -right-3 bottom-3 text-sm font-medium">+ {reste}</span>}
        </div>

        <ChevronDown
          className={cn('absolute right-4 top-4 size-5 text-muted-foreground transition-transform', ouverte && 'rotate-180 text-primary')}
        />
      </div>

      {ouverte && (
        <div className="divide-y border-t bg-muted/20">
          {projets.map((p) => (
            <LigneOf key={p.cle} p={p} occupe={occupe} telechargerDoc={telechargerDoc} onChange={onChange} />
          ))}
        </div>
      )}
    </Card>
  );
}

/** Dans une affaire dépliée : un OF et ses trois documents. */
function LigneOf({ p, occupe, telechargerDoc, onChange }) {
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

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4 px-7 py-5">
      <div className="min-w-48 flex-1">
        <p className="font-semibold">
          OF {p.num_of}
          {p.revision !== '' && p.revision != null && (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">rév. {p.revision}</span>
          )}
        </p>
        <p className="truncate text-sm text-muted-foreground" title={p.designation}>
          {p.designation || 'Sans désignation'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <BadgeAuteur p={p} />
          <span>{dateCourte(p.modifie_le)}</span>
          {p.en_attente && <span className="text-warning">· en attente d'envoi</span>}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {DOCUMENTS.map((doc) => (
          <Feuille key={doc.quoi} p={p} doc={doc} occupe={occupe} onClick={() => telechargerDoc(p, doc.quoi)} className="h-28 w-28" />
        ))}
        <Button
          size="icon"
          variant="ghost"
          className="ml-1 size-8 text-muted-foreground hover:text-destructive"
          onClick={supprimer}
          title="Supprimer le projet"
          aria-label={`Supprimer le projet OF ${p.num_of}`}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}
