"""API du convertisseur OF → canevas Odoo.

    POST /api/convertir   (multipart : fichier)
         → résumé de l'OF + les deux classeurs produits, encodés en base64
    GET  /api/categories

⚠️ SANS ÉTAT. Sur Vercel, chaque requête peut tomber sur une instance
différente : un résultat gardé en mémoire entre « Générer » et « Télécharger »
serait perdu. Les deux fichiers voyagent donc dans la réponse même, et le
navigateur les enregistre sans rappeler le serveur.

En local, le build du frontend (../frontend/dist) est servi à la racine. Sur
Vercel, c'est le CDN qui le sert (voir vercel.json).
"""

from __future__ import annotations

import base64
import json
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from traitement import CATEGORIES, ErreurOF, charger_referentiel, traiter

# Vercel refuse un corps de requête de plus de 4,5 Mo ; un OF en fait ~100 Ko.
TAILLE_MAX = 4 * 1024 * 1024

app = FastAPI(title="SOMACHAME — Convertisseur OF")
# Application de bureau : l'interface (origine tauri) appelle le moteur local.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://tauri.localhost", "tauri://localhost", "http://localhost:5180"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)
REFERENTIEL = charger_referentiel()  # lu une fois par instance : ~940 lignes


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
    }


DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.api_route("/{chemin:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def spa(chemin: str):
        cible = DIST / chemin
        return FileResponse(cible if chemin and cible.is_file() else DIST / "index.html")
