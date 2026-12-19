"""Lecture des rapports de contrôle CND (PDF scannés) et comparaison avec les OF.

Les rapports ITC sont des scans : chaque page est une image. On en extrait le
texte par OCR local (RapidOCR, sans internet), puis :

- le type de contrôle : VT (visuel), PT (ressuage), MT (magnétoscopie) ;
- le n° de PV (026.ITC.035.VT.001/001…) ;
- le projet (« 2685 CLEMESSY ») ;
- les repères contrôlés : colonne « Repère de la pièce » d'un PV VT (avec le
  résultat coché : conforme / non conforme / conforme après réparation), ou
  « Repère n° » d'un PV PT / MT.

La comparaison rapproche chaque repère contrôlé des repères des OF enregistrés,
sans les préfixes projet / OF : « 164-BD5-4 » et « 2685-164-BD5-4 » donnent
« BD5-4 », « BD-0017 » donne « BD17 ».
"""

from __future__ import annotations

import io
import os
import re
from collections import Counter
from dataclasses import asdict, dataclass, field

RE_REPERE = re.compile(r"(?:\d+-)*[A-Z]{1,4}-?\d+(?:-\d+)*")
RE_MATIERE = re.compile(r"S\d{3}(?:JR|J0|J2)?|S\d{1,2}")  # S275, S275JR, et soudures S1…S4
RE_PV = re.compile(r"\d{3}\.[A-Z]{2,5}\.\d{3}\.(?:VT|PT|MT|UT|RT)\.\d{3}[./]\d{2,3}", re.I)

_OCR = None


def ocr_disponible() -> bool:
    if os.environ.get("SOMACHAME_OCR") == "0":  # force la lecture dans le navigateur
        return False
    try:
        import rapidocr_onnxruntime  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def _moteur():
    global _OCR
    if _OCR is None:
        from rapidocr_onnxruntime import RapidOCR

        _OCR = RapidOCR()
    return _OCR


def _simple(t: str) -> str:
    return re.sub(r"\s+", "", t or "").upper()


def cle_repere(repere: str) -> str:
    """Repère sans préfixes numériques ni zéros de tête : « 2685-164-BD-0017 » → « BD17 »."""
    r = _simple(repere)
    r = re.sub(r"^(?:\d+-)+", "", r)
    m = re.match(r"^([A-Z]+)-?0*(\d+)(.*)$", r)
    return f"{m.group(1)}{m.group(2)}{m.group(3)}" if m else r


def prefixe_of(repere: str) -> str | None:
    """« 164-BD5-4 » → « 164 » (n° d'OF écrit devant le repère), sinon None."""
    m = re.match(r"^(?:(\d{4})-)?(\d{2,4})-[A-Z]", _simple(repere))
    return m.group(2) if m else None


# ───────────────────────────── Lecture du PDF ─────────────────────────────


def pages_images(pdf: bytes):
    """Images des pages d'un PDF scanné (une grande image par page)."""
    from pypdf import PdfReader

    lecteur = PdfReader(io.BytesIO(pdf))
    for page in lecteur.pages:
        images = page.images
        if not images:
            yield None
            continue
        img = max(images, key=lambda i: len(i.data)).image.convert("RGB")
        img.thumbnail((1600, 1600))
        yield img


def nombre_pages(pdf: bytes) -> int:
    from pypdf import PdfReader

    return len(PdfReader(io.BytesIO(pdf)).pages)


@dataclass
class Boite:
    texte: str
    x: float
    y: float


@dataclass
class RepereControle:
    repere: str
    page: int
    type: str                 # VT / PT / MT
    pv: str = ""
    resultat: str = ""        # conforme / non_conforme / conforme_apres_reparation / ""


@dataclass
class PageLue:
    numero: int
    type: str = ""
    pv: str = ""
    projet: str = ""          # n° de projet lu sur la page (ex. 2685)
    projet_libelle: str = ""  # ex. « 2685 CLEMESSY »
    reperes: list[RepereControle] = field(default_factory=list)


def _boites(img) -> list[Boite]:
    import numpy as np

    res, _ = _moteur()(np.array(img)[:, :, ::-1])
    out = []
    for b, t, _c in res or []:
        out.append(Boite(t.strip(), sum(p[0] for p in b) / 4, sum(p[1] for p in b) / 4))
    return out


def _type_page(textes: str) -> str:
    t = _simple(textes)
    if "MAGNETOSCOPIE" in t or ".MT." in t:
        return "MT"
    if "RESSUAGE" in t or "PENETRANT" in t or ".PT." in t:
        return "PT"
    if "VISUEL" in t or "(VT)" in t or ".VT." in t:
        return "VT"
    return ""


RE_PROFIL = re.compile(r"(?:HE[ABM]|IPE|IPN|UPN|UPE|UAP|PL|TN|TR|ROND|L)\d")


def _est_repere(t: str, court: bool = False) -> bool:
    """Repère de pièce. court=True accepte aussi « PR1 », « P4 » (colonne repère d'un PV VT)."""
    s = _simple(t).strip(".:;")
    if bool(RE_REPERE.fullmatch(s)) and not RE_MATIERE.fullmatch(s) and "-" in s or bool(
            re.fullmatch(r"[A-Z]{1,4}\d+-\d+", s)):
        return True
    return court and bool(re.fullmatch(r"[A-Z]{1,4}\d{1,3}", s)) and not RE_MATIERE.fullmatch(s) \
        and not RE_PROFIL.match(s)


def _resultat_coche(img, y: float, colonnes: dict[str, float]) -> str:
    """Colonne cochée (X) sur la ligne y : la case la plus sombre, si elle l'est assez."""
    gris = img.convert("L")
    scores = {}
    for nom, x in colonnes.items():
        zone = gris.crop((int(x - 14), int(y - 10), int(x + 14), int(y + 10)))
        px = zone.tobytes()
        scores[nom] = sum(1 for v in px if v < 160) / max(len(px), 1)
    classes = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    (nom, score), autre = classes[0], classes[1][1]
    return nom if score > 0.05 and score > 2 * autre else ""


def lire_page(img, numero: int) -> PageLue:
    boites = _boites(img)
    textes = " ".join(b.texte for b in boites)
    page = PageLue(numero, _type_page(textes))

    for b in boites:
        m = RE_PV.search(_simple(b.texte))
        if m:
            page.pv = m.group(0)
            break
    m = re.search(r"(\d{4})\s*([A-Z][A-Z ]{3,})", next((b.texte for b in boites if re.search(r"\d{4}\s*[A-Z]{4}", b.texte)), ""))
    if m:
        page.projet, page.projet_libelle = m.group(1), f"{m.group(1)} {m.group(2).strip()}"

    if page.type == "VT":
        entete = next((b for b in boites if "REPERE" in _simple(b.texte) and "PIECE" in _simple(b.texte)), None)
        fin = next((b.y for b in boites if _simple(b.texte).startswith("DESIGNATIONDESDEFAUTS")), 1e9)
        colonnes = {}
        for b in boites:
            s = re.sub(r"[^A-Z]", "", _simple(b.texte))
            # Tolère les fautes d'OCR (« Confome », « Nonconfome »…).
            if re.match(r"^CO[NM]F\w{0,4}APR", s):
                colonnes.setdefault("conforme_apres_reparation", b.x)
            elif re.fullmatch(r"NONCO[NM]F\w{1,4}", s):
                colonnes.setdefault("non_conforme", b.x)
            elif re.fullmatch(r"CO[NM]F[OR]{0,2}[MN]E?", s) or s == "CONFORME":
                colonnes.setdefault("conforme", b.x)
        y0 = entete.y if entete else 0
        x_max = (min(colonnes.values()) - 40) if colonnes else 1e9
        # Repères courts (« PR1 ») seulement sous l'entête « Repère de la pièce ».
        x_col = entete.x + 150 if entete else 0
        for b in sorted(boites, key=lambda b: b.y):
            if y0 < b.y < fin and b.x < x_max and _est_repere(b.texte, court=b.x < x_col):
                res = _resultat_coche(img, b.y, colonnes) if len(colonnes) == 3 else ""
                page.reperes.append(RepereControle(_simple(b.texte).strip(".:;"), numero, "VT", page.pv, res))
    elif page.type in ("PT", "MT"):
        for i, b in enumerate(boites):
            if re.match(r"^REP[EÈ]REN", _simple(b.texte)):
                # la valeur est la boîte la plus proche à droite, sur la même ligne
                voisines = [c for c in boites if c is not b and abs(c.y - b.y) < 25 and c.x > b.x and _est_repere(c.texte)]
                if voisines:
                    c = min(voisines, key=lambda c: c.x)
                    page.reperes.append(RepereControle(_simple(c.texte), numero, page.type, page.pv))
                break
    return page


def lire_rapport(pdf: bytes, progression=None) -> list[PageLue]:
    """Lit toutes les pages ; progression(numéro, total) est appelée après chaque page."""
    total = nombre_pages(pdf)
    pages = []
    for i, img in enumerate(pages_images(pdf), start=1):
        pages.append(lire_page(img, i) if img is not None else PageLue(i))
        if progression:
            progression(i, total, pages[-1])
    return pages


def projet_du_rapport(pages: list[PageLue]) -> tuple[str, str]:
    """N° de projet le plus fréquent dans le rapport, et son libellé."""
    compte = Counter(p.projet for p in pages if p.projet)
    if not compte:
        return "", ""
    numero = compte.most_common(1)[0][0]
    libelle = next(p.projet_libelle for p in pages if p.projet == numero)
    return numero, libelle


# ───────────────────────────── Comparaison avec les OF ─────────────────────────────


@dataclass
class RepereOF:
    repere: str
    code_affaire: str
    num_of: str
    designation: str
    niveau: str   # assemblage / piece
    poids: float = 0.0   # poids unitaire (kg)
    qte: float = 1.0     # quantité dans l'OF


SEUIL_POIDS = 0.20   # poids contrôlé exigé : 20 % du poids total du projet


def _pieces_controlees(controles: list[dict]) -> int:
    """Nombre de pièces d'un même repère contrôlées : le plus grand nombre de
    contrôles d'un même type (5 PV VT sur BD1-2 = 5 pièces ; VT + PT sur la même
    pièce = 1)."""
    par_type = Counter(c.get("type") or "saisi" for c in controles)
    return max(par_type.values()) if par_type else 0


def comparer(controles: list[dict], reperes_of: list[RepereOF], projet: str) -> dict:
    """Rapproche les repères contrôlés des repères des OF.

    statut : trouve (dans un OF du projet) / autre_projet (seulement dans un OF
    d'un autre projet) / absent (dans aucun OF enregistré).
    """
    index: dict[str, list[RepereOF]] = {}
    for r in reperes_of:
        index.setdefault(cle_repere(r.repere), []).append(r)
    lignes = []
    for c in controles:
        cle = cle_repere(c["repere"])
        trouves = index.get(cle, [])
        du_projet = [r for r in trouves if r.code_affaire == projet]
        of_indique = prefixe_of(c["repere"])
        if of_indique and du_projet:
            meme_of = [r for r in du_projet if r.num_of == of_indique]
            du_projet = meme_of or du_projet
        if du_projet:
            statut, refs = "trouve", du_projet
        elif trouves:
            statut, refs = "autre_projet", trouves
        else:
            statut, refs = "absent", []
        lignes.append({
            **c,
            "cle": cle,
            "statut": statut,
            "of_indique": of_indique,
            "of": [asdict(r) for r in refs[:5]],
        })
    assemblages = {cle_repere(r.repere): r for r in reperes_of if r.code_affaire == projet and r.niveau == "assemblage"}
    controles_cles = {cle_repere(c["repere"]) for c in controles}
    non_controles = [asdict(r) for k, r in sorted(assemblages.items()) if k not in controles_cles]

    # Poids : total du projet = somme des assemblages (liste d'expédition) ;
    # poids contrôlé = poids unitaire × pièces contrôlées (au plus la quantité de l'OF).
    total = sum(r.poids * (r.qte or 1) for r in assemblages.values())
    if not total:
        total = sum(r.poids * (r.qte or 1) for r in reperes_of if r.code_affaire == projet)
    poids: dict[str, dict] = {}
    for cle in dict.fromkeys(l["cle"] for l in lignes):
        groupe = [l for l in lignes if l["cle"] == cle]
        if groupe[0]["statut"] != "trouve":
            continue
        ref = next((o for o in groupe[0]["of"] if o["niveau"] == "assemblage"), groupe[0]["of"][0])
        qte_of = ref["qte"] or 1
        pieces = min(_pieces_controlees(groupe), int(qte_of) if qte_of >= 1 else 1)
        poids[cle] = {"unitaire": ref["poids"], "qte_of": qte_of, "pieces": pieces,
                      "controle": round(ref["poids"] * pieces, 2)}
    controle = round(sum(p["controle"] for p in poids.values()), 2)
    taux = controle / total if total else 0.0
    return {
        "lignes": lignes,
        "non_controles": non_controles,
        "poids": poids,
        "poids_resume": {
            "total": round(total, 2),
            "controle": controle,
            "taux": round(taux, 4),
            "seuil": SEUIL_POIDS,
            "atteint": bool(total) and taux >= SEUIL_POIDS,
            "manque": round(max(0.0, SEUIL_POIDS * total - controle), 2),
        },
        "resume": {
            "controles": len(lignes),
            "trouves": sum(1 for l in lignes if l["statut"] == "trouve"),
            "autre_projet": sum(1 for l in lignes if l["statut"] == "autre_projet"),
            "absents": sum(1 for l in lignes if l["statut"] == "absent"),
            "assemblages_projet": len(assemblages),
            "assemblages_controles": len(assemblages) - len(non_controles),
        },
    }
