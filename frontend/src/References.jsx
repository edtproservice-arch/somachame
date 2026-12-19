import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, FileSpreadsheet, Library, Loader2, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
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
  modifierReferenceCanevas,
  referencesCanevas,
  retablirReferenceCanevas,
  supprimerReference,
  telecharger,
} from '@/lib/api';

const dateCourte = (iso) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const PAR_PAGE = 100;
const SOURCES = [
  ['toutes', 'Toutes'],
  ['ajoutees', 'Ajoutées'],
  ['canevas', 'Canevas REF'],
  ['modifiees', 'Canevas modifiées'],
];

/** Page « Références » : la feuille REF du canevas et les références ajoutées depuis l'application. */
export default function References({ utilisateur }) {
  const [ajoutees, setAjoutees] = useState(null);
  const [canevas, setCanevas] = useState(null);
  const [erreur, setErreur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [source, setSource] = useState('toutes');
  const [limite, setLimite] = useState(PAR_PAGE);
  const [aSupprimer, setASupprimer] = useState(null);
  const admin = utilisateur?.role === 'admin';

  const charger = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([listerReferences(), referencesCanevas()]);
      setAjoutees(a.map((r) => ({ ...r, source: 'ajoutee' })));
      setCanevas(c.map((r) => ({ ...r, source: 'canevas', cle: `canevas:${r.original}` })));
      setErreur('');
    } catch (e) {
      setErreur(e.message);
    }
  }, []);

  useEffect(() => {
    charger();
  }, [charger]);

  const liste = useMemo(() => {
    if (!ajoutees || !canevas) return null;
    if (source === 'ajoutees') return ajoutees;
    if (source === 'canevas') return canevas;
    if (source === 'modifiees') return canevas.filter((r) => r.modifiee);
    return [...ajoutees, ...canevas];
  }, [ajoutees, canevas, source]);

  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!liste) return [];
    if (!q) return liste;
    return liste.filter((r) =>
      [r.designation, r.ref, r.nuance, r.auteur_nom, r.auteur].some((v) => (v || '').toLowerCase().includes(q)),
    );
  }, [liste, recherche]);

  useEffect(() => setLimite(PAR_PAGE), [recherche, source]);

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
          Toutes les références de la feuille REF du canevas CANVA NOMECLATURE (modifiables), et celles ajoutées
          pour les profils qui n'y figurent pas. Une ligne du canevas modifiée sert aux conversions et remplace la
          ligne d'origine dans la feuille REF générée. Les références ajoutées servent à toutes les conversions et sont ajoutées à la feuille
          REF de chaque canevas généré.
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
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
              {SOURCES.map(([cle, libelle]) => {
                const n =
                  cle === 'ajoutees'
                    ? ajoutees.length
                    : cle === 'canevas'
                      ? canevas.length
                      : cle === 'modifiees'
                        ? canevas.filter((r) => r.modifiee).length
                        : ajoutees.length + canevas.length;
                return (
                  <button
                    key={cle}
                    type="button"
                    onClick={() => setSource(cle)}
                    className={
                      'rounded-md px-3 py-1 text-xs font-medium transition-colors ' +
                      (source === cle ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')
                    }
                  >
                    {libelle} <span className="text-muted-foreground">{n}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <BarreOutils
            recherche={recherche}
            setRecherche={setRecherche}
            nombre={liste.length}
            visibles={visibles.length}
            nbAjoutees={ajoutees.length}
          />
          {visibles.length === 0 ? (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <div className="flex size-11 items-center justify-center rounded-lg bg-muted">
                <Library className="size-5 text-muted-foreground" />
              </div>
              <p className="text-sm text-muted-foreground">
                {recherche
                  ? 'Aucune référence ne correspond.'
                  : source === 'ajoutees'
                    ? "Aucune référence ajoutée pour l'instant. Elles apparaissent ici quand vous en saisissez une pendant une conversion, ou avec le formulaire ci-dessus."
                    : 'Aucune référence.'}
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
                    <th className="px-4 py-3 font-medium">Source</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visibles.slice(0, limite).map((r) =>
                    r.source === 'canevas' ? (
                      <LigneCanevas key={r.cle} r={r} onChange={charger} />
                    ) : (
                    <LigneReference key={r.cle} r={r} admin={admin} onChange={charger} onSupprimer={() => setASupprimer(r)} />
                    ),
                  )}
                </tbody>
              </table>
              {visibles.length > limite && (
                <div className="flex items-center justify-center gap-3 border-t px-5 py-3 text-xs text-muted-foreground">
                  {limite} sur {visibles.length} affichées
                  <Button size="sm" variant="outline" onClick={() => setLimite((l) => l + PAR_PAGE * 3)}>
                    Afficher plus
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setLimite(visibles.length)}>
                    Tout afficher
                  </Button>
                </div>
              )}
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

function BarreOutils({ recherche, setRecherche, nombre, visibles, nbAjoutees }) {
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
      <Button
        size="sm"
        variant="outline"
        onClick={exporter}
        disabled={exporte || !nbAjoutees}
        title="Exporter les références ajoutées, au format de la feuille REF"
      >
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
        <td className="px-5 py-2.5 font-medium">{r.designation || '—'}</td>
        <td className="px-4 py-2.5 font-mono text-[13px]">{r.ref}</td>
        <td className="px-4 py-2.5 text-muted-foreground">{r.nuance || '—'}</td>
        <td className="px-4 py-2.5">
          <span className="inline-flex items-center rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs text-muted-foreground">
            Canevas REF
          </span>
        </td>
        <td className="px-4 py-2.5 text-muted-foreground">—</td>
        <td className="px-5 py-2.5">
          <div className="flex justify-end pr-2 text-muted-foreground/60" title="Référence du canevas : modifiable dans le fichier modèle">
            <Lock className="size-3.5" />
          </div>
        </td>
      </tr>
    );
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

const original = (o) => [o.ref, o.designation, o.nuance].filter(Boolean).join(' · ');

/** Ligne de la feuille REF du canevas : modifiable ; « rétablir » remet la valeur d'origine. */
function LigneCanevas({ r, onChange }) {
  const [edition, setEdition] = useState(null);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      const x = await modifierReferenceCanevas({ original: r.original, ...edition });
      toast.success(x.modifiee ? 'Référence du canevas modifiée' : "Valeur d'origine rétablie", {
        description: `${r.original} → ${x.ref}`,
      });
      setEdition(null);
      onChange();
    } catch (err) {
      toast.error('Modification impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  async function retablir() {
    setEnCours(true);
    try {
      await retablirReferenceCanevas(r.original);
      toast.success("Valeur d'origine rétablie", { description: original(r.origine) });
      onChange();
    } catch (err) {
      toast.error('Rétablissement impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  const champ = (k, props) => (
    <Input
      value={edition[k]}
      onChange={(e) => setEdition((x) => ({ ...x, [k]: e.target.value }))}
      className="h-8"
      form={`canevas-${r.original}`}
      {...props}
    />
  );
  const nom = r.auteur_nom || r.auteur;
  return (
    <tr className={'transition-colors hover:bg-muted/30 ' + (r.modifiee ? 'bg-warning/5' : '')}>
      {edition ? (
        <>
          <td className="px-5 py-2">{champ('designation', { 'aria-label': 'Désignation' })}</td>
          <td className="px-4 py-2">{champ('ref', { 'aria-label': 'Référence', autoFocus: true })}</td>
          <td className="px-4 py-2">{champ('nuance', { 'aria-label': 'Nuance', className: 'h-8 w-32' })}</td>
        </>
      ) : (
        <>
          <td className="px-5 py-2.5 font-medium">{r.designation || '—'}</td>
          <td className="px-4 py-2.5 font-mono text-[13px]">{r.ref}</td>
          <td className="px-4 py-2.5 text-muted-foreground">{r.nuance || '—'}</td>
        </>
      )}
      <td className="px-4 py-2.5">
        {r.modifiee ? (
          <span className="inline-flex flex-col gap-1" title={`Origine : ${original(r.origine)}`}>
            <span className="inline-flex w-fit items-center rounded-md border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-xs text-warning">
              Canevas · modifiée
            </span>
            {nom && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Avatar nom={nom} className="size-4 text-[8px]" /> {nom}
              </span>
            )}
          </span>
        ) : (
          <span className="inline-flex items-center rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs text-muted-foreground">
            Canevas REF
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{r.modifiee ? dateCourte(r.modifie_le) : '—'}</td>
      <td className="px-5 py-2">
        {edition ? (
          <form id={`canevas-${r.original}`} onSubmit={enregistrer} className="flex justify-end gap-1">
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
              onClick={() => setEdition({ ref: r.ref, designation: r.designation || '', nuance: r.nuance || '' })}
              title="Modifier"
              aria-label={`Modifier ${r.original}`}
            >
              <Pencil />
            </Button>
            {r.modifiee && (
              <Button
                size="icon"
                variant="ghost"
                className="size-8 text-muted-foreground hover:text-foreground"
                onClick={retablir}
                disabled={enCours}
                title={`Rétablir : ${original(r.origine)}`}
                aria-label={`Rétablir ${r.original}`}
              >
                {enCours ? <Loader2 className="animate-spin" /> : <RotateCcw />}
              </Button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}
