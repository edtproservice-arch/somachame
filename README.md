# SOMACHAME — Convertisseur OF → Canevas Odoo

Transforme un **Ordre de Fabrication** (`Ordre de fabrication OF;xxxx-Rev xx.xlsx`) en deux fichiers :

| Sortie | Feuilles |
|---|---|
| `CANVA DE PRODUIT OF<n°>-<projet>.xlsx` | debitage IN PUT, expd IN PUT, débitage IMPORT (D/), Assem (A/), Soude (S/), Finition (F/), Peint (P/) IMPORT, Feuil1 |
| `CANVA NOMECLATURE OF<n°>-<projet>.xlsx` | REF, LITE DEBITAGE, LITE ASSEMBLAGE, LISTE DES REPERE SOUDAGE, DEBITAGE / ASSEMBLAGE NOMENC, NOMENC SOUDAGE / FINITION / PEINTURE |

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

## Projets enregistrés (base de données)

Chaque conversion est enregistrée comme projet (clé « code affaire-N° OF-révision »)
avec l'OF déposé, les deux canevas et les références saisies. Page **Projets** :
liste par affaire, recherche, re-téléchargement, suppression.

- **En ligne (Vercel)** : base PostgreSQL partagée. Variables d'environnement du
  projet Vercel : `DATABASE_URL` (créée par Storage → Neon) et `SOMACHAME_CLE`
  (clé d'accès aux projets, à choisir). Sans clé, la page Projets reste fermée.
- **Sur le poste** : base SQLite dans `%LOCALAPPDATA%\SOMACHAME\projets.db`,
  utilisable sans internet. Page Projets → **Réglages** : adresse du site et clé
  d'accès. Le poste envoie alors ses projets au site et récupère ceux des autres
  postes, toutes les minutes et après chaque conversion ; hors ligne, ils restent
  « en attente ». Les suppressions sont reportées dans les deux sens.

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
