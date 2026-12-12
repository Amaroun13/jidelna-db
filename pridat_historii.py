import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo


ROOT = Path(__file__).parent
MAPPING_PATH = ROOT / "data" / "prirazeni-jidel.json"
HISTORY_PATH = ROOT / "data" / "historie-jidel.json"
TIMEZONE = ZoneInfo("Europe/Prague")
VARIANT_ORDER = {"O1": 1, "O2": 2, "O3": 3}


def load_json(path):
    with path.open("r", encoding="utf-8") as soubor:
        return json.load(soubor)


def save_json(path, data):
    with path.open("w", encoding="utf-8") as soubor:
        json.dump(data, soubor, ensure_ascii=False, indent=2)
        soubor.write("\n")


def archivuj_jidla(prirazeni, historie, dnes=None):
    if not isinstance(prirazeni, list) or not isinstance(historie, list):
        raise ValueError("Přiřazení i historie musí být seznamy záznamů.")

    dnes = dnes or datetime.now(TIMEZONE).date()
    archivovana_klice = {
        (polozka["datum"], polozka["variant"])
        for polozka in historie
    }

    for polozka in prirazeni:
        datum = datetime.strptime(polozka["datum"], "%d.%m.%Y").date()
        klic = (polozka["datum"], polozka["variant"])
        if datum <= dnes and klic not in archivovana_klice:
            historie.append(dict(polozka))
            archivovana_klice.add(klic)

    historie.sort(
        key=lambda polozka: (
            datetime.strptime(polozka["datum"], "%d.%m.%Y").date(),
            -VARIANT_ORDER.get(polozka["variant"], 99),
        ),
        reverse=True,
    )
    return historie


def main():
    prirazeni = load_json(MAPPING_PATH)
    historie = load_json(HISTORY_PATH) if HISTORY_PATH.exists() else []
    historie = archivuj_jidla(prirazeni, historie)
    save_json(HISTORY_PATH, historie)
    print(f"Historie jídel byla uložena do {HISTORY_PATH}")


if __name__ == "__main__":
    main()
