// Tariff templates shared by the panel and the demo configuration.
const names = {
  allDay: "All day|Całodobowa|Ganztägig|Todo el día|Toute la journée|Tutto il giorno|Todo o dia",
  day: "Day|Dzienna|Tag|Día|Jour|Giorno|Dia",
  night: "Night|Nocna|Nacht|Noche|Nuit|Notte|Noite",
  trading: "Trading fee|Opłata handlowa|Handelsgebühr|Cargo de comercialización|Frais de fourniture|Quota di vendita|Taxa comercial",
  fixed: "Fixed network fee|Opłata stała sieciowa|Netz-Grundgebühr|Término fijo de red|Part fixe réseau|Quota fissa di rete|Taxa fixa de rede",
  meter: "Metering fee|Opłata abonamentowa|Messentgelt|Alquiler del contador|Frais de comptage|Quota contatore|Taxa de contagem",
  capacity: "Capacity fee|Opłata mocowa|Kapazitätsentgelt|Cargo por capacidad|Frais de capacité|Quota di capacità|Taxa de capacidade",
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

export function tariffTemplate(kind, language = "en", { validFrom = "", validTo = "", prices = {}, id } = {}) {
  const fees = [
    { name: label("trading", language), amount: prices.trading ?? 0, per: "month" },
    { name: label("fixed", language), amount: prices.fixed ?? 0, per: "month" },
    { name: label("meter", language), amount: prices.meter ?? 0, per: "month" },
  ];
  const base = { id: id ?? kind.toLowerCase() + "-" + (validFrom.slice(0, 4) || "all"), name: kind + (validFrom ? " " + validFrom.slice(0, 4) : ""), validFrom, validTo, fees };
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

export function demoConfig(language = "en", year = new Date().getFullYear()) {
  const prices = { day: 1.08, night: 0.64, trading: 49.9, fixed: 12.3, meter: 4.1 };
  const tariff = tariffTemplate("G12w", language, { validFrom: year + "-01-01", validTo: year + "-12-31", prices, id: "demo-g12w-" + year });
  const previous = tariffTemplate("G12w", language, { validFrom: year - 1 + "-01-01", validTo: year - 1 + "-12-31", prices: { ...prices, day: 1.02, night: 0.6 }, id: "demo-g12w-" + (year - 1) });
  const garage = tariffTemplate("G11", language, { prices: { day: 0.97, trading: 9.9, fixed: 6.5, meter: 2.2 }, id: "demo-g11" });
  return {
    tariffs: [previous, tariff, garage],
    meters: [
      { id: "house", name: label("house", language), entity: "demo.house_energy", billingDay: 15, tariffs: [previous.id, tariff.id] },
      { id: "heat_pump", name: label("heatPump", language), entity: "demo.heat_pump_energy", billingDay: 15, tariffs: [previous.id, tariff.id] },
      { id: "garage", name: label("garage", language), entity: "demo.garage_energy", billingDay: 1, tariffs: [garage.id] },
    ],
    sums: [{ id: "house_total", name: label("houseAndPump", language), meters: ["house", "heat_pump"], billingDay: 15 }],
  };
}
