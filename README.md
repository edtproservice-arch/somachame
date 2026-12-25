# SOMACHAME — Convertisseur OF → Canevas Odoo

Transforme un **Ordre de Fabrication** (`Ordre de fabrication OF;xxxx-Rev xx.xlsx`) en deux fichiers :

| Sortie | Feuilles |
|---|---|
| `CANVA DE PRODUIT OF<n°>-<projet>.xlsx` | débitage IMPORT (D/), Assem (A/), Soude (S/), Finition (F/), Peint (P/) IMPORT. Sans Liste Assemblage : débitage et Peint IMPORT |
| `CANVA NOMECLATURE OF<n°>-<projet>.xlsx` | DEBITAGE / ASSEMBLAGE NOMENC, NOMENC SOUDAGE / FINITION / PEINTURE. Sans Liste Assemblage : DEBITAGE NOMENC et NOMENC PEINTURE |

- **backend/** — Python (FastAPI + openpyxl). Toute la logique est dans `traitement.py`.
  Les modèles `backend/modeles/CANVA DE PRODUIT.xlsx` et `CANVA NOMECLATURE.xlsx` (dont la feuille REF)
  servent de base aux sorties : remplacez-les pour mettre à jour la présentation ou le référentiel.
- **frontend/** — React 19 + shadcn/ui (new-york, JSX), charte eDTpro avec le **vert** à la place du bleu
  (`src/styles/globals.css`, `--primary: 142 72% 29%`).

## Installation (une fois)

```powershell
cd backend; python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt; cd ..
cd frontend; npm install; npm run build; cd ..
```

## Lancer

```powershell
.\demarrer.ps1
```
puis ouvrir http://localhost:8000 (FastAPI sert l'interface construite).

Développement de l'interface : lancer le backend, puis `cd frontend; npm run dev` → http://localhost:5180.

## Comptes et projets enregistrés

**Connexion obligatoire** : identifiant + mot de passe. Les comptes sont gérés
par les administrateurs dans la page **Utilisateurs** (créer, changer le rôle,
réinitialiser le mot de passe, désactiver ; un compte désactivé perd l'accès
immédiatement).

Chaque conversion est enregistrée comme projet (clé « code affaire-N° OF-révision »)
avec l'OF déposé, les deux canevas, les références saisies et qui l'a converti.
Page **Projets** : liste par affaire, recherche, re-téléchargement, suppression.

- **En ligne (https://somachame.vercel.app)** : base PostgreSQL partagée, qui
  fait autorité sur les comptes. Variables d'environnement du projet Vercel :
  - `DATABASE_URL` : créée par Storage → Create Database → Neon ;
  - `SOMACHAME_ADMIN_MDP` : mot de passe du premier compte `admin`, créé au
    premier démarrage si aucun compte n'existe (8 caractères minimum).
  - `SOMACHAME_SECRET` (facultatif) : clé de signature des sessions ; sinon
    tirée au hasard et gardée en base.
- **Sur le poste** (application de bureau) : base SQLite dans
  `%LOCALAPPDATA%\SOMACHAME\projets.db`. La connexion est vérifiée par le site,
  puis mémorisée : sans internet, un compte déjà utilisé sur ce poste peut se
  reconnecter. Le poste envoie ses projets au site et récupère ceux des autres
  postes, toutes les minutes et après chaque conversion, avec la session de la
  dernière personne connectée ; hors ligne, ils restent « en attente » (icône
  nuage dans l'en-tête). Les suppressions sont reportées dans les deux sens.
  Adresse du site : `SOMACHAME_SERVEUR` (par défaut https://somachame.vercel.app).

## Application de bureau (Tauri)

L'application Windows embarque le moteur Python : rien à installer sur le poste
de l'utilisateur (ni Python, ni Node). Elle lance le moteur en arrière-plan sur
un port local et l'arrête quand on la ferme. « Télécharger » ouvre la fenêtre
« Enregistrer sous » de Windows.

Construire l'installeur (Rust et la cible `x86_64-pc-windows-msvc` requis) :

```powershell
.\construire-bureau.ps1
```

L'installeur est créé dans `frontend\src-tauri\target\release\bundle\nsis\`.
Pour développer : `cd frontend; npm run desktop:dev` (le moteur doit avoir été
construit une fois par le script ci-dessus).

## En ligne de commande (sans interface)

```powershell
backend\.venv\Scripts\python backend\traitement.py "Ordre de fabrication OF;0198-Rev 00.xlsx" .
```

## Tests

```powershell
backend\.venv\Scripts\python -m pytest backend
```

## Règles appliquées (reprises des formules des canevas)

- Les sorties sont produites **à partir des canevas originaux** (`backend/modeles/`) : même style de tableau, polices, couleurs, formats de nombres, largeurs et mises en forme conditionnelles. Pour changer la présentation, modifiez ces deux fichiers modèles.
- Les valeurs sont écrites **calculées**, pas en formules : un fichier généré n'a pas de valeur en cache et l'import lirait des cellules vides.
- Code projet = CODE AFFAIRE, Source = N° OF (feuille DONNEES), modifiables dans l'interface.
- Composant d'un débit : tôle `PLe*l` → `TN-ee` (épaisseur sur 2 chiffres : `TN-08`, `TN-10`) ;
  profilé → référence REF dont la désignation est le profil, de même nuance si elle existe, sinon la première.
  `L60*6` est rapproché de `L60x60x6`.
- Liste d'assemblage : une ligne sans désignation est l'entête d'un assemblage ; le produit `A/…` et sa quantité sont portés par la 1re pièce.
