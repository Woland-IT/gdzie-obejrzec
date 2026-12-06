# Gdzie obejrzeć?

Wyszukiwarka filmów i seriali: gdzie w Polsce obejrzysz je online (abonament, wypożyczenie, zakup, za darmo).

- Strona: https://woland-it.github.io/gdzie-obejrzec/
- Czysty HTML/CSS/JS, bez kluczy API – przeglądarka wczytuje tylko statyczne pliki JSON z `data/`.
- `data/index.json` – lekki indeks wyszukiwania; `data/d/NNN.json` – szczegóły w paczkach (pobierane po otwarciu karty).
- Katalog buduje GitHub Actions codziennie (`.github/workflows/update.yml`, skrypt `scripts/build_catalog.py`).
- Źródło danych: JustWatch (nieoficjalny publiczny interfejs GraphQL, bez klucza), kraj PL, język pl.
