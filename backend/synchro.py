"""Synchronisation de la base du poste (SQLite) avec la base en ligne.

Tourne en arrière-plan sur le poste, toutes les minutes et juste après chaque
conversion. Sans internet, rien n'est perdu : les projets restent « en
attente » et partent au prochain passage. À chaque passage :

  1. reporte en ligne les suppressions faites sur le poste ;
  2. demande au site la version (`modifie_le`) de chaque projet en ligne ;
  3. envoie les projets du poste absents ou plus récents ;
  4. rapatrie les projets en ligne absents ou plus récents (autres postes) ;
  5. retire du poste les projets déjà synchronisés que le site n'a plus
     (supprimés depuis un autre poste ou le site).

Le site (SERVEUR, ou SOMACHAME_SERVEUR) est appelé par son API, jamais la
base directement, avec la session en ligne de la dernière personne connectée
sur le poste : aucun mot de passe de base n'est embarqué dans l'application.
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request

SERVEUR = os.environ.get("SOMACHAME_SERVEUR", "https://somachame.vercel.app").rstrip("/")
INTERVALLE = 60  # secondes
DELAI = 20       # secondes par requête


class Synchro:
    def __init__(self, stockage, serveur: str = SERVEUR):
        self.s = stockage
        self.serveur = serveur.rstrip("/")
        self._reveil = threading.Event()
        self._verrou = threading.Lock()
        self.etat = {"en_ligne": None, "dernier_passage": None, "erreur": "", "envoyes": 0, "recus": 0}

    # Session en ligne (jeton du site, gardé dans la base du poste)
    @property
    def jeton(self) -> str:
        return self.s.reglage("jeton_en_ligne")

    def definir_jeton(self, jeton: str) -> None:
        self.s.regler("jeton_en_ligne", jeton)
        self.reveiller()

    def resume(self) -> dict:
        return {
            "active": bool(self.serveur),
            "serveur": self.serveur,
            "en_attente": len(self.s.a_envoyer()),
            **self.etat,
        }

    # Boucle
    def demarrer(self) -> None:
        threading.Thread(target=self._boucle, name="synchro", daemon=True).start()

    def reveiller(self) -> None:
        self._reveil.set()

    def _boucle(self) -> None:
        while True:
            self.passage()
            self._reveil.wait(INTERVALLE)
            self._reveil.clear()

    # Appels au site
    def _appel(self, methode: str, chemin: str, corps: dict | None = None):
        donnees = json.dumps(corps).encode() if corps is not None else None
        req = urllib.request.Request(
            self.serveur + chemin, data=donnees, method=methode,
            headers={"Authorization": f"Bearer {self.jeton}", "Content-Type": "application/json",
                     "User-Agent": "somachame-poste"},
        )
        with urllib.request.urlopen(req, timeout=DELAI) as r:
            return json.loads(r.read() or b"null")

    def passage(self) -> dict:
        """Un aller-retour complet. Renvoie l'état ; ne lève jamais."""
        if not self.serveur:
            self.etat.update(en_ligne=None, erreur="")
            return self.resume()
        if not self.jeton:
            self.etat.update(en_ligne=None, erreur="Connectez-vous une fois avec internet pour synchroniser.")
            return self.resume()
        with self._verrou:
            envoyes = recus = 0
            try:
                for cle in self.s.suppressions():
                    try:
                        self._appel("DELETE", f"/api/projets/{urllib.request.quote(cle)}")
                    except urllib.error.HTTPError as e:
                        if e.code != 404:  # déjà absent en ligne : rien à faire
                            raise
                    self.s.suppression_reportee(cle)
                distant: dict[str, str] = self._appel("GET", "/api/projets/versions")
                local = self.s.versions()
                for cle in self.s.a_envoyer():
                    if distant.get(cle, "") < local[cle]:
                        self._appel("POST", "/api/projets/importer", self.s.exporter(cle))
                        distant[cle] = local[cle]  # désormais en ligne (sinon pris pour supprimé)
                        envoyes += 1
                    self.s.marquer_envoye(cle, local[cle])
                for cle, version in distant.items():
                    if local.get(cle, "") < version:
                        d = self._appel("GET", f"/api/projets/{urllib.request.quote(cle)}/exporter")
                        if d and self.s.importer(d, synchronise=True):
                            recus += 1
                for cle in set(self.s.synchronises()) - set(distant):
                    self.s.supprimer(cle, propager=False)
                # Références ajoutées au référentiel REF : la plus récente gagne.
                refs_distantes = {r["cle"]: r for r in self._appel("GET", "/api/references?tous=1")}
                for r in self.s.references_a_envoyer():
                    if refs_distantes.get(r["cle"], {}).get("modifie_le", "") < r["modifie_le"]:
                        self._appel("POST", "/api/references/importer", r)
                    self.s.marquer_reference_envoyee(r["cle"], r["modifie_le"])
                locales = {r["cle"]: r["modifie_le"] for r in self.s.references()}
                for cle, r in refs_distantes.items():
                    if locales.get(cle, "") < r["modifie_le"]:
                        self.s.importer_reference(r, synchronise=True)
                # Contrôles CND : le plus récent gagne, suppressions comprises.
                distants = self._appel("GET", "/api/cnd/controles/versions")
                for ident in self.s.controles_a_envoyer():
                    d = self.s.exporter_controle(ident)
                    if distants.get(ident, "") < d["modifie_le"]:
                        self._appel("POST", "/api/cnd/controles/importer", d)
                    self.s.marquer_controle_envoye(ident, d["modifie_le"])
                locaux = self.s.versions_controles()
                for ident, version in distants.items():
                    if locaux.get(ident, "") < version:
                        d = self._appel("GET", f"/api/cnd/controles/{ident}/exporter")
                        if d:
                            self.s.importer_controle(d, synchronise=True)
                self.etat.update(en_ligne=True, erreur="")
            except urllib.error.HTTPError as e:
                detail = ""
                try:
                    detail = json.loads(e.read()).get("detail", "")
                except Exception:  # noqa: BLE001
                    pass
                if e.code == 401:
                    detail = "Session en ligne expirée : reconnectez-vous pour synchroniser."
                self.etat.update(en_ligne=e.code not in (502, 503, 504),
                                 erreur=detail or f"Le site a répondu {e.code}.")
            except (urllib.error.URLError, TimeoutError, OSError):
                self.etat.update(en_ligne=False, erreur="Pas de connexion au site : projets gardés sur ce poste.")
            except Exception as e:  # noqa: BLE001
                self.etat.update(en_ligne=False, erreur=f"Synchronisation interrompue : {e}")
            self.etat.update(dernier_passage=time.strftime("%Y-%m-%dT%H:%M:%S"),
                             envoyes=self.etat["envoyes"] + envoyes, recus=self.etat["recus"] + recus)
        return self.resume()
