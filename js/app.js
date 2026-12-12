let jidla = [];
let indexJidel = [];
let vyhledavac;
const list = document.getElementById("list");
const detail = document.getElementById("detail");
const search = document.getElementById("search");
const detailImg = document.getElementById("detail-img");
const detailImgFallback = document.getElementById("detail-img-fallback");
const body = document.body;
const obedDnes = document.getElementById("obed-dnes");
const obedZitra = document.getElementById("obed-zitra");
const historyPage = document.getElementById("historie-stranka");
const historySearch = document.getElementById("history-search");
const historyDateFrom = document.getElementById("history-date-from");
const historyDateTo = document.getElementById("history-date-to");
const historyGoDate = document.getElementById("history-go-date");
const historyList = document.getElementById("history-list");
const historyStatus = document.getElementById("history-status");
const historyCalendar = document.getElementById("history-calendar");
const historyCalendarTitle = document.getElementById("history-calendar-title");
const historyCalendarDays = document.getElementById("history-calendar-days");
const statisticsPage = document.getElementById("statistiky");
const statisticsStatus = document.getElementById("statistiky-stav");
const statisticsRankings = document.getElementById("statistiky-zebricek");
const bestMealsList = document.getElementById("nejlepsi-jidla");
const worstMealsList = document.getElementById("nejhorsi-jidla");
let historyData = null;
let statisticsData = null;
let mealsLoadingPromise = null;
let currentPage = "home";
let detailReturnPage = "home";
let activeCalendarInput = null;
let activeCalendarButton = null;
let displayedCalendarMonth = null;

detailImg.addEventListener("error", () => {
    detailImg.classList.add("hidden");
    detailImgFallback.classList.remove("hidden");
});

async function nactiJidla() {
    const res = await fetch("data/jidla.json");
    if (!res.ok) throw new Error("Seznam jídel se nepodařilo načíst.");
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) {
        throw new Error("Soubor se seznamem jídel nemá očekávaný formát.");
    }
    jidla = data;
    indexJidel = jidla.flatMap(jidlo =>
        nazvyJidla(jidlo).map(nazev => ({
            jidlo,
            nazev: normalizeText(nazev),
            zobrazovanyNazev: nazev
        }))
    );
    vyhledavac = new Fuse(indexJidel, {
        keys: ["nazev"],
        threshold: 0.4,
        ignoreLocation: true,
        minMatchCharLength: 2
    });
}

function zajistiNacteniJidel() {
    if (!mealsLoadingPromise) {
        mealsLoadingPromise = nactiJidla().catch(error => {
            mealsLoadingPromise = null;
            throw error;
        });
    }
    return mealsLoadingPromise;
}

function formatDatum(datum) {
    return `${String(datum.getDate()).padStart(2, "0")}.${String(datum.getMonth() + 1).padStart(2, "0")}.${datum.getFullYear()}`;
}

function menuProDatum(jidelnicek, datum) {
    const jidla = Object.values(jidelnicek.meals || {})
        .flat()
        .filter(jidlo => jidlo.datum === datum && ["O1", "O2", "O3"].includes(jidlo.druh));

    return ["O1", "O2", "O3"].map(druh => {
        const jidlo = jidla.find(polozka => polozka.druh === druh);
        return jidlo && typeof jidlo.nazev === "string" && jidlo.nazev.trim()
            ? jidlo.nazev.trim()
            : "-";
    });
}

function najdiJidlo(nazev) {
    if (nazev === "-") return null;
    const hledanyNazev = normalizeText(nazev);
    return jidla.find(jidlo =>
        nazvyJidla(jidlo).some(jinyNazev => normalizeText(jinyNazev) === hledanyNazev)
    ) || null;
}

function nazvyJidla(jidlo) {
    return [jidlo.nazev, ...(jidlo.alternativniNazvy || [])];
}

function zobrazObedy(jidelnicek) {
    const dnes = new Date();
    const zitra = new Date(dnes);
    zitra.setDate(zitra.getDate() + 1);
    const zobrazMenu = (cil, menu) => {
        cil.replaceChildren();
        menu.forEach((nazev, index) => {
            if (index > 0) cil.appendChild(document.createTextNode("\n"));
            cil.appendChild(document.createTextNode(`${index + 1}. `));

            const jidlo = najdiJidlo(nazev);
            if (!jidlo) {
                cil.appendChild(document.createTextNode(nazev));
                return;
            }

            const odkaz = document.createElement("a");
            odkaz.href = cestaKJidlu(jidlo);
            odkaz.textContent = nazev;
            cil.appendChild(odkaz);
        });
    };

    zobrazMenu(obedDnes, menuProDatum(jidelnicek, formatDatum(dnes)));
    zobrazMenu(obedZitra, menuProDatum(jidelnicek, formatDatum(zitra)));
}

async function nactiObedy() {
    try {
        const res = await fetch("data/jidelnicek.json");
        if (!res.ok) throw new Error("Jídelníček se nepodařilo načíst");
        zobrazObedy(await res.json());
    } catch {
        obedDnes.textContent = "1. -\n2. -\n3. -";
        obedZitra.textContent = "1. -\n2. -\n3. -";
    }
}

function zobrazJidla(data) {
    list.innerHTML = "";
    data.forEach(jidlo => {
        const item = document.createElement("div");
        const odkaz = document.createElement("a");
        odkaz.href = cestaKJidlu(jidlo);
        odkaz.textContent = jidlo.zobrazovanyNazev || jidlo.nazev;
        item.appendChild(odkaz);
        list.appendChild(item);
    });
}

function cestaKJidlu(jidlo) {
    return `#/jidlo/${encodeURIComponent(jidlo.id)}`;
}

function zobrazDetail(jidlo) {
    historyPage.classList.add("hidden");
    statisticsPage.classList.add("hidden");
    body.classList.remove("history-open", "statistics-open");
    body.classList.add("detail-open");
    list.classList.add("hidden");
    detail.classList.remove("hidden");

    document.getElementById("detail-nazev").textContent = jidlo.nazev;
    detailImg.classList.remove("hidden");
    detailImgFallback.classList.add("hidden");
    detailImg.alt = `Fotografie jídla ${jidlo.nazev}`;
    if (jidlo.obrazek) {
        detailImg.src = jidlo.obrazek;
    } else {
        detailImg.removeAttribute("src");
        detailImgFallback.classList.remove("hidden");
    }
    nactiRecenze(jidlo.id);
}

function normalizeText(text) {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function datumHistorieNaCas(datum) {
    const shoda = datum.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!shoda) throw new Error(`Neplatné datum v historii jídel: ${datum}`);
    const [den, mesic, rok] = shoda.slice(1).map(Number);
    const cas = datumUtcNaCas(rok, mesic, den);
    if (cas === null) {
        throw new Error(`Neplatné datum v historii jídel: ${datum}`);
    }
    return cas;
}

function datumCeskyNaCas(datum) {
    const shoda = datum.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (!shoda) return null;
    const [den, mesic, rok] = shoda.slice(1).map(Number);
    return datumUtcNaCas(rok, mesic, den);
}

function datumUtcNaCas(rok, mesic, den) {
    if (
        ![rok, mesic, den].every(Number.isInteger)
        || rok < 1
        || mesic < 1
        || mesic > 12
        || den < 1
    ) {
        return null;
    }

    const datum = new Date(0);
    datum.setUTCHours(0, 0, 0, 0);
    datum.setUTCFullYear(rok, mesic - 1, den);
    if (
        datum.getUTCFullYear() !== rok
        || datum.getUTCMonth() !== mesic - 1
        || datum.getUTCDate() !== den
    ) {
        return null;
    }
    return datum.getTime();
}

function datumHistorieDoIso(datum) {
    const [den, mesic, rok] = datum.split(".");
    return `${rok}-${mesic.padStart(2, "0")}-${den.padStart(2, "0")}`;
}

function datumDoCeskeho(datum) {
    return `${String(datum.getUTCDate()).padStart(2, "0")}.${String(datum.getUTCMonth() + 1).padStart(2, "0")}.${datum.getUTCFullYear()}`;
}

function datumDoUtc(rok, mesic, den) {
    const datum = new Date(0);
    datum.setUTCHours(0, 0, 0, 0);
    datum.setUTCFullYear(rok, mesic, den);
    return datum;
}

function otevriKalendář(event) {
    const tlacitko = event.currentTarget;
    const obal = tlacitko.closest(".history-date-entry");
    activeCalendarInput = obal.querySelector("input");
    activeCalendarButton = tlacitko;
    obal.appendChild(historyCalendar);

    const datumVPoli = datumCeskyNaCas(activeCalendarInput.value);
    const vychoziDatum = datumVPoli === null ? new Date() : new Date(datumVPoli);
    const rok = datumVPoli === null ? vychoziDatum.getFullYear() : vychoziDatum.getUTCFullYear();
    const mesic = datumVPoli === null ? vychoziDatum.getMonth() : vychoziDatum.getUTCMonth();
    displayedCalendarMonth = datumDoUtc(rok, mesic, 1);
    historyCalendar.classList.remove("hidden");

    document.querySelectorAll(".history-calendar-toggle").forEach(button => {
        button.setAttribute("aria-expanded", String(button === tlacitko));
    });

    vykresliKalendář();
    const rect = obal.getBoundingClientRect();
    const width = historyCalendar.getBoundingClientRect().width;
    const left = Math.max(8 - rect.left, Math.min(0, window.innerWidth - 8 - rect.left - width));
    historyCalendar.style.left = `${left}px`;
}

function zavriKalendář(restoreFocus = false) {
    historyCalendar.classList.add("hidden");
    document.querySelectorAll(".history-calendar-toggle").forEach(button => {
        button.setAttribute("aria-expanded", "false");
    });
    if (restoreFocus && activeCalendarButton) activeCalendarButton.focus();
    activeCalendarInput = null;
    activeCalendarButton = null;
}

function vykresliKalendář() {
    if (!displayedCalendarMonth) return;
    const rok = displayedCalendarMonth.getUTCFullYear();
    const mesic = displayedCalendarMonth.getUTCMonth();
    historyCalendarTitle.textContent = new Intl.DateTimeFormat("cs-CZ", {
        month: "long",
        year: "numeric",
        timeZone: "UTC"
    }).format(displayedCalendarMonth);
    historyCalendarDays.replaceChildren();

    const prvniDen = datumDoUtc(rok, mesic, 1);
    const pocetDni = datumDoUtc(rok, mesic + 1, 0).getUTCDate();
    const posun = (prvniDen.getUTCDay() + 6) % 7;
    for (let prazdne = 0; prazdne < posun; prazdne += 1) {
        const bunka = document.createElement("span");
        bunka.setAttribute("aria-hidden", "true");
        historyCalendarDays.appendChild(bunka);
    }

    const vybraneDatum = activeCalendarInput
        ? datumCeskyNaCas(activeCalendarInput.value)
        : null;
    const dnes = new Date();
    const casDnes = datumUtcNaCas(dnes.getFullYear(), dnes.getMonth() + 1, dnes.getDate());
    for (let den = 1; den <= pocetDni; den += 1) {
        const cas = datumUtcNaCas(rok, mesic + 1, den);
        const datum = new Date(cas);
        const tlacitko = document.createElement("button");
        tlacitko.type = "button";
        tlacitko.className = "history-calendar-day";
        tlacitko.textContent = String(den);
        tlacitko.setAttribute("aria-pressed", String(cas === vybraneDatum));
        if (cas === casDnes) tlacitko.dataset.today = "true";
        tlacitko.setAttribute("aria-label", new Intl.DateTimeFormat("cs-CZ", {
            day: "numeric",
            month: "long",
            year: "numeric",
            timeZone: "UTC"
        }).format(datum));
        tlacitko.addEventListener("click", () => {
            activeCalendarInput.value = datumDoCeskeho(datum);
            activeCalendarInput.dispatchEvent(new Event("input", { bubbles: true }));
            const input = activeCalendarInput;
            zavriKalendář();
            input.focus();
        });
        historyCalendarDays.appendChild(tlacitko);
    }
}

function zobrazHistorickePolozky() {
    if (historyData === null) return;
    historyList.replaceChildren();

    const odText = historyDateFrom.value;
    const doText = historyDateTo.value;
    const od = odText ? datumCeskyNaCas(odText) : null;
    const doData = doText ? datumCeskyNaCas(doText) : null;

    if (
        (odText && od === null)
        || (doText && doData === null)
    ) {
        historyStatus.textContent = "Zadejte platná data pro vyhledávání.";
        return;
    }
    if (od !== null && doData !== null && od > doData) {
        historyStatus.textContent = "Počáteční datum nesmí být později než koncové datum.";
        return;
    }

    const dotaz = normalizeText(historySearch.value.trim());
    const polozky = historyData.filter(polozka =>
        normalizeText(polozka.nazev).includes(dotaz)
        && (od === null || datumHistorieNaCas(polozka.datum) >= od)
        && (doData === null || datumHistorieNaCas(polozka.datum) <= doData)
    );

    if (!polozky.length) {
        historyStatus.textContent = historyData.length
            ? "Zadanému hledání neodpovídají žádná jídla."
            : "Historie zatím neobsahuje žádná jídla.";
        return;
    }

    historyStatus.textContent = "";
    const skupiny = new Map();
    polozky.forEach(polozka => {
        if (!skupiny.has(polozka.datum)) skupiny.set(polozka.datum, []);
        skupiny.get(polozka.datum).push(polozka);
    });

    skupiny.forEach((jidlaProDen, datumText) => {
        const den = document.createElement("section");
        den.className = "history-day";
        den.id = `history-day-${datumHistorieDoIso(datumText)}`;

        const nadpis = document.createElement("h3");
        nadpis.className = "history-day-heading";
        const datum = document.createElement("time");
        datum.dateTime = datumHistorieDoIso(datumText);
        datum.textContent = datumText;
        nadpis.appendChild(datum);
        den.appendChild(nadpis);

        const seznam = document.createElement("ul");
        seznam.className = "history-day-items";
        jidlaProDen.forEach(polozka => {
            const radek = document.createElement("li");
            radek.className = "history-item";

            const varianta = document.createElement("span");
            varianta.className = "history-variant";
            varianta.textContent = {
                O1: "Oběd 1",
                O2: "Oběd 2",
                O3: "Oběd 3"
            }[polozka.variant] || polozka.variant;
            radek.appendChild(varianta);

            const jidlo = jidla.find(item => item.id === polozka.meal_id);
            const nazev = document.createElement(jidlo ? "a" : "span");
            nazev.textContent = polozka.nazev;
            if (jidlo) nazev.href = cestaKJidlu(jidlo);
            radek.appendChild(nazev);
            seznam.appendChild(radek);
        });

        den.appendChild(seznam);
        historyList.appendChild(den);
    });
}

function prejdiNaDatumHistorie(event) {
    event.preventDefault();
    if (historyData === null) {
        historyStatus.textContent = "Historii jídel zatím nelze prohledat.";
        return;
    }

    const hledaneDatum = historyGoDate.value;
    const casHledanehoData = datumCeskyNaCas(hledaneDatum);
    if (casHledanehoData === null) {
        historyStatus.textContent = "Vyberte platné datum.";
        historyGoDate.focus();
        return;
    }

    const polozka = historyData.find(
        jidlo => datumHistorieNaCas(jidlo.datum) === casHledanehoData
    );
    if (!polozka) {
        historyStatus.textContent = `V historii nejsou žádná jídla z data ${hledaneDatum}.`;
        return;
    }

    const skupina = document.getElementById(`history-day-${datumHistorieDoIso(polozka.datum)}`);
    if (!skupina) {
        historyStatus.textContent = "Toto datum není viditelné kvůli aktuálním filtrům.";
        return;
    }

    skupina.setAttribute("tabindex", "-1");
    skupina.focus({ preventScroll: true });
    skupina.scrollIntoView({ behavior: "smooth", block: "start" });
    historyStatus.textContent = `Přechod na ${polozka.datum}.`;
}

function agregujHodnoceniStatistik(recenze) {
    const souhrny = new Map();
    recenze.forEach(recenzeJidla => {
        if (
            !Number.isInteger(recenzeJidla.meal_id)
            || !Number.isInteger(recenzeJidla.rating)
            || recenzeJidla.rating < 1
            || recenzeJidla.rating > 5
        ) {
            throw new Error("Hodnocení recenzí nemají očekávaný formát.");
        }

        const souhrn = souhrny.get(recenzeJidla.meal_id) || { soucet: 0, pocet: 0 };
        souhrn.soucet += recenzeJidla.rating;
        souhrn.pocet += 1;
        souhrny.set(recenzeJidla.meal_id, souhrn);
    });

    const jidlaSHodnocenim = [];
    souhrny.forEach((souhrn, mealId) => {
        const jidlo = jidla.find(polozka => polozka.id === mealId);
        if (!jidlo) return;
        jidlaSHodnocenim.push({
            jidlo,
            prumer: souhrn.soucet / souhrn.pocet,
            pocet: souhrn.pocet
        });
    });

    return { pocetRecenzi: recenze.length, jidla: jidlaSHodnocenim };
}

function textPoctuRecenzi(pocet) {
    if (pocet === 1) return "1 recenze";
    if (pocet >= 2 && pocet <= 4) return `${pocet} recenze`;
    return `${pocet} recenzí`;
}

function vykresliZebricek(cil, polozky) {
    cil.replaceChildren();
    polozky.slice(0, 3).forEach((polozka, index) => {
        const radek = document.createElement("li");
        radek.className = "statistics-item";

        const poradi = document.createElement("span");
        poradi.className = "statistics-position";
        poradi.textContent = `${index + 1}.`;
        radek.appendChild(poradi);

        const obsah = document.createElement("div");
        const odkaz = document.createElement("a");
        odkaz.className = "statistics-meal";
        odkaz.href = cestaKJidlu(polozka.jidlo);
        odkaz.textContent = polozka.jidlo.nazev;
        obsah.appendChild(odkaz);

        const hodnoceni = document.createElement("p");
        hodnoceni.className = "statistics-rating";
        hodnoceni.textContent = `${polozka.prumer.toLocaleString("cs-CZ", {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1
        })} / 5 · ${textPoctuRecenzi(polozka.pocet)}`;
        obsah.appendChild(hodnoceni);
        radek.appendChild(obsah);
        cil.appendChild(radek);
    });
}

function zobrazStatistickeZebricecky() {
    statisticsRankings.classList.add("hidden");
    if (statisticsData.pocetRecenzi === 0) {
        statisticsStatus.textContent = "Zatím nejsou žádné schválené recenze.";
        return;
    }
    if (statisticsData.jidla.length === 0) {
        statisticsStatus.textContent = "Hodnocení se nepodařilo přiřadit k jídlům.";
        return;
    }

    const podleNazvu = (a, b) => a.jidlo.nazev.localeCompare(b.jidlo.nazev, "cs-CZ");
    const nejlepsi = [...statisticsData.jidla].sort(
        (a, b) => b.prumer - a.prumer || b.pocet - a.pocet || podleNazvu(a, b)
    );
    const nejhorsi = [...statisticsData.jidla].sort(
        (a, b) => a.prumer - b.prumer || b.pocet - a.pocet || podleNazvu(a, b)
    );

    statisticsStatus.textContent = "";
    statisticsRankings.classList.remove("hidden");
    vykresliZebricek(bestMealsList, nejlepsi);
    vykresliZebricek(worstMealsList, nejhorsi);
}

async function zobrazStatistiky() {
    currentPage = "statistics";
    body.classList.remove("detail-open", "history-open");
    body.classList.add("statistics-open");
    detail.classList.add("hidden");
    historyPage.classList.add("hidden");
    list.classList.add("hidden");
    statisticsPage.classList.remove("hidden");

    if (statisticsData !== null) {
        zobrazStatistickeZebricecky();
        return;
    }

    statisticsStatus.textContent = "Načítám statistiky...";
    try {
        await zajistiNacteniJidel();
        const recenze = await nactiHodnoceniProStatistiky();
        if (recenze === null) {
            statisticsStatus.textContent = "Databáze recenzí není nakonfigurovaná.";
            return;
        }
        statisticsData = agregujHodnoceniStatistik(recenze);
        zobrazStatistickeZebricecky();
    } catch (error) {
        console.error("Statistiky se nepodařilo načíst.", error);
        statisticsStatus.textContent = jidla.length === 0
            ? "Seznam jídel se nepodařilo načíst. Zkontrolujte dostupnost data/jidla.json a zkuste stránku obnovit."
            : "Statistiky se nepodařilo načíst. Zkuste stránku obnovit.";
    }
}

async function zobrazHistorii() {
    currentPage = "history";
    body.classList.remove("detail-open", "statistics-open");
    statisticsPage.classList.add("hidden");
    body.classList.add("history-open");
    detail.classList.add("hidden");
    list.classList.add("hidden");
    historyPage.classList.remove("hidden");

    if (historyData === null) {
        historyStatus.textContent = "Načítám historii jídel...";
        try {
            const response = await fetch("data/historie-jidel.json");
            if (!response.ok) throw new Error("Historii jídel se nepodařilo načíst.");
            const data = await response.json();
            if (
                !Array.isArray(data)
                || data.some(polozka =>
                    !polozka
                    || typeof polozka.datum !== "string"
                    || typeof polozka.variant !== "string"
                    || typeof polozka.nazev !== "string"
                    || (polozka.meal_id !== null && !Number.isInteger(polozka.meal_id))
                )
            ) {
                throw new Error("Historie jídel nemá očekávaný formát.");
            }
            data.forEach(polozka => datumHistorieNaCas(polozka.datum));
            const poradiVariant = { O1: 1, O2: 2, O3: 3 };
            historyData = data.sort((a, b) =>
                datumHistorieNaCas(b.datum) - datumHistorieNaCas(a.datum)
                || (poradiVariant[a.variant] || 99) - (poradiVariant[b.variant] || 99)
            );
        } catch (error) {
            console.error("Historii jídel se nepodařilo načíst.", error);
            historyStatus.textContent = "Historii jídel se nepodařilo načíst.";
            return;
        }
    }

    zobrazHistorickePolozky();
}

function aktualizujSeznam() {
    if (!vyhledavac) return;
    const text = normalizeText(search.value.trim());
    const presne = text
        ? indexJidel
            .filter(polozka => polozka.nazev.includes(text))
            .map(polozka => ({
                ...polozka.jidlo,
                zobrazovanyNazev: polozka.zobrazovanyNazev
            }))
        : jidla;
    const priblizne = text
        ? vyhledavac.search(text).map(vysledek => ({
            ...vysledek.item.jidlo,
            zobrazovanyNazev: vysledek.item.zobrazovanyNazev
        }))
        : [];
    const unikatni = new Map();
    [...presne, ...priblizne].forEach(jidlo => {
        if (!unikatni.has(jidlo.id)) unikatni.set(jidlo.id, jidlo);
    });
    const filtrovane = [...unikatni.values()].slice(0, 5);
    zobrazJidla(filtrovane);
    list.classList.remove("hidden");
}

function ukryjSeznam() {
    if (!detail.classList.contains("hidden")) return;
    list.classList.add("hidden");
}

function skryjDetail() {
    detail.classList.add("hidden");
    body.classList.remove("detail-open");
    list.classList.remove("hidden");
}

document.getElementById("back").onclick = (event) => {
    event.preventDefault();
    window.location.hash = detailReturnPage === "history"
        ? "#/historie"
        : detailReturnPage === "statistics" ? "#/statistiky" : "";
};

function aktualizujStranku() {
    if (window.location.hash === "#/historie") {
        zobrazHistorii();
        return;
    }
    if (window.location.hash === "#/statistiky") {
        zobrazStatistiky();
        return;
    }

    const shoda = window.location.hash.match(/^#\/jidlo\/(\d+)$/);
    const id = shoda ? Number(shoda[1]) : null;
    const jidlo = id ? jidla.find(polozka => polozka.id === id) : null;

    if (jidlo) {
        detailReturnPage = currentPage;
        historyPage.classList.add("hidden");
        statisticsPage.classList.add("hidden");
        body.classList.remove("history-open", "statistics-open");
        zobrazDetail(jidlo);
    } else {
        currentPage = "home";
        detailReturnPage = "home";
        historyPage.classList.add("hidden");
        statisticsPage.classList.add("hidden");
        body.classList.remove("history-open", "statistics-open");
        skryjDetail();
    }
}

window.addEventListener("hashchange", aktualizujStranku);

document.addEventListener("click", (event) => {
    const target = event.target;
    const calendarOwner = historyCalendar.parentElement;
    if (
        !historyCalendar.classList.contains("hidden")
        && !historyCalendar.contains(target)
        && !calendarOwner.contains(target)
    ) {
        zavriKalendář();
    }
    if (target === search || list.contains(target)) return;
    if (target.id === "back" || detail.contains(target)) return;
    ukryjSeznam();
});

search.onfocus = aktualizujSeznam;
search.onclick = aktualizujSeznam;
search.oninput = aktualizujSeznam;
historySearch.addEventListener("input", zobrazHistorickePolozky);
historyDateFrom.addEventListener("input", zobrazHistorickePolozky);
historyDateTo.addEventListener("input", zobrazHistorickePolozky);
document.getElementById("history-go-form").addEventListener("submit", prejdiNaDatumHistorie);
document.querySelectorAll(".history-calendar-toggle").forEach(button => {
    button.addEventListener("click", otevriKalendář);
});
document.getElementById("history-calendar-previous").addEventListener("click", () => {
    displayedCalendarMonth = datumDoUtc(
        displayedCalendarMonth.getUTCFullYear(),
        displayedCalendarMonth.getUTCMonth() - 1,
        1
    );
    vykresliKalendář();
});
document.getElementById("history-calendar-next").addEventListener("click", () => {
    displayedCalendarMonth = datumDoUtc(
        displayedCalendarMonth.getUTCFullYear(),
        displayedCalendarMonth.getUTCMonth() + 1,
        1
    );
    vykresliKalendář();
});
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !historyCalendar.classList.contains("hidden")) {
        zavriKalendář(true);
    }
});

async function inicializuj() {
    try {
        await zajistiNacteniJidel();
    } catch (error) {
        console.error("Seznam jídel se nepodařilo načíst.", error);
    }
    await nactiObedy();
    aktualizujStranku();
}

inicializuj();
