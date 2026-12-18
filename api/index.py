"""Point d'entrée Vercel : la fonction Python qui sert toutes les routes /api.

Le code vit dans backend/ (embarqué via `includeFiles` dans vercel.json).
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app import app  # noqa: E402,F401
