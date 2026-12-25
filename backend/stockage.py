"""Enregistrement des projets (une ligne par OF converti).

Deux bases, le même schéma :

* EN LIGNE : PostgreSQL (site Vercel), adresse dans DATABASE_URL /
  POSTGRES_URL / SOMACHAME_DB_URL. Partagée par tous les postes.
* SUR LE POSTE : SQLite (application de bureau, ou lancement local). Marche
  sans internet ; le module `synchro` la recopie vers la base en ligne.

Un projet est identifié par sa clé « code affaire-N° OF-révision »
(ex. 2680-241-00). Régénérer le même OF remplace l'enregistrement : la
version la plus récente (`modifie_le`) l'emporte, ici comme en synchro.
"""

from __future__ import annotations

import base64
import json
import re
import os
import socket
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import (
    Column, Integer, LargeBinary, MetaData, String, Table, Text, create_engine, delete, insert, inspect, or_,
    select, text, update,
)

meta = MetaData()

projets = Table(
    "projets", meta,
    Column("cle", String(80), primary_key=True),
    Column("code_affaire", String(40), index=True),
    Column("num_of", String(40)),
    Column("revision", String(20)),
    Column("client", Text),
    Column("projet", Text),
    Column("designation", Text),
    Column("date_of", String(40)),
    Column("cree_le", String(32)),
    Column("modifie_le", String(32), index=True),
    Column("poste", String(120)),
    Column("auteur", String(60)),     # identifiant de qui a converti l'OF
    Column("nom_fichier_of", Text),
    Column("of_xlsx", LargeBinary),
    Column("nom_produit", Text),
    Column("produit_xlsx", LargeBinary),
    Column("nom_nomenclature", Text),
    Column("nomenclature_xlsx", LargeBinary),
    Column("refs_manuelles", Text),   # JSON {profil: référence}
    Column("compte", Text),           # JSON {produit: {...}, nomenclature: {...}}
    Column("alertes", Text),          # JSON [str]
    Column("refs_manquantes", Text),  # JSON [{profil, nuances, reperes}] : profils absents de REF
    Column("synchronise_le", String(32)),  # poste seulement : `modifie_le` envoyé en ligne
)

reglages = Table(
    "reglages", meta,
    Column("cle", String(60), primary_key=True),
    Column("valeur", Text),
)

# Poste : projets supprimés ici, à supprimer aussi en ligne au prochain passage.
# Références saisies dans l'application pour les profils absents de la feuille
# REF du canevas : elles complètent le référentiel pour toutes les conversions.
references = Table(
    "references_ref", meta,
    Column("cle", String(120), primary_key=True),  # profil normalisé
    Column("ref", String(120)),
    Column("designation", Text),   # le profil tel qu'écrit dans l'OF (colonne DESIGNATION de REF)
    Column("nuance", String(60)),
    Column("auteur", String(60)),
    Column("modifie_le", String(32), index=True),
    Column("supprime", Integer, default=0),  # 1 = retirée (gardée pour propager la suppression)
    Column("synchronise_le", String(32)),  # poste seulement
)

# Contrôles CND : une ligne par comparaison d'un rapport avec un projet.
controles_cnd = Table(
    "controles_cnd", meta,
    Column("id", String(40), primary_key=True),
    Column("projet", String(40), index=True),
    Column("projet_lu", String(40)),       # projet indiqué par le rapport
    Column("projet_libelle", Text),
    Column("nom_rapport", Text),           # nom du PDF, vide = repères saisis à la main
    Column("pages", Integer),
    Column("controles", Text),             # JSON : repères contrôlés (lus, corrigés, saisis)
    Column("resultat", Text),              # JSON : résultat de la comparaison, tel qu'affiché ce jour-là
    Column("resume", Text),                # JSON : chiffres de la liste (taux, poids, repères)
    Column("auteur", String(60)),
    Column("cree_le", String(32)),
    Column("modifie_le", String(32), index=True),
    Column("supprime", Integer, default=0),  # 1 = supprimé (gardé, vidé, pour propager la suppression)
    Column("synchronise_le", String(32)),  # poste seulement
)

supprimes = Table(
    "supprimes", meta,
    Column("cle", String(80), primary_key=True),
    Column("le", String(32)),
)

FICHIERS = {
    "of": ("nom_fichier_of", "of_xlsx"),
    "produit": ("nom_produit", "produit_xlsx"),
    "nomenclature": ("nom_nomenclature", "nomenclature_xlsx"),
}
META = [c.name for c in projets.columns if not c.name.endswith("_xlsx")]
ECHANGE = [c.name for c in projets.columns if c.name != "synchronise_le"]


def _manquantes(l: dict) -> list[dict]:
    """Profils absents de REF d'un projet ; déduits des alertes pour les anciens projets."""
    if l.get("refs_manquantes"):
        return json.loads(l["refs_manquantes"])
    profils = []
    for a in l["alertes"]:
        m = re.match(r"^Profil « (.+) » absent du référentiel REF", a)
        if m:
            profils.append({"profil": m.group(1), "nuances": [], "reperes": []})
    return profils


def maintenant() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _dossier_local() -> Path:
    if os.environ.get("SOMACHAME_DATA"):
        return Path(os.environ["SOMACHAME_DATA"])
    if sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "SOMACHAME"
    return Path.home() / ".somachame"


def url_depuis_environnement() -> str | None:
    """Adresse de la base : PostgreSQL si configurée, sinon SQLite locale.

    Sur Vercel sans base configurée : None (le disque n'y est pas conservé,
    une base SQLite y perdrait les projets sans prévenir).
    """
    for var in ("SOMACHAME_DB_URL", "DATABASE_URL", "POSTGRES_URL"):
        url = os.environ.get(var, "").strip()
        if url:
            for prefixe in ("postgres://", "postgresql://"):
                if url.startswith(prefixe):
                    return "postgresql+psycopg://" + url[len(prefixe):]
            return url
    if os.environ.get("VERCEL"):
        return None
    dossier = _dossier_local()
    dossier.mkdir(parents=True, exist_ok=True)
    return f"sqlite:///{(dossier / 'projets.db').as_posix()}"


def role_serveur(url: str) -> bool:
    """Base en ligne (fait autorité sur les comptes) : PostgreSQL, ou forcé
    par SOMACHAME_ROLE=serveur (tests)."""
    return not url.startswith("sqlite") or os.environ.get("SOMACHAME_ROLE") == "serveur"


class Stockage:
    def __init__(self, url: str, serveur: bool | None = None):
        self.url = url
        self.en_ligne = role_serveur(url) if serveur is None else serveur
        # Neon passe par un « pooler » (PgBouncer) : pas de requêtes préparées.
        options = {"connect_args": {"prepare_threshold": None}} if url.startswith("postgresql+psycopg") else {}
        self.engine = create_engine(url, pool_pre_ping=True, **options)
        meta.create_all(self.engine)
        self._migrer()

    def _migrer(self) -> None:
        """Ajoute les colonnes apparues depuis la création de la base."""
        insp = inspect(self.engine)
        for table in meta.sorted_tables:
            existantes = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name not in existantes:
                    type_sql = col.type.compile(self.engine.dialect)
                    with self.engine.begin() as c:
                        c.execute(text(f'ALTER TABLE {table.name} ADD COLUMN "{col.name}" {type_sql}'))

    @property
    def type(self) -> str:
        return "en_ligne" if self.en_ligne else "poste"

    # ── Projets ────────────────────────────────────────────────────────────

    @staticmethod
    def cle_de(code_affaire, num_of, revision) -> str:
        return "-".join(str(x).strip() or "00" for x in (code_affaire, num_of, revision or "00"))

    def enregistrer(self, r, nom_fichier_of: str, of_xlsx: bytes, refs_manuelles: dict,
                    poste: str | None = None, auteur: str | None = None) -> str:
        """Enregistre (ou remplace) le projet issu d'une conversion `traitement.Resultat`."""
        of, p = r.of, r.parametres
        cle = self.cle_de(p.code_projet, p.source, of.revision)
        quand = maintenant()
        ligne = {
            "cle": cle, "code_affaire": str(p.code_projet), "num_of": str(p.source),
            "revision": str(of.revision or ""), "client": of.client, "projet": of.projet,
            "designation": of.designation, "date_of": str(of.date or ""),
            "modifie_le": quand, "poste": poste or socket.gethostname(), "auteur": auteur,
            "nom_fichier_of": nom_fichier_of, "of_xlsx": of_xlsx,
            "nom_produit": f"CANVA DE PRODUIT {r.suffixe}.xlsx", "produit_xlsx": r.produit,
            "nom_nomenclature": f"CANVA NOMECLATURE {r.suffixe}.xlsx",
            "nomenclature_xlsx": r.nomenclature,
            "refs_manuelles": json.dumps(refs_manuelles or {}, ensure_ascii=False),
            "compte": json.dumps({"produit": r.compte_produit, "nomenclature": r.compte_nomenclature}),
            "alertes": json.dumps(r.alertes, ensure_ascii=False),
            "refs_manquantes": json.dumps(
                [{k: m[k] for k in ("profil", "nuances", "reperes")} for m in r.manquants], ensure_ascii=False),
        }
        with self.engine.begin() as c:
            existe = c.execute(select(projets.c.cree_le).where(projets.c.cle == cle)).first()
            if existe:
                c.execute(update(projets).where(projets.c.cle == cle).values(**ligne))
            else:
                c.execute(insert(projets).values(cree_le=quand, **ligne))
        return cle

    def lister(self, recherche: str = "") -> list[dict]:
        q = select(*[projets.c[n] for n in META]).order_by(projets.c.modifie_le.desc())
        if recherche.strip():
            motif = f"%{recherche.strip()}%"
            q = q.where(or_(*[projets.c[n].ilike(motif) for n in
                              ("cle", "code_affaire", "num_of", "client", "projet", "designation")]))
        with self.engine.connect() as c:
            lignes = [dict(l._mapping) for l in c.execute(q)]
        for l in lignes:
            l["compte"] = json.loads(l["compte"] or "{}")
            l["alertes"] = json.loads(l["alertes"] or "[]")
            l["refs_manuelles"] = json.loads(l["refs_manuelles"] or "{}")
            l["refs_manquantes"] = _manquantes(l)
            l["en_attente"] = not self.en_ligne and (l["synchronise_le"] or "") < l["modifie_le"]
        return lignes

    def projet(self, cle: str) -> dict | None:
        """Informations d'un projet enregistré (sans ses fichiers), ou None."""
        with self.engine.connect() as c:
            l = c.execute(select(*[projets.c[n] for n in META]).where(projets.c.cle == cle)).first()
        return dict(l._mapping) if l else None

    def fichier(self, cle: str, quoi: str) -> tuple[str, bytes] | None:
        nom, blob = FICHIERS[quoi]
        with self.engine.connect() as c:
            l = c.execute(select(projets.c[nom], projets.c[blob]).where(projets.c.cle == cle)).first()
        return (l[0], bytes(l[1])) if l and l[1] is not None else None

    def supprimer(self, cle: str, propager: bool = True) -> bool:
        """Supprime un projet. Sur le poste, la suppression est notée pour la
        reporter en ligne (sinon la synchronisation le rapatrierait)."""
        with self.engine.begin() as c:
            ok = c.execute(delete(projets).where(projets.c.cle == cle)).rowcount > 0
            if ok and propager and not self.en_ligne:
                c.execute(delete(supprimes).where(supprimes.c.cle == cle))
                c.execute(insert(supprimes).values(cle=cle, le=maintenant()))
        return ok

    def suppressions(self) -> list[str]:
        with self.engine.connect() as c:
            return [l[0] for l in c.execute(select(supprimes.c.cle))]

    def suppression_reportee(self, cle: str) -> None:
        with self.engine.begin() as c:
            c.execute(delete(supprimes).where(supprimes.c.cle == cle))

    def synchronises(self) -> list[str]:
        """Projets du poste déjà passés en ligne au moins une fois."""
        with self.engine.connect() as c:
            return [l[0] for l in c.execute(select(projets.c.cle).where(projets.c.synchronise_le.is_not(None)))]

    # ── Échanges entre bases (synchronisation) ─────────────────────────────

    def versions(self) -> dict[str, str]:
        with self.engine.connect() as c:
            return dict(c.execute(select(projets.c.cle, projets.c.modifie_le)).all())

    def exporter(self, cle: str) -> dict | None:
        with self.engine.connect() as c:
            l = c.execute(select(*[projets.c[n] for n in ECHANGE]).where(projets.c.cle == cle)).first()
        if not l:
            return None
        d = dict(l._mapping)
        for _, blob in FICHIERS.values():
            d[blob] = base64.b64encode(d[blob]).decode("ascii") if d[blob] is not None else None
        return d

    def importer(self, d: dict, synchronise: bool = False) -> bool:
        """Copie un projet venu de l'autre base s'il est plus récent. True si appliqué."""
        ligne = {n: d.get(n) for n in ECHANGE}
        if not ligne["cle"] or not ligne["modifie_le"]:
            raise ValueError("projet incomplet")
        for _, blob in FICHIERS.values():
            if ligne[blob] is not None:
                ligne[blob] = base64.b64decode(ligne[blob])
        if synchronise:  # reçu de la base en ligne : déjà à jour là-bas
            ligne["synchronise_le"] = ligne["modifie_le"]
        with self.engine.begin() as c:
            actuel = c.execute(select(projets.c.modifie_le).where(projets.c.cle == ligne["cle"])).first()
            if actuel and actuel[0] >= ligne["modifie_le"]:
                return False
            if actuel:
                c.execute(update(projets).where(projets.c.cle == ligne["cle"]).values(**ligne))
            else:
                c.execute(insert(projets).values(**ligne))
        return True

    def a_envoyer(self) -> list[str]:
        q = select(projets.c.cle).where(
            or_(projets.c.synchronise_le.is_(None), projets.c.synchronise_le < projets.c.modifie_le))
        with self.engine.connect() as c:
            return [l[0] for l in c.execute(q)]

    def marquer_envoye(self, cle: str, modifie_le: str) -> None:
        with self.engine.begin() as c:
            c.execute(update(projets).where(projets.c.cle == cle).values(synchronise_le=modifie_le))

    # ── Références ajoutées au référentiel REF ────────────────────────────

    CHAMPS_REF = ("cle", "ref", "designation", "nuance", "auteur", "modifie_le", "supprime")

    def enregistrer_reference(self, cle: str, ref: str, designation: str, nuance: str, auteur: str) -> None:
        """Ajoute ou remplace la référence d'un profil."""
        ligne = dict(cle=cle, ref=ref, designation=designation, nuance=nuance, auteur=auteur,
                     modifie_le=maintenant(), supprime=0, synchronise_le=None)
        with self.engine.begin() as c:
            if c.execute(select(references.c.cle).where(references.c.cle == cle)).first():
                c.execute(update(references).where(references.c.cle == cle).values(**ligne))
            else:
                c.execute(insert(references).values(**ligne))

    def references(self, tous: bool = False) -> list[dict]:
        """Références actives ; tous=True ajoute les retirées (pour la synchronisation)."""
        q = select(*[references.c[n] for n in self.CHAMPS_REF]).order_by(references.c.designation)
        if not tous:
            q = q.where(or_(references.c.supprime.is_(None), references.c.supprime == 0))
        with self.engine.connect() as c:
            return [dict(l._mapping, supprime=int(l.supprime or 0)) for l in c.execute(q)]

    def reference(self, cle: str) -> dict | None:
        return next((r for r in self.references() if r["cle"] == cle), None)

    def supprimer_reference(self, cle: str) -> bool:
        """Retire une référence ; la ligne reste pour propager la suppression."""
        with self.engine.begin() as c:
            res = c.execute(update(references).where(references.c.cle == cle).values(
                supprime=1, modifie_le=maintenant(), synchronise_le=None))
        return res.rowcount > 0

    def importer_reference(self, d: dict, synchronise: bool = False) -> bool:
        """Copie une référence venue de l'autre base si elle est plus récente."""
        ligne = {n: d.get(n) for n in self.CHAMPS_REF}
        if not ligne["cle"] or not ligne["ref"] or not ligne["modifie_le"]:
            raise ValueError("référence incomplète")
        ligne["supprime"] = 1 if ligne.get("supprime") else 0
        ligne["synchronise_le"] = ligne["modifie_le"] if synchronise else None
        with self.engine.begin() as c:
            actuel = c.execute(select(references.c.modifie_le).where(references.c.cle == ligne["cle"])).first()
            if actuel and actuel[0] >= ligne["modifie_le"]:
                return False
            if actuel:
                c.execute(update(references).where(references.c.cle == ligne["cle"]).values(**ligne))
            else:
                c.execute(insert(references).values(**ligne))
        return True

    def references_a_envoyer(self) -> list[dict]:
        q = select(*[references.c[n] for n in self.CHAMPS_REF]).where(
            or_(references.c.synchronise_le.is_(None), references.c.synchronise_le < references.c.modifie_le))
        with self.engine.connect() as c:
            return [dict(l._mapping) for l in c.execute(q)]

    def marquer_reference_envoyee(self, cle: str, modifie_le: str) -> None:
        with self.engine.begin() as c:
            c.execute(update(references).where(references.c.cle == cle).values(synchronise_le=modifie_le))

    # ── Contrôles CND ──────────────────────────────────────────────────────

    CHAMPS_CND = [c.name for c in controles_cnd.columns if c.name != "synchronise_le"]
    JSON_CND = ("controles", "resultat", "resume")

    def enregistrer_controle(self, ident: str | None, auteur: str, **champs) -> str:
        """Enregistre un contrôle. Avec l'ident d'un contrôle du même projet : le met à
        jour (il garde son auteur et sa date de création) ; sinon en crée un nouveau."""
        quand = maintenant()
        for k in self.JSON_CND:
            champs[k] = json.dumps(champs[k], ensure_ascii=False)
        with self.engine.begin() as c:
            if ident and c.execute(update(controles_cnd).where(
                    controles_cnd.c.id == ident, controles_cnd.c.projet == champs["projet"],
                    controles_cnd.c.supprime == 0).values(modifie_le=quand, synchronise_le=None, **champs)).rowcount:
                return ident
            ident = uuid.uuid4().hex
            c.execute(insert(controles_cnd).values(
                id=ident, auteur=auteur, cree_le=quand, modifie_le=quand, supprime=0, **champs))
        return ident

    def controles(self) -> list[dict]:
        """Contrôles enregistrés, du plus récent au plus ancien (sans le détail)."""
        noms = [n for n in self.CHAMPS_CND if n not in ("controles", "resultat", "supprime")]
        q = select(*[controles_cnd.c[n] for n in noms], controles_cnd.c.synchronise_le).where(
            controles_cnd.c.supprime == 0).order_by(controles_cnd.c.modifie_le.desc())
        with self.engine.connect() as c:
            lignes = [dict(l._mapping) for l in c.execute(q)]
        for l in lignes:
            l["resume"] = json.loads(l["resume"] or "{}")
            l["en_attente"] = not self.en_ligne and (l.pop("synchronise_le") or "") < l["modifie_le"]
        return lignes

    def exporter_controle(self, ident: str) -> dict | None:
        """La ligne complète, supprimée ou non (synchronisation)."""
        with self.engine.connect() as c:
            l = c.execute(select(*[controles_cnd.c[n] for n in self.CHAMPS_CND]).where(
                controles_cnd.c.id == ident)).first()
        return dict(l._mapping) if l else None

    def controle(self, ident: str) -> dict | None:
        """Un contrôle enregistré avec ses repères et son résultat."""
        d = self.exporter_controle(ident)
        if not d or d.pop("supprime"):
            return None
        for k in self.JSON_CND:
            d[k] = json.loads(d[k] or "null")
        return d

    def supprimer_controle(self, ident: str) -> bool:
        """Supprime un contrôle ; une ligne vidée reste pour propager la suppression."""
        with self.engine.begin() as c:
            return c.execute(update(controles_cnd).where(
                controles_cnd.c.id == ident, controles_cnd.c.supprime == 0).values(
                supprime=1, controles=None, resultat=None, resume=None,
                modifie_le=maintenant(), synchronise_le=None)).rowcount > 0

    def versions_controles(self) -> dict[str, str]:
        with self.engine.connect() as c:
            return dict(tuple(l) for l in c.execute(select(controles_cnd.c.id, controles_cnd.c.modifie_le)))

    def importer_controle(self, d: dict, synchronise: bool = False) -> bool:
        """Copie un contrôle venu de l'autre base s'il est plus récent."""
        ligne = {n: d.get(n) for n in self.CHAMPS_CND}
        if not ligne["id"] or not ligne["modifie_le"]:
            raise ValueError("contrôle incomplet")
        ligne["supprime"] = 1 if ligne["supprime"] else 0
        if not ligne["supprime"]:
            for k in self.JSON_CND:
                json.loads(ligne[k])  # refusé si illisible
        ligne["synchronise_le"] = ligne["modifie_le"] if synchronise else None
        with self.engine.begin() as c:
            actuel = c.execute(select(controles_cnd.c.modifie_le).where(controles_cnd.c.id == ligne["id"])).first()
            if actuel and actuel[0] >= ligne["modifie_le"]:
                return False
            if actuel:
                c.execute(update(controles_cnd).where(controles_cnd.c.id == ligne["id"]).values(**ligne))
            else:
                c.execute(insert(controles_cnd).values(**ligne))
        return True

    def controles_a_envoyer(self) -> list[str]:
        q = select(controles_cnd.c.id).where(or_(
            controles_cnd.c.synchronise_le.is_(None), controles_cnd.c.synchronise_le < controles_cnd.c.modifie_le))
        with self.engine.connect() as c:
            return [l[0] for l in c.execute(q)]

    def marquer_controle_envoye(self, ident: str, modifie_le: str) -> None:
        with self.engine.begin() as c:
            c.execute(update(controles_cnd).where(controles_cnd.c.id == ident).values(synchronise_le=modifie_le))

    # ── Réglages du poste ──────────────────────────────────────────────────

    def reglage(self, cle: str, defaut: str = "") -> str:
        with self.engine.connect() as c:
            l = c.execute(select(reglages.c.valeur).where(reglages.c.cle == cle)).first()
        return l[0] if l and l[0] is not None else defaut

    def regler(self, cle: str, valeur: str) -> None:
        with self.engine.begin() as c:
            if c.execute(select(reglages.c.cle).where(reglages.c.cle == cle)).first():
                c.execute(update(reglages).where(reglages.c.cle == cle).values(valeur=valeur))
            else:
                c.execute(insert(reglages).values(cle=cle, valeur=valeur))
