"""Projets, comptes et synchronisation poste ⇄ site en ligne.

De vrais serveurs (sous-processus uvicorn) jouent le site en ligne
(SOMACHAME_ROLE=serveur, SQLite) et un poste qui s'y connecte.
"""

import openpyxl
import io
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

sys.path.insert(0, str(Path(__file__).resolve().parent))

import connexion_windows  # noqa: E402,F401 — connexions gardées ouvertes
import traitement  # noqa: E402
from comptes import Comptes  # noqa: E402
from stockage import Stockage  # noqa: E402
from synchro import Synchro  # noqa: E402

OF = Path("D:/SOMACHAME/Ordre de fabrication  OF;0198-Rev 00.xlsx")
BACKEND = Path(__file__).resolve().parent.parent
ADMIN_MDP = "motdepasse-admin"


def _resultat():
    if not OF.exists():
        pytest.skip("OF réel absent")
    return traitement.traiter(OF.read_bytes())


def _port():
    with socket.socket() as so:
        so.bind(("127.0.0.1", 0))
        return so.getsockname()[1]


def _demarrer(dossier, **env_sup):
    port = _port()
    env = {**os.environ, "SOMACHAME_DATA": str(dossier), **env_sup}
    for v in ("DATABASE_URL", "POSTGRES_URL", "SOMACHAME_DB_URL"):
        env.pop(v, None)
    proc = subprocess.Popen(
        [sys.executable, "-c", "import sys; sys.path[:0] = ['.', 'tests']; import connexion_windows, uvicorn; "
                               f"uvicorn.run('app:app', port={port}, log_level='warning')"],
        cwd=BACKEND, env=env,
    )
    url = f"http://127.0.0.1:{port}"
    for _ in range(80):
        try:
            urllib.request.urlopen(url + "/api/categories", timeout=1)
            return proc, url
        except OSError:
            time.sleep(0.5)
    proc.kill()
    raise RuntimeError("serveur non démarré")


def appel(url, methode="GET", corps=None, jeton=""):
    req = urllib.request.Request(
        url, method=methode, data=json.dumps(corps).encode() if corps is not None else None,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {jeton}"} if jeton else {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def connecter(url, ident, mdp):
    return appel(url + "/api/connexion", "POST", {"identifiant": ident, "mot_de_passe": mdp})


@pytest.fixture
def site(tmp_path):
    proc, url = _demarrer(tmp_path / "site", SOMACHAME_ROLE="serveur", SOMACHAME_ADMIN_MDP=ADMIN_MDP)
    yield url
    proc.terminate()
    proc.wait(10)


def _jeton(site):
    return connecter(site, "admin", ADMIN_MDP)["jeton"]


# ───────────────────────────── Stockage ─────────────────────────────


def test_enregistrer_lister_remplacer(tmp_path):
    s = Stockage(f"sqlite:///{(tmp_path / 'p.db').as_posix()}")
    r = _resultat()
    cle = s.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {"ROND18": "ROND0018"}, poste="PC-1", auteur="ali")
    assert cle.startswith("2678-198-")
    (p,) = s.lister()
    assert p["client"] and p["en_attente"] and p["auteur"] == "ali"
    assert p["refs_manuelles"] == {"ROND18": "ROND0018"}
    assert s.fichier(cle, "nomenclature")[1] == r.nomenclature
    # Régénérer le même OF remplace le projet, sans doublon.
    s.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {}, poste="PC-1")
    assert len(s.lister()) == 1 and s.lister("2678")[0]["refs_manuelles"] == {}
    assert s.lister("introuvable") == []


def test_comptes(tmp_path):
    c = Comptes(Stockage(f"sqlite:///{(tmp_path / 'c.db').as_posix()}", serveur=True))
    c.creer("Admin", "Administrateur", "motdepasse1", "admin")
    c.creer("ali", "Ali", "motdepasse2")
    assert c.authentifier("ADMIN", "motdepasse1") and not c.authentifier("admin", "faux")
    with pytest.raises(ValueError):
        c.creer("ali", "Doublon", "motdepasse3")
    with pytest.raises(ValueError):
        c.creer("court", "Court", "1234")
    with pytest.raises(ValueError):  # dernier administrateur actif
        c.modifier("admin", actif=False)
    c.modifier("ali", actif=False)
    assert not c.authentifier("ali", "motdepasse2")


# ──────────────────────────── Site en ligne ────────────────────────────


def test_site_exige_connexion(site):
    for chemin in ("/api/projets", "/api/utilisateurs", "/api/moi"):
        with pytest.raises(urllib.error.HTTPError) as e:
            appel(site + chemin)
        assert e.value.code == 401
    with pytest.raises(urllib.error.HTTPError) as e:
        connecter(site, "admin", "mauvais")
    assert e.value.code == 401

    jeton = _jeton(site)
    assert appel(site + "/api/moi", jeton=jeton)["role"] == "admin"
    appel(site + "/api/utilisateurs", "POST",
          {"identifiant": "ali", "nom": "Ali", "mot_de_passe": "motdepasse2"}, jeton)
    j_ali = connecter(site, "ali", "motdepasse2")["jeton"]
    with pytest.raises(urllib.error.HTTPError) as e:  # pas administrateur
        appel(site + "/api/utilisateurs", jeton=j_ali)
    assert e.value.code == 403
    # Export Excel de la liste des projets.
    import base64, io
    x = appel(site + "/api/projets/liste-excel", jeton=j_ali)
    feuille = openpyxl.load_workbook(io.BytesIO(base64.b64decode(x["contenu"])))["Projets"]
    assert feuille["A1"].value == "Affaire" and feuille.max_row == x["nombre"] + 1
    cles = [p["cle"] for p in appel(site + "/api/projets", jeton=j_ali)["projets"]]
    x = appel(site + "/api/projets/liste-excel", "POST", {"cles": cles[:1] + ["inconnue"]}, j_ali)
    assert x["nombre"] == min(1, len(cles))
    # Profil : son nom, et son mot de passe seulement avec l'actuel.
    assert appel(site + "/api/moi", "PUT", {"nom": "Ali B."}, j_ali)["nom"] == "Ali B."
    with pytest.raises(urllib.error.HTTPError) as e:
        appel(site + "/api/moi", "PUT", {"ancien_mot_de_passe": "faux", "nouveau_mot_de_passe": "nouveau-mdp"}, j_ali)
    assert e.value.code == 400
    appel(site + "/api/moi", "PUT", {"ancien_mot_de_passe": "motdepasse2", "nouveau_mot_de_passe": "nouveau-mdp"}, j_ali)
    j_ali = connecter(site, "ali", "nouveau-mdp")["jeton"]
    # Désactivé : sa session tombe immédiatement.
    appel(site + "/api/utilisateurs/ali", "PUT", {"actif": False}, jeton)
    with pytest.raises(urllib.error.HTTPError) as e:
        appel(site + "/api/projets", jeton=j_ali)
    assert e.value.code == 401


# ─────────────────────────── Synchronisation ───────────────────────────


def test_synchronisation_aller_retour(tmp_path, site):
    r = _resultat()
    poste_a = Stockage(f"sqlite:///{(tmp_path / 'a.db').as_posix()}")
    cle = poste_a.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {}, poste="PC-A")

    # Sans internet (adresse injoignable) : le projet reste en attente.
    hors_ligne = Synchro(poste_a, "http://127.0.0.1:9")
    hors_ligne.definir_jeton("x")
    etat = hors_ligne.passage()
    assert etat["en_ligne"] is False and etat["en_attente"] == 1

    # Session refusée : rien n'est envoyé.
    sy = Synchro(poste_a, site)
    sy.definir_jeton("jeton-invalide")
    assert "reconnectez" in sy.passage()["erreur"] and poste_a.a_envoyer() == [cle]

    # Connecté : le projet part en ligne, et reste sur le poste.
    sy.definir_jeton(_jeton(site))
    etat = sy.passage()
    assert etat["en_ligne"] and etat["en_attente"] == 0 and etat["envoyes"] == 1
    assert poste_a.lister()

    # Un autre poste le récupère, fichiers compris.
    poste_b = Stockage(f"sqlite:///{(tmp_path / 'b.db').as_posix()}")
    sy_b = Synchro(poste_b, site)
    sy_b.definir_jeton(_jeton(site))
    assert sy_b.passage()["recus"] == 1
    assert poste_b.fichier(cle, "produit")[1] == r.produit
    assert poste_b.lister()[0]["en_attente"] is False


def test_references_synchronisees(tmp_path, site):
    """Une référence ajoutée sur un poste part en ligne et arrive sur l'autre poste."""
    a = Stockage(f"sqlite:///{(tmp_path / 'ra.db').as_posix()}")
    a.enregistrer_reference("rond18", "ROND0018", "ROND18", "S235JR", "admin")
    sa = Synchro(a, site)
    sa.definir_jeton(_jeton(site))
    sa.passage()
    assert a.references_a_envoyer() == []
    assert [r["ref"] for r in appel(site + "/api/references", jeton=_jeton(site))] == ["ROND0018"]

    b = Stockage(f"sqlite:///{(tmp_path / 'rb.db').as_posix()}")
    sb = Synchro(b, site)
    sb.definir_jeton(_jeton(site))
    sb.passage()
    assert [(r["ref"], r["designation"], r["nuance"]) for r in b.references()] == [("ROND0018", "ROND18", "S235JR")]
    assert b.references_a_envoyer() == []


def test_suppression_propagee(tmp_path, site):
    r = _resultat()
    a = Stockage(f"sqlite:///{(tmp_path / 'a.db').as_posix()}")
    b = Stockage(f"sqlite:///{(tmp_path / 'b.db').as_posix()}")
    sa, sb = Synchro(a, site), Synchro(b, site)
    sa.definir_jeton(_jeton(site))
    sb.definir_jeton(_jeton(site))
    cle = a.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {}, poste="PC-A")
    sa.passage()
    sb.passage()
    assert a.lister() and b.lister()

    # Supprimé sur A hors ligne, puis reporté en ligne au retour de la connexion.
    hors_ligne = Synchro(a, "http://127.0.0.1:9")
    a.supprimer(cle)
    hors_ligne.passage()
    assert a.suppressions() == [cle]
    assert sa.passage()["en_ligne"] and a.suppressions() == [] and not a.lister()

    # B le retire à son tour ; il ne revient pas sur A.
    sb.passage()
    assert not b.lister()
    sa.passage()
    assert not a.lister()


# ───────────────────────── Poste : connexion ─────────────────────────


def test_poste_connexion_en_ligne_puis_hors_ligne(tmp_path):
    site_proc, site_url = _demarrer(tmp_path / "site", SOMACHAME_ROLE="serveur", SOMACHAME_ADMIN_MDP=ADMIN_MDP)
    poste_proc, poste = _demarrer(tmp_path / "poste", SOMACHAME_SERVEUR=site_url)
    try:
        # 1re connexion : vérifiée par le site.
        r = connecter(poste, "admin", ADMIN_MDP)
        assert r["hors_ligne"] is False and r["utilisateur"]["role"] == "admin"
        # Le poste relaie la gestion des comptes vers le site.
        appel(poste + "/api/utilisateurs", "POST",
              {"identifiant": "ali", "nom": "Ali", "mot_de_passe": "motdepasse2"}, r["jeton"])
        assert [u["identifiant"] for u in appel(site_url + "/api/utilisateurs", jeton=_jeton(site_url))] == [
            "admin", "ali"]
        # Ali se connecte sur ce poste et change son mot de passe (relayé au site).
        j_ali = connecter(poste, "ali", "motdepasse2")["jeton"]
        appel(poste + "/api/moi", "PUT",
              {"ancien_mot_de_passe": "motdepasse2", "nouveau_mot_de_passe": "ali-nouveau"}, j_ali)
        assert connecter(site_url, "ali", "ali-nouveau")["jeton"]
        # Conversion enregistrée sur le poste au nom de l'utilisateur.
        if OF.exists():
            limite = "----somachame"
            corps = (f"--{limite}\r\nContent-Disposition: form-data; name=\"fichier\"; filename=\"of.xlsx\"\r\n"
                     f"Content-Type: application/octet-stream\r\n\r\n").encode() + OF.read_bytes() + \
                    f"\r\n--{limite}--\r\n".encode()
            req = urllib.request.Request(poste + "/api/convertir", data=corps, method="POST", headers={
                "Content-Type": f"multipart/form-data; boundary={limite}", "Authorization": f"Bearer {r['jeton']}"})
            with urllib.request.urlopen(req, timeout=60) as rep:
                assert json.loads(rep.read())["projet"]["enregistre"]
            assert appel(poste + "/api/projets", jeton=r["jeton"])["projets"][0]["auteur"] == "admin"
    finally:
        site_proc.terminate()
        site_proc.wait(10)
    try:
        # Site injoignable : le compte déjà utilisé se reconnecte hors ligne…
        r = connecter(poste, "admin", ADMIN_MDP)
        assert r["hors_ligne"] is True
        assert appel(poste + "/api/moi", jeton=r["jeton"])["identifiant"] == "admin"
        # Ali, hors ligne, avec son nouveau mot de passe ; plus avec l'ancien.
        assert connecter(poste, "ali", "ali-nouveau")["hors_ligne"] is True
        # …mais pas avec un mauvais mot de passe, ni un compte jamais vu ici.
        for ident, mdp in (("admin", "mauvais"), ("ali", "motdepasse2"), ("inconnu", "motdepasse9")):
            with pytest.raises(urllib.error.HTTPError) as e:
                connecter(poste, ident, mdp)
            assert e.value.code == 401
    finally:
        poste_proc.terminate()
        poste_proc.wait(10)


def test_gestion_references(tmp_path, site):
    """Page Références : ajout, refus d'un profil du canevas, modification,
    retrait réservé aux administrateurs et propagé aux postes."""
    j = _jeton(site)
    appel(site + "/api/utilisateurs", "POST", {"identifiant": "sara", "nom": "Sara", "mot_de_passe": "motdepasse3"}, j)
    j_sara = connecter(site, "sara", "motdepasse3")["jeton"]

    r = appel(site + "/api/references", "POST", {"profil": "ROND18", "ref": "ROND0018", "nuance": "S235JR"}, j_sara)
    assert (r["cle"], r["auteur_nom"]) == ("rond18", "Sara")
    with pytest.raises(urllib.error.HTTPError) as e:  # déjà dans la feuille REF du canevas
        appel(site + "/api/references", "POST", {"profil": "HEA100", "ref": "X"}, j)
    assert e.value.code == 409

    appel(site + "/api/references/rond18", "PUT", {"ref": "ROND-18", "nuance": "S275JR"}, j)
    assert [(x["ref"], x["nuance"]) for x in appel(site + "/api/references", jeton=j)] == [("ROND-18", "S275JR")]
    x = appel(site + "/api/references/excel", jeton=j)
    assert x["nombre"] == 1 and x["nom"].endswith(".xlsx")

    # Un poste la reçoit, puis le retrait (admin seulement) s'y propage.
    poste = Stockage(f"sqlite:///{(tmp_path / 'rp.db').as_posix()}")
    sy = Synchro(poste, site)
    sy.definir_jeton(j)
    sy.passage()
    assert [x["ref"] for x in poste.references()] == ["ROND-18"]
    with pytest.raises(urllib.error.HTTPError) as e:
        appel(site + "/api/references/rond18", "DELETE", jeton=j_sara)
    assert e.value.code == 403
    appel(site + "/api/references/rond18", "DELETE", jeton=j)
    assert appel(site + "/api/references", jeton=j) == []
    sy.passage()
    assert poste.references() == [] and poste.references(tous=True)[0]["supprime"] == 1


def test_of_incomplet_puis_complete(site):
    """Un OF converti avec un profil absent de REF est « incomplet » ; une fois la
    référence ajoutée il passe « à régénérer », puis « complet » après régénération."""
    of241 = Path("C:/Users/PC/Downloads/OF 241-EMB ( Modification Mezzanine-Phase-1) REV00.xlsx")
    if not of241.exists():
        pytest.skip("OF 241 absent")
    j = _jeton(site)
    limite = "----essai"
    corps = (f'--{limite}\r\nContent-Disposition: form-data; name="fichier"; filename="of241.xlsx"\r\n'
             f"Content-Type: application/octet-stream\r\n\r\n").encode() + of241.read_bytes() + f"\r\n--{limite}--\r\n".encode()
    req = urllib.request.Request(site + "/api/convertir", corps, method="POST", headers={
        "Content-Type": f"multipart/form-data; boundary={limite}", "Authorization": f"Bearer {j}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        cle = json.loads(r.read())["projet"]["cle"]

    def projet():
        return next(p for p in appel(site + "/api/projets", jeton=j)["projets"] if p["cle"] == cle)

    p = projet()
    assert p["etat_refs"] == "incomplet" and [m["profil"] for m in p["refs_manquantes"]] == ["ROND18"]
    assert p["refs_manquantes"][0]["nuances"] == ["S235JR"]

    appel(site + "/api/references", "POST", {"profil": "ROND18", "ref": "ROND0018", "nuance": "S235JR"}, j)
    assert projet()["etat_refs"] == "a_regenerer"

    assert appel(site + f"/api/projets/{cle}/regenerer", "POST", jeton=j)["refs_manquantes"] == []
    p = projet()
    assert p["etat_refs"] == "complet" and p["auteur"] == "admin"
    x = appel(site + f"/api/projets/{cle}/fichier/nomenclature", jeton=j)
    import base64
    ws = openpyxl.load_workbook(io.BytesIO(base64.b64decode(x["contenu"])))["DEBITAGE NOMENC"]
    assert "[ROND0018]" in {row[7] for row in ws.iter_rows(min_row=2, values_only=True)}


def test_modifier_reference_du_canevas(site):
    """Une ligne de la feuille REF du canevas modifiée dans l'application sert aux
    conversions à la place de la ligne d'origine ;
    « rétablir » remet la valeur d'origine."""
    if not OF.exists():
        pytest.skip("OF 198 absent")
    j = _jeton(site)
    canevas = appel(site + "/api/references/canevas", jeton=j)
    assert len(canevas) > 900 and not any(x["modifiee"] for x in canevas)
    hea = next(x for x in canevas if x["original"] == "HEA0100")

    x = appel(site + "/api/references/canevas", "PUT",
              {"original": "HEA0100", "ref": "HEA0100-B", "designation": hea["designation"], "nuance": hea["nuance"]}, j)
    assert (x["ref"], x["modifiee"], x["origine"]["ref"], x["auteur"]) == ("HEA0100-B", True, "HEA0100", "admin")
    assert appel(site + "/api/references", jeton=j) == []  # pas une référence « ajoutée »

    def convertir():
        limite = "----essai"
        corps = (f'--{limite}\r\nContent-Disposition: form-data; name="ecraser"\r\n\r\noui\r\n'
                 f'--{limite}\r\nContent-Disposition: form-data; name="fichier"; filename="of198.xlsx"\r\n'
                 f"Content-Type: application/octet-stream\r\n\r\n").encode() + OF.read_bytes() + f"\r\n--{limite}--\r\n".encode()
        req = urllib.request.Request(site + "/api/convertir", corps, method="POST", headers={
            "Content-Type": f"multipart/form-data; boundary={limite}", "Authorization": f"Bearer {j}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            rep = json.load(r)
        import base64
        return openpyxl.load_workbook(io.BytesIO(base64.b64decode(rep["nomenclature"]["contenu"])))

    wb = convertir()
    composants = {c.value for c in wb["DEBITAGE NOMENC"]["H"] if c.value}
    assert "[HEA0100-B]" in composants and "[HEA0100]" not in composants
    assert "REF" not in wb.sheetnames  # seules les feuilles d'import sont livrées

    x = appel(site + "/api/references/canevas/retablir", "POST", {"original": "HEA0100"}, j)
    assert (x["ref"], x["modifiee"]) == ("HEA0100", False)
    assert "[HEA0100]" in {c.value for c in convertir()["DEBITAGE NOMENC"]["H"] if c.value}


def test_projet_existant_ecraser_ou_non(site):
    """Reconvertir un OF déjà enregistré : refus (409) avec le projet existant ;
    « non » garde le projet sans l'écraser ; « oui » le remplace."""
    if not OF.exists():
        pytest.skip("OF 198 absent")
    j = _jeton(site)

    def convertir(ecraser=""):
        limite = "----essai"
        corps = (f'--{limite}\r\nContent-Disposition: form-data; name="ecraser"\r\n\r\n{ecraser}\r\n'
                 f'--{limite}\r\nContent-Disposition: form-data; name="fichier"; filename="of198.xlsx"\r\n'
                 f"Content-Type: application/octet-stream\r\n\r\n").encode() + OF.read_bytes() + f"\r\n--{limite}--\r\n".encode()
        req = urllib.request.Request(site + "/api/convertir", corps, method="POST", headers={
            "Content-Type": f"multipart/form-data; boundary={limite}", "Authorization": f"Bearer {j}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)

    premier = convertir()
    assert premier["projet"]["enregistre"]
    date1 = appel(site + "/api/projets", jeton=j)["projets"][0]["modifie_le"]

    with pytest.raises(urllib.error.HTTPError) as e:
        convertir()
    assert e.value.code == 409
    d = json.load(e.value)["detail"]
    assert d["existant"]["cle"] == premier["projet"]["cle"] and d["existant"]["auteur"] == "admin"
    assert "existe déjà" in d["message"]

    non = convertir("non")
    assert non["projet"]["conserve"] and not non["projet"]["enregistre"] and non["nomenclature"]["contenu"]
    assert appel(site + "/api/projets", jeton=j)["projets"][0]["modifie_le"] == date1

    time.sleep(1.1)
    oui = convertir("oui")
    assert oui["projet"]["enregistre"]
    assert appel(site + "/api/projets", jeton=j)["projets"][0]["modifie_le"] > date1


def test_controles_cnd_enregistres_et_synchronises(tmp_path, site):
    """Chaque comparaison CND est enregistrée, rouvrable, mise à jour si on la refait,
    et circule entre les postes et le site, suppression comprise."""
    j = _jeton(site)
    r = _resultat()
    poste = Stockage(f"sqlite:///{(tmp_path / 'a.db').as_posix()}")
    poste.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {})
    sy = Synchro(poste, site)
    sy.definir_jeton(j)
    assert sy.passage()["en_ligne"]

    corps = {"projet": "2678", "projet_lu": "2678", "projet_libelle": "2678 JESA", "nom_rapport": "CND.pdf",
             "pages": 4, "controles": [{"repere": "PR1", "type": "VT"}, {"repere": "PR99", "type": "VT"}]}
    x = appel(site + "/api/cnd/comparer", "POST", corps, j)
    ident = x["enregistrement"]["id"]
    assert ident and not x["enregistrement"]["erreur"]
    [c] = appel(site + "/api/cnd/controles", jeton=j)
    assert (c["id"], c["nom_rapport"], c["auteur"], c["resume"]["reperes"], c["resume"]["trouves"]) == (
        ident, "CND.pdf", "admin", 2, 1)
    d = appel(site + f"/api/cnd/controles/{ident}", jeton=j)
    assert d["controles"] == corps["controles"]
    assert d["resultat"] == {k: v for k, v in x.items() if k != "enregistrement"}

    # Le poste le récupère ; refait avec un repère de plus, il est mis à jour partout.
    assert sy.passage()["en_ligne"] and poste.controle(ident)["resultat"] == d["resultat"]
    corps["controles"].append({"repere": "B1", "type": "VT"})
    x2 = appel(site + "/api/cnd/comparer", "POST", {**corps, "id": ident}, j)
    assert x2["enregistrement"]["id"] == ident and len(appel(site + "/api/cnd/controles", jeton=j)) == 1
    assert sy.passage()["en_ligne"] and len(poste.controle(ident)["controles"]) == 3
    # Même contrôle comparé à un autre projet : un nouvel enregistrement.
    x3 = appel(site + "/api/cnd/comparer", "POST", {**corps, "id": ident, "projet": "9999"}, j)
    assert x3["enregistrement"]["id"] not in (None, ident)

    # Créé hors ligne sur le poste : envoyé au passage suivant.
    local = poste.enregistrer_controle(
        None, "admin", projet="2678", projet_lu="", projet_libelle="", nom_rapport="", pages=0,
        controles=corps["controles"], resultat=d["resultat"], resume=c["resume"])
    assert next(k for k in poste.controles() if k["id"] == local)["en_attente"]
    assert sy.passage()["en_ligne"]
    assert not any(k["en_attente"] for k in poste.controles())
    assert {k["id"] for k in appel(site + "/api/cnd/controles", jeton=j)} == {
        ident, local, x3["enregistrement"]["id"]}

    # Suppressions : du poste vers le site, et du site vers le poste.
    assert poste.supprimer_controle(local)
    appel(site + f"/api/cnd/controles/{ident}", "DELETE", jeton=j)
    assert sy.passage()["en_ligne"]
    reste = [x3["enregistrement"]["id"]]
    assert [k["id"] for k in appel(site + "/api/cnd/controles", jeton=j)] == reste
    assert [k["id"] for k in poste.controles()] == reste
