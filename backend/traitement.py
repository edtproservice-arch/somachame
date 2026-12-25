"""Transformation d'un Ordre de Fabrication (OF) en deux canevas d'import Odoo.

Entrée : le classeur « Ordre de fabrication OF;xxxx » (feuilles DONNEES,
Liste Expédition, Liste Assemblage, Liste Débitage).

Sorties :
  - CANVA DE PRODUIT    : les articles D/ A/ S/ F/ P/ à créer ;
  - CANVA NOMECLATURE   : les nomenclatures (débitage → assemblage → soudage
                          → finition → peinture).

Les règles reproduisent les formules des canevas Excel d'origine, mais les
valeurs sont écrites CALCULÉES : un fichier produit par openpyxl n'a pas de
valeur en cache pour ses formules, et l'import Odoo lirait des cellules vides.
"""

from __future__ import annotations

import io
import re
import unicodedata
import warnings
from dataclasses import dataclass, field, replace
from pathlib import Path

from copy import copy

from openpyxl import Workbook, load_workbook
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.worksheet.datavalidation import DataValidation

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")

MODELES = Path(__file__).parent / "modeles"
CANEVAS_NOMENCLATURE = MODELES / "CANVA NOMECLATURE.xlsx"
CANEVAS_PRODUIT = MODELES / "CANVA DE PRODUIT.xlsx"

CATEGORIES = [
    "Produit Fini / Bandeaux / Faîtières",
    "Produit Fini / Charpente de complexité faible",
    "Produit Fini / Charpente de complexité moyenne",
    "Produit Fini / Charpente de complexité très élevée",
    "Produit Fini / Charpente de complexité élevée",
    "Produit Fini / Chaudronnerie",
    "Produit Fini / Chéneaux",
    "Produit Fini / Descentes EP (eaux pluviales)",
    "Produit Fini / Divers / Accessoires",
    "Produit Fini / Garde-corps",
    "Produit Fini / Tuyauterie",
    "Produit Fini / Tôles larmées",
    "Produit Fini / Échelles",
]


class ErreurOF(ValueError):
    """Le classeur fourni n'a pas la forme attendue d'un OF."""


# ───────────────────────────── Lecture de l'OF ─────────────────────────────


def _norm(texte) -> str:
    """Minuscules, sans accents, espaces réduits — pour comparer des libellés."""
    if texte is None:
        return ""
    s = unicodedata.normalize("NFKD", str(texte))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip().lower()


def _nombre(v):
    """Nombre si la cellule en contient un, sinon la valeur telle quelle."""
    if isinstance(v, (int, float)) or v is None:
        return v
    s = str(v).strip().replace(",", ".")
    try:
        f = float(s)
        return int(f) if f.is_integer() else f
    except ValueError:
        return v


def _texte(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


# Correspondance « libellé d'en-tête normalisé » → clé interne.
COLONNES = {
    "repere": "repere",
    "profil": "profil",
    "qte": "qte",
    "quantite": "qte",
    "qualite": "qualite",
    "long.": "long",
    "long": "long",
    "surface": "surface",
    "poids": "poids",
    "p, u": "poids",
    "p,u": "poids",
    "pds tot": "pds_tot",
    "p tot": "pds_tot",
    "p, t": "pds_tot",
    "p,t": "pds_tot",
    "designation": "designation",
}


@dataclass
class Ligne:
    repere: str
    profil: str = ""
    qte: float = 0
    qualite: str = ""
    long: float | None = None
    surface: float | None = None
    poids: float | None = None
    pds_tot: float | None = None
    designation: str = ""
    # Mise en forme de la ligne dans l'OF : {champ: style de la cellule} et hauteur.
    style: dict | None = field(default=None, repr=False, compare=False)
    hauteur: float | None = field(default=None, repr=False, compare=False)


@dataclass
class DonneesOF:
    client: str = ""
    projet: str = ""
    code_affaire: str = ""
    num_of: str = ""
    revision: str = ""
    designation: str = ""
    date: str = ""
    num_plans: str = ""
    dessinateur: str = ""
    expedition: list[Ligne] = field(default_factory=list)
    assemblage: list[Ligne] = field(default_factory=list)
    debitage: list[Ligne] = field(default_factory=list)
    alertes: list[str] = field(default_factory=list)  # anomalies de l'OF corrigées à la lecture

    @property
    def sans_assemblage(self) -> bool:
        """OF avec seulement Liste Expédition et Liste Débitage (Liste Assemblage absente ou masquée)."""
        return not self.assemblage


def _feuille(wb, *prefixes):
    for ws in wb.worksheets:
        n = _norm(ws.title)
        if any(n.startswith(p) for p in prefixes):
            return ws
    return None


def _lire_liste(ws) -> list[Ligne]:
    """Lit un tableau « Repère | Profil | … » : en-tête repéré par « Repère »."""
    entete_ligne, carte = None, {}
    for row in ws.iter_rows(min_row=1, max_row=40):
        if _norm(row[0].value) == "repere":
            entete_ligne = row[0].row
            for c in row:
                cle = COLONNES.get(_norm(c.value))
                if cle and cle not in carte:
                    carte[cle] = c.column - 1
            break
    if entete_ligne is None or "repere" not in carte:
        raise ErreurOF(f"En-tête « Repère » introuvable dans la feuille « {ws.title} ».")

    lignes = []
    for cellules in ws.iter_rows(min_row=entete_ligne + 1):
        row = [c.value for c in cellules]
        rep = _texte(row[carte["repere"]]) if carte["repere"] < len(row) else ""
        if not rep or _norm(rep).startswith("total"):
            continue
        val = {k: (row[i] if i < len(row) else None) for k, i in carte.items()}
        style = {k: _style_cellule(cellules[i]) for k, i in carte.items() if i < len(cellules)}
        lignes.append(
            Ligne(
                repere=rep,
                profil=_texte(val.get("profil")),
                qte=_nombre(val.get("qte")) or 0,
                qualite=_texte(val.get("qualite")),
                long=_nombre(val.get("long")),
                surface=_nombre(val.get("surface")),
                poids=_nombre(val.get("poids")),
                pds_tot=_nombre(val.get("pds_tot")),
                designation=_texte(val.get("designation")),
                style=style,
                hauteur=ws.row_dimensions[cellules[0].row].height,
            )
        )
    return lignes


def _style_cellule(c) -> dict:
    """Style d'une cellule (police, fond, bordure…).

    Les objets de style d'openpyxl sont immuables et partagés : on prend
    directement ceux du classeur source au lieu de les copier — la copie
    profonde coûtait plusieurs secondes par OF.
    """
    st = getattr(c, "_style", None)
    if st is None:  # cellule vide sans style propre
        return {}
    wb = c.parent.parent
    return {
        "font": wb._fonts[st.fontId], "fill": wb._fills[st.fillId], "border": wb._borders[st.borderId],
        "alignment": wb._alignments[st.alignmentId], "number_format": c.number_format,
        "protection": wb._protections[st.protectionId],
    }


CHAMPS_LISTE = ["repere", "profil", "qte", "qualite", "long", "surface", "poids", "pds_tot", "designation"]


def _est_gris(ligne: "Ligne") -> bool:
    """Ligne grise dans l'OF (fond de la cellule Repère) — à défaut, entête sans désignation."""
    st = (ligne.style or {}).get("repere")
    if st:
        f = st["fill"]
        return bool(f.fill_type) and str(f.fgColor.rgb).upper().endswith("C0C0C0")
    return not ligne.designation


def _appliquer_style_lignes(ws, lignes_source: list["Ligne"], premiere_ligne: int = 2, premiere_colonne: int = 1):
    """Recopie la mise en forme des lignes de l'OF sur 9 colonnes (A:I par défaut)."""
    for i, src in enumerate(lignes_source):
        if not src.style:
            continue
        r = premiere_ligne + i
        for j, champ in enumerate(CHAMPS_LISTE, start=premiere_colonne):
            st = src.style.get(champ)
            if not st:
                continue
            c = ws.cell(r, j)
            for attr, v in st.items():
                setattr(c, attr, v)
        if src.hauteur:
            ws.row_dimensions[r].height = src.hauteur


def lire_of(contenu: bytes) -> DonneesOF:
    try:
        wb = load_workbook(io.BytesIO(contenu), data_only=True)
    except Exception as e:  # fichier corrompu, pas un xlsx…
        raise ErreurOF("Le fichier n'est pas un classeur Excel (.xlsx) lisible.") from e

    of = DonneesOF()
    ws = _feuille(wb, "donnees")
    if ws is not None:
        champs = {
            "client": "client",
            "projet": "projet",
            "code affaire": "code_affaire",
            "n° of": "num_of",
            "no of": "num_of",
            "revision of": "revision",
            "designation of": "designation",
            "date": "date",
            "n° plans": "num_plans",
            "dessinateur": "dessinateur",
        }
        for a, b in ws.iter_rows(min_col=1, max_col=2, values_only=True):
            cle = champs.get(_norm(a))
            if cle and b is not None:
                v = b.strftime("%d/%m/%Y") if hasattr(b, "strftime") else _texte(b)
                setattr(of, cle, v)

    manquantes = []
    for attr, prefixes, nom in (
        ("expedition", ("liste expedition",), "Liste Expédition"),
        ("assemblage", ("liste assemblage",), "Liste Assemblage"),
        ("debitage", ("liste debitage", "liste de debit"), "Liste Débitage"),
    ):
        ws = _feuille(wb, *prefixes)
        if attr == "assemblage" and (ws is None or ws.sheet_state != "visible"):
            # OF sans assemblage. Une feuille masquée compte comme absente : elle garde
            # souvent les lignes d'un ancien OF (ex. OF 398, repères 55-…).
            continue
        if ws is None:
            manquantes.append(nom)
        else:
            setattr(of, attr, _lire_liste(ws))
            if attr == "assemblage" and not of.assemblage and of.expedition:
                # Feuille présente mais vide (ex. OF 394) : l'OF reste complet. Chaque repère
                # expédié est une pièce seule, comme un article à repère unique (entête + pièce).
                for l in of.expedition:
                    of.assemblage += [
                        replace(l, designation="", style={}),
                        replace(l, designation=l.designation or l.profil or l.repere, style={}),
                    ]
                of.alertes.append(
                    f"Liste Assemblage vide : les {len(of.expedition)} repères de la Liste Expédition sont traités "
                    "comme des pièces seules (soudage, finition, peinture) ; ASSEMBLAGE NOMENC est donc vide."
                )
    if manquantes:
        raise ErreurOF("Feuille(s) absente(s) de l'OF : " + ", ".join(manquantes) + ".")
    # Quantités collées une colonne trop à droite, sous « Qualité » (ex. OF 394).
    decalees = [l for l in of.debitage if not l.qte and re.fullmatch(r"\d+([.,]0+)?", l.qualite or "")]
    for l in decalees:
        l.qte, l.qualite = _nombre(l.qualite), ""
    if decalees:
        of.alertes.append(
            f"Liste Débitage : pour {len(decalees)} ligne(s), la quantité est dans la colonne « Qualité ». Elle a été "
            "reprise comme quantité ; la nuance manque dans l'OF."
        )
    if not of.debitage and not of.expedition:
        raise ErreurOF("L'OF ne contient aucune ligne de débitage ni d'expédition.")
    return of


# ───────────────────────────── Référentiel ─────────────────────────────


@dataclass
class RefArticle:
    ref: str
    designation: str
    nuance: str


def charger_referentiel(chemin: Path = CANEVAS_NOMENCLATURE) -> list[RefArticle]:
    wb = load_workbook(chemin, read_only=True, data_only=True)
    ws = wb["REF"]
    refs = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0 or not row or row[0] is None:
            continue
        refs.append(RefArticle(_texte(row[0]), _texte(row[1]), _texte(row[2])))
    wb.close()
    return refs


# ───────────────────────────── Règles de calcul ─────────────────────────────


def _est_tole(profil: str) -> bool:
    return profil.upper().startswith("PL")


def _dimensions_tole(profil: str):
    """« PL10*120 » → (10, 120). None si la forme n'est pas reconnue."""
    m = re.match(r"^PL\s*(\d+(?:[.,]\d+)?)\s*\*\s*(\d+(?:[.,]\d+)?)", profil, re.I)
    if not m:
        return None
    return tuple(_nombre(x) for x in m.groups())


def _formes_profil(profil: str) -> set[str]:
    """Écritures équivalentes d'un profil, normalisées.

    Le logiciel de DAO écrit une cornière à ailes égales « L60*6 », le
    référentiel « L60x60x6 » : on cherche les deux.
    """
    n = _norm(profil)
    formes = {n}
    m = re.match(r"^l\s*(\d+)\s*[*x]\s*(\d+)$", n)
    if m:
        a, e = m.groups()
        formes.add(f"l{a}x{a}x{e}")
    m = re.match(r"^l\s*(\d+)\s*[*x]\s*(\d+)\s*[*x]\s*(\d+)$", n)
    if m:
        formes.add("l{}x{}x{}".format(*m.groups()))
    return formes


def composant_debitage(ligne: Ligne, refs: list[RefArticle],
                       manuelles: dict[str, str] | None = None) -> tuple[str, bool]:
    """Matière première d'un repère de débitage, et si elle a été trouvée.

    Tôle  : « TN-ee » (épaisseur sur deux chiffres, comme le référentiel :
            TN-08, TN-10…).
    Profil : la référence dont la DÉSIGNATION est le profil — de la même nuance
             si elle existe, sinon la première (comme le MATCH du canevas).
    """
    if _est_tole(ligne.profil):
        dim = _dimensions_tole(ligne.profil)
        ep = dim[0] if dim else ligne.profil[2:4].rstrip("*")
        ep_txt = f"{ep:02d}" if isinstance(ep, int) else str(ep)
        return f"TN-{ep_txt}", True
    if manuelles and _norm(ligne.profil) in manuelles:  # saisie dans l'interface
        return manuelles[_norm(ligne.profil)], True
    formes = _formes_profil(ligne.profil)
    candidats = [r for r in refs if _norm(r.designation) in formes]
    if not candidats:
        return ligne.profil, False
    meme_nuance = [r for r in candidats if _norm(r.nuance) == _norm(ligne.qualite)]
    return (meme_nuance or candidats)[0].ref, True


def suggestions_ref(profil: str, refs: list[RefArticle], nb: int = 8) -> list[dict]:
    """Références proches d'un profil absent de REF, pour aider la saisie.

    Même famille (lettres de tête, ex. « ROND » pour ROND18), classées par
    écart de dimension : ROND16 et ROND20 avant ROND10.
    """
    m = re.match(r"^([a-z]+)\s*(\d+(?:[.,]\d+)?)?", _norm(profil))
    if not m:
        return []
    famille, dim = m.group(1), _nombre(m.group(2)) if m.group(2) else None
    vus, trouves = set(), []
    for r in refs:
        d = re.match(r"^([a-z]+)\s*(\d+(?:[.,]\d+)?)?", _norm(r.designation))
        if not d or d.group(1) != famille or r.ref in vus:
            continue
        vus.add(r.ref)
        ecart = abs(_nombre(d.group(2)) - dim) if (dim is not None and d.group(2)) else 1e9
        trouves.append((ecart, r))
    trouves.sort(key=lambda x: x[0])
    return [{"ref": r.ref, "designation": r.designation, "nuance": r.nuance} for _, r in trouves[:nb]]


def surface_ou_longueur_totale(ligne: Ligne):
    q = ligne.qte or 0
    if _est_tole(ligne.profil):
        dim = _dimensions_tole(ligne.profil)
        if dim and isinstance(ligne.long, (int, float)):
            return round(dim[1] * ligne.long / 1_000_000 * q, 6)
        return None
    return ligne.long * q if isinstance(ligne.long, (int, float)) else None


def groupes_assemblage(lignes: list[Ligne]):
    """Découpe la liste d'assemblage en [(entête, [composants])].

    Une ligne SANS désignation est l'entête d'un assemblage (son « Profil » est
    alors le type : POTEAU, POUTRE…) ; les suivantes, avec désignation, en sont
    les pièces.
    """
    groupes = []
    for l in lignes:
        if not l.designation:
            groupes.append((l, []))
        elif groupes:
            groupes[-1][1].append(l)
    return groupes


# ───────────────────────────── Écriture Excel ─────────────────────────────

def _ecrire_table(ws, nom_table: str, entetes: list[str], lignes: list[list], extra_lignes: int = 0):
    """Remplit le tableau Excel existant d'une feuille du canevas original.

    En-têtes, style de tableau, polices, couleurs, formats de nombres, largeurs
    et mises en forme conditionnelles restent ceux du canevas : chaque cellule
    écrite prend le style de la ligne 2 de sa colonne. Le tableau est ensuite
    redimensionné au nombre de lignes, et ses formules de colonne retirées
    (les valeurs sont écrites calculées).
    """
    t = ws.tables[nom_table]
    c0, r0, c1, _ = range_boundaries(t.ref)
    ncol = c1 - c0 + 1
    entetes_canevas = [ws.cell(r0, c0 + j).value for j in range(ncol)]
    if [_norm(e) for e in entetes_canevas[: len(entetes)]] != [_norm(e) for e in entetes]:
        raise RuntimeError(f"Le canevas « {ws.title} » n'a plus les colonnes attendues : {entetes_canevas}")

    styles = [copy(ws.cell(r0 + 1, c0 + j)._style) for j in range(ncol)]
    hauteur = ws.row_dimensions[r0 + 1].height
    # Vider l'ancien contenu du tableau (formules d'exemple, lignes vides).
    for row in ws.iter_rows(min_row=r0 + 1, max_row=ws.max_row, min_col=c0, max_col=c1):
        for c in row:
            c.value = None
    for i, ligne in enumerate(lignes):
        r = r0 + 1 + i
        for j in range(ncol):
            c = ws.cell(r, c0 + j)
            v = ligne[j] if j < len(ligne) else None
            c.value = None if v == "" else v
            c._style = copy(styles[j])
        if hauteur:
            ws.row_dimensions[r].height = hauteur
    derniere = r0 + max(1, len(lignes))
    # Supprimer les lignes préformatées au-delà des données (en gardant les
    # cellules de paramètres hors tableau, ex. O1:O3).
    debut_sup = max(derniere + 1, r0 + 1 + extra_lignes)
    if ws.max_row >= debut_sup:
        ws.delete_rows(debut_sup, ws.max_row - debut_sup + 1)
    t.ref = f"{get_column_letter(c0)}{r0}:{get_column_letter(c1)}{derniere}"
    if t.autoFilter is not None:
        t.autoFilter.ref = t.ref
    for col in t.tableColumns:
        col.calculatedColumnFormula = None


def _octets(wb: Workbook) -> bytes:
    flux = io.BytesIO()
    wb.save(flux)
    return flux.getvalue()


@dataclass
class Parametres:
    code_projet: str = ""
    source: str = ""
    categorie: str = CATEGORIES[2]


def _liste_in_put(lignes: list[Ligne], avec_qualite: bool):
    if avec_qualite:
        return [
            [l.repere, l.profil, l.qte, l.qualite, l.long, l.surface, l.poids, l.pds_tot, l.designation]
            for l in lignes
        ]
    return [[l.repere, l.profil, l.qte, l.long, l.surface, l.poids, l.pds_tot, l.designation] for l in lignes]


# Seules feuilles livrées : celles à importer dans Odoo. Les autres feuilles du canevas
# (IN PUT, REF, LITE…, LISTE DES REPERE SOUDAGE) servent au calcul puis sont retirées.
# (Feuil1, masquée, porte la liste déroulante des catégories de Peint IMPORT.)
FEUILLES_LIVREES = {
    "produit": ["débitage IMPORT", "Assem IMPORT", "Soude IMPORT", "Finition IMPORT", "Peint IMPORT", "Feuil1"],
    "nomenclature": ["DEBITAGE NOMENC", "ASSEMBLAGE NOMENC", "NOMENC SOUDAGE", "NOMENC FINITION", "NOMENC PEINTURE"],
}
# OF qui n'a que Liste Expédition et Liste Débitage.
FEUILLES_SANS_ASSEMBLAGE = {
    "produit": ["débitage IMPORT", "Peint IMPORT", "Feuil1"],
    "nomenclature": ["DEBITAGE NOMENC", "NOMENC PEINTURE"],
}


def _garder_feuilles(wb, noms: list[str]) -> None:
    for ws in list(wb.worksheets):
        if ws.title not in noms:
            wb.remove(ws)
    if "Feuil1" in wb.sheetnames:
        wb["Feuil1"].sheet_state = "hidden"
    wb.active = 0


def construire_canva_produit(of: DonneesOF, p: Parametres, feuilles_travail: bool = False) -> tuple[bytes, dict]:
    wb = load_workbook(CANEVAS_PRODUIT)
    projet = _nombre(p.code_projet)
    num_of = f"OF {p.source}"

    ws = wb["debitage IN PUT"]
    _ecrire_table(
        ws, "Tableau7",
        ["Repère", "Profil", "Qté", "Qualité", "Long.", "Surface", "Poids", "Pds Tot", "Désignation"],
        _liste_in_put(of.debitage, True),
    )
    ws = wb["expd IN PUT"]
    _ecrire_table(
        ws, "Tableau6",
        ["Repère", "Profil", "Quantité", "Long.", "Surface", "Poids", "Pds Tot", "Désignation"],
        _liste_in_put(of.expedition, False),
    )

    # Articles de débitage (D/)
    ws = wb["débitage IMPORT"]
    lignes = []
    for l in of.debitage:
        nom = "D/" + l.repere
        lignes.append([nom, nom, "Fabriquer", False, False, l.poids, l.long, l.qualite, "Biens", True, projet, num_of])
    _ecrire_table(
        ws, "Tableau5",
        ["Nom", "Référence interne", "Routes", "Achats", "Ventes", "Poids", "Longueur (Mm)",
         "NUANCE", "Type produit ", "Suivre l'inventaire", "Projet", "N°OF"],
        lignes, extra_lignes=2,
    )
    ws["O1"], ws["O2"], ws["O3"] = "D/", num_of, projet

    entetes_ass = ["Nom", "Référence interne", "Unité de mesure", "Routes", "Achats", "Ventes", "Poids",
                   "Longueur (Mm)", "Projet", "N°OF", "Type produit ", "Suivre l'inventaire"]
    compte = {"D/": len(of.debitage)}
    for feuille, table, prefixe in (
        ("Assem IMPORT", "Tableau4", "A/"),
        ("Soude IMPORT", "Tableau3", "S/"),
        ("Finition IMPORT", "Tableau2", "F/"),
        ("Peint IMPORT", "Tableau1", "P/"),
    ):
        ws = wb[feuille]
        peint = prefixe == "P/"
        lignes = []
        for l in of.expedition:
            nom = prefixe + l.repere
            r = [nom, nom, "Unité(s)", "Fabriquer", False, False, l.poids, l.long, projet, num_of, "Biens", True]
            if peint:
                r += [l.designation, l.profil, p.categorie]
            lignes.append(r)
        _ecrire_table(ws, table, entetes_ass + (["Désignation", "Profil", "Catégorie"] if peint else []), lignes)
        ws["P1" if peint else "N1"] = prefixe
        if peint and lignes:
            dv = DataValidation(type="list", formula1="=Feuil1!$A$1:$A$13", allow_blank=True)
            ws.add_data_validation(dv)
            dv.add(f"O2:O{len(lignes) + 1}")
        compte[prefixe] = len(lignes)

    if not feuilles_travail:
        _garder_feuilles(wb, (FEUILLES_SANS_ASSEMBLAGE if of.sans_assemblage else FEUILLES_LIVREES)["produit"])
    if of.sans_assemblage:
        compte = {"D/": len(of.debitage), "P/": len(of.expedition)}
    return _octets(wb), compte


def _ajouter_a_ref(ws, articles: list[RefArticle]) -> None:
    """Ajoute des lignes à la fin du tableau de la feuille REF, au style de la dernière ligne."""
    if not articles:
        return
    table = next(iter(ws.tables.values()))
    premiere, derniere = table.ref.split(":")
    fin = int(re.sub(r"\D", "", derniere))
    modele = [ws.cell(fin, c) for c in range(1, 4)]
    for i, a in enumerate(articles, start=1):
        for c, valeur in enumerate((a.ref, a.designation, a.nuance), start=1):
            cell = ws.cell(fin + i, c, valeur)
            cell._style = copy(modele[c - 1]._style)
            cell.number_format = "General"
    table.ref = f"{premiere}:C{fin + len(articles)}"
    if table.autoFilter is not None:
        table.autoFilter.ref = table.ref


def _modifier_ref(ws, modifiees: dict[str, RefArticle]) -> None:
    """Remplace dans la feuille REF les lignes du canevas modifiées depuis l'application
    (clé : référence d'origine de la colonne A)."""
    if not modifiees:
        return
    for ligne in ws.iter_rows(min_row=2, max_col=3):
        a = modifiees.get(_texte(ligne[0].value))
        if a:
            ligne[0].value, ligne[1].value, ligne[2].value = a.ref, a.designation, a.nuance


def construire_canva_nomenclature(of: DonneesOF, p: Parametres, refs: list[RefArticle],
                                  manuelles: dict[str, str] | None = None,
                                  ajoutees: list[RefArticle] | None = None,
                                  modifiees: dict[str, RefArticle] | None = None,
                                  feuilles_travail: bool = False,
                                  ) -> tuple[bytes, dict, list[str], list[dict], list[RefArticle]]:
    """ajoutees : références enregistrées depuis l'application, écrites dans REF."""
    wb = load_workbook(CANEVAS_NOMENCLATURE)
    code = _nombre(p.code_projet)
    source = _nombre(p.source)
    alertes: list[str] = []


    # LITE DEBITAGE : la liste et ses colonnes calculées
    ws = wb["LITE DEBITAGE"]
    lite_deb, nomenc_deb = [], []
    introuvables: dict[str, list[Ligne]] = {}
    saisies: dict[str, RefArticle] = {}  # références saisies utilisées par cet OF
    for l in of.debitage:
        comp, trouve = composant_debitage(l, refs, manuelles)
        if manuelles and not _est_tole(l.profil) and _norm(l.profil) in manuelles:
            saisies.setdefault(_norm(l.profil), RefArticle(comp, l.profil, l.qualite))
        if not trouve:
            introuvables.setdefault(l.profil, []).append(l)
        dim = _dimensions_tole(l.profil) if _est_tole(l.profil) else None
        larg = dim[1] if dim else l.long
        composant = comp if _est_tole(l.profil) else l.profil
        lite_deb.append([
            l.repere, l.profil, l.qte, l.qualite, l.long, l.surface, l.poids, l.pds_tot, l.designation,
            "", "", larg, surface_ou_longueur_totale(l), composant, comp,
        ])
        produit = "D/" + l.repere
        nomenc_deb.append([
            f"{code}/1-Pré-fabrication", f"{code}/2-Débitage", code, f"OF {source}", produit, l.qte,
            f"Unité({produit})", f"[{comp}]", l.pds_tot, f"Kg({comp})", "DÉBITAGE",
        ])
    _ecrire_table(
        ws, "Tableau7",
        ["Repère", "Profil", "Qté", "Qualité", "Long.", "Surface", "Poids", "Pds Tot", "Désignation",
         "Colonne1", "SEPARATION", "LARG", "SURFACE/LONG TOTAL", "Composant", "Composant2"],
        lite_deb,
    )
    refs_manquantes = []
    for prof in sorted(introuvables):
        alertes.append(f"Profil « {prof} » absent du référentiel REF : composant laissé tel quel.")
        lignes = introuvables[prof]
        refs_manquantes.append({
            "profil": prof,
            "nuances": sorted({l.qualite for l in lignes if l.qualite}),
            "reperes": [l.repere for l in lignes],
            "suggestions": suggestions_ref(prof, refs),
        })

    # LITE ASSEMBLAGE : entêtes repérées, puis reportées sur la 1re pièce
    groupes = groupes_assemblage(of.assemblage)
    ws = wb["LITE ASSEMBLAGE"]
    lite_ass, nomenc_ass, sources_ass = [], [], []
    # Article à repère unique : l'entête n'a qu'une pièce, de même repère (ex.
    # 2678-198-CVT1 / 2678-198-CVT1). Il est coupé de LITE ASSEMBLAGE (et donc de
    # l'ASSEMBLAGE NOMENC) et collé dans LISTE DES REPERE SOUDAGE à partir de D3.
    uniques: list[Ligne] = []
    for tete, pieces in groupes:
        if len(pieces) == 1 and _norm(pieces[0].repere) == _norm(tete.repere):
            uniques += [tete, pieces[0]]
            continue
        sources_ass.append(tete)
        lite_ass.append([tete.repere, tete.profil, tete.qte, tete.qualite, tete.long, tete.surface, tete.poids,
                         tete.pds_tot, tete.designation, "", "", "", tete.repere, tete.qte])
        if not pieces:
            alertes.append(f"Assemblage « {tete.repere} » sans aucune pièce.")
        for i, pc in enumerate(pieces):
            premier = i == 0
            sources_ass.append(pc)
            lite_ass.append([pc.repere, pc.profil, pc.qte, pc.qualite, pc.long, pc.surface, pc.poids, pc.pds_tot,
                             pc.designation, "+" + pc.designation,
                             tete.repere if premier else "", tete.qte if premier else "", "", ""])
            produit = "A/" + tete.repere if premier else ""
            composant = "D/" + pc.repere
            nomenc_ass.append([
                code if premier else "",
                f"{code}/2-Débitage" if premier else "",
                f"{code}/3-Assemblage" if premier else "",
                source if premier else "",
                produit,
                tete.qte if premier else "",
                f"Unité({produit})" if premier else "",
                composant, pc.qte, f"Unité({composant})",
                "ASSEMBLAGE" if premier else "",
            ])
    # Couper M:N (Colonne7/8, repère et quantité de l'entête) et coller à partir
    # de K3 : chaque valeur descend d'une ligne dans K:L (Colonne12/13), M:N
    # restent vides.
    for i in range(len(lite_ass)):
        lite_ass[i][10], lite_ass[i][11] = (lite_ass[i - 1][12], lite_ass[i - 1][13]) if i > 0 else ("", "")
    for ligne in lite_ass:
        ligne[12], ligne[13] = "", ""
    # Supprimer les lignes grises : les entêtes d'assemblage (sans désignation).
    # Leur repère et leur quantité sont déjà reportés en K:L sur la 1re pièce.
    garder = [i for i, src in enumerate(sources_ass) if src.designation]
    lite_ass = [lite_ass[i] for i in garder]
    sources_ass = [sources_ass[i] for i in garder]
    _ecrire_table(
        ws, "Tableau8",
        ["Repère", "Profil", "Qté", "Qualité", "Long.", "Surface", "Poids", "Pds Tot", "Désignation",
         "Colonne1", "Colonne12", "Colonne13", "Colonne7", "Colonne8"],
        lite_ass,
    )
    _appliquer_style_lignes(ws, sources_ass)

    # Repères soudés
    # = contenu de K:L (Colonne12/13) de LITE ASSEMBLAGE, collé en A2, trié de Z à A.
    reperes = sorted(
        ((l[10], l[11]) for l in lite_ass if l[10] not in ("", None)),
        key=lambda r: _norm(r[0]), reverse=True,
    )
    # Bloc D:L (articles à repère unique) trié par couleur : les lignes grises
    # (entêtes) d'abord, puis les autres, en gardant leur ordre.
    uniques = [l for l in uniques if _est_gris(l)] + [l for l in uniques if not _est_gris(l)]
    # La partie grise de D (repère) et de F (Qté) est copiée à la suite de A:B.
    nb_kl = len(reperes)
    gris = [l for l in uniques if _est_gris(l)]
    reperes += [(l.repere, l.qte) for l in gris]
    ws = wb["LISTE DES REPERE SOUDAGE"]
    _ecrire_table(ws, "Tableau9", ["REPER", "QTE"], [list(r) for r in reperes])
    for i, l in enumerate(uniques):
        for j, v in enumerate([l.repere, l.profil, l.qte, l.qualite, l.long, l.surface, l.poids, l.pds_tot,
                               l.designation]):
            ws.cell(3 + i, 4 + j, None if v == "" else v)
    _appliquer_style_lignes(ws, uniques, premiere_ligne=3, premiere_colonne=4)
    # Les repères copiés depuis la partie grise gardent leur format d'origine :
    # celui de D (repère) en A, celui de F (Qté) en B.
    for i, l in enumerate(gris):
        r = 2 + nb_kl + i
        for col, champ in ((1, "repere"), (2, "qte")):
            st = (l.style or {}).get(champ)
            if st:
                c = ws.cell(r, col)
                for attr, v in st.items():
                    setattr(c, attr, v)

    deb_set = {l.repere for l in of.debitage}
    manquants = sorted({pc.repere for _, pcs in groupes for pc in pcs} - deb_set)
    if manquants:
        alertes.append(
            f"{len(manquants)} pièce(s) d'assemblage absente(s) de la liste de débitage : "
            + ", ".join(manquants[:8]) + ("…" if len(manquants) > 8 else "")
        )

    ws = wb["DEBITAGE NOMENC"]
    _ecrire_table(
        ws, "Tableau2",
        ["Emplacement des composants", "Emplacements des produit finis", "Code Projet", "Source", "Produit",
         "Quantité à produire", "Unité de mesure du produit", "Composants/Produit", "Composants/Demande",
         "Composants/UdM", "Type d'opération"],
        nomenc_deb, extra_lignes=1,
    )
    ws["L1"], ws["M1"] = "PROJET", code
    ws["L2"], ws["M2"] = None, f"OF {source}"  # « OF 241 » dans la seule cellule M2

    entetes_std = ["Code Projet", "Emplacement des composants", "Emplacements des produit finis", "Source",
                   "Produit", "Quantité", "Unité de mesure du produit", "Composants/Produit",
                   "Composants/Demande", "Composants/UdM", "Type d'opération"]
    ws = wb["ASSEMBLAGE NOMENC"]
    _ecrire_table(ws, "Tableau3", entetes_std, nomenc_ass)

    def etape(pref_prod, pref_comp, de, vers, op):
        return [
            [code, f"{code}/{de}", f"{code}/{vers}", source, pref_prod + r, q, f"Unité({pref_prod + r})",
             pref_comp + r, q, f"Unité({pref_comp + r})", op]
            for r, q in reperes
        ]

    ws = wb["NOMENC SOUDAGE"]
    soudage = etape("S/", "A/", "3-Assemblage", "4-Soudage", "SOUDAGE")
    _ecrire_table(ws, "Tableau4", entetes_std, soudage)

    ws = wb["NOMENC FINITION"]
    finition = [[r[0], r[3], r[1], r[2], *r[4:]] for r in etape("F/", "S/", "4-Soudage", "5-Finition", "FINITION")]
    _ecrire_table(
        ws, "Tableau5",
        ["Code Projet", "Source", "Emplacement des composants", "Emplacements des produit finis", "Produit",
         "Quantité", "Unité de mesure du produit", "Composants/Produit", "Composants/Demande",
         "Composants/UdM", "Type d'opération"],
        finition,
    )

    ws = wb["NOMENC PEINTURE"]
    peinture = etape("P/", "F/", "5-Finition", "6-Peinture", "PEINTURE")
    # Lignes des repères venus de la partie grise de A:B (articles à repère
    # unique) : colonne C = colonne B de DEBITAGE NOMENC (« code/2-Débitage »).
    for ligne in peinture[nb_kl:]:
        ligne[2] = f"{code}/2-Débitage"
    if of.sans_assemblage:
        # Pas d'étape intermédiaire : la pièce débitée (D/) est peinte directement (P/).
        peinture = [
            [code, f"{code}/2-Débitage", f"{code}/6-Peinture", source, "P/" + l.repere, l.qte,
             f"Unité(P/{l.repere})", "D/" + l.repere, l.qte, f"Unité(D/{l.repere})", "PEINTURE"]
            for l in of.expedition
        ]
        absents = [l.repere for l in of.expedition if l.repere not in deb_set]
        if absents:
            alertes.append(
                f"{len(absents)} repère(s) d'expédition absent(s) de la liste de débitage : "
                + ", ".join(absents[:8]) + ("…" if len(absents) > 8 else "")
            )
    _ecrire_table(ws, "Tableau6", entetes_std, peinture)

    compte = {
        "debitage": len(nomenc_deb),
        "assemblages": len(groupes),
        "lignes_assemblage": len(nomenc_ass),
        "reperes_uniques": len(uniques) // 2,
        "soudage": len(reperes),
        "finition": len(reperes),
        "peinture": len(reperes),
    }
    # REF : le référentiel du canevas, complété des références ajoutées depuis
    # l'application (celles enregistrées en base, puis celles saisies ici).
    _modifier_ref(wb["REF"], modifiees or {})
    _ajouter_a_ref(wb["REF"], [a for a in (ajoutees or []) if _norm(a.designation) not in saisies] + list(saisies.values()))
    if not feuilles_travail:
        _garder_feuilles(wb, (FEUILLES_SANS_ASSEMBLAGE if of.sans_assemblage else FEUILLES_LIVREES)["nomenclature"])
    if of.sans_assemblage:
        compte = {"debitage": len(nomenc_deb), "peinture": len(peinture)}
    return _octets(wb), compte, alertes, refs_manquantes, list(saisies.values())


# ───────────────────────────── Point d'entrée ─────────────────────────────


@dataclass
class Resultat:
    of: DonneesOF
    parametres: Parametres
    produit: bytes
    nomenclature: bytes
    compte_produit: dict
    compte_nomenclature: dict
    alertes: list[str]
    manquants: list[dict] = field(default_factory=list)  # profils absents de REF
    refs_saisies: list[RefArticle] = field(default_factory=list)  # saisies utilisées, à enregistrer

    @property
    def suffixe(self) -> str:
        return f"OF{self.parametres.source}-{self.parametres.code_projet}"


def traiter(contenu: bytes, code_projet: str = "", source: str = "", categorie: str = "",
            refs: list[RefArticle] | None = None, refs_manuelles: dict[str, str] | None = None,
            ajoutees: list[RefArticle] | None = None,
            modifiees: dict[str, RefArticle] | None = None, feuilles_travail: bool = False) -> Resultat:
    """refs_manuelles : {profil: référence} saisis pour les profils absents de REF.
    ajoutees : références déjà ajoutées depuis l'application (base), recherchées
    après celles du canevas et écrites dans sa feuille REF.
    modifiees : {référence d'origine: article} lignes du canevas modifiées depuis
    l'application ; refs doit déjà en tenir compte.
    feuilles_travail : garde aussi les feuilles de calcul du canevas (contrôle, tests)."""
    of = lire_of(contenu)
    p = Parametres(
        code_projet=(code_projet or of.code_affaire).strip(),
        source=(source or of.num_of).strip(),
        categorie=categorie if categorie in CATEGORIES else CATEGORIES[2],
    )
    if not p.code_projet:
        raise ErreurOF("Code projet introuvable dans DONNEES (CODE AFFAIRE) : renseignez-le.")
    if not p.source:
        raise ErreurOF("N° d'OF introuvable dans DONNEES (N° OF) : renseignez-le.")
    refs = (refs if refs is not None else charger_referentiel()) + list(ajoutees or [])
    produit, cp = construire_canva_produit(of, p, feuilles_travail)
    manuelles = {_norm(k): v.strip() for k, v in (refs_manuelles or {}).items() if v and v.strip()}
    nomenc, cn, alertes, manquants, saisies = construire_canva_nomenclature(
        of, p, refs, manuelles, ajoutees, modifiees, feuilles_travail)
    return Resultat(of, p, produit, nomenc, cp, cn, of.alertes + alertes, manquants, saisies)


if __name__ == "__main__":
    import sys

    src = Path(sys.argv[1])
    r = traiter(src.read_bytes())
    sortie = Path(sys.argv[2]) if len(sys.argv) > 2 else src.parent
    (sortie / f"CANVA DE PRODUIT {r.suffixe}.xlsx").write_bytes(r.produit)
    (sortie / f"CANVA NOMECLATURE {r.suffixe}.xlsx").write_bytes(r.nomenclature)
    print("Produits :", r.compte_produit)
    print("Nomenclatures :", r.compte_nomenclature)
    for a in r.alertes:
        print("⚠", a)


# ───────────────────── Découpe en parties de 100 lignes au plus ─────────────────────
FEUILLES_A_SCINDER = {
    "produit": ["débitage IMPORT", "Assem IMPORT", "Soude IMPORT", "Finition IMPORT", "Peint IMPORT"],
    "nomenclature": ["DEBITAGE NOMENC", "ASSEMBLAGE NOMENC", "NOMENC SOUDAGE", "NOMENC FINITION", "NOMENC PEINTURE"],
}
SEUIL_LIGNES = 100


def _tranches(ws, t, r0: int, n: int) -> list[tuple[int, int]]:
    """Découpe les n lignes de données en tranches [debut, fin[ de SEUIL_LIGNES lignes
    au plus, de tailles proches. Une nomenclature n'est pas coupée : chaque tranche
    commence au début d'un produit (colonne « Produit » remplie)."""
    if n <= SEUIL_LIGNES:
        return [(0, n)]
    c0, _, c1, _ = range_boundaries(t.ref)
    col = {_texte(ws.cell(r0, c).value): c for c in range(c0, c1 + 1)}.get("Produit")
    debut = (lambda i: ws.cell(r0 + 1 + i, col).value not in (None, "")) if col else (lambda i: True)
    nombre = -(-n // SEUIL_LIGNES)
    tranches, s = [], 0
    while s < n:
        reste = max(nombre - len(tranches), 1)
        fin = min(s + -(-(n - s) // reste), s + SEUIL_LIGNES, n)
        if fin < n:
            f = fin
            while f > s + 1 and not debut(f):
                f -= 1
            fin = f if debut(f) and f > s else fin  # produit de plus de 100 lignes : coupé quand même
        tranches.append((s, fin))
        s = fin
    return tranches


def _garder_lignes(ws, t, debut: int, fin: int) -> None:
    """Ne garde dans le tableau t que ses lignes de données [debut, fin[ (0 = 1re
    ligne), remontées sous l'en-tête. Seules les colonnes du tableau bougent : les
    cellules à côté (O1:O3, L1:M2…) restent en place."""
    c0, r0, c1, r1 = range_boundaries(t.ref)
    n = r1 - r0
    garde = fin - debut
    for c in range(c0, c1 + 1):
        for i in range(n):
            src, dst = r0 + 1 + debut + i, r0 + 1 + i
            if i < garde:
                if src != dst:
                    a, b = ws.cell(src, c), ws.cell(dst, c)
                    b.value, b._style = a.value, copy(a._style)
            else:
                ws._cells.pop((dst, c), None)
    t.ref = f"{get_column_letter(c0)}{r0}:{get_column_letter(c1)}{r0 + max(garde, 1)}"
    if t.autoFilter is not None:
        t.autoFilter.ref = t.ref


def scinder(contenu: bytes, quoi: str) -> list[bytes]:
    """Canevas en une ou plusieurs parties : si une de ses feuilles d'import dépasse
    100 lignes, elle est découpée en parties de 100 lignes au plus (de tailles
    proches) ; les feuilles d'import plus courtes restent entières dans la partie 1
    et n'ont que leur en-tête dans les suivantes."""
    feuilles = list(FEUILLES_A_SCINDER[quoi])
    wb = load_workbook(io.BytesIO(contenu))
    if quoi == "produit" and "débitage IMPORT" not in wb.sheetnames:
        # OF sans assemblage enregistrés les 24 et 25/12/2026 : debitage IN PUT y était
        # livrée à la place de débitage IMPORT, elle suit donc la même limite.
        feuilles.append("debitage IN PUT")
    decoupes = {}
    for nom in feuilles:
        if nom in wb.sheetnames and wb[nom].tables:
            ws = wb[nom]
            t = next(iter(ws.tables.values()))
            _, r0, _, r1 = range_boundaries(t.ref)
            decoupes[nom] = _tranches(ws, t, r0, r1 - r0)
    nombre = max((len(d) for d in decoupes.values()), default=1)
    if nombre == 1:
        return [contenu]
    parties = []
    for partie in range(nombre):
        wb = load_workbook(io.BytesIO(contenu))
        for nom, tranches in decoupes.items():
            ws = wb[nom]
            t = next(iter(ws.tables.values()))
            vide = (tranches[-1][1], tranches[-1][1])
            _garder_lignes(ws, t, *(tranches[partie] if partie < len(tranches) else vide))
        flux = io.BytesIO()
        wb.save(flux)
        parties.append(flux.getvalue())
    return parties


def noms_parties(nom: str, nombre: int) -> list[str]:
    """« X.xlsx » → « X - partie 1.xlsx », « X - partie 2.xlsx »."""
    if nombre == 1:
        return [nom]
    base = nom[:-5] if nom.lower().endswith(".xlsx") else nom
    return [f"{base} - partie {i}.xlsx" for i in range(1, nombre + 1)]
