"""Rapports de contrôle CND : lecture des repères et comparaison avec les OF."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import cnd  # noqa: E402

RAPPORT = next(Path("C:/Users/PC/Downloads").glob("Rapports*CND.pdf"), None) if Path("C:/Users/PC/Downloads").exists() else None


def test_cle_et_prefixe():
    assert cnd.cle_repere("2685-164-BD16-6") == "BD16-6"
    assert cnd.cle_repere("164-BD5-4") == "BD5-4"
    assert cnd.cle_repere("BD-0017") == cnd.cle_repere("bd17") == "BD17"
    assert cnd.prefixe_of("164-BD5-4") == "164"
    assert cnd.prefixe_of("2685-164-BD5-4") == "164"
    assert cnd.prefixe_of("BD5-4") is None


def test_comparer_projet():
    of = [
        cnd.RepereOF("2685-164-BD5-4", "2685", "164", "BRACON", "assemblage"),
        cnd.RepereOF("2685-164-BD6-7", "2685", "164", "POTEAU", "assemblage"),
        cnd.RepereOF("2680-241-BA1-2", "2680", "241", "POUTRE", "assemblage"),
    ]
    controles = [{"repere": "164-BD5-4"}, {"repere": "BD5-4"}, {"repere": "BA1-2"}, {"repere": "BX9-9"}]
    r = cnd.comparer(controles, of, "2685")
    assert [l["statut"] for l in r["lignes"]] == ["trouve", "trouve", "autre_projet", "absent"]
    assert r["lignes"][0]["of"][0]["num_of"] == "164"
    assert [a["repere"] for a in r["non_controles"]] == ["2685-164-BD6-7"]
    assert r["resume"]["assemblages_controles"] == 1 and r["resume"]["assemblages_projet"] == 2


@pytest.mark.skipif(not RAPPORT or not cnd.ocr_disponible(), reason="rapport CND ou OCR absent")
def test_lecture_pages_reelles():
    """PV VT (repères et cases cochées) et PV de ressuage (projet, repère)."""
    images = list(cnd.pages_images(RAPPORT.read_bytes()))
    vt = cnd.lire_page(images[0], 1)
    assert vt.type == "VT" and vt.pv == "026.ITC.035.VT.001/001"
    assert [(r.repere, r.resultat[:4]) for r in vt.reperes][:4] == [
        ("BD16-6", "conf"), ("BD16-7", "conf"), ("BD1-2", "conf"), ("BD1-2", "conf")]
    assert [r.resultat for r in vt.reperes][2:4] == ["conforme_apres_reparation", "conforme"]
    pt = cnd.lire_page(images[8], 9)
    assert (pt.type, pt.projet, [r.repere for r in pt.reperes]) == ("PT", "2685", ["164-BD5-4"])


def test_poids_controle_sur_poids_total():
    """Poids contrôlé = poids unitaire × pièces contrôlées (≤ qté OF) ; seuil 20 %."""
    of = [
        cnd.RepereOF("2685-164-BD1-2", "2685", "164", "BRACON", "assemblage", 50.0, 4),   # 200 kg
        cnd.RepereOF("2685-164-BD5-4", "2685", "164", "POTEAU", "assemblage", 300.0, 1),  # 300 kg
        cnd.RepereOF("2685-165-BA1-2", "2685", "165", "POUTRE", "assemblage", 500.0, 1),  # 500 kg
    ]
    # BD1-2 : 5 PV VT (au plus 4 pièces dans l'OF) + 1 PT → 4 pièces × 50 = 200 kg
    controles = [{"repere": "BD1-2", "type": "VT"}] * 5 + [{"repere": "BD1-2", "type": "PT"}]
    r = cnd.comparer(controles, of, "2685")
    p = r["poids_resume"]
    assert (p["total"], p["controle"], p["taux"], p["atteint"]) == (1000.0, 200.0, 0.2, True)
    assert r["poids"]["BD1-2"]["pieces"] == 4

    r = cnd.comparer([{"repere": "164-BD1-2", "type": "VT"}], of, "2685")
    assert (r["poids_resume"]["controle"], r["poids_resume"]["atteint"], r["poids_resume"]["manque"]) == (50.0, False, 150.0)
