import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  Upload,
  Workflow,
} from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Toaster } from '@/components/ui/sonner';
import { convertir, estBureau, preparer, telecharger } from '@/lib/api';
import { cn } from '@/lib/utils';

export default function App() {
  const [fichier, setFichier] = useState(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  const [resultat, setResultat] = useState(null);

  // Application de bureau : lancer l'attente du moteur Python dès l'ouverture.
  useEffect(() => {
    preparer();
  }, []);

  async function lancer() {
    if (!fichier) return;
    setEnCours(true);
    setErreur('');
    try {
      const r = await convertir({ fichier });
      setResultat(r);
      toast.success('Canevas générés', { description: `Traitement Python en ${r.duree_ms} ms` });
    } catch (e) {
      setErreur(e.message);
      setResultat(null);
    } finally {
      setEnCours(false);
    }
  }

  function recommencer() {
    setFichier(null);
    setResultat(null);
    setErreur('');
  }

  return (
    <div className="min-h-screen bg-background">
      <Toaster position="top-right" />
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-6">
          {/* Logo 530 × 147 : toujours une hauteur avec w-auto, jamais une largeur imposée. */}
          <img src="/logo_somachame.png" alt="SOMACHAME" className="h-8 w-auto" />
          <Separator orientation="vertical" className="h-6" />
          <p className="text-sm text-muted-foreground">Convertisseur d'Ordre de Fabrication</p>
          <Badge variant="outline" className="ml-auto font-normal text-muted-foreground">
            OF → Canevas Odoo
          </Badge>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Générer les canevas d'import</h1>
          <p className="text-sm text-muted-foreground">
            Déposez l'Ordre de Fabrication : il est réorganisé en <strong>CANVA DE PRODUIT</strong> et{' '}
            <strong>CANVA NOMECLATURE</strong>, prêts pour l'import.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Ordre de fabrication</CardTitle>
            <CardDescription>Classeur .xlsx avec les feuilles DONNEES, Liste Expédition, Liste Assemblage et Liste Débitage.</CardDescription>
          </CardHeader>
          <CardContent>
            <ZoneDepot fichier={fichier} onFichier={(f) => { setFichier(f); setResultat(null); setErreur(''); }} desactive={enCours} />

          </CardContent>
          <CardFooter className="justify-end gap-2">
            {(fichier || resultat) && (
              <Button variant="secondary" onClick={recommencer} disabled={enCours}>
                <RotateCcw /> Recommencer
              </Button>
            )}
            <Button onClick={lancer} disabled={!fichier || enCours}>
              {enCours ? <Loader2 className="animate-spin" /> : <Workflow />}
              {enCours ? 'Traitement…' : 'Générer les canevas'}
            </Button>
          </CardFooter>
        </Card>

        {erreur && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertTitle>Conversion impossible</AlertTitle>
            <AlertDescription>{erreur}</AlertDescription>
          </Alert>
        )}

        {resultat && <Resultat r={resultat} />}
      </main>
    </div>
  );
}

function ZoneDepot({ fichier, onFichier, desactive }) {
  const entree = useRef(null);
  const [survol, setSurvol] = useState(false);

  function choisir(liste) {
    const f = liste?.[0];
    if (!f) return;
    if (!/\.xlsx?m?$/i.test(f.name)) {
      toast.error('Format non pris en charge', { description: 'Déposez un classeur Excel .xlsx.' });
      return;
    }
    onFichier(f);
  }

  return (
    <button
      type="button"
      disabled={desactive}
      onClick={() => entree.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setSurvol(true); }}
      onDragLeave={() => setSurvol(false)}
      onDrop={(e) => { e.preventDefault(); setSurvol(false); choisir(e.dataTransfer.files); }}
      className={cn(
        'flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted px-6 py-10 text-center transition-colors',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50',
        survol && 'border-primary bg-primary/5'
      )}
    >
      <input ref={entree} type="file" accept=".xlsx,.xlsm" className="hidden" onChange={(e) => { choisir(e.target.files); e.target.value = ''; }} />
      {fichier ? (
        <>
          <FileSpreadsheet className="size-8 text-primary" />
          <p className="text-sm font-medium">{fichier.name}</p>
          <p className="text-xs text-muted-foreground">{(fichier.size / 1024).toFixed(0)} Ko · cliquez pour changer de fichier</p>
        </>
      ) : (
        <>
          <Upload className="size-8 text-muted-foreground" />
          <p className="text-sm font-medium">Glissez l'OF ici, ou cliquez pour le choisir</p>
          <p className="text-xs text-muted-foreground">Ordre de fabrication OF;xxxx-Rev xx.xlsx</p>
        </>
      )}
    </button>
  );
}

function Resultat({ r }) {
  const of = r.of;
  const infos = [
    ['Client', of.client],
    ['Projet', of.projet],
    ['Code projet', r.parametres.code_projet],
    ['N° OF', `${r.parametres.source}${of.revision ? ` · Rév. ${of.revision}` : ''}`],
    ['Désignation', of.designation],
    ['Date', of.date],
    ['Plans', of.num_plans],
    ['Dessinateur', of.dessinateur],
  ].filter(([, v]) => v);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex-row items-center gap-3 space-y-0">
          <CheckCircle2 className="size-5 text-success" />
          <div>
            <CardTitle className="text-base">2. OF lu et réorganisé</CardTitle>
            <CardDescription>
              {of.nb_debitage} pièces de débitage · {r.nomenclature.compte.assemblages} assemblages · traité en {r.duree_ms} ms
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 rounded-md bg-muted p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {infos.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="truncate font-medium" title={v}>{v}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      {r.alertes.length > 0 && (
        <Alert className="border-warning/50 bg-warning/10">
          <AlertTriangle className="size-4 text-warning" />
          <AlertTitle>À vérifier avant l'import</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {r.alertes.map((a) => <li key={a}>{a}</li>)}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Sortie
          titre="CANVA DE PRODUIT"
          icone={Boxes}
          sortie={r.produit}
          compteurs={Object.entries(r.produit.compte).map(([k, v]) => [k, v])}
        />
        <Sortie
          titre="CANVA NOMECLATURE"
          icone={Workflow}
          sortie={r.nomenclature}
          compteurs={[
            ['Débitage', r.nomenclature.compte.debitage],
            ['Assemblage', r.nomenclature.compte.lignes_assemblage],
            ['Repères uniques', r.nomenclature.compte.reperes_uniques],
            ['Soudage', r.nomenclature.compte.soudage],
            ['Finition', r.nomenclature.compte.finition],
            ['Peinture', r.nomenclature.compte.peinture],
          ]}
        />
      </div>
    </div>
  );
}

function Sortie({ titre, icone: Icone, sortie, compteurs }) {
  const [charge, setCharge] = useState(false);

  async function recuperer() {
    setCharge(true);
    try {
      const chemin = await telecharger(sortie.contenu, sortie.nom);
      if (estBureau && chemin) toast.success('Fichier enregistré', { description: chemin });
    } catch (e) {
      toast.error('Téléchargement impossible', { description: e.message });
    } finally {
      setCharge(false);
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
            <Icone className="size-4 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <CardTitle className="text-base">{titre}</CardTitle>
            <CardDescription className="truncate" title={sortie.nom}>{sortie.nom}</CardDescription>
          </div>
          <Button size="sm" onClick={recuperer} disabled={charge}>
            {charge ? <Loader2 className="animate-spin" /> : <Download />} Télécharger
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {compteurs.map(([k, v]) => (
            <Badge key={k} variant="secondary" className="font-normal">
              {k} <span className="ml-1 font-semibold">{v}</span>
            </Badge>
          ))}
        </div>
      </CardHeader>
    </Card>
  );
}

