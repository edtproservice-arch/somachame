"""Enregistrement des projets et synchronisation poste ⇄ base en ligne.

Un vrai serveur (sous-processus uvicorn) joue le site en ligne avec sa clé
d'accès ; la base du poste se synchronise avec lui par HTTP.
"""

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

import traitement  # noqa: E402
from stockage import Stockage  # noqa: E402
from synchro import Synchro  # noqa: E402

OF = Path("D:/SOMACHAME/Ordre de fabrication  OF;0198-Rev 00.xlsx")
BACKEND = Path(__file__).resolve().parent.parent


def _resultat():
    if not OF.exists():
        pytest.skip("OF réel absent")
    return traitement.traiter(OF.read_bytes())


def test_enregistrer_lister_remplacer(tmp_path):
    s = Stockage(f"sqlite:///{(tmp_path / 'p.db').as_posix()}")
    r = _resultat()
    cle = s.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {"ROND18": "ROND0018"}, poste="PC-1")
    assert cle.startswith("2678-198-")
    (p,) = s.lister()
    assert p["client"] and p["en_attente"] and p["refs_manuelles"] == {"ROND18": "ROND0018"}
    assert s.fichier(cle, "nomenclature")[1] == r.nomenclature
    # Régénérer le même OF remplace le projet, sans doublon.
    s.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {}, poste="PC-1")
    assert len(s.lister()) == 1 and s.lister("2678")[0]["refs_manuelles"] == {}
    assert s.lister("introuvable") == []


@pytest.fixture
def site(tmp_path):
    with socket.socket() as so:
        so.bind(("127.0.0.1", 0))
        port = so.getsockname()[1]
    env = {**os.environ, "SOMACHAME_DATA": str(tmp_path / "site"), "SOMACHAME_CLE": "secret"}
    for v in ("DATABASE_URL", "POSTGRES_URL", "SOMACHAME_DB_URL"):
        env.pop(v, None)
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app:app", "--port", str(port), "--log-level", "warning"],
        cwd=BACKEND, env=env,
    )
    url = f"http://127.0.0.1:{port}"
    for _ in range(60):
        try:
            urllib.request.urlopen(url + "/api/categories", timeout=1)
            break
        except OSError:
            time.sleep(0.5)
    yield url
    proc.terminate()
    proc.wait(10)


def test_synchronisation_aller_retour(tmp_path, site):
    r = _resultat()
    poste_a = Stockage(f"sqlite:///{(tmp_path / 'a.db').as_posix()}")
    cle = poste_a.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {}, poste="PC-A")

    # Sans internet (adresse injoignable) : le projet reste en attente.
    sy = Synchro(poste_a)
    sy.configurer("http://127.0.0.1:9", "secret")
    etat = sy.passage()
    assert etat["en_ligne"] is False and etat["en_attente"] == 1

    # Mauvaise clé : refusé, rien n'est envoyé.
    sy.configurer(site, "mauvaise")
    assert sy.passage()["en_attente"] == 1

    # Connexion rétablie : le projet part en ligne.
    sy.configurer(site, "secret")
    etat = sy.passage()
    assert etat["en_ligne"] and etat["en_attente"] == 0 and etat["envoyes"] == 1

    # Un autre poste le récupère, fichiers compris.
    poste_b = Stockage(f"sqlite:///{(tmp_path / 'b.db').as_posix()}")
    sy_b = Synchro(poste_b)
    sy_b.configurer(site, "secret")
    assert sy_b.passage()["recus"] == 1
    assert poste_b.fichier(cle, "produit")[1] == r.produit
    assert poste_b.lister()[0]["en_attente"] is False

    # La liste en ligne exige la clé.
    req = urllib.request.Request(site + "/api/projets")
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(req)
    assert e.value.code == 401


def test_suppression_propagee(tmp_path, site):
    r = _resultat()
    a = Stockage(f"sqlite:///{(tmp_path / 'a.db').as_posix()}")
    b = Stockage(f"sqlite:///{(tmp_path / 'b.db').as_posix()}")
    sa, sb = Synchro(a), Synchro(b)
    sa.configurer(site, "secret")
    sb.configurer(site, "secret")
    cle = a.enregistrer(r, "OF198.xlsx", OF.read_bytes(), {}, poste="PC-A")
    sa.passage()
    sb.passage()
    assert a.lister() and b.lister()  # l'envoi ne doit pas effacer le projet du poste

    # Supprimé sur A hors ligne, puis reporté en ligne au retour de la connexion.
    sa.configurer("http://127.0.0.1:9", "")
    a.supprimer(cle)
    sa.passage()
    assert a.suppressions() == [cle]
    sa.configurer(site, "")  # clé vide : l'ancienne est gardée
    assert sa.passage()["en_ligne"] and a.suppressions() == [] and not a.lister()

    # B le retire à son tour ; il ne revient pas sur A.
    sb.passage()
    assert not b.lister()
    sa.passage()
    assert not a.lister()
