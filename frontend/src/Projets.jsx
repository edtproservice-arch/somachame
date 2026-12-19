import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Loader2, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <CardTitle className="text-base">Affaire {code}</CardTitle>
          {client && <CardDescription>{client}</CardDescription>}
          <Badge variant="secondary" className="ml-auto font-normal">
            {projets.length} OF
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">OF</TableHead>
              <TableHead>Désignation</TableHead>
              <TableHead>Enregistré le</TableHead>
              {base === 'poste' && synchroActive && <TableHead>État</TableHead>}
              <TableHead className="pr-6 text-right">Fichiers</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {projets.map((p) => (
              <LigneProjet key={p.cle} p={p} base={base} synchroActive={synchroActive} onChange={onChange} />
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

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

  const fichiers = [
    ['of', 'OF'],
    ['produit', 'Produit'],
    ['nomenclature', 'Nomenclature'],
  ];

  return (
    <TableRow>
      <TableCell className="pl-6 font-medium">
        OF {p.num_of}
        {p.revision && <span className="ml-1 text-xs text-muted-foreground">rév. {p.revision}</span>}
      </TableCell>
      <TableCell className="max-w-72 truncate" title={p.designation}>
        {p.designation || '—'}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {dateFr(p.modifie_le)}
        {(p.auteur || p.poste) && (
          <span className="block text-xs">{[p.auteur, p.poste].filter(Boolean).join(' · ')}</span>
        )}
      </TableCell>
      {base === 'poste' && synchroActive && (
        <TableCell>
          {p.en_attente ? (
            <Badge variant="outline" className="border-warning/50 font-normal text-warning">En attente</Badge>
          ) : (
            <Badge variant="secondary" className="font-normal">Synchronisé</Badge>
          )}
        </TableCell>
      )}
      <TableCell className="pr-6">
        <div className="flex justify-end gap-1.5">
          {fichiers.map(([quoi, libelle]) => (
            <Button key={quoi} size="sm" variant="outline" onClick={() => recuperer(quoi)} disabled={!!occupe}>
              {occupe === quoi ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}
              {libelle}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={supprimer} title="Supprimer le projet" aria-label="Supprimer">
            <Trash2 className="text-muted-foreground" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
