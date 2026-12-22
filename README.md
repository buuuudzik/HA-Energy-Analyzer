# Energy Analyzer 0.1.0

[![Add Energy Analyzer to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Energy-Analyzer)

[Polski](#polski) · [Deutsch](#deutsch) · [Español](#español) · [Français](#français) · [Italiano](#italiano) · [Português](#português)

Home Assistant app for time-of-use electricity analysis. Define tariffs by hour, weekday and holiday, with fixed fees and validity periods (for example the whole of 2026). Add energy meters and sums of meters. Charts split consumption into tariff zones (day/night) for today, the last 24 h, a week, a month, a year, the meter's own billing period (for example the 15th to the 14th) or a custom range. Enter monthly invoices to compare them with measured values.

![Analysis](screenshots/analysis.png)

## Features

- **Tariffs**: zones with prices per kWh, hourly rules for weekdays and holidays (rules can be limited to months), fixed fees per month, day or year, and validity dates. Templates: G11, G12, G12w. **Copy for next year** creates the next yearly tariff in one click. A weekly heatmap previews the schedule.
- **Holidays**: Polish public holidays (including Easter, Corpus Christi and 24 December from 2025) are calculated automatically. You can add extra days.
- **Meters**: any Home Assistant energy sensor with long-term statistics (`state_class: total` or `total_increasing`). Each meter has its own billing day (1–28) and can be limited to selected tariffs. When tariffs overlap, the one with the latest start date applies.
- **Sums**: combine selected meters, for example house + heat pump.
- **Analysis**: stacked charts by zone, kWh, share, energy cost, fixed fees, total and a forecast for the current period. Use ‹ › to move between periods (for example month by month).
- **Invoices**: enter kWh per zone and the gross amount for a billing period. The app compares them with measured values and estimated cost and charts invoice history.
- **Dashboard cards**: an overview of all meters and a meter chart with view switching.
- **Backup**: download JSON and restore by drag and drop. **Demo**: sample meters with synthetic data.
- 7 languages (en-US, pl, de, es, fr, it, pt), detected from Home Assistant or chosen in Settings.

![Tariffs](screenshots/tariffs.png)

## Installation

1. Click the button above or add `https://github.com/buuuudzik/HA-Energy-Analyzer` in **Settings → Apps → App store → ⋮ → Repositories**.
2. Install **Energy Analyzer**, start it and open it from the sidebar.
3. Try **Load demo**, or add a tariff (**Tariffs → Add tariff**, start from a template) and a meter (**Meters → Add meter**).

Data comes from the Home Assistant recorder (hourly statistics). The current, not yet compiled hour is filled from 5-minute statistics. Fees accrue per hour, so DST days are handled correctly.

## Dashboard cards

1. In the app, open **Settings → Install integration and cards**.
2. Restart Home Assistant Core and add **Energy Analyzer** in **Settings → Devices & services → Add integration**.
3. Add the dashboard resource `/local/energy_analyzer/energy-analyzer.js` (JavaScript module).

```yaml
type: custom:energy-analyzer
```

```yaml
type: custom:energy-analyzer-meter
meter: house_total   # meter or sum id; defaults to the first one
view: billing        # today | 24h | week | month | billing | year
```

Cards read data through the integration as the logged-in user. A user sees a meter or sum only if they can read every source entity. **Cards for administrators only** in Settings hides cards from other users.

![Invoices](screenshots/invoices.png)

## Development

```sh
cd energy_analyzer
npm test                      # node --test
python3 -m unittest test_cards
npm run dev                   # http://127.0.0.1:8099, demo meters work offline
```

---

## Polski

Aplikacja Home Assistant do analizy zużycia energii w taryfach strefowych. Taryfy definiujesz godzinowo dla dni tygodnia i świąt (święta jako wyjątki), z opłatami stałymi i okresem obowiązywania, np. cały 2026 rok. Dodajesz liczniki energii i sumy wybranych liczników. Wykresy dzielą zużycie na strefy (dzienna/nocna): dziś, ostatnie 24 h, tydzień, miesiąc, rok, własny okres rozliczeniowy licznika (np. od 15. do 14.) lub zakres własny. Strzałkami ‹ › przeskakujesz o okres, np. o miesiąc. Faktury z danego okresu (kWh w strefach i kwota brutto) aplikacja porównuje z pomiarem i wyliczeniem.

- **Taryfy**: szablony G11, G12, G12w, reguły ograniczane do miesięcy, opłaty stałe (miesięcznie, dziennie, rocznie), mapa tygodnia, **Kopiuj na następny rok**.
- **Święta**: polskie święta ustawowe liczone automatycznie (w tym Wielkanoc, Boże Ciało i Wigilia od 2025), plus własne dni.
- **Liczniki**: sensor energii ze statystykami długoterminowymi (`state_class: total` lub `total_increasing`), własny dzień rozliczenia 1–28, opcjonalnie wybrane taryfy.
- **Karty**: `custom:energy-analyzer` (przegląd) i `custom:energy-analyzer-meter` (wykres licznika). Instalacja: **Ustawienia → Zainstaluj integrację i karty**, restart Home Assistant Core, dodanie integracji **Energy Analyzer** i zasobu `/local/energy_analyzer/energy-analyzer.js`. Użytkownik widzi licznik tylko, jeśli ma odczyt wszystkich jego encji. Opcja **Widżety tylko dla administratorów** ukrywa karty przed pozostałymi.
- **Kopia zapasowa**: pobieranie JSON i przywracanie przez przeciągnięcie pliku. **Demo** działa bez danych z Home Assistant.

## Deutsch

Home-Assistant-App zur Analyse des Stromverbrauchs in Zeittarifen. Tarife werden stundenweise nach Wochentag und Feiertag definiert, mit Grundgebühren und Gültigkeitszeitraum (z. B. das ganze Jahr 2026). Zähler und Zählersummen zeigen den Verbrauch je Tarifzone für heute, die letzten 24 h, Woche, Monat, Jahr, den eigenen Abrechnungszeitraum des Zählers (z. B. 15. bis 14.) oder einen eigenen Zeitraum. Monatsrechnungen werden mit den Messwerten verglichen. Karten: `custom:energy-analyzer` und `custom:energy-analyzer-meter`. Unter **Einstellungen → Integration und Karten installieren**, danach Home Assistant Core neu starten, die Integration **Energy Analyzer** hinzufügen und die Ressource `/local/energy_analyzer/energy-analyzer.js` eintragen. Zähler brauchen Langzeitstatistiken (`state_class: total` oder `total_increasing`).

## Español

App de Home Assistant para analizar el consumo eléctrico con tarifas por franjas horarias. Las tarifas se definen por hora, día de la semana y festivos, con cargos fijos y periodo de vigencia (por ejemplo todo 2026). Los contadores y sumas de contadores muestran el consumo por franja para hoy, las últimas 24 h, semana, mes, año, el periodo de facturación propio del contador (por ejemplo del 15 al 14) o un rango personalizado. Las facturas mensuales se comparan con lo medido. Tarjetas: `custom:energy-analyzer` y `custom:energy-analyzer-meter`. Usa **Ajustes → Instalar integración y tarjetas**, reinicia Home Assistant Core, añade la integración **Energy Analyzer** y el recurso `/local/energy_analyzer/energy-analyzer.js`. Los contadores necesitan estadísticas a largo plazo (`state_class: total` o `total_increasing`).

## Français

App Home Assistant pour analyser la consommation électrique en tarification horaire. Les tarifs se définissent par heure, jour de la semaine et jours fériés, avec abonnements fixes et période de validité (par exemple toute l’année 2026). Les compteurs et sommes de compteurs affichent la consommation par plage pour aujourd’hui, les dernières 24 h, la semaine, le mois, l’année, la période de facturation propre au compteur (par exemple du 15 au 14) ou une plage personnalisée. Les factures mensuelles sont comparées aux mesures. Cartes : `custom:energy-analyzer` et `custom:energy-analyzer-meter`. Utilisez **Paramètres → Installer l’intégration et les cartes**, redémarrez Home Assistant Core, ajoutez l’intégration **Energy Analyzer** et la ressource `/local/energy_analyzer/energy-analyzer.js`. Les compteurs nécessitent des statistiques à long terme (`state_class: total` ou `total_increasing`).

## Italiano

App Home Assistant per analizzare i consumi elettrici con tariffe a fasce orarie. Le tariffe si definiscono per ora, giorno della settimana e festivi, con quote fisse e periodo di validità (ad esempio tutto il 2026). Contatori e somme di contatori mostrano il consumo per fascia per oggi, le ultime 24 h, settimana, mese, anno, il periodo di fatturazione del contatore (ad esempio dal 15 al 14) o un intervallo personalizzato. Le bollette mensili vengono confrontate con i valori misurati. Schede: `custom:energy-analyzer` e `custom:energy-analyzer-meter`. Usa **Impostazioni → Installa integrazione e schede**, riavvia Home Assistant Core, aggiungi l’integrazione **Energy Analyzer** e la risorsa `/local/energy_analyzer/energy-analyzer.js`. I contatori richiedono statistiche a lungo termine (`state_class: total` o `total_increasing`).

## Português

App do Home Assistant para analisar o consumo elétrico em tarifas bi-horárias. As tarifas definem-se por hora, dia da semana e feriados, com taxas fixas e período de validade (por exemplo todo o ano de 2026). Contadores e somas de contadores mostram o consumo por período tarifário para hoje, as últimas 24 h, semana, mês, ano, o período de faturação próprio do contador (por exemplo de 15 a 14) ou um intervalo personalizado. As faturas mensais são comparadas com os valores medidos. Cartões: `custom:energy-analyzer` e `custom:energy-analyzer-meter`. Use **Definições → Instalar integração e cartões**, reinicie o Home Assistant Core, adicione a integração **Energy Analyzer** e o recurso `/local/energy_analyzer/energy-analyzer.js`. Os contadores precisam de estatísticas de longo prazo (`state_class: total` ou `total_increasing`).
