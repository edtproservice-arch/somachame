import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, Loader2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { creerUtilisateur, listerUtilisateurs, modifierUtilisateur } from '@/lib/api';

const ROLES = { admin: 'Administrateur', utilisateur: 'Utilisateur' };

/** Page « Utilisateurs » (administrateurs) : créer, désactiver, réinitialiser. */
export default function Utilisateurs({ moi }) {
  const [liste, setListe] = useState(null);
  const [erreur, setErreur] = useState('');

  const charger = useCallback(async () => {
    try {
      setListe(await listerUtilisateurs());
      setErreur('');
    } catch (e) {
      setErreur(e.message);
    }
  }, []);

  useEffect(() => {
    charger();
  }, [charger]);

  async function modifier(u, champs, message) {
    try {
      await modifierUtilisateur(u.identifiant, champs);
      toast.success(message);
      charger();
    } catch (e) {
      toast.error('Modification impossible', { description: e.message });
    }
  }

  function reinitialiser(u) {
    const mdp = window.prompt(`Nouveau mot de passe pour ${u.nom} (8 caractères minimum) :`);
    if (mdp) modifier(u, { mot_de_passe: mdp }, `Mot de passe de ${u.nom} réinitialisé`);
  }

  return (
    <section className="space-y-4 pt-2" aria-labelledby="titre-utilisateurs">
      <div className="space-y-1">
        <h2 id="titre-utilisateurs" className="text-lg font-semibold tracking-tight">Gestion des utilisateurs</h2>
        <p className="text-sm text-muted-foreground">
          Comptes autorisés à se connecter. Un compte désactivé perd l'accès immédiatement.
        </p>
      </div>

      {erreur && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Utilisateurs indisponibles</AlertTitle>
          <AlertDescription>{erreur}</AlertDescription>
        </Alert>
      )}

      <NouvelUtilisateur onCree={charger} />

      <Card>
        <CardContent className="px-0 py-2">
          {!liste && !erreur ? (
            <div className="flex items-center gap-2 px-6 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Chargement…
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Identifiant</TableHead>
                  <TableHead>Nom</TableHead>
                  <TableHead>Rôle</TableHead>
                  <TableHead>État</TableHead>
                  <TableHead className="pr-6 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(liste ?? []).map((u) => {
                  const soiMeme = u.identifiant === moi.identifiant;
                  return (
                    <TableRow key={u.identifiant}>
                      <TableCell className="pl-6 font-medium">{u.identifiant}</TableCell>
                      <TableCell>{u.nom}</TableCell>
                      <TableCell>
                        <Select
                          value={u.role}
                          onValueChange={(role) => modifier(u, { role }, `${u.nom} : ${ROLES[role]}`)}
                          disabled={soiMeme}
                        >
                          <SelectTrigger className="h-8 w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(ROLES).map(([v, l]) => (
                              <SelectItem key={v} value={v}>{l}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        {u.actif ? (
                          <Badge variant="secondary" className="font-normal">Actif</Badge>
                        ) : (
                          <Badge variant="outline" className="font-normal text-muted-foreground">Désactivé</Badge>
                        )}
                      </TableCell>
                      <TableCell className="pr-6">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => reinitialiser(u)}>
                            <KeyRound /> Mot de passe
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={soiMeme}
                            onClick={() =>
                              modifier(u, { actif: !u.actif }, `${u.nom} ${u.actif ? 'désactivé' : 'réactivé'}`)
                            }
                          >
                            {u.actif ? 'Désactiver' : 'Réactiver'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function NouvelUtilisateur({ onCree }) {
  const vide = { identifiant: '', nom: '', mot_de_passe: '', role: 'utilisateur' };
  const [u, setU] = useState(vide);
  const [enCours, setEnCours] = useState(false);
  const champ = (k) => (e) => setU((v) => ({ ...v, [k]: e.target.value }));

  async function creer(e) {
    e.preventDefault();
    setEnCours(true);
    try {
      const cree = await creerUtilisateur(u);
      toast.success(`Compte « ${cree.identifiant} » créé`);
      setU(vide);
      onCree();
    } catch (err) {
      toast.error('Création impossible', { description: err.message });
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Nouvel utilisateur</CardTitle>
        <CardDescription>Communiquez-lui son identifiant et son mot de passe.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={creer} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_10rem_auto] lg:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="n-ident">Identifiant</Label>
            <Input id="n-ident" value={u.identifiant} onChange={champ('identifiant')} placeholder="ex. a.benali" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="n-nom">Nom</Label>
            <Input id="n-nom" value={u.nom} onChange={champ('nom')} placeholder="Prénom Nom" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="n-mdp">Mot de passe</Label>
            <Input id="n-mdp" type="password" value={u.mot_de_passe} onChange={champ('mot_de_passe')}
              placeholder="8 caractères minimum" autoComplete="new-password" />
          </div>
          <div className="space-y-1.5">
            <Label>Rôle</Label>
            <Select value={u.role} onValueChange={(role) => setU((v) => ({ ...v, role }))}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ROLES).map(([v, l]) => (
                  <SelectItem key={v} value={v}>{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={enCours || !u.identifiant.trim() || u.mot_de_passe.length < 8}>
            {enCours ? <Loader2 className="animate-spin" /> : <UserPlus />} Créer
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
