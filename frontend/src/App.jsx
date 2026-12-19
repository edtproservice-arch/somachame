import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  FileSpreadsheet,
  FolderOpen,
  KeyRound,
  Loader2,
  RotateCcw,
  Upload,
  Users,
  Workflow,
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
import { convertir, estBureau, etatSynchro, moi, preparer, session, telecharger } from '@/lib/api';
import { cn } from '@/lib/utils';
import Profil from '@/Profil';
import Projets from '@/Projets';
import Utilisateurs from '@/Utilisateurs';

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
  const [fichier, setFichier] = useState(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  const [resultat, setResultat] = useState(null);
  const [vue, setVue] = useState('convertir'); // 'convertir' | 'projets'
  // Références saisies pour les profils absents de REF : { profil: référence }
  const [refsSaisies, setRefsSaisies] = useState({});


  async function lancer(refsManuelles = refsSaisies) {
    if (!fichier) return;
    setEnCours(true);
    setErreur('');
    try {
      const r = await convertir({ fichier, refsManuelles });
      setResultat(r);
      setRefsSaisies(refsManuelles);
      const ou = r.projet?.base === 'en_ligne' ? 'en ligne' : 'sur ce poste';
      if (r.projet?.erreur) toast.warning('Canevas générés', { description: r.projet.erreur });
      else
        toast.success('Canevas générés', {
          description: r.projet?.enregistre
            ? `Projet ${r.projet.cle} enregistré ${ou} · ${r.duree_ms} ms`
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
    setFichier(null);
    setResultat(null);
    setRefsSaisies({});
    setErreur('');
  }

  return (
    <div className="min-h-screen bg-background">
      <Toaster position="top-right" />
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-6">
          {/* Logo 530 × 147 : toujours une hauteur avec w-auto, jamais une largeur imposée. */}
          <img src="/logo_somachame.png" alt="SOMACHAME" className="h-8 w-auto" />
          <Separator orientation="vertical" className="hidden h-6 md:block" />
          <p className="hidden text-sm text-muted-foreground md:block">Convertisseur d'Ordre de Fabrication</p>
          <nav className="ml-auto flex items-center gap-1">
            {[
              ['convertir', 'Convertir', Workflow],
              ['projets', 'Projets', FolderOpen],
              ...(utilisateur.role === 'admin' ? [['utilisateurs', 'Utilisateurs', Users]] : []),
            ].map(([id, libelle, Icone]) => (
              <Button
                key={id}
                size="sm"
                variant={vue === id ? 'secondary' : 'ghost'}
                onClick={() => setVue(id)}
                aria-current={vue === id ? 'page' : undefined}
              >
                <Icone /> {libelle}
              </Button>
            ))}
          </nav>
          <Separator orientation="vertical" className="h-6" />
          {utilisateur.base === 'poste' && <IndicateurSynchro />}
          <button
            type="button"
            onClick={() => setVue('profil')}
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
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {vue === 'projets' ? (
          <Projets />
        ) : vue === 'utilisateurs' ? (
          <Utilisateurs moi={utilisateur} />
        ) : vue === 'profil' ? (
          <Profil utilisateur={utilisateur} onMisAJour={onMisAJour} onDeconnexion={onDeconnexion} />
        ) : (
        <>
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
            <ZoneDepot fichier={fichier} onFichier={(f) => { setFichier(f); setResultat(null); setErreur(''); setRefsSaisies({}); }} desactive={enCours} />

          </CardContent>
          <CardFooter className="justify-end gap-2">
            {(fichier || resultat) && (
              <Button variant="secondary" onClick={recommencer} disabled={enCours}>
                <RotateCcw /> Recommencer
              </Button>
            )}
            <Button onClick={() => lancer()} disabled={!fichier || enCours}>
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

        {resultat && (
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
          ]}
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
            puis régénérez : elle sera utilisée comme composant dans DEBITAGE NOMENC.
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
              <span className="text-muted-foreground">Appliquées :</span>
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

