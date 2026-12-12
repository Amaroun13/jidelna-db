import json
import os
import tempfile
from pathlib import Path

import requests

url = "https://app.strava.cz/api/jidelnickyPage"
cilovy_soubor = Path(__file__).parent / "data" / "jidelnicek.json"

payload = '{"cislo":"1437","lang":"CZ"}'  # musí být string

headers = {
    "Content-Type": "text/plain;charset=UTF-8"
}


def stahni_jidelnicek(session=requests):
    response = session.post(url, data=payload, headers=headers, timeout=60)
    response.raise_for_status()

    try:
        menu = response.json()
    except ValueError as error:
        raise ValueError("Odpověď jídelníčku není platný JSON.") from error

    if not isinstance(menu, dict) or not isinstance(menu.get("meals"), dict):
        raise ValueError("Odpověď jídelníčku neobsahuje očekávaná data meals.")

    if not any(isinstance(table, list) and table for table in menu["meals"].values()):
        raise ValueError("Odpověď jídelníčku neobsahuje žádná jídla.")

    return response.content


def uloz_atomic(soubor, obsah):
    soubor.parent.mkdir(parents=True, exist_ok=True)
    temp_path = None

    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=soubor.parent,
            prefix=f".{soubor.name}.",
            suffix=".tmp",
            delete=False
        ) as temp_file:
            temp_path = Path(temp_file.name)
            temp_file.write(obsah)
            temp_file.flush()
            os.fsync(temp_file.fileno())

        os.replace(temp_path, soubor)
    finally:
        if temp_path and temp_path.exists():
            temp_path.unlink()


def aktualizuj_jidelnicek(session=requests, soubor=cilovy_soubor):
    obsah = stahni_jidelnicek(session)
    uloz_atomic(soubor, obsah)


def main():
    aktualizuj_jidelnicek()
    print(f"Jídelníček byl uložen do {cilovy_soubor}")


if __name__ == "__main__":
    main()
