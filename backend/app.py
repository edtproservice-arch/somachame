"""API du convertisseur OF → canevas Odoo.

    POST /api/connexion                   {identifiant, mot_de_passe} → jeton
    GET  /api/moi                         compte connecté
    POST /api/convertir   (multipart : fichier)
         → résumé de l'OF + les deux classeurs produits, encodés en base64 ;
           le projet est enregistré (voir stockage.py)
    GET  /api/categories
    GET  /api/projets                     liste (recherche : ?q=)
    GET  /api/projets/{cle}/fichier/{of|produit|nomenclature}
    DELETE /api/projets/{cle}
    GET|POST|PUT /api/utilisateurs        comptes (administrateurs)
    GET|POST /api/synchro                 état, passage immédiat (poste)
    GET  /api/projets/versions, GET /api/projets/{cle}/exporter,
    POST /api/projets/importer            échanges de synchronisation

Deux rôles pour le même code :

* SERVEUR (site en ligne, PostgreSQL) : fait autorité sur les comptes. Le
  premier administrateur « admin » est créé avec SOMACHAME_ADMIN_MDP.
* POSTE (application de bureau, SQLite) : la connexion est vérifiée par le
  site, puis mémorisée pour se reconnecter hors ligne ; la session en ligne
  sert à synchroniser. Les comptes se gèrent via le site.

Toutes les routes, sauf /api/connexion et /api/categories, exigent l'en-tête
« Authorization: Bearer <jeton> ».

En local, le build du frontend (../frontend/dist) est servi à la racine. Sur
Vercel, c'est le CDN qui le sert (voir vercel.json).
"""

from __future__ import annotations

import base64
import json
import os
import mimetypes
import threading
import time
import uuid
import urllib.error
import urllib.request
from pathlib import Path

from fastapi import Body, Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from comptes import Comptes, creer_jeton, lire_jeton
from stockage import FICHIERS, Stockage, url_depuis_environnement
from synchro import Synchro
from traitement import (CATEGORIES, FEUILLES_A_SCINDER, ErreurOF, RefArticle, _formes_profil, _norm,
                        charger_referentiel, noms_parties, scinder, traiter)

# Vercel refuse un corps de requête de plus de 4,5 Mo ; un OF en fait ~100 Ko.
TAILLE_MAX = 4 * 1024 * 1024

# Le worker de pdf.js est un module .mjs : il doit être servi en JavaScript.
mimetypes.add_type("text/javascript", ".mjs")

app = FastAPI(title="SOMACHAME — Convertisseur OF")
# Application de bureau : l'interface (origine tauri) appelle le moteur local.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://tauri.localhost", "tauri://localhost", "http://localhost:5180"],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
)
REFERENTIEL = charger_referentiel()  # lu une fois par instance : ~940 lignes


# Lignes du canevas modifiées depuis l'application : en base, clé « @ » + référence d'origine.
CANEVAS = "@"


def _references_base() -> list[dict]:
    if STOCKAGE is None:
        return []
    try:
        return STOCKAGE.references()
    except Exception:  # noqa: BLE001 — la conversion se fait quand même avec REF seule
        return []


def references_ajoutees() -> list[RefArticle]:
    """Références enregistrées depuis l'application (base), en complément de REF."""
    return [RefArticle(r["ref"], r["designation"] or "", r["nuance"] or "")
            for r in _references_base() if not r["cle"].startswith(CANEVAS)]


def modifications_canevas() -> dict[str, RefArticle]:
    """{référence d'origine: article modifié} pour les lignes du canevas modifiées."""
    return {r["cle"][len(CANEVAS):]: RefArticle(r["ref"], r["designation"] or "", r["nuance"] or "")
            for r in _references_base() if r["cle"].startswith(CANEVAS)}


def referentiel() -> list[RefArticle]:
    """Feuille REF du canevas, modifications faites dans l'application appliquées."""
    m = modifications_canevas()
    return [m.get(r.ref, r) for r in REFERENTIEL]


def _traiter(contenu: bytes, code_projet: str, source: str, categorie: str = "", refs_manuelles=None):
    return traiter(contenu, code_projet, source, categorie, refs=referentiel(), refs_manuelles=refs_manuelles,
                   ajoutees=references_ajoutees(), modifiees=modifications_canevas())

# Base des projets et des comptes : en ligne (PostgreSQL) ou sur le poste (SQLite).
_url = url_depuis_environnement()
STOCKAGE: Stockage | None = Stockage(_url) if _url else None
COMPTES: Comptes | None = Comptes(STOCKAGE) if STOCKAGE else None
SERVEUR = bool(STOCKAGE and STOCKAGE.en_ligne)
SECRET = COMPTES.secret(os.environ.get("SOMACHAME_SECRET", "")) if COMPTES else ""
SYNCHRO: Synchro | None = None
if STOCKAGE and not SERVEUR:
    SYNCHRO = Synchro(STOCKAGE)
    SYNCHRO.demarrer()

# Premier administrateur du site.
if SERVEUR and COMPTES.nombre() == 0 and os.environ.get("SOMACHAME_ADMIN_MDP"):
    try:
        COMPTES.creer("admin", "Administrateur", os.environ["SOMACHAME_ADMIN_MDP"], "admin")
    except Exception:  # noqa: BLE001 — déjà créé par une instance voisine
        pass


# ───────────────────────────── Accès ─────────────────────────────


def stockage() -> Stockage:
    if STOCKAGE is None:
        raise HTTPException(503, "Aucune base de données configurée sur ce serveur (DATABASE_URL).")
    return STOCKAGE


def utilisateur(authorization: str = Header("")) -> dict:
    """Compte connecté (jeton valide, compte toujours actif)."""
    stockage()
    ident = lire_jeton(SECRET, authorization.removeprefix("Bearer ").strip())
    u = COMPTES.trouver(ident) if ident else None
    if not u or not u["actif"]:
        raise HTTPException(401, "Session expirée : reconnectez-vous.")
    return Comptes.public(u)


def administrateur(u: dict = Depends(utilisateur)) -> dict:
    if u["role"] != "admin":
        raise HTTPException(403, "Réservé aux administrateurs.")
    return u


def _vers_site(methode: str, chemin: str, corps=None, jeton: str = ""):
    """Poste : appel au site en ligne. Lève HTTPError / URLError."""
    req = urllib.request.Request(
        SYNCHRO.serveur + chemin, method=methode,
        data=json.dumps(corps).encode() if corps is not None else None,
        headers={"Content-Type": "application/json", "User-Agent": "somachame-poste",
                 **({"Authorization": f"Bearer {jeton}"} if jeton else {})},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read() or b"null")


def _erreur_site(e: urllib.error.HTTPError) -> HTTPException:
    try:
        detail = json.loads(e.read()).get("detail", "")
    except Exception:  # noqa: BLE001
        detail = ""
    return HTTPException(e.code, detail or f"Le site a répondu {e.code}.")


# ─────────────────────────── Connexion ───────────────────────────


@app.post("/api/connexion")
def connexion(donnees: dict = Body(...)):
    ident = str(donnees.get("identifiant", "")).strip().lower()
    mdp = str(donnees.get("mot_de_passe", ""))
    if not ident or not mdp:
        raise HTTPException(400, "Saisissez votre identifiant et votre mot de passe.")
    stockage()
    hors_ligne = False

    if SERVEUR:
        u = COMPTES.authentifier(ident, mdp)
        if not u:
            raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
    else:
        # Poste : le site vérifie ; sans internet, le compte mémorisé.
        try:
            r = _vers_site("POST", "/api/connexion", {"identifiant": ident, "mot_de_passe": mdp})
            COMPTES.memoriser(r["utilisateur"], mdp)
            SYNCHRO.definir_jeton(r["jeton"])
            STOCKAGE.regler(f"jeton_en_ligne:{ident}", r["jeton"])  # pour relayer en son nom
            u = COMPTES.trouver(ident)
        except urllib.error.HTTPError as e:
            if e.code == 401:
                COMPTES.oublier(ident)
                raise HTTPException(401, "Identifiant ou mot de passe incorrect.") from None
            raise _erreur_site(e) from None
        except (urllib.error.URLError, TimeoutError, OSError):
            u = COMPTES.authentifier(ident, mdp)
            if not u:
                raise HTTPException(
                    401, "Pas de connexion au site : seul un compte déjà utilisé sur ce poste peut "
                         "se connecter hors ligne.") from None
            hors_ligne = True

    return {"jeton": creer_jeton(SECRET, u["identifiant"]), "utilisateur": Comptes.public(u),
            "hors_ligne": hors_ligne}


@app.get("/api/moi")
def moi(u: dict = Depends(utilisateur)):
    return {**u, "base": STOCKAGE.type}


@app.put("/api/moi")
def modifier_profil(d: dict = Body(...), u: dict = Depends(utilisateur)):
    """Son propre nom et son mot de passe (l'actuel est exigé pour le changer)."""
    nom = d.get("nom")
    ancien, nouveau = str(d.get("ancien_mot_de_passe") or ""), str(d.get("nouveau_mot_de_passe") or "")
    if not SERVEUR:
        r = _relayer("PUT", "/api/moi", d, u["identifiant"])
        if nouveau:
            COMPTES.memoriser(r, nouveau)  # reconnexion hors ligne avec le nouveau
        elif nom is not None:
            COMPTES.modifier(u["identifiant"], nom=r["nom"])
        return {**Comptes.public(COMPTES.trouver(u["identifiant"])), "base": STOCKAGE.type}
    if nouveau and not COMPTES.authentifier(u["identifiant"], ancien):
        raise HTTPException(400, "Mot de passe actuel incorrect.")
    try:
        r = COMPTES.modifier(u["identifiant"], nom=nom, mot_de_passe=nouveau or None)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return {**r, "base": STOCKAGE.type}


@app.get("/api/categories")
def categories():
    return CATEGORIES


# ─────────────────────────── Conversion ───────────────────────────


@app.post("/api/convertir")
async def convertir(
    fichier: UploadFile = File(...),
    code_projet: str = Form(""),
    source: str = Form(""),
    categorie: str = Form(""),
    refs_manuelles: str = Form(""),  # JSON {profil: référence} saisi pour les profils absents de REF
    ecraser: str = Form(""),  # projet déjà enregistré : « oui » le remplace, « non » le garde ; vide = demander
    u: dict = Depends(utilisateur),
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
        r = _traiter(contenu, code_projet, source, categorie,
                     refs_manuelles={str(k): str(v) for k, v in manuelles.items()})
    except ErreurOF as e:
        raise HTTPException(422, str(e)) from e
    duree = time.perf_counter() - debut

    # Projet déjà enregistré (même affaire, OF et révision) : on demande avant de l'écraser.
    cle = STOCKAGE.cle_de(r.parametres.code_projet, r.parametres.source, r.of.revision)
    existant = STOCKAGE.projet(cle) if ecraser not in ("oui", "non") else None
    if existant:
        e = _avec_noms([existant])[0]
        raise HTTPException(409, {
            "message": f"Le projet {cle} (OF {e['num_of']}) existe déjà.",
            "existant": {k: e.get(k) for k in ("cle", "code_affaire", "num_of", "revision", "designation",
                                                "client", "modifie_le", "auteur", "auteur_nom")},
        })

    # Références saisies : enregistrées en base pour toutes les conversions suivantes.
    refs_enregistrees = []
    for a in r.refs_saisies:
        try:
            STOCKAGE.enregistrer_reference(_norm(a.designation), a.ref, a.designation, a.nuance, u["identifiant"])
            refs_enregistrees.append({"profil": a.designation, "ref": a.ref, "nuance": a.nuance})
        except Exception:  # noqa: BLE001
            pass

    projet = {"enregistre": False, "base": STOCKAGE.type, "cle": cle}
    if ecraser == "non" and STOCKAGE.projet(cle):
        projet["conserve"] = True  # le projet existant est gardé tel quel
    else:
        try:
            projet["cle"] = STOCKAGE.enregistrer(r, fichier.filename or "OF.xlsx", contenu, manuelles,
                                                 poste="site" if SERVEUR else None, auteur=u["identifiant"])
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
            "sans_assemblage": of.sans_assemblage,
            "nb_debitage": len(of.debitage),
        },
        "refs_enregistrees": refs_enregistrees,
        "parametres": {"code_projet": r.parametres.code_projet, "source": r.parametres.source,
                       "categorie": r.parametres.categorie},
        "produit": {"compte": r.compte_produit,
                    **_sortie(f"CANVA DE PRODUIT {r.suffixe}.xlsx", r.produit, "produit")},
        "nomenclature": {"compte": r.compte_nomenclature,
                         **_sortie(f"CANVA NOMECLATURE {r.suffixe}.xlsx", r.nomenclature, "nomenclature")},
        "alertes": r.alertes,
        "manquants": r.manquants,
        "projet": projet,
    }


# ─────────────────────────────── Projets ───────────────────────────────


@app.get("/api/projets")
def lister_projets(q: str = "", _: dict = Depends(utilisateur)):
    return {
        "base": STOCKAGE.type,
        "synchro": SYNCHRO.resume() if SYNCHRO else None,
        "projets": _etat_refs(_avec_noms(STOCKAGE.lister(q))),
    }


def _etat_refs(liste: list[dict]) -> list[dict]:
    """État des références REF de chaque OF.

    complet      : aucun profil absent de REF à la conversion ;
    a_regenerer  : des profils manquaient, ils ont tous une référence depuis
                   (page Références ou canevas) : régénérer l'OF ;
    incomplet    : il reste des profils sans référence.
    """
    try:
        dispo = {_norm(a.designation): a.ref for a in references_ajoutees()}
    except Exception:  # noqa: BLE001
        dispo = {}
    for p in liste:
        for m in p["refs_manquantes"]:
            ref = dispo.get(_norm(m["profil"]))
            if not ref:
                du_canevas = _profil_du_canevas(m["profil"])
                ref = du_canevas.ref if du_canevas else None
            m["ref"] = ref
        manque = [m for m in p["refs_manquantes"] if not m["ref"]]
        p["etat_refs"] = "complet" if not p["refs_manquantes"] else "incomplet" if manque else "a_regenerer"
    return liste


@app.post("/api/projets/{cle}/regenerer")
def regenerer(cle: str, _: dict = Depends(utilisateur)):
    """Refait la conversion d'un OF enregistré avec les références disponibles maintenant."""
    projet = next((p for p in STOCKAGE.lister() if p["cle"] == cle), None)
    of = STOCKAGE.fichier(cle, "of")
    if not projet or not of:
        raise HTTPException(404, "Projet introuvable.")
    try:
        r = _traiter(of[1], projet["code_affaire"], projet["num_of"], refs_manuelles=projet["refs_manuelles"])
    except ErreurOF as e:
        raise HTTPException(422, str(e)) from e
    STOCKAGE.enregistrer(r, of[0], of[1], projet["refs_manuelles"], poste=projet["poste"], auteur=projet["auteur"])
    if SYNCHRO:
        SYNCHRO.reveiller()
    return {"cle": cle, "refs_manquantes": [m["profil"] for m in r.manquants]}


def _avec_noms(liste: list[dict]) -> list[dict]:
    """Ajoute le nom affiché de l'auteur (l'identifiant s'il est inconnu ici)."""
    noms: dict[str, str] = {}
    for p in liste:
        ident = p.get("auteur")
        if ident and ident not in noms:
            u = COMPTES.trouver(ident)
            noms[ident] = (u or {}).get("nom") or ident
        p["auteur_nom"] = noms.get(ident) if ident else None
    return liste


@app.get("/api/projets/liste-excel")
def exporter_liste(q: str = "", _: dict = Depends(utilisateur)):
    """La liste des projets (recherche q) en classeur Excel."""
    return _classeur_projets(_avec_noms(STOCKAGE.lister(q)))


@app.post("/api/projets/liste-excel")
def exporter_selection(d: dict = Body(...), _: dict = Depends(utilisateur)):
    """Les projets donnés par leur clé, dans cet ordre (filtres et tri de la page)."""
    cles = [str(c) for c in d.get("cles") or []]
    par_cle = {p["cle"]: p for p in _avec_noms(STOCKAGE.lister(""))}
    return _classeur_projets([par_cle[c] for c in cles if c in par_cle])


def _classeur_projets(liste: list[dict]) -> dict:
    import io
    from datetime import datetime

    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.table import Table, TableStyleInfo

    wb = Workbook()
    ws = wb.active
    ws.title = "Projets"
    entetes = ["Affaire", "Client", "Projet", "N° OF", "Révision", "Désignation",
               "Date OF", "Enregistré le", "Importé par", "Poste"]
    ws.append(entetes)

    def date(iso):
        try:
            return datetime.fromisoformat(iso).replace(tzinfo=None) if iso else None
        except ValueError:
            return iso

    for p in liste:
        ws.append([p.get("code_affaire"), p.get("client"), p.get("projet"), p.get("num_of"),
                   p.get("revision"), p.get("designation"), p.get("date_of"),
                   date(p.get("modifie_le")), p.get("auteur_nom") or p.get("auteur"), p.get("poste")])

    fin = get_column_letter(len(entetes))
    if liste:
        t = Table(displayName="Projets", ref=f"A1:{fin}{len(liste) + 1}")
        t.tableStyleInfo = TableStyleInfo(name="TableStyleMedium7", showRowStripes=True)
        ws.add_table(t)
    vert = PatternFill("solid", fgColor="157F3C")
    fin_bord = Side(style="thin", color="D4D4D4")
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = vert
        c.alignment = Alignment(vertical="center")
        c.border = Border(bottom=fin_bord)
    for ligne in ws.iter_rows(min_row=2):
        ligne[7].number_format = "dd/mm/yyyy hh:mm"
    for i, largeur in enumerate([10, 22, 26, 9, 9, 44, 12, 17, 20, 12], start=1):
        ws.column_dimensions[get_column_letter(i)].width = largeur
    ws.freeze_panes = "A2"
    ws.row_dimensions[1].height = 22

    tampon = io.BytesIO()
    wb.save(tampon)
    return {
        "nom": f"Projets SOMACHAME {datetime.now():%Y-%m-%d}.xlsx",
        "contenu": base64.b64encode(tampon.getvalue()).decode(),
        "nombre": len(liste),
    }


@app.get("/api/projets/versions")
def versions(_: dict = Depends(utilisateur)):
    return STOCKAGE.versions()


@app.post("/api/projets/importer")
def importer(projet: dict = Body(...), _: dict = Depends(utilisateur)):
    try:
        return {"applique": STOCKAGE.importer(projet)}
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(400, f"Projet illisible : {e}") from e


@app.get("/api/projets/{cle}/exporter")
def exporter(cle: str, _: dict = Depends(utilisateur)):
    d = STOCKAGE.exporter(cle)
    if d is None:
        raise HTTPException(404, "Projet introuvable.")
    return d


def _sortie(nom: str, contenu: bytes, quoi: str) -> dict:
    """Fichier à télécharger. Canevas dont une feuille d'import dépasse 100 lignes :
    « parties » (fichiers de 100 lignes au plus) ; « contenu » reste le fichier entier."""
    d = {"nom": nom, "contenu": base64.b64encode(contenu).decode("ascii")}
    if quoi in FEUILLES_A_SCINDER:
        parties = scinder(contenu, quoi)
        if len(parties) > 1:
            d["parties"] = [{"nom": n, "contenu": base64.b64encode(p).decode("ascii")}
                            for n, p in zip(noms_parties(nom, len(parties)), parties)]
    return d


@app.get("/api/projets/{cle}/fichier/{quoi}")
def fichier_projet(cle: str, quoi: str, _: dict = Depends(utilisateur)):
    if quoi not in FICHIERS:
        raise HTTPException(404, "Fichier inconnu.")
    f = STOCKAGE.fichier(cle, quoi)
    if f is None:
        raise HTTPException(404, "Projet introuvable.")
    return _sortie(f[0], f[1], quoi)


@app.delete("/api/projets/{cle}")
def supprimer_projet(cle: str, _: dict = Depends(utilisateur)):
    if not STOCKAGE.supprimer(cle):
        raise HTTPException(404, "Projet introuvable.")
    if SYNCHRO:
        SYNCHRO.reveiller()
    return {"supprime": True}


# ──────────────────────────── Utilisateurs ────────────────────────────
# Gérés sur le site ; le poste relaie vers le site avec sa session en ligne.


def _relayer(methode: str, chemin: str, corps=None, identifiant: str = ""):
    """Poste : appel au site avec la session en ligne de la personne connectée."""
    jeton = STOCKAGE.reglage(f"jeton_en_ligne:{identifiant}")
    if not jeton:
        raise HTTPException(503, "Reconnectez-vous avec internet pour faire cette modification.")
    try:
        return _vers_site(methode, chemin, corps, jeton)
    except urllib.error.HTTPError as e:
        raise _erreur_site(e) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise HTTPException(503, "Gestion des utilisateurs indisponible hors ligne.") from None


@app.get("/api/utilisateurs")
def lister_utilisateurs(a: dict = Depends(administrateur)):
    return COMPTES.lister() if SERVEUR else _relayer("GET", "/api/utilisateurs", identifiant=a["identifiant"])


@app.post("/api/utilisateurs")
def creer_utilisateur(d: dict = Body(...), a: dict = Depends(administrateur)):
    if not SERVEUR:
        return _relayer("POST", "/api/utilisateurs", d, a["identifiant"])
    try:
        return COMPTES.creer(str(d.get("identifiant", "")), str(d.get("nom", "")),
                             str(d.get("mot_de_passe", "")), str(d.get("role", "utilisateur")))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.put("/api/utilisateurs/{identifiant}")
def modifier_utilisateur(identifiant: str, d: dict = Body(...), a: dict = Depends(administrateur)):
    if not SERVEUR:
        return _relayer("PUT", f"/api/utilisateurs/{urllib.request.quote(identifiant)}", d, a["identifiant"])
    try:
        return COMPTES.modifier(identifiant, nom=d.get("nom"), role=d.get("role"), actif=d.get("actif"),
                                mot_de_passe=d.get("mot_de_passe"))
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


# ──────────────────────── Synchronisation (poste) ────────────────────────


def _synchro() -> Synchro:
    if SYNCHRO is None:
        raise HTTPException(404, "Pas de synchronisation : ce serveur est la base en ligne.")
    return SYNCHRO


# ─────────────────────────── Référentiel ajouté ───────────────────────────


@app.get("/api/references")
def lister_references(tous: bool = False, _: dict = Depends(utilisateur)):
    """Références ajoutées depuis l'application. tous=1 : retirées et lignes du canevas
    modifiées comprises (synchronisation)."""
    liste = STOCKAGE.references(tous)
    return _avec_noms(liste if tous else [r for r in liste if not r["cle"].startswith(CANEVAS)])


@app.get("/api/references/canevas")
def references_du_canevas(_: dict = Depends(utilisateur)):
    """Références de la feuille REF du canevas CANVA NOMECLATURE, modifications appliquées."""
    modifs = {r["cle"][len(CANEVAS):]: r for r in _avec_noms(_references_base()) if r["cle"].startswith(CANEVAS)}
    liste = []
    for r in REFERENTIEL:
        m = modifs.get(r.ref)
        d = {"original": r.ref, "ref": r.ref, "designation": r.designation, "nuance": r.nuance, "modifiee": False}
        if m:
            d.update(ref=m["ref"], designation=m["designation"] or "", nuance=m["nuance"] or "", modifiee=True,
                     auteur=m["auteur"], auteur_nom=m.get("auteur_nom"), modifie_le=m["modifie_le"],
                     origine={"ref": r.ref, "designation": r.designation, "nuance": r.nuance})
        liste.append(d)
    return liste


def _ligne_canevas(original: str) -> RefArticle:
    r = next((r for r in REFERENTIEL if r.ref == original), None)
    if not r:
        raise HTTPException(404, f"« {original} » n'est pas dans la feuille REF du canevas.")
    return r


@app.put("/api/references/canevas")
def modifier_reference_canevas(d: dict = Body(...), u: dict = Depends(utilisateur)):
    """Modifie une ligne de la feuille REF du canevas ; revenir aux valeurs d'origine la rétablit."""
    origine = _ligne_canevas(str(d.get("original") or ""))
    ref, nuance = _champs_reference(d)
    designation = str(d.get("designation") or "").strip() or origine.designation
    if len(designation) > 120:
        raise HTTPException(400, "Désignation trop longue.")
    cle = CANEVAS + origine.ref
    if (ref, designation, nuance) == (origine.ref, origine.designation, origine.nuance):
        if STOCKAGE.reference(cle):
            STOCKAGE.supprimer_reference(cle)
    else:
        STOCKAGE.enregistrer_reference(cle, ref, designation, nuance, u["identifiant"])
    if SYNCHRO:
        SYNCHRO.reveiller()
    return next(x for x in references_du_canevas(u) if x["original"] == origine.ref)


@app.post("/api/references/canevas/retablir")
def retablir_reference_canevas(d: dict = Body(...), u: dict = Depends(utilisateur)):
    """Annule la modification d'une ligne du canevas : la valeur d'origine revient."""
    origine = _ligne_canevas(str(d.get("original") or ""))
    if STOCKAGE.reference(CANEVAS + origine.ref):
        STOCKAGE.supprimer_reference(CANEVAS + origine.ref)
    if SYNCHRO:
        SYNCHRO.reveiller()
    return next(x for x in references_du_canevas(u) if x["original"] == origine.ref)


def _profil_du_canevas(profil: str) -> RefArticle | None:
    formes = _formes_profil(profil)
    return next((r for r in referentiel() if _norm(r.designation) in formes), None)


def _champs_reference(d: dict) -> tuple[str, str]:
    ref = str(d.get("ref") or "").strip()
    nuance = str(d.get("nuance") or "").strip()
    if not ref:
        raise HTTPException(400, "Indiquez la référence article.")
    if len(ref) > 120 or len(nuance) > 60:
        raise HTTPException(400, "Référence ou nuance trop longue.")
    return ref, nuance


@app.post("/api/references")
def ajouter_reference(d: dict = Body(...), u: dict = Depends(utilisateur)):
    """Ajoute (ou remplace) la référence d'un profil absent de la feuille REF du canevas."""
    profil = str(d.get("profil") or "").strip()
    if not profil:
        raise HTTPException(400, "Indiquez le profil (désignation), ex. ROND18.")
    ref, nuance = _champs_reference(d)
    existant = _profil_du_canevas(profil)
    if existant:
        raise HTTPException(409, f"« {profil} » existe déjà dans la feuille REF du canevas ({existant.ref}).")
    cle = _norm(profil)
    STOCKAGE.enregistrer_reference(cle, ref, profil, nuance, u["identifiant"])
    if SYNCHRO:
        SYNCHRO.reveiller()
    return _avec_noms([STOCKAGE.reference(cle)])[0]


@app.put("/api/references/{cle}")
def modifier_reference(cle: str, d: dict = Body(...), u: dict = Depends(utilisateur)):
    actuelle = STOCKAGE.reference(cle)
    if not actuelle:
        raise HTTPException(404, "Référence introuvable.")
    ref, nuance = _champs_reference(d)
    STOCKAGE.enregistrer_reference(cle, ref, actuelle["designation"], nuance, u["identifiant"])
    if SYNCHRO:
        SYNCHRO.reveiller()
    return _avec_noms([STOCKAGE.reference(cle)])[0]


@app.delete("/api/references/{cle}")
def supprimer_reference(cle: str, _: dict = Depends(administrateur)):
    if not STOCKAGE.reference(cle) or not STOCKAGE.supprimer_reference(cle):
        raise HTTPException(404, "Référence introuvable.")
    if SYNCHRO:
        SYNCHRO.reveiller()
    return {"supprime": True}


@app.get("/api/references/excel")
def exporter_references(_: dict = Depends(utilisateur)):
    """Les références ajoutées au format de la feuille REF (REF, DESIGNATION, NUANCE)."""
    import io
    from datetime import datetime

    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.worksheet.table import Table, TableStyleInfo

    liste = [r for r in STOCKAGE.references() if not r["cle"].startswith(CANEVAS)]
    wb = Workbook()
    ws = wb.active
    ws.title = "REF"
    ws.append(["REF", "DESIGNATION", "NUANCE"])
    for r in liste:
        ws.append([r["ref"], r["designation"], r["nuance"]])
    if liste:
        t = Table(displayName="References", ref=f"A1:C{len(liste) + 1}")
        t.tableStyleInfo = TableStyleInfo(name="TableStyleMedium7", showRowStripes=True)
        ws.add_table(t)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="157F3C")
    for col, largeur in zip("ABC", (22, 30, 14)):
        ws.column_dimensions[col].width = largeur
    ws.freeze_panes = "A2"
    tampon = io.BytesIO()
    wb.save(tampon)
    return {
        "nom": f"References REF ajoutees {datetime.now():%Y-%m-%d}.xlsx",
        "contenu": base64.b64encode(tampon.getvalue()).decode(),
        "nombre": len(liste),
    }


@app.post("/api/references/importer")
def importer_reference(d: dict = Body(...), _: dict = Depends(utilisateur)):
    try:
        return {"applique": STOCKAGE.importer_reference(d)}
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(400, f"Référence illisible : {e}") from e


# ─────────────────────────── Contrôle CND ───────────────────────────
# Rapports de contrôle (PDF scannés) lus par OCR local, puis comparés aux
# repères des OF enregistrés du même projet.

import cnd  # noqa: E402

_LECTURES: dict[str, dict] = {}            # lectures OCR en cours / finies (mémoire du processus)
_REPERES_OF: dict[str, tuple[str, list]] = {}  # cache : clé projet → (modifie_le, repères)
TAILLE_MAX_CND = 40 * 1024 * 1024


def _reperes_des_of() -> list[cnd.RepereOF]:
    """Repères de tous les OF enregistrés : assemblages (liste d'expédition) et pièces."""
    from traitement import lire_of

    tous: list[cnd.RepereOF] = []
    for p in STOCKAGE.lister():
        cache = _REPERES_OF.get(p["cle"])
        if not cache or cache[0] != p["modifie_le"]:
            f = STOCKAGE.fichier(p["cle"], "of")
            reperes = []
            try:
                of = lire_of(f[1]) if f else None
            except Exception:  # noqa: BLE001 — OF illisible : ignoré
                of = None
            if of:
                vus = set()
                for niveau, lignes in (("assemblage", of.expedition), ("piece", of.assemblage), ("piece", of.debitage)):
                    for l in lignes:
                        if l.repere and l.repere not in vus:
                            vus.add(l.repere)
                            if niveau == "piece" and not l.qualite:
                                continue  # entête d'assemblage de la liste d'assemblage
                            reperes.append(cnd.RepereOF(l.repere, p["code_affaire"], p["num_of"],
                                                        l.designation or l.profil or "", niveau,
                                                        float(l.poids or 0), float(l.qte or 1)))
            cache = _REPERES_OF[p["cle"]] = (p["modifie_le"], reperes)
        tous += cache[1]
    return tous


@app.get("/api/cnd")
def etat_cnd(_: dict = Depends(utilisateur)):
    projets: dict[str, dict] = {}
    for p in STOCKAGE.lister():
        x = projets.setdefault(p["code_affaire"], {"code": p["code_affaire"], "client": p["client"],
                                                    "projet": p["projet"], "of": []})
        x["of"].append(p["num_of"])
    return {"ocr": cnd.ocr_disponible(), "projets": sorted(projets.values(), key=lambda x: x["code"])}


@app.post("/api/cnd/lire")
async def lire_cnd(fichier: UploadFile = File(...), _: dict = Depends(utilisateur)):
    if not cnd.ocr_disponible():
        raise HTTPException(501, "La lecture des PDF scannés (OCR) n'est disponible que dans l'application "
                                 "de bureau. Saisissez les repères contrôlés.")
    if not (fichier.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "Déposez le rapport de contrôle en PDF.")
    pdf = await fichier.read()
    if len(pdf) > TAILLE_MAX_CND:
        raise HTTPException(413, "PDF trop volumineux (40 Mo maximum).")
    try:
        total = cnd.nombre_pages(pdf)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"PDF illisible : {e}") from e
    ident = uuid.uuid4().hex
    etat = _LECTURES[ident] = {"id": ident, "nom": fichier.filename, "page": 0, "total": total,
                               "fini": False, "erreur": "", "pages": []}

    def avancer(i, n, page):
        etat["page"] = i
        etat["pages"].append({**cnd.asdict(page), "reperes": [cnd.asdict(r) for r in page.reperes]})

    def travail():
        try:
            pages = cnd.lire_rapport(pdf, avancer)
            etat["projet"], etat["projet_libelle"] = cnd.projet_du_rapport(pages)
        except Exception as e:  # noqa: BLE001
            etat["erreur"] = f"Lecture interrompue : {e}"
        etat["fini"] = True

    threading.Thread(target=travail, daemon=True).start()
    return etat


@app.get("/api/cnd/lire/{ident}")
def suivre_cnd(ident: str, _: dict = Depends(utilisateur)):
    etat = _LECTURES.get(ident)
    if not etat:
        raise HTTPException(404, "Lecture introuvable (l'application a peut-être redémarré).")
    return etat


@app.post("/api/cnd/comparer")
def comparer_cnd(d: dict = Body(...), u: dict = Depends(utilisateur)):
    projet = str(d.get("projet") or "").strip()
    controles = [c for c in d.get("controles") or [] if str(c.get("repere") or "").strip()]
    if not projet:
        raise HTTPException(400, "Choisissez le projet à comparer.")
    if not controles:
        raise HTTPException(400, "Aucun repère contrôlé à comparer.")
    reperes = _reperes_des_of()
    resultat = cnd.comparer(controles, reperes, projet)
    of_du_projet = sorted({r.num_of for r in reperes if r.code_affaire == projet})
    resultat["projet"] = projet
    resultat["of_du_projet"] = of_du_projet
    projet_lu = str(d.get("projet_lu") or "").strip()
    resultat["projet_lu"] = projet_lu
    resultat["projet_coherent"] = not projet_lu or projet_lu == projet

    # Chaque comparaison est enregistrée ; refaite sur le même contrôle, elle le met à jour.
    par_cle = {l["cle"]: l["statut"] for l in resultat["lignes"]}
    p = resultat["poids_resume"]
    enregistrement = {"id": None, "erreur": ""}
    try:
        enregistrement["id"] = STOCKAGE.enregistrer_controle(
            str(d.get("id") or "") or None, u["identifiant"],
            projet=projet, projet_lu=projet_lu, projet_libelle=str(d.get("projet_libelle") or ""),
            nom_rapport=str(d.get("nom_rapport") or ""), pages=int(d.get("pages") or 0),
            controles=controles, resultat=resultat,
            resume={"reperes": len(par_cle), "trouves": sum(s == "trouve" for s in par_cle.values()),
                    **{k: p[k] for k in ("taux", "seuil", "atteint", "controle", "total")}})
        if SYNCHRO:
            SYNCHRO.reveiller()
    except Exception as e:  # noqa: BLE001 — la comparaison reste affichée même si la base ne répond pas
        enregistrement["erreur"] = str(e)
    return {**resultat, "enregistrement": enregistrement}


@app.get("/api/cnd/controles")
def lister_controles(_: dict = Depends(utilisateur)):
    return _avec_noms(STOCKAGE.controles())


@app.get("/api/cnd/controles/versions")
def versions_controles(_: dict = Depends(utilisateur)):
    return STOCKAGE.versions_controles()


@app.post("/api/cnd/controles/importer")
def importer_controle(d: dict = Body(...), _: dict = Depends(utilisateur)):
    try:
        return {"applique": STOCKAGE.importer_controle(d)}
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(400, f"Contrôle illisible : {e}") from e


@app.get("/api/cnd/controles/{ident}")
def ouvrir_controle(ident: str, _: dict = Depends(utilisateur)):
    d = STOCKAGE.controle(ident)
    if d is None:
        raise HTTPException(404, "Contrôle introuvable.")
    return _avec_noms([d])[0]


@app.get("/api/cnd/controles/{ident}/exporter")
def exporter_controle(ident: str, _: dict = Depends(utilisateur)):
    d = STOCKAGE.exporter_controle(ident)
    if d is None:
        raise HTTPException(404, "Contrôle introuvable.")
    return d


@app.delete("/api/cnd/controles/{ident}")
def supprimer_controle(ident: str, _: dict = Depends(utilisateur)):
    if not STOCKAGE.supprimer_controle(ident):
        raise HTTPException(404, "Contrôle introuvable.")
    if SYNCHRO:
        SYNCHRO.reveiller()
    return {"supprime": True}


@app.get("/api/synchro")
def etat_synchro(_: dict = Depends(utilisateur)):
    return _synchro().resume()


@app.post("/api/synchro")
def synchroniser(_: dict = Depends(utilisateur)):
    return _synchro().passage()


DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.api_route("/{chemin:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def spa(chemin: str):
        cible = DIST / chemin
        return FileResponse(cible if chemin and cible.is_file() else DIST / "index.html")
