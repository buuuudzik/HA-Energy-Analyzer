# Energy Analyzer 0.7.1

[![Add Energy Analyzer to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Energy-Analyzer)

[Polski](#polski) · [Deutsch](#deutsch) · [Español](#español) · [Français](#français) · [Italiano](#italiano) · [Português](#português)

Home Assistant app for time-of-use electricity analysis. Define tariffs by hour, weekday and holiday, with fixed fees and validity periods (for example the whole of 2026). Add energy meters and sums of meters. Charts split consumption into tariff zones (day/night) for today, the last 24 h, a week, a month, a year, the meter's own billing period (for example the 15th to the 14th) or a custom range. Enter monthly invoices by hand or upload the PDF to compare them with measured values.

![Analysis](screenshots/analysis.png)

## Features

**Active and reactive power**. In Meters → Edit, add one sensor or L1/L2/L3 independently for active power (W, kW) and signed reactive power (var, kvar). The active power tab shows peaks, time-weighted averages and time above an adjustable threshold. The reactive tab separates inductive and capacitive energy. Reverse the sign if inductive Q is negative on your meter. With both measurements, the estimated inductive excess is max(0, Q − P × tan φ) over simultaneous positive imports. Set the target according to your contract. This estimate does not size equipment.

Both tabs use raw Recorder history for up to seven days per query. Gaps are excluded. The total requires all phases. The chart retains extrema at reduced resolution. For **Difference A − B**, select two active power sensors. The meter filter applies to active power by default and can be disabled independently. False yields 0 W, unknown leaves a gap. Negative results are preserved. Reactive power and manual energy adjustments are independent.

[Active power preview](screenshots/power.png) · [Reactive power preview](screenshots/reactive.png)

**Two-entity filters** compare A with B, A − B with a threshold in A’s unit, or 100 × (A − B) / |B| with a percentage. Select **Require A > 0** to exclude idle readings. At 10.6 kW vs 10 kW the difference is 0.6 kW (6%). W, kW and MW convert automatically. Incompatible units and percentages with B = 0 give an unknown result.

**Meters → Virtual meter** creates a device with power (W) and cumulative energy (kWh) in the Energy Analyzer integration. Install or update the integration as described under Dashboard cards and restart Core. Select a binary source and enter its fixed power. A 100 W load running for 30 minutes adds 0.05 kWh. Power follows state changes, energy updates every 30 seconds and at each transition. Unknown states and Core downtime are excluded. Keep the generated entity IDs for statistics.

Search entities by ID to see current states. Pick a suggested value or type your own. **Test now** evaluates the draft without saving it.

Assign a filter to a meter or sum. Only true intervals count. Energy within a sample is prorated by time.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Meter adjustments** are available in Analysis, Invoices and Settlements. Name an exclusion or enter signed kWh for one zone at a specific time. Select the views or individual documents it applies to. The end time is exclusive. Earlier exclusions take precedence in overlaps. Five-minute readings are used at partial hours when available and consistent with the hourly sum. Approximate values (≈) are prorated. Manual changes apply once, even during exclusions. The results and new PDF reports list each adjustment. Source readings, original invoices and fixed fees stay unchanged. Tap a bar to see its zone breakdown.

- **Tariffs**: zones with net energy prices per kWh, other per-kWh charges (one rate for all zones or a rate per zone, for example the variable network rate, quality, renewable and cogeneration fees), fixed fees per month, day or year, VAT, and validity dates. Each charge and fee belongs to the seller or the distribution operator. Hourly rules cover weekdays and holidays and can be limited to months. Templates: G11, G12, G12w. **Copy for next year** creates the next yearly tariff in one click. A weekly heatmap previews the schedule.
- **Net and gross rates**: tariff cards show both values side by side for energy, per-kWh charges and fixed fees, using the tariff’s VAT rate. Only positive rates appear on the card; all rates remain editable as net values.
- **Holidays**: Polish public holidays (including Easter, Corpus Christi and 24 December from 2025) are calculated automatically. You can add extra days.
- **Meters**: any Home Assistant energy sensor with long-term statistics (`state_class: total` or `total_increasing`, or a sensor already listed in recorder statistics). Each meter has its own billing day (1–28) and can be limited to selected tariffs. When tariffs overlap, the one with the latest start date applies.
- **Sums**: combine selected meters, for example house + heat pump.
- **Billing day preview**: changing the billing day of a meter or sum immediately shows the dates and times of the current period, including its last minute.
- **Analysis**: stacked charts by zone, kWh, share, energy cost, each per-kWh charge and fixed fee, VAT, the seller/operator split, total and a forecast for the current period. Use ‹ › to move between periods (for example month by month).
- **Average rate per zone**: the analysis table shows net and gross rates per kWh, weighted by measured consumption over the selected period. It includes energy and other per-kWh charges, but not fixed fees.
- **Daily usage by zone**: the analysis shows minimum, average and maximum kWh per day in each tariff zone. Only complete days in the selected period count; for a sum, every meter must have complete readings for the day.
- **Fixed fees**: the analysis lists their subtotal for the selected period. Turn off **Include fixed fees** to exclude them from the total, VAT and forecast while still seeing the subtotal. Tariffs, invoices and dashboard cards are unchanged.
- **Costs by sub-meter and zone**: expand the details below a sum’s cost table to see kWh and net/gross costs for each sub-meter in each tariff zone. Fixed fees are shown separately. The analysis summary shows both the total and the cost without fixed fees.
- **Invoices**: full (seller + distribution), seller-only or operator-only. Enter kWh per zone, the gross amount and invoice lines (name, zone, quantity, net price, VAT). The app compares them with measured values and the estimated cost of the matching part, and charts invoice history.
- **PDF invoices**: drop a PDF invoice into the invoice form. The number, period, kWh per zone (from meter readings) and all lines are filled in automatically; check them and correct anything by hand before saving. The PDF is read in memory and never stored. Reading is heuristic (tested on Tauron invoices); scanned PDFs without a text layer must be entered manually.
- **Rate check**: each invoice line shows the matching tariff rate and highlights differences. **Update tariff** copies the invoice rates, missing charges and fees into the tariff.
- **Settlements**: enter an operator bill issued for a period (kWh per day/night zone, optionally reduced by production) and pick the sub-meters behind it. The app shows how many kWh and what part of the estimated cost the sub-meters explain, per zone and per meter, with charts.
- Settlement details start collapsed. The cost pie chart splits the gross bill into estimated sub-meter costs by zone, fixed fees and the remaining cost; it requires a bill amount and a non-negative remainder.
- Open an operator PDF next to a settlement for comparison. The preview stays in the browser session and must be selected again after reloading. On wider screens, the bill and settlement scroll independently.
- **Tariff simulation** recalculates the measured sub-meter readings using a selected tariff and its fixed fees, without changing settings. It compares estimates for the measured meters, not the unmeasured remainder of the bill, and applies the selected tariff regardless of its validity dates.
- **Bill breakdown**: the card and PDF show fixed fees, the remaining gross cost, and remaining kWh per zone. Fixed fees come from the selected tariffs by default; an optional form value overrides them. Daily whole-bill extrema are estimated by adding a constant daily remainder to measured extrema when all days have complete readings.
- **PDF reports**: **Save PDF report** creates a settlement report with charts and saves it in `/data/reports`. Saved reports open or download later exactly as generated, without recalculation; they are not part of the JSON backup.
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

**Moc czynna i bierna**. W sekcji Liczniki → Edytuj dodaj po jednej encji sumarycznej lub po trzy encje L1/L2/L3 niezależnie dla mocy czynnej (W, kW) i biernej (var, kvar). Jeśli licznik podaje ujemną moc indukcyjną, zaznacz odwrócenie znaku. Zakładki korzystają z historii Recorder z maksymalnie 7 dni na zapytanie. Suma wymaga kompletu faz. Średnie są ważone czasem, bez przerw w pomiarach. W trybie **Różnica A − B** wskaż dwie encje mocy czynnej. Filtr licznika działa domyślnie także na moc czynną. Możesz wyłączyć tę opcję w edytorze licznika. Gdy filtr zwraca fałsz, moc wynosi 0 W. Nieznany wynik pozostawia lukę. Ujemna różnica pozostaje widoczna. Filtr nie zmienia odczytów mocy biernej.

Próg pracy określa, od jakiej mocy liczyć czas pracy i średnią podczas pracy. Zestawienie pików pokazuje najwyższy pomiar i lokalne maksima oddalone od siebie o co najmniej 5 minut. Szacunkowa nadwyżka indukcyjna wynosi max(0, Q − P × tg φ) dla równoczesnych odczytów przy P > 0. Ustaw tg φ zgodnie z umową. Wynik nie służy do doboru urządzenia.

[Podgląd mocy czynnej](screenshots/power.png) · [Podgląd mocy biernej](screenshots/reactive.png)

**Filtry dwóch encji** pozwalają porównać A z B, różnicę A − B z progiem w jednostce A lub 100 × (A − B) / |B| z progiem procentowym. Dla ładowarki zewnętrznej A i wewnętrznej B wybierz **A − B w % względem B**, ustaw **> 5** i zaznacz **Wymagaj A > 0**. Przy 10,6 kW i 10 kW różnica wynosi 0,6 kW (6%). Możesz też wybrać **Różnica A − B** i podać **0,5**. W, kW i MW przeliczają się automatycznie. Niezgodne jednostki i procent przy B = 0 dają brak danych.

**Liczniki → Licznik wirtualny** tworzy w integracji Energy Analyzer urządzenie z mocą (W) i energią narastającą (kWh). Zainstaluj lub zaktualizuj integrację zgodnie z instrukcją dla kart i uruchom ponownie Core. Wybierz encję dwustanową i podaj stałą moc. Urządzenie o mocy 100 W przez 30 minut zużyje 0,05 kWh. Moc zmienia się wraz ze stanem, a energia aktualizuje się co 30 sekund i przy każdej zmianie. Okresy bez danych i przerwy w pracy Core są pomijane. Zachowaj wygenerowane identyfikatory encji na potrzeby statystyk.

Wyszukaj encję po identyfikatorze, aby zobaczyć jej stan. Wybierz podpowiedź lub wpisz własną wartość. **Testuj teraz** sprawdza filtr bez zapisywania.

Przypisz filtr do licznika lub sumy w zakładce Liczniki. Liczą się tylko okresy true. Energię w obrębie odczytu dzielimy proporcjonalnie do czasu.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Korekty liczników** znajdziesz w Analizie, Fakturach i Rozliczeniach. Wybierz licznik, nazwij wykluczenie i podaj czas w strefie Home Assistanta, np. 22.09.2026 od 12:30 do 18:30. Odczyty od 18:30 znów się liczą. Nakładający się czas przypisujemy pierwszemu przedziałowi według daty rozpoczęcia. Na granicach używamy danych pięciominutowych, gdy są kompletne i zgodne z sumą godzinną. Znak ≈ oznacza oszacowanie proporcjonalne do czasu. Wybierz widoki lub konkretne dokumenty. Korekta energii dodaje lub odejmuje kWh jednorazowo w podanej chwili i strefie taryfowej, także w czasie wykluczenia. Dla kolejnej strefy dodaj kolejną pozycję. Wyniki i nowe raporty PDF pokazują każdą korektę. Odczyty źródłowe, wartości z faktur i opłaty stałe pozostają bez zmian. Dotknij słupka, aby sprawdzić podział na strefy.

![Korekty w analizie](screenshots/adjustments.png)

Aplikacja Home Assistant do analizy zużycia energii w taryfach strefowych. Taryfy definiujesz godzinowo dla dni tygodnia i świąt (święta jako wyjątki), z opłatami stałymi i okresem obowiązywania, np. cały 2026 rok. Dodajesz liczniki energii i sumy wybranych liczników. Wykresy dzielą zużycie na strefy (dzienna/nocna): dziś, ostatnie 24 h, tydzień, miesiąc, rok, własny okres rozliczeniowy licznika (np. od 15. do 14.) lub zakres własny. Strzałkami ‹ › przeskakujesz o okres, np. o miesiąc. Faktury z danego okresu (kWh w strefach, pozycje i kwota brutto) aplikacja porównuje z pomiarem i wyliczeniem.

- **Taryfy**: ceny netto energii w strefach, opłaty za kWh (jedna stawka albo osobno dla stref: składnik zmienny stawki sieciowej, stawka jakościowa, opłata OZE, kogeneracyjna), opłaty stałe (miesięcznie, dziennie, rocznie), VAT, podział na sprzedawcę i operatora (dystrybucję). Szablony G11, G12, G12w, reguły ograniczane do miesięcy, mapa tygodnia, **Kopiuj na następny rok**.
- **Faktury**: kompleksowe, od sprzedawcy albo od operatora. Upuść PDF faktury w formularzu: numer, okres, kWh w strefach (z odczytów „pobór”) i wszystkie pozycje wpiszą się automatycznie do standardowego formularza; przed zapisaniem sprawdź je i popraw ręcznie. Pozycje można też przepisać ręcznie. Plik PDF jest czytany w pamięci i nie jest zapisywany. Odczyt jest heurystyczny (sprawdzony na fakturach Tauron); skany bez warstwy tekstowej trzeba wpisać ręcznie.
- **Kontrola stawek**: przy każdej pozycji faktury widać stawkę z taryfy, a różnice są wyróżnione. **Zaktualizuj taryfę** przenosi stawki, brakujące opłaty za kWh i opłaty stałe z faktury do taryfy.
- **Rozliczenia**: wpisujesz fakturę od operatora wystawioną za okres (kWh w strefie dziennej i nocnej, opcjonalnie pomniejszone o produkcję) i wybierasz podliczniki tego rachunku. Aplikacja pokazuje, jaką część kWh i przybliżonego kosztu uzasadniają podliczniki, w podziale na strefy i liczniki, z wykresami.
- **Podział rachunku**: karta i PDF pokazują opłaty stałe, pozostały koszt brutto i pozostałe kWh według stref. Szacowane minima i maksima dobowe to skrajne wartości z podliczników powiększone o stałą średnią dobową reszty, jeśli wszystkie doby mają komplet odczytów.
- Suma opłat stałych jest domyślnie obliczana z wybranych taryf i okresu faktury; w formularzu można ją opcjonalnie nadpisać.
- **Raporty PDF**: **Zapisz raport PDF** tworzy raport rozliczenia z wykresami i zapisuje go w `/data/reports`. Zapisane raporty można później otworzyć lub pobrać dokładnie w wersji z chwili zapisu, bez ponownego generowania; nie wchodzą do kopii JSON.
- **Stawki netto i brutto**: na karcie taryfy są widoczne obok siebie dla energii, opłat za kWh i opłat stałych. Brutto uwzględnia VAT danej taryfy. Karta pokazuje tylko dodatnie stawki; w edycji nadal są dostępne wszystkie wartości netto.
- **Średnia stawka w strefie**: tabela analizy pokazuje stawkę za kWh netto i brutto w każdej strefie, ważoną zużyciem w wybranym okresie. Uwzględnia cenę energii i opłaty za kWh, ale nie opłaty stałe.
- **Dobowe zużycie według strefy**: analiza pokazuje minimum, średnią i maksimum w kWh na dobę dla każdej strefy. Liczą się pełne doby z kompletem odczytów w wybranym okresie; dla sumy komplet musi być dostępny dla każdego licznika.
- **Opłaty stałe**: tabela analizy podaje ich sumę za wybrany okres. Wyłącz **Uwzględnij opłaty stałe**, aby pominąć je w koszcie łącznym, VAT i prognozie, nadal widząc ich sumę. Nie zmienia to taryf, faktur ani kart na pulpicie.
- **Koszty według podlicznika i strefy**: pod tabelą kosztów sumy rozwiń szczegóły, aby zobaczyć kWh i koszty netto/brutto dla każdego podlicznika w każdej strefie. Opłaty stałe są oddzielnie. Podsumowanie analizy pokazuje koszt łączny i koszt bez opłat stałych.
- **Podgląd okresu rozliczeniowego**: zmiana dnia w liczniku lub sumie od razu pokazuje daty i godziny bieżącego okresu, do ostatniej minuty włącznie.
- **Święta**: polskie święta ustawowe liczone automatycznie (w tym Wielkanoc, Boże Ciało i Wigilia od 2025), plus własne dni.
- **Liczniki**: sensor energii ze statystykami długoterminowymi (`state_class: total` lub `total_increasing` albo sensor obecny w statystykach recordera), własny dzień rozliczenia 1–28, opcjonalnie wybrane taryfy.
- **Karty**: `custom:energy-analyzer` (przegląd) i `custom:energy-analyzer-meter` (wykres licznika). Instalacja: **Ustawienia → Zainstaluj integrację i karty**, restart Home Assistant Core, dodanie integracji **Energy Analyzer** i zasobu `/local/energy_analyzer/energy-analyzer.js`. Użytkownik widzi licznik tylko, jeśli ma odczyt wszystkich jego encji. Opcja **Widżety tylko dla administratorów** ukrywa karty przed pozostałymi.
- **Kopia zapasowa**: pobieranie JSON i przywracanie przez przeciągnięcie pliku. **Demo** działa bez danych z Home Assistant.

## Deutsch

Im Zählereditor je einen Sensor oder drei Phasen für Wirkleistung (W, kW) und Blindleistung (var, kvar) zuordnen. Die Ansichten zeigen Spitzen, zeitgewichtete Mittel und eine geschätzte Kompensation für bis zu sieben Tage.

**Filter mit zwei Entitäten** vergleichen A mit B oder prüfen A − B in der Einheit von A oder in Prozent von |B|. Optional muss A positiv sein. Bei B = 0 ist der Prozentwert unbekannt.

**Virtueller Zähler** unter Zähler: Integration Energy Analyzer installieren oder aktualisieren und Core neu starten. Eine Ein/Aus-Entität und die feste Leistung angeben. Das Gerät zeigt W und kWh. Bei unbekanntem Zustand oder gestopptem Core wird keine Energie gezählt.

Die Entitätssuche zeigt aktuelle Zustände. Wert auswählen oder eingeben und mit **Jetzt testen** ohne Speichern prüfen.

Filter einem Zähler oder einer Summe zuweisen. Nur true zählt. Energie wird zeitanteilig aufgeteilt.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Zählerkorrekturen** in Analyse, Rechnungen und Abrechnungen erlauben benannte Ausschlüsse und einmalige kWh-Korrekturen je Tarifzone. Wählen Sie Ansichten oder einzelne Belege. Überschneidungen zählen einmal. ≈ kennzeichnet zeitanteilige Schätzungen. Ergebnisse und neue PDF-Berichte führen jede Korrektur einzeln auf.

Home-Assistant-App zur Analyse des Stromverbrauchs in Zeittarifen. Tarife werden stundenweise nach Wochentag und Feiertag definiert, mit Grundgebühren und Gültigkeitszeitraum (z. B. das ganze Jahr 2026). Zähler und Zählersummen zeigen den Verbrauch je Tarifzone für heute, die letzten 24 h, Woche, Monat, Jahr, den eigenen Abrechnungszeitraum des Zählers (z. B. 15. bis 14.) oder einen eigenen Zeitraum. Monatsrechnungen (manuell oder als PDF hochgeladen, Positionen werden automatisch ausgelesen) werden mit den Messwerten verglichen; Tarife kennen kWh-Umlagen je Zone, Grundgebühren, MwSt. und die Aufteilung Lieferant/Netzbetreiber. Karten: `custom:energy-analyzer` und `custom:energy-analyzer-meter`. Unter **Einstellungen → Integration und Karten installieren**, danach Home Assistant Core neu starten, die Integration **Energy Analyzer** hinzufügen und die Ressource `/local/energy_analyzer/energy-analyzer.js` eintragen. Zähler brauchen Langzeitstatistiken (`state_class: total` oder `total_increasing`). **Abrechnungen**: Netzbetreiber-Rechnungen (kWh je Tag-/Nachtzone, optional abzüglich Erzeugung) mit ausgewählten Unterzählern vergleichen und sehen, welcher Anteil der Rechnung erklärt ist; gespeicherte PDF-Berichte mit Diagrammen liegen in `/data/reports` und werden ohne Neuberechnung geöffnet.

Die Tarifkarte zeigt nur positive Netto- und Bruttopreise nebeneinander; alle Nettopreise bleiben bearbeitbar.
Die Analyse zeigt je Zone den verbrauchsgewichteten Netto- und Bruttopreis pro kWh einschließlich variabler Entgelte, aber ohne Grundgebühren.
Für Zählersummen lassen sich Verbrauch und Netto-/Bruttokosten je Unterzähler und Tarifzone aufklappen. Die Analyse zeigt zusätzlich die Kosten ohne Grundgebühren.
Die Analyse zeigt Minimum, Mittelwert und Maximum des Tagesverbrauchs je Tarifzone. Es zählen nur ganze Tage mit vollständigen Messwerten aller ausgewählten Zähler.
Die Analyse zeigt die Summe der Fixkosten. Diese lassen sich aus Gesamtbetrag, Mehrwertsteuer und Prognose ausklammern.
Abrechnungen und PDFs zeigen Fixkosten, Restbetrag, verbleibende kWh je Zone und geschätzte Tageswerte.
Beim Ändern des Abrechnungstags zeigt die Vorschau den aktuellen Zeitraum minutengenau an.

## Español

En el editor del contador añade uno o tres sensores para cada potencia, activa (W, kW) y reactiva (var, kvar). Consulta picos, medias ponderadas por tiempo y compensación estimada durante un máximo de siete días.

**Filtros de dos entidades** comparan A con B o evalúan A − B en la unidad de A o como porcentaje de |B|. Se puede exigir A > 0. Con B = 0 el porcentaje es desconocido.

**Contador virtual** en Contadores. Instala o actualiza la integración Energy Analyzer y reinicia Core. Elige una entidad binaria e indica su potencia fija. El dispositivo muestra W y kWh. No se cuenta energía si se desconoce el estado o Core está detenido.

La búsqueda muestra los estados actuales. Elige un valor o escribe uno propio y pulsa **Probar ahora** sin guardar.

Asigna un filtro a un contador o suma. Solo cuenta true. La energía se prorratea por tiempo.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Ajustes de contadores** en análisis, facturas y liquidaciones permiten excluir intervalos con nombre o sumar y restar kWh por zona. Elige vistas o documentos concretos. Los solapamientos cuentan una vez. ≈ indica un prorrateo temporal. Los resultados y los nuevos PDF detallan cada ajuste.

App de Home Assistant para analizar el consumo eléctrico con tarifas por franjas horarias. Las tarifas se definen por hora, día de la semana y festivos, con cargos fijos y periodo de vigencia (por ejemplo todo 2026). Los contadores y sumas de contadores muestran el consumo por franja para hoy, las últimas 24 h, semana, mes, año, el periodo de facturación propio del contador (por ejemplo del 15 al 14) o un rango personalizado. Las facturas mensuales (manuales o subidas en PDF, con lectura automática de las líneas) se comparan con lo medido; las tarifas admiten cargos por kWh por franja, cargos fijos, IVA y la división comercializadora/distribuidora. Tarjetas: `custom:energy-analyzer` y `custom:energy-analyzer-meter`. Usa **Ajustes → Instalar integración y tarjetas**, reinicia Home Assistant Core, añade la integración **Energy Analyzer** y el recurso `/local/energy_analyzer/energy-analyzer.js`. Los contadores necesitan estadísticas a largo plazo (`state_class: total` o `total_increasing`). **Liquidaciones**: compara facturas del distribuidor (kWh por franja, opcionalmente menos la producción) con subcontadores elegidos y ve qué parte de la factura queda justificada; los informes PDF con gráficos se guardan en `/data/reports` y se abren sin volver a generarse.

La tarjeta de tarifa solo muestra los precios positivos sin y con IVA en paralelo; todos los precios sin IVA se pueden editar.
El análisis muestra el precio medio por kWh sin y con IVA, ponderado por el consumo de cada franja e incluidos los cargos variables, pero no los fijos.
En las sumas se puede desplegar el consumo y el coste sin y con IVA por subcontador y franja. El análisis muestra también el coste sin cargos fijos.
El análisis muestra el consumo diario mínimo, medio y máximo por franja. Solo cuentan los días completos con todas las lecturas de los contadores seleccionados.
El análisis muestra el subtotal de cargos fijos y permite excluirlos del total, del IVA y de la previsión.
Las liquidaciones y los PDF muestran cargos fijos, coste restante, kWh restantes por franja y valores diarios estimados.
Al cambiar el día de facturación, la vista previa muestra el periodo actual con precisión de un minuto.

## Français

Dans le compteur, ajoutez un ou trois capteurs pour chaque puissance, active (W, kW) et réactive (var, kvar). Consultez les pics, les moyennes pondérées par durée et la compensation estimée sur sept jours maximum.

**Filtres à deux entités** pour comparer A à B ou évaluer A − B dans l’unité de A ou en pourcentage de |B|. On peut exiger A > 0. Si B = 0, le pourcentage est inconnu.

**Compteur virtuel** dans Compteurs. Installez ou mettez à jour l’intégration Energy Analyzer et redémarrez Core. Sélectionnez une entité binaire et sa puissance fixe. L’appareil affiche les W et les kWh. Le calcul est suspendu si l’état est inconnu ou si Core est arrêté.

La recherche affiche les états actuels. Choisissez ou saisissez une valeur et cliquez sur **Tester maintenant** sans enregistrer.

Associez un filtre à un compteur ou une somme. Seul true compte. Énergie répartie au prorata du temps.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Corrections des compteurs** dans les analyses, factures et décomptes. Nommez une période à exclure ou ajoutez ou retirez des kWh par zone. Choisissez les vues ou les documents concernés. Les chevauchements ne comptent qu’une fois. ≈ indique une estimation au prorata du temps. Les résultats et les nouveaux PDF détaillent chaque correction.

App Home Assistant pour analyser la consommation électrique en tarification horaire. Les tarifs se définissent par heure, jour de la semaine et jours fériés, avec abonnements fixes et période de validité (par exemple toute l’année 2026). Les compteurs et sommes de compteurs affichent la consommation par plage pour aujourd’hui, les dernières 24 h, la semaine, le mois, l’année, la période de facturation propre au compteur (par exemple du 15 au 14) ou une plage personnalisée. Les factures mensuelles (saisies ou importées en PDF, lignes lues automatiquement) sont comparées aux mesures ; les tarifs gèrent les taxes par kWh par plage, les abonnements, la TVA et la répartition fournisseur/gestionnaire de réseau. Cartes : `custom:energy-analyzer` et `custom:energy-analyzer-meter`. Utilisez **Paramètres → Installer l’intégration et les cartes**, redémarrez Home Assistant Core, ajoutez l’intégration **Energy Analyzer** et la ressource `/local/energy_analyzer/energy-analyzer.js`. Les compteurs nécessitent des statistiques à long terme (`state_class: total` ou `total_increasing`). **Décomptes** : comparez les factures du gestionnaire de réseau (kWh par plage, éventuellement moins la production) avec des sous-compteurs choisis et voyez quelle part de la facture est expliquée ; les rapports PDF avec graphiques sont enregistrés dans `/data/reports` et rouverts sans régénération.

La fiche tarifaire n’affiche que les prix positifs HT et TTC côte à côte ; tous les prix restent modifiables HT.
L’analyse affiche les prix moyens par kWh HT et TTC par plage, pondérés par la consommation, avec les frais variables mais hors frais fixes.
Pour les sommes de compteurs, un détail dépliable indique la consommation et les coûts HT/TTC par sous-compteur et plage. L’analyse indique aussi le coût hors frais fixes.
L’analyse affiche la consommation quotidienne minimale, moyenne et maximale par plage. Seuls les jours entiers avec des relevés complets pour tous les compteurs sélectionnés sont pris en compte.
L’analyse affiche le sous-total des frais fixes et permet de les exclure du total, de la TVA et de la prévision.
Les décomptes et PDF indiquent les frais fixes, le coût restant, les kWh restants par plage et les valeurs quotidiennes estimées.
En modifiant le jour de facturation, l’aperçu indique la période en cours à la minute près.

## Italiano

Nel contatore aggiungi uno o tre sensori per ogni potenza, attiva (W, kW) e reattiva (var, kvar). Visualizza picchi, medie ponderate nel tempo e compensazione stimata per un massimo di sette giorni.

**Filtri con due entità** per confrontare A con B o valutare A − B nell’unità di A o in percentuale di |B|. Si può richiedere A > 0. Con B = 0 la percentuale è sconosciuta.

**Contatore virtuale** in Contatori. Installa o aggiorna l’integrazione Energy Analyzer e riavvia Core. Seleziona un’entità binaria e indica la potenza fissa. Il dispositivo mostra W e kWh. Il conteggio è sospeso se lo stato è sconosciuto o Core è fermo.

La ricerca mostra gli stati attuali. Scegli o inserisci un valore e premi **Prova ora** senza salvare.

Assegna un filtro a un contatore o somma. Conta solo true. Energia ripartita in proporzione al tempo.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Rettifiche dei contatori** in analisi, fatture e conguagli. Assegna un nome agli intervalli esclusi o aggiungi e sottrai kWh per fascia. Seleziona le viste o i documenti interessati. Le sovrapposizioni contano una volta. ≈ indica una stima proporzionale al tempo. I risultati e i nuovi PDF elencano ogni rettifica.

App Home Assistant per analizzare i consumi elettrici con tariffe a fasce orarie. Le tariffe si definiscono per ora, giorno della settimana e festivi, con quote fisse e periodo di validità (ad esempio tutto il 2026). Contatori e somme di contatori mostrano il consumo per fascia per oggi, le ultime 24 h, settimana, mese, anno, il periodo di fatturazione del contatore (ad esempio dal 15 al 14) o un intervallo personalizzato. Le bollette mensili (inserite a mano o caricate in PDF, con lettura automatica delle righe) vengono confrontate con i valori misurati; le tariffe supportano oneri per kWh per fascia, quote fisse, IVA e la ripartizione venditore/distributore. Schede: `custom:energy-analyzer` e `custom:energy-analyzer-meter`. Usa **Impostazioni → Installa integrazione e schede**, riavvia Home Assistant Core, aggiungi l’integrazione **Energy Analyzer** e la risorsa `/local/energy_analyzer/energy-analyzer.js`. I contatori richiedono statistiche a lungo termine (`state_class: total` o `total_increasing`). **Conguagli**: confronta le bollette del distributore (kWh per fascia, eventualmente meno la produzione) con i sottocontatori scelti e vedi quale parte della bolletta è giustificata; i report PDF con grafici sono salvati in `/data/reports` e riaperti senza rigenerarli.

La scheda tariffaria mostra solo i prezzi positivi netti e lordi affiancati; tutti i prezzi netti restano modificabili.
L’analisi mostra la tariffa media netta e lorda per kWh di ogni fascia, ponderata per il consumo, con gli oneri variabili ma senza quote fisse.
Per le somme si possono visualizzare consumi e costi netti e lordi per sottocontatore e fascia. L’analisi mostra anche il costo senza quote fisse.
L’analisi mostra il consumo giornaliero minimo, medio e massimo per fascia. Contano solo i giorni interi con letture complete di tutti i contatori selezionati.
L’analisi mostra il subtotale delle quote fisse e permette di escluderle dal totale, dall’IVA e dalla previsione.
I conguagli e i PDF mostrano quote fisse, costo residuo, kWh residui per fascia e valori giornalieri stimati.
Modificando il giorno di fatturazione, l’anteprima mostra il periodo corrente con precisione al minuto.

## Português

No contador, adicione um ou três sensores para cada potência, ativa (W, kW) e reativa (var, kvar). Consulte picos, médias ponderadas pelo tempo e compensação estimada até sete dias.

**Filtros de duas entidades** comparam A com B ou avaliam A − B na unidade de A ou em percentagem de |B|. Pode exigir A > 0. Com B = 0 a percentagem é desconhecida.

**Contador virtual** em Contadores. Instale ou atualize a integração Energy Analyzer e reinicie o Core. Escolha uma entidade binária e indique a potência fixa. O dispositivo mostra W e kWh. A contagem para quando o estado é desconhecido ou o Core está desligado.

A pesquisa mostra os estados atuais. Escolha ou introduza um valor e prima **Testar agora** sem guardar.

Atribua um filtro a um contador ou soma. Só conta true. Energia proporcional ao tempo.

`binary_sensor.charging = on` ∧ `device_tracker.car = home` ∧ `climate.car → hvac_action = cooling`

**Ajustes dos contadores** em análises, faturas e acertos. Dê um nome ao intervalo excluído ou adicione e subtraia kWh por zona. Escolha as vistas ou documentos. As sobreposições contam uma vez. ≈ indica uma estimativa proporcional ao tempo. Os resultados e os novos PDF detalham cada ajuste.

App do Home Assistant para analisar o consumo elétrico em tarifas bi-horárias. As tarifas definem-se por hora, dia da semana e feriados, com taxas fixas e período de validade (por exemplo todo o ano de 2026). Contadores e somas de contadores mostram o consumo por período tarifário para hoje, as últimas 24 h, semana, mês, ano, o período de faturação próprio do contador (por exemplo de 15 a 14) ou um intervalo personalizado. As faturas mensais (inseridas manualmente ou carregadas em PDF, com leitura automática das linhas) são comparadas com os valores medidos; as tarifas suportam encargos por kWh por período, taxas fixas, IVA e a divisão comercializador/operador de rede. Cartões: `custom:energy-analyzer` e `custom:energy-analyzer-meter`. Use **Definições → Instalar integração e cartões**, reinicie o Home Assistant Core, adicione a integração **Energy Analyzer** e o recurso `/local/energy_analyzer/energy-analyzer.js`. Os contadores precisam de estatísticas de longo prazo (`state_class: total` ou `total_increasing`). **Acertos**: compare faturas do operador de rede (kWh por período, opcionalmente menos a produção) com submedidores escolhidos e veja que parte da fatura fica justificada; os relatórios PDF com gráficos são guardados em `/data/reports` e reabertos sem nova geração.
O cartão da tarifa mostra apenas os preços positivos sem e com IVA lado a lado; todos os preços continuam editáveis sem IVA.
A análise mostra a tarifa média por kWh sem e com IVA, ponderada pelo consumo em cada período tarifário, incluindo os encargos variáveis, mas sem taxas fixas.
Nas somas é possível expandir o consumo e os custos sem e com IVA por subcontador e período. A análise mostra também o custo sem taxas fixas.
A análise mostra o consumo diário mínimo, médio e máximo por período tarifário. Só contam os dias completos com todas as leituras dos contadores selecionados.
A análise mostra o subtotal das taxas fixas e permite excluí-las do total, do IVA e da previsão.
Os acertos e PDF mostram taxas fixas, custo restante, kWh restantes por período e valores diários estimados.
Ao alterar o dia de faturação, a pré-visualização mostra o período atual com precisão ao minuto.
