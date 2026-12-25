import io

import openpyxl
import traitement
import sys
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from traitement import ErreurOF, Ligne, RefArticle, composant_debitage, scinder, traiter  # noqa: E402

REFS = [
    RefArticle("HEA0100", "HEA100", "S275JR"),
    RefArticle("HEA0100S", "HEA100", "S355JR"),
    RefArticle("L0060", "L60x60x6", "S275JR"),
    RefArticle("IPE0200", "IPE200", "S275JR"),
]


def _liste(ws, lignes, entetes):
    ws.append(["titre"])
    ws.append(entetes)
    ws.append([None, None, None, None, "mm"])
    ws.append(["Total pour"])
    for l in lignes:
        ws.append(l)


def faux_of() -> bytes:
    wb = Workbook()
    d = wb.active
    d.title = "DONNEES"
    for r in [("CHAMPS", "VALEUR"), ("CLIENT", "X"), ("CODE AFFAIRE", "2678"), ("N° OF", "198")]:
        d.append(r)
    _liste(wb.create_sheet("Liste Expédition"),
           [["2678-198-P1", "IPE200", None, 2, 1100, 1.4, 44.6, 89.2, "POTEAU"]],
           ["Repère", "Profil", None, "Quantité", "Long.", "Surface", "P, U", "P Tot", "Désignation"])
    _liste(wb.create_sheet("Liste Assemblage"),
           [["2678-198-P1", "POTEAU", 2, None, 1100, 1.4, 44.6, 89.2, None],
            ["198-PF17", "IPE200", 2, "S235JR", 1080, 0.8, 24.2, 48.4, "POTEAU"],
            ["198-PL9", "PL12*230", 2, "S235JR", 220, 0.1, 4.8, 9.6, "PLATINE"]],
           ["Repère", "Profil", "Qté", "Qualité", "Long.", "Surface", "Poids", "Pds Tot", "Désignation"])
    _liste(wb.create_sheet("Liste Débitage "),
           [["198-PF17", "IPE200", 2, "S235JR", 1080, 0.8, 24.2, 48.4, "POTEAU"],
            ["198-PL9", "PL12*230", 2, "S235JR", 220, 0.1, 4.8, 9.6, "PLATINE"]],
           ["Repère", "Profil", "Qté", "Qualité", "Long.", "Surface", "P, U", "P, T", "Désignation"])
    f = io.BytesIO()
    wb.save(f)
    return f.getvalue()


def _feuille(xlsx, nom):
    return list(load_workbook(io.BytesIO(xlsx))[nom].iter_rows(values_only=True))


def test_composant_tole_et_profil():
    assert composant_debitage(Ligne("a", "PL8*92"), REFS) == ("TN-08", True)
    assert composant_debitage(Ligne("a", "PL10*120"), REFS) == ("TN-10", True)
    assert composant_debitage(Ligne("a", "HEA100", qualite="S355JR"), REFS) == ("HEA0100S", True)
    assert composant_debitage(Ligne("a", "HEA100", qualite="S235JR"), REFS) == ("HEA0100", True)
    assert composant_debitage(Ligne("a", "L60*6"), REFS) == ("L0060", True)
    assert composant_debitage(Ligne("a", "IPE999"), REFS) == ("IPE999", False)


def test_conversion_complete():
    r = traiter(faux_of(), refs=REFS)
    assert r.parametres.code_projet == "2678" and r.parametres.source == "198"

    deb = _feuille(r.produit, "débitage IMPORT")
    assert deb[1][:3] == ("D/198-PF17", "D/198-PF17", "Fabriquer")
    assert deb[1][10:12] == (2678, "OF 198")
    peint = _feuille(r.produit, "Peint IMPORT")
    assert peint[1][0] == "P/2678-198-P1" and peint[1][12:14] == ("POTEAU", "IPE200")

    nd = _feuille(r.nomenclature, "DEBITAGE NOMENC")
    assert nd[2][:11] == ("2678/1-Pré-fabrication", "2678/2-Débitage", 2678, "OF 198", "D/198-PL9", 2,
                          "Unité(D/198-PL9)", "[TN-12]", 9.6, "Kg(TN-12)", "DÉBITAGE")

    na = _feuille(r.nomenclature, "ASSEMBLAGE NOMENC")
    assert na[1][4:9] == ("A/2678-198-P1", 2, "Unité(A/2678-198-P1)", "D/198-PF17", 2)
    assert na[2][4] is None and na[2][7] == "D/198-PL9"

    ns = _feuille(r.nomenclature, "NOMENC SOUDAGE")
    assert ns[1][4:8] == ("S/2678-198-P1", 2, "Unité(S/2678-198-P1)", "A/2678-198-P1")
    nf = _feuille(r.nomenclature, "NOMENC FINITION")
    assert nf[1][:2] == (2678, 198) and nf[1][7] == "S/2678-198-P1"
    npt = _feuille(r.nomenclature, "NOMENC PEINTURE")
    assert npt[1][2] == "2678/6-Peinture" and npt[1][7] == "F/2678-198-P1"
    assert r.alertes == []


def test_parametres_forces():
    r = traiter(faux_of(), code_projet="9999", source="7", refs=REFS)
    assert _feuille(r.nomenclature, "NOMENC SOUDAGE")[1][0] == 9999


def test_fichier_invalide():
    with pytest.raises(ErreurOF):
        traiter(b"pas un excel", refs=REFS)


def test_of_reel_si_present():
    src = Path(__file__).resolve().parents[3] / "Ordre de fabrication  OF;0198-Rev 00.xlsx"
    if not src.exists():
        pytest.skip("OF d'exemple absent")
    r = traiter(src.read_bytes())
    assert r.compte_produit["D/"] == 82 and r.compte_produit["A/"] == 37
    assert r.compte_nomenclature["lignes_assemblage"] == 124
    assert r.compte_nomenclature["reperes_uniques"] == 12
    assert r.alertes == []


def test_repere_unique_coupe_vers_soudage():
    wb = load_workbook(io.BytesIO(faux_of()))
    ws = wb["Liste Assemblage"]
    ws.append(["2678-198-CVT1", "CVT", 1, None, 1399, 0.3, 7.6, 7.6, None])
    from openpyxl.styles import PatternFill
    for c in ws[ws.max_row]:
        c.fill = PatternFill("solid", fgColor="FFC0C0C0")
    ws.append(["2678-198-CVT1", "L60*6", 1, "S235JR", 1399, 0.3, 7.6, 7.6, "CVT"])
    f = io.BytesIO()
    wb.save(f)
    r = traiter(f.getvalue(), refs=REFS, feuilles_travail=True)
    lite = [l[0] for l in _feuille(r.nomenclature, "LITE ASSEMBLAGE")[1:]]
    assert "2678-198-CVT1" not in lite
    soud = _feuille(r.nomenclature, "LISTE DES REPERE SOUDAGE")
    assert soud[2][3:5] == ("2678-198-CVT1", "CVT") and soud[3][3:5] == ("2678-198-CVT1", "L60*6")
    assert [l[:2] for l in soud[1:] if l[0]][-1] == ("2678-198-CVT1", 1)
    peint = _feuille(r.nomenclature, "NOMENC PEINTURE")[1:]
    assert peint[-1][4] == "P/2678-198-CVT1" and peint[-1][2] == "2678/2-Débitage"
    assert peint[0][2] == "2678/6-Peinture"
    assert all(l[7] != "D/2678-198-CVT1" for l in _feuille(r.nomenclature, "ASSEMBLAGE NOMENC")[1:])


def test_lite_assemblage_sans_lignes_grises():
    r = traiter(faux_of(), refs=REFS, feuilles_travail=True)
    lite = _feuille(r.nomenclature, "LITE ASSEMBLAGE")[1:]
    assert [l[0] for l in lite] == ["198-PF17", "198-PL9"]
    assert lite[0][10:12] == ("2678-198-P1", 2) and lite[1][10] is None


def test_reperes_soudage_depuis_k_l_tries_z_a():
    wb = load_workbook(io.BytesIO(faux_of()))
    ws = wb["Liste Assemblage"]
    ws.append(["2678-198-B1", "BRACON", 3, None, 1207, 0.7, 21.5, 64.5, None])
    ws.append(["198-PF36", "HEA100", 3, "S235JR", 1203, 0.7, 20.1, 60.3, "BRACON"])
    f = io.BytesIO()
    wb.save(f)
    r = traiter(f.getvalue(), refs=REFS, feuilles_travail=True)
    soud = [l[:2] for l in _feuille(r.nomenclature, "LISTE DES REPERE SOUDAGE")[1:] if l[0]]
    assert soud == [("2678-198-P1", 2), ("2678-198-B1", 3)]


def test_reference_saisie_pour_profil_absent():
    """Un profil absent de REF est signalé avec des suggestions ; la référence
    saisie dans l'interface est alors utilisée comme composant."""
    of = Path("D:/SOMACHAME/Ordre de fabrication  OF;0198-Rev 00.xlsx")
    if not of.exists():
        pytest.skip("OF réel absent")
    refs = [x for x in traitement.charger_referentiel() if x.designation != "HEA100"]
    r = traitement.traiter(of.read_bytes(), refs=refs)
    m = next(x for x in r.manquants if x["profil"] == "HEA100")
    assert m["reperes"] and m["suggestions"][0]["designation"].startswith("HEA")

    r2 = traitement.traiter(of.read_bytes(), refs=refs, refs_manuelles={"HEA100": "MA-REF"})
    assert not any(x["profil"] == "HEA100" for x in r2.manquants)
    ws = openpyxl.load_workbook(io.BytesIO(r2.nomenclature))["DEBITAGE NOMENC"]
    composants = {row[7] for row in ws.iter_rows(min_row=2, values_only=True)}
    assert "[MA-REF]" in composants


def test_reference_saisie_ajoutee_a_ref():
    """La référence saisie est ajoutée en fin du tableau REF ; une référence déjà
    enregistrée (base) sert de composant et figure aussi dans REF."""
    of = Path("D:/SOMACHAME/Ordre de fabrication  OF;0198-Rev 00.xlsx")
    if not of.exists():
        pytest.skip("OF réel absent")
    refs = [x for x in traitement.charger_referentiel() if x.designation != "HEA100"]
    n = len(traitement.charger_referentiel())

    r = traitement.traiter(of.read_bytes(), refs=refs, refs_manuelles={"HEA100": "MA-REF"}, feuilles_travail=True)
    assert [(a.ref, a.designation) for a in r.refs_saisies] == [("MA-REF", "HEA100")]
    ws = openpyxl.load_workbook(io.BytesIO(r.nomenclature))["REF"]
    assert next(iter(ws.tables.values())).ref == f"A1:C{n + 2}"
    assert [c.value for c in ws[n + 2]] == ["MA-REF", "HEA100", r.refs_saisies[0].nuance]

    # Conversion suivante : la référence vient de la base, sans saisie.
    ajoutee = traitement.RefArticle("MA-REF", "HEA100", "S275JR")
    r2 = traitement.traiter(of.read_bytes(), refs=refs, ajoutees=[ajoutee], feuilles_travail=True)
    assert not r2.manquants and not r2.refs_saisies
    ws = openpyxl.load_workbook(io.BytesIO(r2.nomenclature))["REF"]
    assert [c.value for c in ws[n + 2]] == ["MA-REF", "HEA100", "S275JR"]


def _lignes_tableau(wb, nom):
    ws = wb[nom]
    fin = int("".join(ch for ch in next(iter(ws.tables.values())).ref.split(":")[1] if ch.isdigit()))
    return [v for v in ([c.value for c in row] for row in ws.iter_rows(min_row=2, max_row=fin, max_col=11))
            if any(x not in (None, "") for x in v)]


def test_scinder_au_dela_de_100_lignes():
    """Une feuille d'import de plus de 100 lignes : le canevas est livré en parties
    de 100 lignes au plus, sans couper une nomenclature ; les autres feuilles
    d'import restent entières dans la partie 1."""
    import io as _io
    import openpyxl as _xl
    of = Path("D:/SOMACHAME/Ordre de fabrication  OF;0198-Rev 00.xlsx")
    if not of.exists():
        pytest.skip("OF 198 absent")
    r = traitement.traiter(of.read_bytes())
    assert traitement.scinder(r.produit, "produit") == [r.produit]  # 82 lignes au plus : un seul fichier
    p1, p2 = (_xl.load_workbook(_io.BytesIO(b)) for b in traitement.scinder(r.nomenclature, "nomenclature"))
    entier = _xl.load_workbook(_io.BytesIO(r.nomenclature))
    a, b, tout = (_lignes_tableau(w, "ASSEMBLAGE NOMENC") for w in (p1, p2, entier))
    assert len(tout) == 124 and a + b == tout and abs(len(a) - len(b)) <= 4
    assert b[0][4]  # la partie 2 commence par un produit (colonne Produit remplie)
    assert _lignes_tableau(p1, "DEBITAGE NOMENC") == _lignes_tableau(entier, "DEBITAGE NOMENC")
    assert _lignes_tableau(p2, "DEBITAGE NOMENC") == []
    assert p2["DEBITAGE NOMENC"]["M2"].value == "OF 198"  # cellules hors tableau gardées
    assert traitement.noms_parties("CANVA X.xlsx", 2) == ["CANVA X - partie 1.xlsx", "CANVA X - partie 2.xlsx"]


def test_parties_de_100_lignes_au_plus():
    """OF de test (107 assemblages, 347 pièces) : 4 parties par canevas, aucune
    feuille d'import au-delà de 100 lignes, toutes les lignes présentes une fois."""
    import io as _io
    import openpyxl as _xl
    of = Path("D:/SOMACHAME/Ordre de fabrication OF;0198 TEST plus de 100 lignes.xlsx")
    if not of.exists():
        pytest.skip("OF de test absent")
    r = traitement.traiter(of.read_bytes())
    for quoi, contenu in (("produit", r.produit), ("nomenclature", r.nomenclature)):
        parties = [_xl.load_workbook(_io.BytesIO(b)) for b in traitement.scinder(contenu, quoi)]
        entier = _xl.load_workbook(_io.BytesIO(contenu))
        assert len(parties) == 4
        for nom in traitement.FEUILLES_A_SCINDER[quoi]:
            morceaux = [_lignes_tableau(w, nom) for w in parties]
            assert all(len(m) <= 100 for m in morceaux), (nom, [len(m) for m in morceaux])
            assert sum(morceaux, []) == _lignes_tableau(entier, nom)
            if nom == "ASSEMBLAGE NOMENC":
                assert all(m[0][4] for m in morceaux if m)  # chaque partie commence par un produit


@pytest.mark.parametrize("cas", ["masquee", "absente"])
def test_of_sans_liste_assemblage(cas):
    """OF avec seulement Liste Expédition et Liste Débitage : canevas réduits. Une
    Liste Assemblage masquée (restes d'un ancien OF) est ignorée comme si elle manquait."""
    of = Path("D:/SOMACHAME/Ordre de fabrication  OF;0198-Rev 00.xlsx")
    if not of.exists():
        pytest.skip("OF 198 absent")
    wb = load_workbook(of, data_only=True)
    if cas == "masquee":
        wb["Liste Assemblage"].sheet_state = "hidden"
    else:
        wb.remove(wb["Liste Assemblage"])
    flux = io.BytesIO()
    wb.save(flux)
    r = traiter(flux.getvalue())
    assert r.of.sans_assemblage
    prod, nom = (load_workbook(io.BytesIO(b)) for b in (r.produit, r.nomenclature))
    assert [w.title for w in prod if w.sheet_state == "visible"] == ["débitage IMPORT", "Peint IMPORT"]
    assert nom.sheetnames == ["DEBITAGE NOMENC", "NOMENC PEINTURE"]
    assert prod["Peint IMPORT"].data_validations.dataValidation  # liste des catégories gardée
    assert {l[3] for l in _lignes_tableau(nom, "DEBITAGE NOMENC")} == {"OF 198"}  # colonne Source
    peinture = _lignes_tableau(nom, "NOMENC PEINTURE")
    assert [l[4] for l in peinture] == ["P/" + l.repere for l in r.of.expedition]
    assert all(l[7] == "D/" + l[4][2:] and l[1].endswith("/2-Débitage") and l[2].endswith("/6-Peinture")
               for l in peinture)  # la pièce débitée est peinte directement
    # Ici des repères expédiés sont des assemblages, absents du débitage : signalé.
    assert any("absent(s) de la liste de débitage" in a for a in r.alertes)


def test_scinder_of_sans_liste_assemblage():
    """Canevas réduits : aucune feuille d'aucune partie ne dépasse 100 lignes, et
    chaque ligne est livrée une seule fois, dans l'ordre."""
    of = Path("D:/SOMACHAME/Ordre de fabrication OF;0198 TEST plus de 100 lignes.xlsx")
    if not of.exists():
        pytest.skip("OF de test absent")
    wb = load_workbook(of, data_only=True)
    wb["Liste Assemblage"].sheet_state = "hidden"
    flux = io.BytesIO()
    wb.save(flux)
    r = traiter(flux.getvalue())
    for quoi, feuilles in (("produit", ["débitage IMPORT", "Peint IMPORT"]),
                           ("nomenclature", ["DEBITAGE NOMENC", "NOMENC PEINTURE"])):
        entier = load_workbook(io.BytesIO(getattr(r, quoi)))
        parties = [load_workbook(io.BytesIO(p)) for p in scinder(getattr(r, quoi), quoi)]
        assert len(parties) == 4  # 347 lignes de débitage
        for nom in feuilles:
            lignes = [[tuple(l) for l in _lignes_tableau(w, nom) if any(v not in (None, "") for v in l)]
                      for w in parties]
            assert max(map(len, lignes)) <= 100
            assert [l for p in lignes for l in p] == [tuple(l) for l in _lignes_tableau(entier, nom)]


def test_feuilles_livrees_of_complet():
    """OF complet : seulement les cinq feuilles d'import de chaque canevas ; les feuilles
    de calcul ne changent rien à leur contenu."""
    r, tout = traiter(faux_of(), refs=REFS), traiter(faux_of(), refs=REFS, feuilles_travail=True)
    prod, nom = (load_workbook(io.BytesIO(b)) for b in (r.produit, r.nomenclature))
    assert [w.title for w in prod if w.sheet_state == "visible"] == [
        "débitage IMPORT", "Assem IMPORT", "Soude IMPORT", "Finition IMPORT", "Peint IMPORT"]
    assert nom.sheetnames == [
        "DEBITAGE NOMENC", "ASSEMBLAGE NOMENC", "NOMENC SOUDAGE", "NOMENC FINITION", "NOMENC PEINTURE"]
    assert prod["Peint IMPORT"].data_validations.dataValidation  # liste des catégories gardée
    for wb, entier in ((prod, tout.produit), (nom, tout.nomenclature)):
        for ws in wb:
            assert list(ws.iter_rows(values_only=True)) == _feuille(entier, ws.title)


def test_liste_assemblage_vide_of_complet():
    """Liste Assemblage visible mais vide (OF 394) : l'OF reste complet, les repères
    expédiés sont des pièces seules. Quantités décalées sous « Qualité » : reprises."""
    wb = load_workbook(io.BytesIO(faux_of()))
    ass, deb = wb["Liste Assemblage"], wb["Liste Débitage "]
    ass.delete_rows(5, ass.max_row)
    for r in range(5, deb.max_row + 1):
        deb.cell(r, 4).value, deb.cell(r, 3).value = deb.cell(r, 3).value, None
    f = io.BytesIO()
    wb.save(f)
    r = traiter(f.getvalue(), refs=REFS)
    assert not r.of.sans_assemblage
    nom = load_workbook(io.BytesIO(r.nomenclature))
    assert nom.sheetnames == [
        "DEBITAGE NOMENC", "ASSEMBLAGE NOMENC", "NOMENC SOUDAGE", "NOMENC FINITION", "NOMENC PEINTURE"]
    for feuille, prefixe in (("NOMENC SOUDAGE", "S/"), ("NOMENC FINITION", "F/"), ("NOMENC PEINTURE", "P/")):
        assert [tuple(l[4:6]) for l in _lignes_tableau(nom, feuille)] == [(prefixe + "2678-198-P1", 2)]
    assert [l[5] for l in _lignes_tableau(nom, "DEBITAGE NOMENC")] == [2, 2]
    assert [l.qualite for l in r.of.debitage] == ["", ""]
    assert any("Liste Assemblage vide" in a for a in r.alertes)
    assert any("colonne « Qualité »" in a for a in r.alertes)
