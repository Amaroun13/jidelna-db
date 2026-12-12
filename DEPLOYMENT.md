# Bezpečné nasazení do produkce

Tento postup předpokládá statický web na GitHub Pages, databázi Supabase a Discord bota na Pella. Migrace databáze je aditivní: nemění ani nemaže existující recenze. Během krátkého restartu bota nebudou dostupné nové Discord interakce; web zůstane dostupný.

## 1. Příprava a záloha

Nasazujte mimo čas automatické aktualizace jídelníčku. Nejdříve ověřte, že máte přístup do GitHubu, Supabase i Pella a že znáte aktuální produkční commit a verzi bota.

Před sloučením release větve vytvořte zálohu současné verze repozitáře a dat:

```bash
git fetch origin
BACKUP_DIR="../jidelna-db-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$BACKUP_DIR"
git rev-parse origin/main > "$BACKUP_DIR/production-commit.txt"
git archive --format=tar.gz --output="$BACKUP_DIR/production-source.tar.gz" origin/main
git bundle create "$BACKUP_DIR/repository.bundle" --all
```

Zálohujte také produkční databázi. Preferujte zálohu/PITR v ovládacím panelu Supabase. Pokud používáte `pg_dump`, uložte výstup mimo repozitář a přístupový řetězec načtěte skrytě, nikoli jako argument příkazu:

```bash
read -rsp "Supabase DB URL: " SUPABASE_DB_URL
printf '\n'
export SUPABASE_DB_URL
pg_dump "$SUPABASE_DB_URL" --format=custom --file="$BACKUP_DIR/supabase.dump"
unset SUPABASE_DB_URL
```

Ověřte, že dump není prázdný a že jej lze přečíst příkazem `pg_restore --list "$BACKUP_DIR/supabase.dump"`. Pokud máte staging, ověřte obnovu právě tam, nikdy ne nad produkční databází. Pokud `pg_dump` nemáte, vytvořte a ověřte zálohu v Supabase Dashboardu.

Produkční proměnné prostředí bota zaznamenejte v zabezpečeném správci tajemství nebo exportu hostingu Pella. Nekopírujte `.env` do repozitáře ani do běžně přístupné zálohy. Zálohujte také aktuální nasazený ZIP bota přímo z Pella; archiv `bot.zip` v repozitáři nemusí být totožný s běžící produkční verzí.

## 2. Přednasazovací kontroly

Změny nejprve projděte přes běžný pull request/release proces. Před jeho sloučením spusťte z vývojové větve:

```bash
python3 bot/build_deploy_zip.py
git diff --check
python3 -m unittest discover -s tests -v
cd bot
npm ci
npm test
npm audit --omit=dev
```

Frontend je statický a nepotřebuje build. Ověřte, že `bot.zip` obsahuje `package.json`, `package-lock.json`, `index.js`, `src/` a `test/`, ale neobsahuje `.env` ani `node_modules`:

```bash
unzip -l bot.zip
```

Po schválení a sloučení pull requestu aktualizujte čistý release checkout. Nespouštějte `git pull` v pracovním adresáři s neuloženými změnami:

```bash
git fetch origin
git switch main
git pull --ff-only origin main
git diff --check
```

GitHub Pages nasadí statický web z release větve; na produkční webový server se nepřihlašuje ani se tam nespouští `git pull`.

## 3. Nasazení webu a databáze

1. Sloučte ověřený release do větve nasazované na GitHub Pages. Počkejte na úspěšné dokončení GitHub Pages deploymentu.
2. Ověřte veřejnou stránku a načtení existujících jídel a recenzí. Nový frontend stále používá povolené veřejné sloupce.
3. V Pella dočasně zastavte bota. Nemažte jeho instanci ani databázová data.
4. V Supabase SQL Editoru spusťte jednou migraci:

   `supabase/migrations/20261212_public_review_privileges_and_notifications.sql`

   Předpokládá předchozí migrace `20261122_discord_reviews.sql` a `20261125_review_summary.sql`. Nová migrace omezuje veřejné čtení na potřebné sloupce, přidává indexy a přidává nullable/nové výchozí sloupce pro opakované doručení oznámení. Stávající čekající recenze zůstávají beze změny a nezačnou se hromadně znovu odesílat.

   Vytváření indexů může krátce blokovat zápisy do příslušných tabulek. Bot je proto během migrace zastavený; při neobvykle velkých tabulkách si předem naplánujte nízkou zátěž a ověřte dobu běhu na stagingu.
5. Ověřte oprávnění a zachování dat v SQL Editoru:

   ```sql
   select
       has_column_privilege('anon', 'public.approved_reviews', 'rating', 'SELECT') as rating_is_public,
       has_column_privilege('anon', 'public.approved_reviews', 'meal_id', 'SELECT') as meal_id_is_public,
       has_column_privilege('anon', 'public.approved_reviews', 'discord_user_id', 'SELECT') as discord_id_is_public;

   select count(*) as approved_review_count from public.approved_reviews;

   select to_regclass('public.pending_reviews_notification_due_idx') as notification_index,
          to_regclass('public.approved_reviews_meal_date_idx') as review_date_index;
   ```

   Očekávané hodnoty jsou `true`, `true`, `false`; indexy musí vrátit názvy a počet recenzí má odpovídat záloze. Při nečekaném výsledku nepokračujte k restartu nového bota.

## 4. Aktualizace a restart bota

Nahrajte nový `bot.zip` na Pella a rozbalte jeho obsah tak, aby `package.json` byl v kořenovém adresáři aplikace. Použijte Node.js 22 nebo novější. V konzoli hostingu spusťte:

```bash
npm ci
npm test
npm start
```

Pro tuto verzi nejsou potřeba nové proměnné prostředí ani změny stávajícího `.env`. Zachovejte hodnoty existujících Discord ID, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PRIRAZENI_URL` a `AUTO_REVIEWS_ENABLED`. Tajný klíč `service_role` nikdy nevkládejte do webového repozitáře.

Zkontrolujte log `Bot běží jako ...` a ověřte, že příkazy `/otevrit-jidlo` a `/zavrit-jidlo` fungují. V testovacím prostředí odešlete recenzi, ověřte jedinou zprávu v moderátorském kanálu, její schválení/zamítnutí a zobrazení schválené recenze na webu. Ověření opakování po výpadku Discordu provádějte pouze ve stagingu; produkční oprávnění záměrně nerozbíjejte.

## 5. Plán návratu (rollback)

Pokud se objeví kritická chyba:

1. Zastavte nového bota v Pella.
2. Vraťte zálohovaný produkční ZIP bota, spusťte `npm ci` (pokud archiv neobsahuje závislosti) a znovu spusťte `npm start`.
3. Pokud se problém týká webu, vraťte release běžným revert commitem a nechte GitHub Pages dokončit nový deployment. Nepoužívejte `git reset --hard` ani force-push.
4. Novou databázovou migraci běžně **nevracejte**: přidané sloupce a indexy stará verze ignoruje, existující recenze zůstávají zachovány a sloupcová oprávnění ponechávají starému frontendu přístup k polím, která používá. Neobnovujte celý databázový dump kvůli chybě aplikace; tím by se mohly ztratit zápisy vzniklé po záloze.
5. Pokud chyba souvisí přímo s databázovou migrací, ponechte bota zastaveného, zachovejte logy a nejprve porovnejte stav se zálohou. Neudělujte zpět veřejné `SELECT` na celou tabulku. Opravu migrace nebo obnovu dat proveďte až po ověření konkrétního dopadu.
