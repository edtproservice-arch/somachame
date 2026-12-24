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
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  FileSpreadsheet,
  Files,
  FolderOpen,
  KeyRound,
  Library,
  Loader2,
  Menu,
  RotateCcw,
  ShieldCheck,
  Upload,
  Workflow,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Toaster } from '@/components/ui/sonner';
import { Avatar } from '@/components/avatar';
import Connexion from '@/Connexion';
import Controle from '@/Controle';
import { convertir, estBureau, etatSynchro, moi, preparer, session, telechargerSortie } from '@/lib/api';
import { cn } from '@/lib/utils';
import Profil from '@/Profil';
import Projets from '@/Projets';
import References from '@/References';

const PAGES = [
  ['projets', 'Projets', FolderOpen],
  ['convertir', 'Convertir', Workflow],
  ['references', 'Références', Library],
  ['controle', 'Contrôle CND', ShieldCheck],
];

/** Session : page de connexion tant que personne n'est connecté. */
export default function App() {
  const [utilisateur, setUtilisateur] = useState(undefined); // undefined : vérification en cours

  useEffect(() => {
    preparer(); // application de bureau : attendre le moteur Python dès l'ouverture
    if (!session.jeton()) {
      setUtilisateur(null);
    } else {
      moi()
        .then(setUtilisateur)
        .catch(() => setUtilisateur(null));
    }
    const deconnecte = () => setUtilisateur(null);
    window.addEventListener('somachame:deconnexion', deconnecte);
    return () => window.removeEventListener('somachame:deconnexion', deconnecte);
  }, []);

  if (utilisateur === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }
  if (!utilisateur) {
    return (
      <>
        <Toaster position="top-right" />
        <Connexion
          onConnecte={(u, horsLigne) => {
            if (horsLigne) toast.info('Connecté hors ligne', { description: 'Les projets seront synchronisés au retour d\'internet.' });
            moi().then(setUtilisateur).catch(() => setUtilisateur({ ...u, base: null }));
          }}
        />
      </>
    );
  }
  return (
    <Application
      utilisateur={utilisateur}
      onMisAJour={(u) => setUtilisateur((v) => ({ ...v, ...u }))}
      onDeconnexion={() => {
        session.fermer();
        setUtilisateur(null);
      }}
    />
  );
}

function Application({ utilisateur, onMisAJour, onDeconnexion }) {
  const [fichiers, setFichiers] = useState([]); // un ou plusieurs OF déposés
  const fichier = fichiers.length === 1 ? fichiers[0] : null;
  const [lot, setLot] = useState(null); // plusieurs OF : [{ fichier, etat, resultat, erreur }]
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  const [resultat, setResultat] = useState(null);
  const [vue, setVue] = useState('projets'); // page d'accueil : les projets
  // Références saisies pour les profils absents de REF : { profil: référence }
  const [refsSaisies, setRefsSaisies] = useState({});
  // Projet déjà enregistré : { existant, nom, repondre } en attente de « écraser ou non »
  const [question, setQuestion] = useState(null);

  /** Convertit ; si le projet existe déjà, demande s'il faut l'écraser.
   *  Renvoie null si l'utilisateur annule. */
  async function convertirAvecAccord(options) {
    try {
      return await convertir(options);
    } catch (e) {
      if (!e.existant) throw e;
      const choix = await new Promise((repondre) =>
        setQuestion({ existant: e.existant, nom: options.fichier.name, repondre }),
      );
      setQuestion(null);
      return choix ? convertir({ ...options, ecraser: choix }) : null;
    }
  }


  async function lancerLot() {
    const file = fichiers.map((f) => ({ fichier: f, etat: 'attente' }));
    setLot(file);
    setEnCours(true);
    setErreur('');
    let ok = 0;
    for (let i = 0; i < file.length; i++) {
      setLot((l) => l.map((x, j) => (j === i ? { ...x, etat: 'encours' } : x)));
      try {
        const r = await convertirAvecAccord({ fichier: file[i].fichier, refsManuelles: {} });
        if (!r) {
          setLot((l) => l.map((x, j) => (j === i ? { ...x, etat: 'erreur', erreur: 'Annulé : projet existant conservé.' } : x)));
          continue;
        }
        ok += 1;
        setLot((l) => l.map((x, j) => (j === i ? { ...x, etat: 'ok', resultat: r } : x)));
      } catch (e) {
        setLot((l) => l.map((x, j) => (j === i ? { ...x, etat: 'erreur', erreur: e.message } : x)));
      }
    }
    setEnCours(false);
    const ko = file.length - ok;
    if (ko) toast.warning(`${ok} OF convertis sur ${file.length}`, { description: `${ko} en erreur : voir la liste.` });
    else toast.success(`${ok} OF convertis`, { description: 'Projets enregistrés ; canevas prêts à télécharger.' });
  }

  /** Lot : ouvrir un OF en détail (saisie des références manquantes…). */
  function detailler(element) {
    setFichiers([element.fichier]);
    setResultat(element.resultat ?? null);
    setErreur(element.erreur ?? '');
    setRefsSaisies({});
    setLot(null);
  }

  async function lancer(refsManuelles = refsSaisies) {
    if (fichiers.length > 1) return lancerLot();
    if (!fichier) return;
    setEnCours(true);
    setErreur('');
    try {
      // Même OF reconverti (références complétées) : on garde le choix déjà fait.
      const deja = resultat?.projet?.enregistre ? 'oui' : resultat?.projet?.conserve ? 'non' : '';
      const r = await convertirAvecAccord({ fichier, refsManuelles, ecraser: deja });
      if (!r) return;
      setResultat(r);
      setRefsSaisies(refsManuelles);
      const ou = r.projet?.base === 'en_ligne' ? 'en ligne' : 'sur ce poste';
      if (r.refs_enregistrees?.length)
        toast.success(
          r.refs_enregistrees.length > 1 ? `${r.refs_enregistrees.length} références enregistrées` : 'Référence enregistrée',
          { description: r.refs_enregistrees.map((x) => `${x.profil} → ${x.ref}`).join(' · ') + ' · ajoutée à REF' },
        );
      if (r.projet?.erreur) toast.warning('Canevas générés', { description: r.projet.erreur });
      else
        toast.success('Canevas générés', {
          description: r.projet?.enregistre
            ? `Projet ${r.projet.cle} enregistré ${ou} · ${r.duree_ms} ms`
            : r.projet?.conserve
              ? `Projet ${r.projet.cle} existant conservé (non écrasé) · canevas à télécharger`
              : `Traitement Python en ${r.duree_ms} ms`,
        });
    } catch (e) {
      setErreur(e.message);
      setResultat(null);
    } finally {
      setEnCours(false);
    }
  }

  function recommencer() {
    setFichiers([]);
    setLot(null);
    setResultat(null);
    setRefsSaisies({});
    setErreur('');
  }

  return (
    <div className="min-h-screen bg-background">
      <Toaster position="top-right" />
      <QuestionEcraser question={question} />
      <BarreNavigation utilisateur={utilisateur} vue={vue} setVue={setVue} />

      <main className="w-full space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {vue === 'projets' ? (
          <Projets onImporter={() => setVue('convertir')} />
        ) : vue === 'controle' ? (
          <Controle />
        ) : vue === 'references' ? (
          <References utilisateur={utilisateur} />
        ) : vue === 'profil' ? (
          <Profil utilisateur={utilisateur} onMisAJour={onMisAJour} onDeconnexion={onDeconnexion} />
        ) : (
        <>
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Générer les canevas d'import</h1>
          <p className="text-sm text-muted-foreground">
            Déposez un ou plusieurs Ordres de Fabrication : chacun est réorganisé en <strong>CANVA DE PRODUIT</strong>{' '}
            et <strong>CANVA NOMECLATURE</strong>, prêts pour l'import.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Ordres de fabrication</CardTitle>
            <CardDescription>Classeur .xlsx avec les feuilles DONNEES, Liste Expédition, Liste Assemblage et Liste Débitage.</CardDescription>
          </CardHeader>
          <CardContent>
            <ZoneDepot
              fichiers={fichiers}
              onFichiers={(f) => { setFichiers(f); setResultat(null); setLot(null); setErreur(''); setRefsSaisies({}); }}
              desactive={enCours}
            />

          </CardContent>
          <CardFooter className="justify-end gap-2">
            {(fichiers.length > 0 || resultat) && (
              <Button variant="secondary" onClick={recommencer} disabled={enCours}>
                <RotateCcw /> Recommencer
              </Button>
            )}
            <Button onClick={() => lancer()} disabled={!fichiers.length || enCours}>
              {enCours ? <Loader2 className="animate-spin" /> : <Workflow />}
              {enCours
                ? lot
                  ? `Traitement ${lot.filter((x) => x.etat === 'ok' || x.etat === 'erreur').length + 1}/${lot.length}…`
                  : 'Traitement…'
                : fichiers.length > 1
                  ? `Générer les canevas des ${fichiers.length} OF`
                  : 'Générer les canevas'}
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

        {lot && <ResultatLot lot={lot} onDetail={detailler} />}

        {!lot && resultat && (
          <Resultat
            r={resultat}
            refsSaisies={refsSaisies}
            enCours={enCours}
            onAppliquer={(refs) => lancer({ ...refsSaisies, ...refs })}
          />
        )}
        </>
        )}
      </main>
    </div>
  );
}

function ZoneDepot({ fichiers, onFichiers, desactive }) {
  const entree = useRef(null);
  const [survol, setSurvol] = useState(false);

  function choisir(liste) {
    const tous = [...(liste ?? [])];
    if (!tous.length) return;
    const bons = tous.filter((f) => /\.xlsx?m?$/i.test(f.name));
    if (bons.length < tous.length) {
      toast.error('Format non pris en charge', {
        description: `${tous.length - bons.length} fichier(s) ignoré(s) : déposez des classeurs Excel .xlsx.`,
      });
    }
    if (bons.length) onFichiers(bons);
  }

  function retirer(e, index) {
    e.stopPropagation();
    onFichiers(fichiers.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-3">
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
        <input
          ref={entree}
          type="file"
          accept=".xlsx,.xlsm"
          multiple
          className="hidden"
          onChange={(e) => { choisir(e.target.files); e.target.value = ''; }}
        />
        {fichiers.length === 1 ? (
          <>
            <FileSpreadsheet className="size-8 text-primary" />
            <p className="text-sm font-medium">{fichiers[0].name}</p>
            <p className="text-xs text-muted-foreground">
              {(fichiers[0].size / 1024).toFixed(0)} Ko · cliquez pour changer, ou choisissez-en plusieurs
            </p>
          </>
        ) : fichiers.length > 1 ? (
          <>
            <Files className="size-8 text-primary" />
            <p className="text-sm font-medium">{fichiers.length} OF sélectionnés</p>
            <p className="text-xs text-muted-foreground">Cliquez pour choisir d'autres fichiers</p>
          </>
        ) : (
          <>
            <Upload className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">Glissez un ou plusieurs OF ici, ou cliquez pour les choisir</p>
            <p className="text-xs text-muted-foreground">Ordre de fabrication OF;xxxx-Rev xx.xlsx · sélection multiple avec Ctrl</p>
          </>
        )}
      </button>

      {fichiers.length > 1 && (
        <ul className="divide-y rounded-lg border">
          {fichiers.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-3 px-3 py-2 text-sm">
              <FileSpreadsheet className="size-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{(f.size / 1024).toFixed(0)} Ko</span>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 text-muted-foreground hover:text-destructive"
                onClick={(e) => retirer(e, i)}
                disabled={desactive}
                aria-label={`Retirer ${f.name}`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Plusieurs OF : une ligne par fichier, son état et ses deux canevas. */
function ResultatLot({ lot, onDetail }) {
  const finis = lot.filter((x) => x.etat === 'ok' || x.etat === 'erreur').length;
  return (
    <Card>
      <CardHeader className="flex-row items-center gap-3 space-y-0">
        {finis < lot.length ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <CheckCircle2 className="size-5 text-success" />
        )}
        <div>
          <CardTitle className="text-base">2. Conversion des OF</CardTitle>
          <CardDescription>
            {finis < lot.length ? `${finis} sur ${lot.length} traités…` : `${lot.length} OF traités · chaque OF est enregistré dans Projets`}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <ul className="divide-y border-t">
          {lot.map((x, i) => (
            <LigneLot key={i} x={x} onDetail={() => onDetail(x)} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function LigneLot({ x, onDetail }) {
  const r = x.resultat;
  const manquants = r?.manquants?.length ?? 0;
  const alertes = r ? r.alertes.filter((a) => !a.includes('absent du référentiel REF')).length : 0;

  async function recuperer(sortie) {
    try {
      const faits = await telechargerSortie(sortie);
      if (estBureau && faits.length) toast.success('Fichier enregistré', { description: faits.join('\n') });
    } catch (e) {
      toast.error('Téléchargement impossible', { description: e.message });
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
        {x.etat === 'encours' ? (
          <Loader2 className="size-4 animate-spin text-primary" />
        ) : x.etat === 'erreur' ? (
          <AlertTriangle className="size-4 text-destructive" />
        ) : (
          <FileSpreadsheet className={cn('size-4', x.etat === 'ok' ? 'text-primary' : 'text-muted-foreground')} />
        )}
      </div>
      <div className="min-w-48 flex-1">
        <p className="truncate text-sm font-medium" title={x.fichier.name}>
          {r ? `OF ${r.parametres.source} · Affaire ${r.parametres.code_projet}` : x.fichier.name}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {x.etat === 'attente' && 'En attente'}
          {x.etat === 'encours' && 'Conversion en cours…'}
          {x.etat === 'erreur' && <span className="text-destructive">{x.erreur}</span>}
          {x.etat === 'ok' && (r.of.designation || x.fichier.name)}
        </p>
        {x.etat === 'ok' && (manquants > 0 || alertes > 0) && (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {manquants > 0 && (
              <Badge variant="outline" className="border-transparent bg-warning/15 font-normal text-warning">
                {manquants} référence(s) REF manquante(s)
              </Badge>
            )}
            {alertes > 0 && (
              <Badge variant="outline" className="border-transparent bg-warning/15 font-normal text-warning">
                {alertes} alerte(s)
              </Badge>
            )}
          </div>
        )}
      </div>
      {x.etat === 'ok' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => recuperer(r.produit)}>
            <FileSpreadsheet className="text-primary" /> Produit{r.produit.parties && ` (${r.produit.parties.length})`}
          </Button>
          <Button size="sm" variant="outline" onClick={() => recuperer(r.nomenclature)}>
            <FileSpreadsheet className="text-primary" /> Nomenclature
            {r.nomenclature.parties && ` (${r.nomenclature.parties.length})`}
          </Button>
          <Button size="sm" variant={manquants ? 'default' : 'ghost'} onClick={onDetail}>
            {manquants ? 'Compléter' : 'Détails'}
          </Button>
        </div>
      )}
      {x.etat === 'erreur' && (
        <Button size="sm" variant="ghost" onClick={onDetail}>Détails</Button>
      )}
    </li>
  );
}

function Resultat({ r, refsSaisies, enCours, onAppliquer }) {
  const of = r.of;
  // Les profils absents de REF ont leur propre carte de saisie.
  const alertes = r.alertes.filter((a) => !a.includes('absent du référentiel REF'));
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
              {of.nb_debitage} pièces de débitage · {of.sans_assemblage ? `${of.nb_expedition} repères expédiés` : `${r.nomenclature.compte.assemblages} assemblages`} · traité en {r.duree_ms} ms
            </CardDescription>
            {of.sans_assemblage && (
              <p className="mt-1 text-sm text-muted-foreground">
                OF sans Liste Assemblage (absente, vide ou masquée) : canevas limités au débitage et à la peinture.
              </p>
            )}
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

      {(r.manquants?.length > 0 || Object.keys(refsSaisies).length > 0) && (
        <RefsManquantes
          manquants={r.manquants ?? []}
          refsSaisies={refsSaisies}
          enCours={enCours}
          onAppliquer={onAppliquer}
        />
      )}

      {alertes.length > 0 && (
        <Alert className="border-warning/50 bg-warning/10">
          <AlertTriangle className="size-4 text-warning" />
          <AlertTitle>À vérifier avant l'import</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {alertes.map((a) => <li key={a}>{a}</li>)}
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
          ].filter(([, v]) => v !== undefined)}
        />
      </div>
    </div>
  );
}

/** Poste : état de la synchronisation avec le site (icône discrète dans l'en-tête). */
function IndicateurSynchro() {
  const [etat, setEtat] = useState(null);

  useEffect(() => {
    let actif = true;
    const lire = () =>
      etatSynchro()
        .then((e) => actif && setEtat(e))
        .catch(() => {});
    lire();
    const t = setInterval(lire, 20000);
    return () => {
      actif = false;
      clearInterval(t);
    };
  }, []);

  if (!etat) return null;
  const enLigne = etat.en_ligne === true;
  const texte = enLigne
    ? etat.en_attente
      ? `Synchronisation : ${etat.en_attente} projet(s) en cours d'envoi`
      : 'Projets synchronisés avec le site'
    : etat.erreur || 'Hors ligne : projets gardés sur ce poste';
  const Icone = enLigne ? Cloud : CloudOff;
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={texte}>
      <Icone className={cn('size-4', enLigne ? 'text-primary' : 'text-warning')} />
      {etat.en_attente > 0 && <span>{etat.en_attente}</span>}
      <span className="sr-only">{texte}</span>
    </span>
  );
}

/** Saisie de la référence REF des profils absents du référentiel, puis régénération. */
function RefsManquantes({ manquants, refsSaisies, enCours, onAppliquer }) {
  const [valeurs, setValeurs] = useState({});
  const remplis = Object.fromEntries(
    Object.entries(valeurs).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v),
  );
  const nbRemplis = Object.keys(remplis).length;

  function appliquer(e) {
    e.preventDefault();
    if (nbRemplis) onAppliquer(remplis);
  }

  return (
    <Card className="border-warning/50">
      <CardHeader className="space-y-1">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-warning" />
          <CardTitle className="text-base">
            {manquants.length > 0 ? 'Références manquantes dans REF' : 'Références saisies'}
          </CardTitle>
        </div>
        {manquants.length > 0 && (
          <CardDescription>
            Ces profils n'existent pas dans la feuille REF. Saisissez leur référence article Odoo,
            puis régénérez : elle sera utilisée dans DEBITAGE NOMENC, ajoutée à la feuille REF du canevas
            et enregistrée en base pour les prochains OF.
          </CardDescription>
        )}
      </CardHeader>
      <form onSubmit={appliquer}>
        <CardContent className="space-y-4">
          {manquants.map((m) => (
            <div key={m.profil} className="grid gap-2 sm:grid-cols-[minmax(0,14rem)_1fr] sm:items-start">
              <div className="min-w-0 pt-1.5">
                <p className="font-medium">{m.profil}</p>
                <p className="truncate text-xs text-muted-foreground" title={m.reperes.join(', ')}>
                  {[m.nuances.join(', '), `${m.reperes.length} repère${m.reperes.length > 1 ? 's' : ''}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <div>
                <Input
                  value={valeurs[m.profil] ?? ''}
                  onChange={(e) => setValeurs((v) => ({ ...v, [m.profil]: e.target.value }))}
                  placeholder="Référence article"
                  aria-label={`Référence REF pour ${m.profil}`}
                  disabled={enCours}
                />
              </div>
            </div>
          ))}

          {Object.keys(refsSaisies).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <CheckCircle2 className="size-4 text-primary" />
              <span className="text-muted-foreground">Enregistrées dans REF :</span>
              {Object.entries(refsSaisies).map(([p, ref]) => (
                <Badge key={p} variant="secondary" className="font-normal">
                  {p} → {ref}
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
        {manquants.length > 0 && (
          <CardFooter className="justify-end">
            <Button type="submit" disabled={!nbRemplis || enCours}>
              {enCours ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
              Appliquer et régénérer
            </Button>
          </CardFooter>
        )}
      </form>
    </Card>
  );
}

function Sortie({ titre, icone: Icone, sortie, compteurs }) {
  const [charge, setCharge] = useState(false);

  async function recuperer() {
    setCharge(true);
    try {
      const faits = await telechargerSortie(sortie);
      if (estBureau && faits.length) toast.success('Fichier enregistré', { description: faits.join('\n') });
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
            {sortie.parties?.length > 1 && (
              <p className="mt-1 text-xs text-muted-foreground">
                Plus de 100 lignes : livré en {sortie.parties.length} fichiers de 100 lignes au plus (partie 1 à {sortie.parties.length}).
              </p>
            )}
          </div>
          <Button size="sm" onClick={recuperer} disabled={charge}>
            {charge ? <Loader2 className="animate-spin" /> : <Download />} Télécharger
            {sortie.parties?.length > 1 && ` (${sortie.parties.length})`}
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


/** Fenêtre « Le projet existe déjà : écraser ? ». */
function QuestionEcraser({ question }) {
  // Garde le contenu pendant l'animation de fermeture (question repasse à null).
  const dernier = useRef(null);
  if (question) dernier.current = question;
  const q = dernier.current;
  const e = q?.existant;
  const quand = e?.modifie_le
    ? new Date(e.modifie_le).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
    : '';
  return (
    <AlertDialog open={!!question} onOpenChange={(o) => !o && question?.repondre(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Le projet OF {e?.num_of} existe déjà</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>
                <span className="font-medium text-foreground">{e?.cle}</span> · Affaire {e?.code_affaire}
                {e?.revision ? ` · Rév. ${e.revision}` : ''}
                {e?.designation ? ` · ${e.designation}` : ''}
              </p>
              <p>
                Enregistré le {quand}
                {e?.auteur_nom || e?.auteur ? ` par ${e.auteur_nom || e.auteur}` : ''}.
              </p>
              <p>
                <span className="font-medium text-foreground">Écraser</span> remplace l'OF et ses canevas
                enregistrés, pour tout le monde. <span className="font-medium text-foreground">Ne pas écraser</span>{' '}
                garde le projet existant : les canevas de « {q?.nom} » sont générés pour le téléchargement,
                sans être enregistrés.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => question?.repondre(null)}>Annuler</AlertDialogCancel>
          <Button variant="outline" onClick={() => question?.repondre('non')}>
            Ne pas écraser
          </Button>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={() => question?.repondre('oui')}
          >
            Écraser
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Barre fixe : pages en ligne à partir de md, menu déroulant en dessous. */
function BarreNavigation({ utilisateur, vue, setVue }) {
  const [ouvert, setOuvert] = useState(false);
  const barre = useRef(null);
  const boutonMenu = useRef(null);

  // Menu ouvert : fermé par Échap, un clic ailleurs ou le passage en grand écran.
  useEffect(() => {
    if (!ouvert) return undefined;
    const touche = (e) => {
      if (e.key !== 'Escape') return;
      setOuvert(false);
      boutonMenu.current?.focus();
    };
    const dehors = (e) => !barre.current?.contains(e.target) && setOuvert(false);
    const large = window.matchMedia('(min-width: 768px)');
    const fermer = () => setOuvert(false);
    document.addEventListener('keydown', touche);
    document.addEventListener('pointerdown', dehors);
    large.addEventListener('change', fermer);
    return () => {
      document.removeEventListener('keydown', touche);
      document.removeEventListener('pointerdown', dehors);
      large.removeEventListener('change', fermer);
    };
  }, [ouvert]);

  function aller(id) {
    setVue(id);
    setOuvert(false);
  }

  return (
    <header
      ref={barre}
      className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80"
    >
      <div className="flex h-14 w-full items-center gap-3 px-4 sm:px-6">
        {/* Logo 530 × 147 : toujours une hauteur avec w-auto, jamais une largeur imposée. */}
        <img src="/logo_somachame.png" alt="SOMACHAME" className="h-7 w-auto shrink-0 sm:h-8" />
        <Separator orientation="vertical" className="hidden h-6 lg:block" />
        <p className="hidden truncate text-sm text-muted-foreground lg:block">Convertisseur d'Ordre de Fabrication</p>
        <nav aria-label="Navigation principale" className="ml-auto hidden items-center gap-1 md:flex">
          {PAGES.map(([id, libelle, Icone]) => (
            <Button
              key={id}
              size="sm"
              variant={vue === id ? 'secondary' : 'ghost'}
              onClick={() => aller(id)}
              aria-current={vue === id ? 'page' : undefined}
            >
              <Icone /> {libelle}
            </Button>
          ))}
        </nav>
        <Separator orientation="vertical" className="hidden h-6 md:block" />
        <div className="ml-auto flex shrink-0 items-center gap-3 md:ml-0">
          {utilisateur.base === 'poste' && <IndicateurSynchro />}
          <button
            type="button"
            onClick={() => aller('profil')}
            title={`${utilisateur.nom} — mon profil`}
            aria-label="Mon profil"
            aria-current={vue === 'profil' ? 'page' : undefined}
            className={cn(
              'rounded-full outline-none transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              vue === 'profil' && 'ring-2 ring-primary ring-offset-2',
            )}
          >
            <Avatar nom={utilisateur.nom} />
          </button>
          <Button
            ref={boutonMenu}
            size="icon"
            variant="ghost"
            className="size-10 md:hidden"
            onClick={() => setOuvert((o) => !o)}
            aria-expanded={ouvert}
            aria-controls="menu-navigation"
            aria-label={ouvert ? 'Fermer le menu' : 'Ouvrir le menu'}
          >
            {ouvert ? <X /> : <Menu />}
          </Button>
        </div>
      </div>
      {ouvert && (
        <nav
          id="menu-navigation"
          aria-label="Navigation principale"
          className="absolute inset-x-0 top-full border-b bg-background p-2 shadow-md md:hidden"
        >
          {PAGES.map(([id, libelle, Icone]) => (
            <Button
              key={id}
              variant={vue === id ? 'secondary' : 'ghost'}
              className="h-11 w-full justify-start gap-3 px-3"
              onClick={() => aller(id)}
              aria-current={vue === id ? 'page' : undefined}
            >
              <Icone /> {libelle}
            </Button>
          ))}
        </nav>
      )}
    </header>
  );
}
