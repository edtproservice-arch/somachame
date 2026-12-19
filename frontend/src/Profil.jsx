import { useState } from 'react';
import { Cloud, HardDrive, KeyRound, Loader2, LogOut, Save } from 'lucide-react';
import { toast } from 'sonner';

import { Avatar } from '@/components/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { modifierProfil } from '@/lib/api';
import Utilisateurs from '@/Utilisateurs';

const ROLES = { admin: 'Administrateur', utilisateur: 'Utilisateur' };

/** Page « Profil » : identité, nom affiché, mot de passe, déconnexion. */
export default function Profil({ utilisateur, onMisAJour, onDeconnexion }) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-5 pt-6">
          <Avatar nom={utilisateur.nom} className="size-16 text-xl" />
          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="truncate text-xl font-semibold tracking-tight">{utilisateur.nom}</h1>
            <p className="text-sm text-muted-foreground">@{utilisateur.identifiant}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge variant={utilisateur.role === 'admin' ? 'default' : 'secondary'} className="font-normal">
                {ROLES[utilisateur.role] ?? utilisateur.role}
              </Badge>
              <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                {utilisateur.base === 'poste' ? (
                  <>
                    <HardDrive className="size-3" /> Application de bureau
                  </>
                ) : (
                  <>
                    <Cloud className="size-3" /> Site en ligne
                  </>
                )}
              </Badge>
            </div>
          </div>
          <Button variant="outline" onClick={onDeconnexion}>
            <LogOut /> Se déconnecter
          </Button>
        </CardContent>
      </Card>

      <NomAffiche utilisateur={utilisateur} onMisAJour={onMisAJour} />
      <MotDePasse />
      {utilisateur.role === 'admin' && <Utilisateurs moi={utilisateur} />}
    </div>
  );
}

function NomAffiche({ utilisateur, onMisAJour }) {
  const [nom, setNom] = useState(utilisateur.nom);
  const [enCours, setEnCours] = useState(false);

  async function enregistrer(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      onMisAJour(await modifierProfil({ nom }));
      toast.success('Nom mis à jour');
    } catch (err) {
      toast.error('Modification impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Card>
      <form onSubmit={enregistrer}>
        <CardHeader>
          <CardTitle className="text-base">Nom affiché</CardTitle>
          <CardDescription>Apparaît dans la barre de navigation et sur les projets que vous convertissez.</CardDescription>
        </CardHeader>
        <CardContent>
          <Label htmlFor="p-nom" className="sr-only">Nom affiché</Label>
          <Input id="p-nom" value={nom} onChange={(e) => setNom(e.target.value)} className="max-w-sm" />
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" disabled={enCours || !nom.trim() || nom.trim() === utilisateur.nom}>
            {enCours ? <Loader2 className="animate-spin" /> : <Save />} Enregistrer
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function MotDePasse() {
  const vide = { ancien: '', nouveau: '', confirmation: '' };
  const [m, setM] = useState(vide);
  const [enCours, setEnCours] = useState(false);
  const champ = (k) => (e) => setM((v) => ({ ...v, [k]: e.target.value }));
  const differents = m.confirmation && m.nouveau !== m.confirmation;

  async function changer(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      await modifierProfil({ ancien_mot_de_passe: m.ancien, nouveau_mot_de_passe: m.nouveau });
      toast.success('Mot de passe changé');
      setM(vide);
    } catch (err) {
      toast.error('Changement impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Card>
      <form onSubmit={changer}>
        <CardHeader>
          <div className="flex items-center gap-2">
            <KeyRound className="size-4 text-primary" />
            <CardTitle className="text-base">Mot de passe</CardTitle>
          </div>
          <CardDescription>8 caractères minimum. Une connexion internet est nécessaire.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="p-ancien">Mot de passe actuel</Label>
            <Input id="p-ancien" type="password" autoComplete="current-password" value={m.ancien} onChange={champ('ancien')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-nouveau">Nouveau mot de passe</Label>
            <Input id="p-nouveau" type="password" autoComplete="new-password" value={m.nouveau} onChange={champ('nouveau')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-confirmation">Confirmation</Label>
            <Input
              id="p-confirmation"
              type="password"
              autoComplete="new-password"
              value={m.confirmation}
              onChange={champ('confirmation')}
              aria-invalid={differents || undefined}
            />
            {differents && <p className="text-xs text-destructive">Les deux saisies diffèrent.</p>}
          </div>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" disabled={enCours || !m.ancien || m.nouveau.length < 8 || m.nouveau !== m.confirmation}>
            {enCours ? <Loader2 className="animate-spin" /> : <KeyRound />} Changer le mot de passe
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
