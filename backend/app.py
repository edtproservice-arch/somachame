"""API du convertisseur OF → canevas Odoo.

    POST /api/convertir   (multipart : fichier)
         → résumé de l'OF + les deux classeurs produits, encodés en base64 ;
           le projet est enregistré (voir stockage.py)
    GET  /api/categories
    GET  /api/projets                     liste (recherche : ?q=)
    GET  /api/projets/{cle}/fichier/{of|produit|nomenclature}
    DELETE /api/projets/{cle}
    GET|PUT|POST /api/synchro             état, réglages, passage immédiat (poste)
    GET  /api/projets/versions, GET /api/projets/{cle}/exporter,
    POST /api/projets/importer            échanges de synchronisation

Accès aux projets : si SOMACHAME_CLE est défini (obligatoire en ligne), chaque
appel doit porter l'en-tête « X-Cle ». Sur le poste (SQLite), pas de clé : le
moteur n'écoute que 127.0.0.1.

⚠️ SANS ÉTAT. Sur Vercel, chaque requête peut tomber sur une instance
différente : un résultat gardé en mémoire entre « Générer » et « Télécharger »
serait perdu. Les deux fichiers voyagent donc dans la réponse même, et le
navigateur les enregistre sans rappeler le serveur.

En local, le build du frontend (../frontend/dist) est servi à la racine. Sur
Vercel, c'est le CDN qui le sert (voir vercel.json).
"""

from __future__ import annotations

import base64
import hmac
import json
import os
import time
from pathlib import Path

from fastapi import Body, Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from stockage import FICHIERS, Stockage, url_depuis_environnement
from synchro import Synchro
from traitement import CATEGORIES, ErreurOF, charger_referentiel, traiter

# Vercel refuse un corps de requête de plus de 4,5 Mo ; un OF en fait ~100 Ko.
TAILLE_MAX = 4 * 1024 * 1024

app = FastAPI(title="SOMACHAME — Convertisseur OF")
# Application de bureau : l'interface (origine tauri) appelle le moteur local.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://tauri.localhost", "tauri://localhost", "http://localhost:5180"],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
)
REFERENTIEL = charger_referentiel()  # lu une fois par instance : ~940 lignes

# Base des projets : en ligne (PostgreSQL) ou sur le poste (SQLite).
_url = url_depuis_environnement()
STOCKAGE: Stockage | None = Stockage(_url) if _url else None
SYNCHRO: Synchro | None = None
if STOCKAGE and not STOCKAGE.en_ligne:
    SYNCHRO = Synchro(STOCKAGE)
    SYNCHRO.demarrer()
CLE_ACCES = os.environ.get("SOMACHAME_CLE", "").strip()


def stockage() -> Stockage:
    if STOCKAGE is None:
        raise HTTPException(503, "Aucune base de données configurée sur ce serveur (DATABASE_URL).")
    return STOCKAGE


def acces(x_cle: str = Header("")) -> Stockage:
    """Contrôle d'accès aux projets (clé partagée SOMACHAME_CLE)."""
    s = stockage()
    if s.en_ligne and not CLE_ACCES:
        raise HTTPException(503, "Accès aux projets fermé : définissez SOMACHAME_CLE sur le serveur.")
    if CLE_ACCES and not hmac.compare_digest(x_cle.encode(), CLE_ACCES.encode()):
        raise HTTPException(401, "Clé d'accès aux projets manquante ou incorrecte.")
    return s


@app.get("/api/categories")
def categories():
    return CATEGORIES


@app.post("/api/convertir")
async def convertir(
    fichier: UploadFile = File(...),
    code_projet: str = Form(""),
    source: str = Form(""),
    categorie: str = Form(""),
    refs_manuelles: str = Form(""),  # JSON {profil: référence} saisi pour les profils absents de REF
):
    if not (fichier.filename or "").lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "Déposez un classeur Excel .xlsx (l'Ordre de Fabrication).")
    contenu = await fichier.read()
    if len(contenu) > TAILLE_MAX:
        raise HTTPException(413, "Fichier trop volumineux (4 Mo maximum).")

    try:
        manuelles = json.loads(refs_manuelles) if refs_manuelles.strip() else {}
        if not isinstance(manuelles, dict):
            raise ValueError
    except ValueError:
        raise HTTPException(400, "Références saisies illisibles.") from None

    debut = time.perf_counter()
    try:
        r = traiter(contenu, code_projet, source, categorie, refs=REFERENTIEL,
                    refs_manuelles={str(k): str(v) for k, v in manuelles.items()})
    except ErreurOF as e:
        raise HTTPException(422, str(e)) from e
    duree = time.perf_counter() - debut

    projet = {"enregistre": False, "base": STOCKAGE.type if STOCKAGE else None}
    if STOCKAGE:
        try:
            projet["cle"] = STOCKAGE.enregistrer(r, fichier.filename or "OF.xlsx", contenu, manuelles,
                                                 poste="site" if STOCKAGE.en_ligne else None)
            projet["enregistre"] = True
            if SYNCHRO:
                SYNCHRO.reveiller()
        except Exception as e:  # noqa: BLE001 — la conversion reste utilisable
            projet["erreur"] = f"Projet non enregistré : {e}"

    of = r.of
    return {
        "duree_ms": round(duree * 1000),
        "of": {
            "client": of.client, "projet": of.projet, "code_affaire": of.code_affaire,
            "num_of": of.num_of, "revision": of.revision, "designation": of.designation,
            "date": of.date, "num_plans": of.num_plans, "dessinateur": of.dessinateur,
            "nb_expedition": len(of.expedition), "nb_assemblage": len(of.assemblage),
            "nb_debitage": len(of.debitage),
        },
        "parametres": {"code_projet": r.parametres.code_projet, "source": r.parametres.source,
                       "categorie": r.parametres.categorie},
        "produit": {
            "nom": f"CANVA DE PRODUIT {r.suffixe}.xlsx",
            "compte": r.compte_produit,
            "contenu": base64.b64encode(r.produit).decode("ascii"),
        },
        "nomenclature": {
            "nom": f"CANVA NOMECLATURE {r.suffixe}.xlsx",
            "compte": r.compte_nomenclature,
            "contenu": base64.b64encode(r.nomenclature).decode("ascii"),
        },
        "alertes": r.alertes,
        "manquants": r.manquants,
        "projet": projet,
    }


# ─────────────────────────────── Projets ───────────────────────────────


@app.get("/api/projets")
def lister_projets(q: str = "", s: Stockage = Depends(acces)):
    return {
        "base": s.type,
        "synchro": SYNCHRO.resume() if SYNCHRO else None,
        "projets": s.lister(q),
    }


@app.get("/api/projets/versions")
def versions(s: Stockage = Depends(acces)):
    return s.versions()


@app.post("/api/projets/importer")
def importer(projet: dict = Body(...), s: Stockage = Depends(acces)):
    try:
        return {"applique": s.importer(projet)}
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(400, f"Projet illisible : {e}") from e


@app.get("/api/projets/{cle}/exporter")
def exporter(cle: str, s: Stockage = Depends(acces)):
    d = s.exporter(cle)
    if d is None:
        raise HTTPException(404, "Projet introuvable.")
    return d


@app.get("/api/projets/{cle}/fichier/{quoi}")
def fichier_projet(cle: str, quoi: str, s: Stockage = Depends(acces)):
    if quoi not in FICHIERS:
        raise HTTPException(404, "Fichier inconnu.")
    f = s.fichier(cle, quoi)
    if f is None:
        raise HTTPException(404, "Projet introuvable.")
    return {"nom": f[0], "contenu": base64.b64encode(f[1]).decode("ascii")}


@app.delete("/api/projets/{cle}")
def supprimer_projet(cle: str, s: Stockage = Depends(acces)):
    if not s.supprimer(cle):
        raise HTTPException(404, "Projet introuvable.")
    return {"supprime": True}


# ──────────────────────── Synchronisation (poste) ────────────────────────


def _synchro() -> Synchro:
    if SYNCHRO is None:
        raise HTTPException(404, "Pas de synchronisation : ce serveur est la base en ligne.")
    return SYNCHRO


@app.get("/api/synchro")
def etat_synchro():
    return _synchro().resume()


@app.put("/api/synchro")
def regler_synchro(reglages: dict = Body(...)):
    sy = _synchro()
    sy.configurer(str(reglages.get("serveur", "")), str(reglages.get("cle", "")))
    return sy.passage()


@app.post("/api/synchro")
def synchroniser():
    return _synchro().passage()


DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.api_route("/{chemin:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def spa(chemin: str):
        cible = DIST / chemin
        return FileResponse(cible if chemin and cible.is_file() else DIST / "index.html")
