import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Briefcase, FileSpreadsheet, Loader2, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { estBureau, fichierProjet, listerProjets, supprimerProjet, telecharger } from '@/lib/api';

const dateFr = (iso) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
    : '—';

/** Page « Projets » : les OF convertis, regroupés par code affaire. */
export default function Projets() {
  const [recherche, setRecherche] = useState('');
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState(null); // { status, message }
  const [charge, setCharge] = useState(true);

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

  // Recherche avec un court délai pendant la frappe.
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
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Projets</h1>
          <p className="text-sm text-muted-foreground">
            Chaque OF converti est enregistré avec son fichier et ses deux canevas.
          </p>
        </div>
        <div className="relative ml-auto w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Code affaire, OF, client…"
            className="pl-8"
          />
        </div>
      </div>

      {erreur ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Projets indisponibles</AlertTitle>
          <AlertDescription>{erreur.message}</AlertDescription>
        </Alert>
      ) : (
        <>
          {charge && !donnees ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Chargement…
            </div>
          ) : groupes.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                {recherche ? 'Aucun projet ne correspond à la recherche.' : 'Aucun projet enregistré pour le moment.'}
              </CardContent>
            </Card>
          ) : (
            groupes.map(([code, liste]) => (
              <Affaire
                key={code}
                code={code}
                projets={liste}
                base={donnees.base}
                synchroActive={!!donnees.synchro?.active}
                onChange={() => charger(recherche)}
              />
            ))
          )}
        </>
      )}
    </div>
  );
}

function Affaire({ code, projets, base, synchroActive, onChange }) {
  const client = projets.find((p) => p.client)?.client;
  const projet = projets.find((p) => p.projet)?.projet;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-5 py-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Briefcase className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Affaire {code}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {[client, projet].filter(Boolean).join(' · ') || 'Client non renseigné'}
          </p>
        </div>
        <Badge variant="outline" className="bg-background font-normal">
          {projets.length} OF
        </Badge>
      </div>
      <ul className="divide-y">
        {projets.map((p) => (
          <LigneProjet key={p.cle} p={p} base={base} synchroActive={synchroActive} onChange={onChange} />
        ))}
      </ul>
    </Card>
  );
}

const FICHIERS = [
  ['of', 'OF'],
  ['produit', 'Produit'],
  ['nomenclature', 'Nomenclature'],
];

function LigneProjet({ p, base, synchroActive, onChange }) {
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

  const infos = [dateFr(p.modifie_le), p.auteur, p.poste !== 'site' && p.poste].filter(Boolean);

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3.5 transition-colors hover:bg-muted/30">
      <div className="flex w-24 shrink-0 flex-col">
        <span className="font-semibold tabular-nums">OF {p.num_of}</span>
        {p.revision !== '' && p.revision != null && (
          <span className="text-xs text-muted-foreground">Rév. {p.revision}</span>
        )}
      </div>

      <div className="min-w-48 flex-1">
        <p className="truncate text-sm font-medium" title={p.designation}>
          {p.designation || 'Sans désignation'}
        </p>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {infos.map((t, i) => (
            <span key={i} className="flex items-center gap-1.5">
              {i > 0 && <span aria-hidden>·</span>}
              {t}
            </span>
          ))}
          {base === 'poste' && synchroActive && (
            <>
              <span aria-hidden>·</span>
              {p.en_attente ? (
                <span className="text-warning">En attente d'envoi</span>
              ) : (
                <span className="text-primary">Synchronisé</span>
              )}
            </>
          )}
        </p>
      </div>

      <div className="flex items-center gap-1.5">
        {FICHIERS.map(([quoi, libelle]) => (
          <Button key={quoi} size="sm" variant="outline" onClick={() => recuperer(quoi)} disabled={!!occupe}>
            {occupe === quoi ? (
              <Loader2 className="animate-spin text-primary" />
            ) : (
              <FileSpreadsheet className="text-primary" />
            )}
            {libelle}
          </Button>
        ))}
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
      </div>
    </li>
  );
}
