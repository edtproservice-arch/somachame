"""Comptes utilisateurs : mots de passe et jetons de session.

* Mots de passe : PBKDF2-SHA256 salé (bibliothèque standard), jamais en clair.
* Jetons : « données.signature » signés HMAC-SHA256, valables 30 jours. Le
  compte est revérifié en base à chaque requête : un compte désactivé perd
  l'accès immédiatement.

Les comptes vivent dans la base en ligne. Sur le poste, la table
`utilisateurs` sert de cache : elle garde l'empreinte du mot de passe de
ceux qui se sont connectés une fois en ligne, pour se reconnecter sans
internet.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time

from sqlalchemy import Boolean, Column, String, Table, Text, insert, select, update

from stockage import maintenant, meta

utilisateurs = Table(
    "utilisateurs", meta,
    Column("identifiant", String(60), primary_key=True),
    Column("nom", Text),
    Column("mot_de_passe", Text),   # pbkdf2_sha256$itérations$sel$empreinte
    Column("role", String(20)),     # admin | utilisateur
    Column("actif", Boolean, default=True),
    Column("cree_le", String(32)),
)

ROLES = ("admin", "utilisateur")
ITERATIONS = 240_000
DUREE_JETON = 30 * 24 * 3600


# ── Mots de passe ──────────────────────────────────────────────────────────


def hacher(mot_de_passe: str) -> str:
    sel = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", mot_de_passe.encode(), sel.encode(), ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${sel}${h.hex()}"


def verifier(mot_de_passe: str, empreinte: str | None) -> bool:
    try:
        _, iterations, sel, attendu = (empreinte or "").split("$")
        h = hashlib.pbkdf2_hmac("sha256", mot_de_passe.encode(), sel.encode(), int(iterations))
    except ValueError:
        return False
    return hmac.compare_digest(h.hex(), attendu)


def mot_de_passe_valide(mdp: str) -> str | None:
    """Message d'erreur si le mot de passe est trop faible, sinon None."""
    return "Mot de passe : 8 caractères minimum." if len(mdp or "") < 8 else None


# ── Jetons ─────────────────────────────────────────────────────────────────


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def creer_jeton(secret: str, identifiant: str) -> str:
    corps = _b64(json.dumps({"u": identifiant, "exp": int(time.time()) + DUREE_JETON}).encode())
    signature = _b64(hmac.new(secret.encode(), corps.encode(), hashlib.sha256).digest())
    return f"{corps}.{signature}"


def lire_jeton(secret: str, jeton: str) -> str | None:
    """Identifiant porté par un jeton valide et non expiré, sinon None."""
    try:
        corps, signature = jeton.split(".")
        attendu = _b64(hmac.new(secret.encode(), corps.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, attendu):
            return None
        d = json.loads(base64.urlsafe_b64decode(corps + "=" * (-len(corps) % 4)))
        return d["u"] if d.get("exp", 0) > time.time() else None
    except (ValueError, KeyError, TypeError):
        return None


# ── Accès à la table ───────────────────────────────────────────────────────


class Comptes:
    def __init__(self, stockage):
        self.s = stockage
        self.engine = stockage.engine

    def secret(self, defaut: str = "") -> str:
        """Clé de signature des jetons : SOMACHAME_SECRET, sinon tirée une fois et gardée en base."""
        if defaut:
            return defaut
        s = self.s.reglage("secret_jetons")
        if not s:
            try:
                self.s.regler("secret_jetons", secrets.token_hex(32))
            except Exception:  # noqa: BLE001 — une autre instance l'a créée au même moment
                pass
            s = self.s.reglage("secret_jetons")
        return s

    @staticmethod
    def public(u: dict | None) -> dict | None:
        return u and {k: u[k] for k in ("identifiant", "nom", "role", "actif", "cree_le")}

    def trouver(self, identifiant: str) -> dict | None:
        with self.engine.connect() as c:
            l = c.execute(select(utilisateurs).where(utilisateurs.c.identifiant == identifiant.strip().lower())).first()
        return dict(l._mapping) if l else None

    def lister(self) -> list[dict]:
        with self.engine.connect() as c:
            return [self.public(dict(l._mapping)) for l in c.execute(select(utilisateurs).order_by(utilisateurs.c.identifiant))]

    def nombre(self) -> int:
        with self.engine.connect() as c:
            return len(c.execute(select(utilisateurs.c.identifiant)).all())

    def creer(self, identifiant: str, nom: str, mot_de_passe: str, role: str = "utilisateur") -> dict:
        identifiant = identifiant.strip().lower()
        if not identifiant or not identifiant.replace(".", "").replace("-", "").replace("_", "").isalnum():
            raise ValueError("Identifiant : lettres, chiffres, point, tiret ou soulignement.")
        if role not in ROLES:
            raise ValueError("Rôle inconnu.")
        if (err := mot_de_passe_valide(mot_de_passe)):
            raise ValueError(err)
        if self.trouver(identifiant):
            raise ValueError(f"L'identifiant « {identifiant} » existe déjà.")
        with self.engine.begin() as c:
            c.execute(insert(utilisateurs).values(
                identifiant=identifiant, nom=nom.strip() or identifiant, mot_de_passe=hacher(mot_de_passe),
                role=role, actif=True, cree_le=maintenant()))
        return self.public(self.trouver(identifiant))

    def modifier(self, identifiant: str, **champs) -> dict:
        u = self.trouver(identifiant)
        if not u:
            raise LookupError("Utilisateur introuvable.")
        valeurs = {}
        if champs.get("nom") is not None:
            valeurs["nom"] = str(champs["nom"]).strip() or u["identifiant"]
        if champs.get("role") is not None:
            if champs["role"] not in ROLES:
                raise ValueError("Rôle inconnu.")
            valeurs["role"] = champs["role"]
        if champs.get("actif") is not None:
            valeurs["actif"] = bool(champs["actif"])
        if champs.get("mot_de_passe"):
            if (err := mot_de_passe_valide(champs["mot_de_passe"])):
                raise ValueError(err)
            valeurs["mot_de_passe"] = hacher(champs["mot_de_passe"])
        # Toujours au moins un administrateur actif.
        perd_admin = u["role"] == "admin" and u["actif"] and (
            valeurs.get("role", "admin") != "admin" or valeurs.get("actif", True) is False)
        if perd_admin and self._admins_actifs() <= 1:
            raise ValueError("Il doit rester au moins un administrateur actif.")
        if valeurs:
            with self.engine.begin() as c:
                c.execute(update(utilisateurs).where(utilisateurs.c.identifiant == u["identifiant"]).values(**valeurs))
        return self.public(self.trouver(identifiant))

    def _admins_actifs(self) -> int:
        with self.engine.connect() as c:
            return len(c.execute(select(utilisateurs.c.identifiant).where(
                utilisateurs.c.role == "admin", utilisateurs.c.actif.is_(True))).all())

    def authentifier(self, identifiant: str, mot_de_passe: str) -> dict | None:
        u = self.trouver(identifiant)
        if u and u["actif"] and verifier(mot_de_passe, u["mot_de_passe"]):
            return u
        return None

    def memoriser(self, utilisateur: dict, mot_de_passe: str) -> None:
        """Poste : garde un compte vérifié en ligne, pour se reconnecter hors ligne."""
        ligne = {"nom": utilisateur.get("nom"), "role": utilisateur.get("role", "utilisateur"),
                 "actif": True, "mot_de_passe": hacher(mot_de_passe)}
        ident = utilisateur["identifiant"]
        with self.engine.begin() as c:
            if c.execute(select(utilisateurs.c.identifiant).where(utilisateurs.c.identifiant == ident)).first():
                c.execute(update(utilisateurs).where(utilisateurs.c.identifiant == ident).values(**ligne))
            else:
                c.execute(insert(utilisateurs).values(identifiant=ident, cree_le=maintenant(), **ligne))

    def oublier(self, identifiant: str) -> None:
        """Poste : le site a refusé ce compte (désactivé, mot de passe changé)."""
        with self.engine.begin() as c:
            c.execute(update(utilisateurs).where(utilisateurs.c.identifiant == identifiant)
                      .values(actif=False, mot_de_passe=None))
