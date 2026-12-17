# Lediga datorsalar

Visar om LiU:s datorsalar är bokade i TimeEdit just nu: https://philip4500.github.io/lediga-salar/

| Fil | Innehåll |
|---|---|
| `index.html` | Sidans struktur |
| `style.css` | Utseende (ljust/mörkt, mobil/dator) |
| `app.js` | Hämtar schemat från TimeEdit och ritar sidan |
| `i18n.js` | Alla texter på svenska och engelska |
| `rooms.json` | Vilka salar som visas och i vilken ordning |
| `widget.js` | Widget för iPhone (körs i appen Scriptable) |

## Lägga till eller flytta en sal

Ändra bara i `rooms.json`. Både sidan och widgeten läser listan därifrån, så widgeten behöver inte kopieras om.
Salens `id` är TimeEdits objekt-id för lokalen (typ `264060.195`).
