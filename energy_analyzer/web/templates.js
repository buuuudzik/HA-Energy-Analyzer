// Tariff templates shared by the panel and the demo configuration.
const names = {
  allDay: "All day|Całodobowa|Ganztägig|Todo el día|Toute la journée|Tutto il giorno|Todo o dia",
  day: "Day|Dzienna|Tag|Día|Jour|Giorno|Dia",
  night: "Night|Nocna|Nacht|Noche|Nuit|Notte|Noite",
  trading: "Trading fee|Opłata handlowa|Handelsgebühr|Cargo de comercialización|Frais de fourniture|Quota di vendita|Taxa comercial",
  fixed: "Fixed network rate|Składnik stały stawki sieciowej|Netz-Grundpreis|Término fijo de red|Part fixe réseau|Quota fissa di rete|Taxa fixa de rede",
  meter: "Metering fee|Stawka opłaty abonamentowej|Messentgelt|Alquiler del contador|Frais de comptage|Quota contatore|Taxa de contagem",
  variable: "Variable network rate|Składnik zmienny stawki sieciowej|Netz-Arbeitspreis|Término variable de red|Part variable réseau|Quota variabile di rete|Taxa variável de rede",
  quality: "Quality rate|Stawka jakościowa|Systemdienstleistungen|Cargo de calidad|Taxe qualité|Quota qualità|Taxa de qualidade",
  renewable: "Renewable energy fee|Opłata OZE|EEG-Umlage|Cargo renovables|Contribution renouvelables|Oneri rinnovabili|Taxa renováveis",
  cogeneration: "Cogeneration fee|Opłata kogeneracyjna|KWKG-Umlage|Cargo cogeneración|Contribution cogénération|Oneri cogenerazione|Taxa cogeneração",
  capacity: "Capacity fee|Opłata mocowa|Kapazitätsentgelt|Cargo por capacidad|Frais de capacité|Quota di capacità|Taxa de capacidade",
  energy: "Active energy|Energia czynna|Wirkarbeit|Energía activa|Énergie active|Energia attiva|Energia ativa",
  house: "House|Dom|Haus|Casa|Maison|Casa|Casa",
  heatPump: "Heat pump|Pompa ciepła|Wärmepumpe|Bomba de calor|Pompe à chaleur|Pompa di calore|Bomba de calor",
  garage: "Garage|Garaż|Garage|Garaje|Garage|Garage|Garagem",
  houseAndPump: "House + heat pump|Dom + pompa ciepła|Haus + Wärmepumpe|Casa + bomba de calor|Maison + pompe à chaleur|Casa + pompa di calore|Casa + bomba de calor",
};
const order = ["en", "pl", "de", "es", "fr", "it", "pt"];
export const label = (key, language = "en") =>
  names[key].split("|")[Math.max(0, order.indexOf(String(language).slice(0, 2)))];

export const TEMPLATES = ["G11", "G12", "G12w"];
const everyDay = [1, 2, 3, 4, 5, 6, 7];

export function tariffTemplate(kind, language = "en", { validFrom = "", validTo = "", prices = {}, id, vat } = {}) {
  const fees = [
    { name: label("trading", language), by: "seller", amount: prices.trading ?? 0, per: "month" },
    { name: label("capacity", language), by: "operator", amount: prices.capacity ?? 0, per: "month" },
    { name: label("meter", language), by: "operator", amount: prices.meter ?? 0, per: "month" },
    { name: label("fixed", language), by: "operator", amount: prices.fixed ?? 0, per: "month" },
  ];
  const zoned = kind !== "G11";
  const charges = [
    { name: label("variable", language), by: "operator", price: prices.variableDay ?? 0, zones: zoned ? { day: prices.variableDay ?? 0, night: prices.variableNight ?? 0 } : {} },
    { name: label("quality", language), by: "operator", price: prices.quality ?? 0, zones: {} },
    { name: label("renewable", language), by: "operator", price: prices.renewable ?? 0, zones: {} },
    { name: label("cogeneration", language), by: "operator", price: prices.cogeneration ?? 0, zones: {} },
  ];
  const base = {
    id: id ?? kind.toLowerCase() + "-" + (validFrom.slice(0, 4) || "all"),
    name: kind + (validFrom ? " " + validFrom.slice(0, 4) : ""),
    validFrom, validTo,
    vat: vat ?? (String(language).startsWith("pl") ? 23 : 0),
    charges, fees,
  };
  if (kind === "G11")
    return { ...base, defaultZone: "all", zones: [{ id: "all", name: label("allDay", language), color: "#f2a516", price: prices.day ?? 0 }], rules: [] };
  const zones = [
    { id: "day", name: label("day", language), color: "#f2a516", price: prices.day ?? 0 },
    { id: "night", name: label("night", language), color: "#3f51d8", price: prices.night ?? 0 },
  ];
  const rules = [
    ...(kind === "G12w" ? [{ zone: "night", days: [6, 7, 8], from: 0, to: 24, months: [] }] : []),
    { zone: "night", days: [...everyDay, 8], from: 22, to: 6, months: [] },
    { zone: "night", days: [...everyDay, 8], from: 13, to: 15, months: [] },
  ];
  return { ...base, defaultZone: "day", zones, rules };
}

// Net prices modelled on a Polish G12w invoice (seller and distribution operator).
export const DEMO_PRICES = {
  day: 0.627, night: 0.418, variableDay: 0.3298, variableNight: 0.0512, quality: 0.0332,
  renewable: 0.0073, cogeneration: 0.003, capacity: 24.05, meter: 0, fixed: 10.86, trading: 0,
};

export function demoConfig(language = "en", year = new Date().getFullYear()) {
  const prices = DEMO_PRICES;
  const used = (t) => ({ ...t, fees: t.fees.filter((f) => f.amount || f.name === label("meter", language)) });
  const tariff = used(tariffTemplate("G12w", language, { validFrom: year + "-01-01", validTo: year + "-12-31", prices, vat: 23, id: "demo-g12w-" + year }));
  const previous = used(tariffTemplate("G12w", language, { validFrom: year - 1 + "-01-01", validTo: year - 1 + "-12-31", prices: { ...prices, day: 0.5, night: 0.38, variableDay: 0.3101 }, vat: 23, id: "demo-g12w-" + (year - 1) }));
  const garage = used(tariffTemplate("G11", language, { prices: { day: 0.55, variableDay: 0.2391, quality: 0.0332, renewable: 0.0073, cogeneration: 0.003, trading: 9.9, capacity: 10.46, fixed: 6.5 }, vat: 23, id: "demo-g11" }));
  return {
    tariffs: [previous, tariff, garage],
    meters: [
      { id: "house", name: label("house", language), entity: "demo.house_energy", power: [1,2,3].map(i=>"sensor.demo_p"+i), reactive: [1,2,3].map(i=>"sensor.demo_q"+i), billingDay: 15, tariffs: [previous.id, tariff.id] },
      { id: "heat_pump", name: label("heatPump", language), entity: "demo.heat_pump_energy", power:["sensor.demo_p"], reactive:["sensor.demo_q"], billingDay: 15, tariffs: [previous.id, tariff.id] },
      { id: "garage", name: label("garage", language), entity: "demo.garage_energy", billingDay: 1, tariffs: [garage.id] },
    ],
    sums: [{ id: "house_total", name: label("houseAndPump", language), meters: ["house", "heat_pump"], billingDay: 15 }],
  };
}
