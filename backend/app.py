"""API du convertisseur OF → canevas Odoo.

    POST /api/convertir           (multipart : fichier, code_projet?, source?, categorie?)
         → résumé + aperçu + jeton de téléchargement
    GET  /api/telecharger/{jeton}/{produit|nomenclature}
    GET  /api/categories

En production, le build du frontend (../frontend/dist) est servi à la racine.
"""

from __future__ import annotations

import time
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from traitement import CATEGORIES, ErreurOF, charger_referentiel, traiter

TAILLE_MAX = 20 * 1024 * 1024
DUREE_VIE = 60 * 60  # un résultat reste téléchargeable une heure
MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

app = FastAPI(title="SOMACHAME — Convertisseur OF")
REFERENTIEL = charger_referentiel()  # lu une fois : ~940 lignes
_resultats: dict[str, tuple[float, object]] = {}


def _purger():
    limite = time.time() - DUREE_VIE
    for k in [k for k, (t, _) in _resultats.items() if t < limite]:
        del _resultats[k]


@app.get("/api/categories")
def categories():
    return CATEGORIES


@app.post("/api/convertir")
async def convertir(
    fichier: UploadFile = File(...),
    code_projet: str = Form(""),
    source: str = Form(""),
    categorie: str = Form(""),
):
    if not (fichier.filename or "").lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "Déposez un classeur Excel .xlsx (l'Ordre de Fabrication).")
    contenu = await fichier.read()
    if len(contenu) > TAILLE_MAX:
        raise HTTPException(413, "Fichier trop volumineux (20 Mo maximum).")

    debut = time.perf_counter()
    try:
        r = traiter(contenu, code_projet, source, categorie, refs=REFERENTIEL)
    except ErreurOF as e:
        raise HTTPException(422, str(e)) from e
    duree = time.perf_counter() - debut

    _purger()
    jeton = uuid.uuid4().hex
    _resultats[jeton] = (time.time(), r)
    of = r.of
    return {
        "jeton": jeton,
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
        },
        "nomenclature": {
            "nom": f"CANVA NOMECLATURE {r.suffixe}.xlsx",
            "compte": r.compte_nomenclature,
        },
        "alertes": r.alertes,
    }


@app.get("/api/telecharger/{jeton}/{quoi}")
def telecharger(jeton: str, quoi: str):
    entree = _resultats.get(jeton)
    if entree is None:
        raise HTTPException(404, "Résultat expiré : relancez la conversion.")
    r = entree[1]
    if quoi == "produit":
        contenu, nom = r.produit, f"CANVA DE PRODUIT {r.suffixe}.xlsx"
    elif quoi == "nomenclature":
        contenu, nom = r.nomenclature, f"CANVA NOMECLATURE {r.suffixe}.xlsx"
    else:
        raise HTTPException(404, "Fichier inconnu.")
    return Response(
        contenu,
        media_type=MIME_XLSX,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(nom)}"},
    )


DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.api_route("/{chemin:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def spa(chemin: str):
        cible = DIST / chemin
        return FileResponse(cible if chemin and cible.is_file() else DIST / "index.html")
