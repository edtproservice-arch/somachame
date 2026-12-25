"""Tests seulement. urllib envoie « Connection: close » : le serveur ferme alors la
connexion dès la réponse écrite et, sous Windows en local, la fin des grosses réponses
(classeurs) est parfois perdue (WinError 10054). On demande une connexion gardée
ouverte, comme un navigateur : c'est le client qui ferme, après avoir tout lu."""

import http.client

_putheader = http.client.HTTPConnection.putheader


def putheader(self, nom, *valeurs):
    if str(nom).lower() == "connection" and valeurs == ("close",):
        valeurs = ("keep-alive",)
    return _putheader(self, nom, *valeurs)


http.client.HTTPConnection.putheader = putheader
