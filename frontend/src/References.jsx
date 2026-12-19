import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, FileSpreadsheet, Library, Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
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
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ajouterReference,
  estBureau,
  exporterReferences,
  listerReferences,
  modifierReference,
  supprimerReference,
  telecharger,
} from '@/lib/api';

const dateCourte = (iso) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/** Page « Références » : les références ajoutées à la feuille REF depuis l'application. */
export default function References({ utilisateur }) {
  const [liste, setListe] = useState(null);
  const [erreur, setErreur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [aSupprimer, setASupprimer] = useState(null);
  const admin = utilisateur?.role === 'admin';

  const charger = useCallback(async () => {
    try {
      setListe(await listerReferences());
      setErreur('');
    } catch (e) {
      setErreur(e.message);
    }
  }, []);

  useEffect(() => {
    charger();
  }, [charger]);

  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!liste) return [];
    if (!q) return liste;
    return liste.filter((r) =>
      [r.designation, r.ref, r.nuance, r.auteur_nom, r.auteur].some((v) => (v || '').toLowerCase().includes(q)),
    );
  }, [liste, recherche]);

  async function confirmerSuppression() {
    const r = aSupprimer;
    setASupprimer(null);
    try {
      await supprimerReference(r.cle);
      toast.success('Référence retirée', { description: `${r.designation} → ${r.ref}` });
      charger();
    } catch (e) {
      toast.error('Suppression impossible', { description: e.message });
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Références REF</h1>
        <p className="text-sm text-muted-foreground">
          Références ajoutées pour les profils absents de la feuille REF du canevas. Elles servent à toutes les
          conversions et sont ajoutées à la feuille REF de chaque CANVA NOMECLATURE généré.
        </p>
      </div>

      <FormulaireAjout onAjout={charger} />

      {erreur ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Références indisponibles</AlertTitle>
          <AlertDescription>{erreur}</AlertDescription>
        </Alert>
      ) : !liste ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Chargement…
        </div>
      ) : (
        <div className="space-y-4">
          <BarreOutils recherche={recherche} setRecherche={setRecherche} nombre={liste.length} visibles={visibles.length} />
          {visibles.length === 0 ? (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <div className="flex size-11 items-center justify-center rounded-lg bg-muted">
                <Library className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">
                {recherche
                  ? 'Aucune référence ne correspond.'
                  : "Aucune référence ajoutée pour l'instant. Elles apparaissent ici quand vous en saisissez une pendant une conversion, ou avec le formulaire ci-dessus."}
              </p>
            </Card>
          ) : (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Profil (désignation)</th>
                    <th className="px-4 py-3 font-medium">Référence</th>
                    <th className="px-4 py-3 font-medium">Nuance</th>
                    <th className="px-4 py-3 font-medium">Ajoutée par</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibles.map((r) => (
                    <LigneReference key={r.cle} r={r} admin={admin} onChange={charger} onSupprimer={() => setASupprimer(r)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <AlertDialog open={!!aSupprimer} onOpenChange={(o) => !o && setASupprimer(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retirer la référence de {aSupprimer?.designation} ?</AlertDialogTitle>
            <AlertDialogDescription>
              {aSupprimer?.designation} → {aSupprimer?.ref} ne sera plus utilisée ni ajoutée à la feuille REF, pour tout
              le monde. Les prochains OF qui contiennent ce profil le signaleront de nouveau comme manquant. Les canevas
              déjà générés ne changent pas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={confirmerSuppression} className={buttonVariants({ variant: 'destructive' })}>
              Retirer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function FormulaireAjout({ onAjout }) {
  const [champs, setChamps] = useState({ profil: '', ref: '', nuance: '' });
  const [enCours, setEnCours] = useState(false);
  const changer = (k) => (e) => setChamps((c) => ({ ...c, [k]: e.target.value }));

  async function envoyer(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      const r = await ajouterReference(champs);
      toast.success('Référence ajoutée', { description: `${r.designation} → ${r.ref}` });
      setChamps({ profil: '', ref: '', nuance: '' });
      onAjout();
    } catch (err) {
      toast.error('Ajout impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle className="text-base">Ajouter une référence</CardTitle>
        <CardDescription>
          Le profil s'écrit comme dans l'OF (ex. ROND18). Une référence existante pour ce profil est remplacée.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={envoyer} className="grid gap-3 sm:grid-cols-[1fr_1fr_10rem_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="ref-profil">Profil (désignation)</Label>
            <Input id="ref-profil" value={champs.profil} onChange={changer('profil')} placeholder="ROND18" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ref-ref">Référence article</Label>
            <Input id="ref-ref" value={champs.ref} onChange={changer('ref')} placeholder="ROND0018" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ref-nuance">Nuance</Label>
            <Input id="ref-nuance" value={champs.nuance} onChange={changer('nuance')} placeholder="S235JR" />
          </div>
          <Button type="submit" disabled={enCours || !champs.profil.trim() || !champs.ref.trim()}>
            {enCours ? <Loader2 className="animate-spin" /> : <Plus />} Ajouter
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function BarreOutils({ recherche, setRecherche, nombre, visibles }) {
  const [exporte, setExporte] = useState(false);

  async function exporter() {
    setExporte(true);
    try {
      const f = await exporterReferences();
      const chemin = await telecharger(f.contenu, f.nom);
      if (estBureau && chemin) toast.success('Références exportées', { description: chemin });
      else if (!estBureau) toast.success('Références exportées', { description: `${f.nombre} références · ${f.nom}` });
    } catch (e) {
      toast.error('Export impossible', { description: e.message });
    } finally {
      setExporte(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">
        {visibles} référence{visibles > 1 ? 's' : ''}
        {visibles !== nombre ? ` sur ${nombre}` : ''}
      </span>
      <div className="relative ml-auto w-full sm:w-60">
        <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher…" className="h-8 pl-8" />
      </div>
      <Button size="sm" variant="outline" onClick={exporter} disabled={exporte || !nombre} title="Exporter au format de la feuille REF">
        {exporte ? <Loader2 className="animate-spin text-green-600" /> : <FileSpreadsheet className="text-green-600" />}
        Exporter
      </Button>
    </div>
  );
}

function LigneReference({ r, admin, onChange, onSupprimer }) {
  const [edition, setEdition] = useState(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      await modifierReference(r.cle, edition);
      toast.success('Référence modifiée', { description: `${r.designation} → ${edition.ref}` });
      setEdition(null);
      onChange();
    } catch (err) {
      toast.error('Modification impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  const nom = r.auteur_nom || r.auteur;
  return (
    <tr className="transition-colors hover:bg-muted/30">
      <td className="px-5 py-3 font-medium">{r.designation}</td>
      {edition ? (
        <>
          <td className="px-4 py-2">
            <Input
              value={edition.ref}
              onChange={(e) => setEdition((x) => ({ ...x, ref: e.target.value }))}
              className="h-8"
              aria-label="Référence"
              autoFocus
              form={`edition-${r.cle}`}
            />
          </td>
          <td className="px-4 py-2">
            <Input
              value={edition.nuance}
              onChange={(e) => setEdition((x) => ({ ...x, nuance: e.target.value }))}
              className="h-8 w-32"
              aria-label="Nuance"
              form={`edition-${r.cle}`}
            />
          </td>
        </>
      ) : (
        <>
          <td className="px-4 py-3 font-mono text-[13px]">{r.ref}</td>
          <td className="px-4 py-3 text-muted-foreground">{r.nuance || '—'}</td>
        </>
      )}
      <td className="px-4 py-3">
        {nom ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-background py-0.5 pl-0.5 pr-2.5 text-xs" title={r.auteur}>
            <Avatar nom={nom} className="size-5 text-[9px]" />
            <span className="font-medium">{nom}</span>
          </span>
        ) : (
          '—'
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{dateCourte(r.modifie_le)}</td>
      <td className="px-5 py-3">
        {edition ? (
          <form id={`edition-${r.cle}`} onSubmit={enregistrer} className="flex justify-end gap-1">
            <Button type="submit" size="icon" variant="ghost" className="size-8 text-primary" disabled={enCours || !edition.ref.trim()} aria-label="Enregistrer">
              {enCours ? <Loader2 className="animate-spin" /> : <Check />}
            </Button>
            <Button type="button" size="icon" variant="ghost" className="size-8 text-muted-foreground" onClick={() => setEdition(null)} aria-label="Annuler">
              <X />
            </Button>
          </form>
        ) : (
          <div className="flex justify-end gap-1">
            <Button
              size="icon"
              variant="ghost"
              className="size-8 text-muted-foreground hover:text-foreground"
              onClick={() => setEdition({ ref: r.ref, nuance: r.nuance || '' })}
              title="Modifier"
              aria-label={`Modifier la référence de ${r.designation}`}
            >
              <Pencil />
            </Button>
            {admin && (
              <Button
                size="icon"
                variant="ghost"
                className="size-8 text-muted-foreground hover:text-destructive"
                onClick={onSupprimer}
                title="Retirer"
                aria-label={`Retirer la référence de ${r.designation}`}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}
