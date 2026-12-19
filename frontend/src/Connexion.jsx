import { useState } from 'react';
import { AlertTriangle, Loader2, LogIn } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { connexion, session } from '@/lib/api';

/** Page de connexion : identifiant + mot de passe. */
export default function Connexion({ onConnecte }) {
  const [identifiant, setIdentifiant] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);

  async function envoyer(e) {
    e.preventDefault();
    setEnCours(true);
    setErreur('');
    try {
      const r = await connexion(identifiant, motDePasse);
      session.ouvrir(r.jeton);
      onConnecte(r.utilisateur, r.hors_ligne);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setEnCours(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          {/* Logo 530 × 147 : hauteur fixe, largeur automatique. */}
          <img src="/logo_somachame.png" alt="SOMACHAME" className="h-12 w-auto" />
          <p className="text-sm text-muted-foreground">Convertisseur d'Ordre de Fabrication</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Connexion</CardTitle>
            <CardDescription>Saisissez votre identifiant et votre mot de passe.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={envoyer} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="identifiant">Identifiant</Label>
                <Input
                  id="identifiant"
                  autoComplete="username"
                  autoFocus
                  value={identifiant}
                  onChange={(e) => setIdentifiant(e.target.value)}
                  disabled={enCours}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mot-de-passe">Mot de passe</Label>
                <Input
                  id="mot-de-passe"
                  type="password"
                  autoComplete="current-password"
                  value={motDePasse}
                  onChange={(e) => setMotDePasse(e.target.value)}
                  disabled={enCours}
                />
              </div>

              {erreur && (
                <Alert variant="destructive">
                  <AlertTriangle className="size-4" />
                  <AlertDescription>{erreur}</AlertDescription>
                </Alert>
              )}

              <Button type="submit" className="w-full" disabled={enCours || !identifiant.trim() || !motDePasse}>
                {enCours ? <Loader2 className="animate-spin" /> : <LogIn />}
                Se connecter
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground">
          Pas de compte ? Demandez-le à votre administrateur.
        </p>
      </div>
    </div>
  );
}
