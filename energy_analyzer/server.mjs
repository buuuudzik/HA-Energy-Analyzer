import { createServer } from "node:http";
import { chmod, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHomeAssistant } from "./home-assistant.mjs";
import { createRuntime } from "./runtime.mjs";
import { parseInvoicePdf } from "./invoice-pdf.mjs";

const root = new URL("./", import.meta.url);
const moduleName = "energy-analyzer.js";
export const resource = "/local/energy_analyzer/" + moduleName;
const LANGUAGES = ["de", "en", "es", "fr", "it", "pl", "pt"];

const json = (response, status, data, headers = {}) => {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  response.end(JSON.stringify(data));
};

async function raw(request, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new Error("Request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function body(request, limit = 5_000_000) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") throw new Error("Expected application/json.");
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new Error("Request is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function widgetAssets(home) {
  const files = ["widget.js", "locale.js", "chart.js"];
  const sources = await Promise.all(files.map((file) => readFile(new URL("web/" + file, root))));
  const hash = createHash("sha256");
  for (const source of sources) hash.update(source);
  const version = hash.digest("hex").slice(0, 16);
  const directory = join(home, "www", "energy_analyzer");
  const integrationFiles = [
    "manifest.json", "__init__.py", "sensor.py", "meter.py", "config_flow.py", "strings.json", "brand/icon.png", "brand/icon@2x.png",
    ...LANGUAGES.map((l) => "translations/" + l + ".json"),
  ];
  const integration = await Promise.all(integrationFiles.map(async (file) => [
    join(home, "custom_components", "energy_analyzer", file),
    await readFile(new URL("custom_components/energy_analyzer/" + file, root)),
  ]));
  return {
    version,
    integration,
    assets: [
      ...integration,
      ...files.map((file, i) => [join(directory, version, file), sources[i]]),
      [join(directory, "version.json"), Buffer.from(JSON.stringify({ version }))],
      [join(directory, moduleName), Buffer.from(`const r=await fetch(new URL('./version.json',import.meta.url),{cache:'no-store'})
if(!r.ok) throw new Error('Energy Analyzer cards are not installed')
const {version}=await r.json()
if(!/^[a-f0-9]{16}$/.test(version)) throw new Error('Invalid Energy Analyzer resource version')
await import(new URL('./'+version+'/widget.js',import.meta.url).href)
`)],
    ],
  };
}

const current = async ([path, content]) =>
  (await readFile(path).catch((error) => { if (error.code !== "ENOENT") throw error; }))?.equals(content) ?? false;

export async function installWidgets(home) {
  for (const [path, content] of (await widgetAssets(home)).assets) {
    await mkdir(dirname(path), { recursive: true });
    const temporary = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, content, { flag: "wx" });
      await rename(temporary, path);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
}

async function widgetSetup(home) {
  const { version, integration, assets } = await widgetAssets(home);
  return {
    version,
    resource,
    integrationCurrent: (await Promise.all(integration.map(current))).every(Boolean),
    cardsCurrent: (await Promise.all(assets.slice(integration.length).map(current))).every(Boolean),
  };
}

const staticFiles = new Map([
  ["", ["index.html", "text/html"]],
  ["index.html", ["index.html", "text/html"]],
  ["app.js", ["app.js", "text/javascript"]],
  ["power.js", ["power.js", "text/javascript"]],
  ["chart.js", ["chart.js", "text/javascript"]],
  ["locale.js", ["locale.js", "text/javascript"]],
  ["templates.js", ["templates.js", "text/javascript"]],
  ["widget.js", ["widget.js", "text/javascript"]],
  ["style.css", ["style.css", "text/css"]],
  ["icon.svg", ["icon.svg", "image/svg+xml"]],
  ["tariff.mjs", ["../tariff.mjs", "text/javascript"]],
]);

export function createApp(runtime, { home = "/homeassistant", local = false, ingress = "172.30.32.2" } = {}) {
  const widgets = async () => ({ ...(await widgetSetup(home)), loaded: await runtime.loaded(), editable: !local });
  return createServer(async (request, response) => {
    if (!local && ![ingress, "::ffff:" + ingress].includes(request.socket.remoteAddress))
      return json(response, 403, { error: "Access denied." });
    const path = new URL(request.url, "http://localhost").pathname.slice(1);
    try {
      if (request.method === "GET") {
        if (path === "api/filter-entities") return json(response, 200, await runtime.filterEntities());
        if (path === "api/status") return json(response, 200, await runtime.panel());
        if (path === "api/invoices") return json(response, 200, await runtime.invoices());
        if (path === "api/widgets") return json(response, 200, await widgets());
        if (path === "api/settlements") return json(response, 200, await runtime.settlements());
        if (path === "api/reports") return json(response, 200, await runtime.reports());
        const report = /^api\/reports\/([a-f0-9]{16})\.pdf$/.exec(path);
        if (report) {
          const { entry, pdf } = await runtime.reportPdf(report[1]);
          const name = ("energy-analyzer-" + (entry.report.number || entry.report.from) + "-" + entry.created.slice(0, 10)).replace(/[^\w.-]+/g, "_");
          response.writeHead(200, {
            "Content-Type": "application/pdf",
            "Content-Disposition": `${new URL(request.url, "http://localhost").searchParams.has("download") ? "attachment" : "inline"}; filename="${name}.pdf"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          return response.end(pdf);
        }
        if (path === "api/backup")
          return json(response, 200, runtime.backup(), {
            "Content-Disposition": `attachment; filename="energy-analyzer-${new Date().toISOString().slice(0, 10)}.json"`,
          });
        const asset = staticFiles.get(path);
        if (asset) {
          const content = await readFile(new URL("web/" + asset[0], root));
          response.writeHead(200, {
            "Content-Type": asset[1] + "; charset=utf-8",
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'",
          });
          return response.end(content);
        }
      }
      // The PDF is parsed in memory and never stored.
      if (request.method === "POST" && path === "api/invoice-pdf") {
        if (request.headers["content-type"]?.split(";")[0] !== "application/pdf") throw new Error("Expected a PDF file.");
        return json(response, 200, parseInvoicePdf(await raw(request, 20_000_000)));
      }
      if (request.method === "POST" && path === "api/reports") return json(response, 200, await runtime.saveReport(await body(request, 10_000)));
      const removed = /^api\/reports\/([a-f0-9]{16})$/.exec(path);
      if (request.method === "DELETE" && removed) {
        await runtime.deleteReport(removed[1]);
        return json(response, 200, await runtime.reports());
      }
      if (request.method === "POST" && path === "api/filter-live") return json(response, 200, await runtime.live(await body(request, 100000)));
      if (request.method === "POST" && path === "api/filter") return json(response, 200, await runtime.preview(await body(request)));
      if (request.method === "POST" && path === "api/power") return json(response, 200, await runtime.power(await body(request, 10000), () => response.destroyed));
      if (request.method === "POST" && path === "api/analysis") return json(response, 200, await runtime.analysis(await body(request)));
      if (request.method === "POST" && path === "api/settlement-simulation") return json(response, 200, await runtime.simulateSettlement(await body(request, 10_000)));
      if (request.method === "PUT" && path === "api/config") {
        await runtime.configure(await body(request));
        return json(response, 200, await runtime.panel());
      }
      if (request.method === "POST" && path === "api/restore") {
        await runtime.restore(await body(request));
        return json(response, 200, await runtime.panel());
      }
      if (request.method === "POST" && path === "api/demo") {
        await runtime.loadDemo(await body(request));
        return json(response, 200, await runtime.panel());
      }
      if (request.method === "POST" && path === "api/widgets" && !local) {
        await installWidgets(home);
        return json(response, 200, await widgets());
      }
      return json(response, 404, { error: "Not found." });
    } catch (error) {
      return json(response, 400, { error: error.message });
    }
  });
}

export async function startWidgetBridge(runtime, home) {
  const path = join(home, ".energy_analyzer", "cards.sock");
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    if (!(await lstat(path)).isSocket()) throw new Error("Widget socket path is occupied.");
    await unlink(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const server = createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/meters") return json(response, 200, runtime.virtualMeters());
      if (request.method === "GET" && request.url === "/view") return json(response, 200, await runtime.widgetView());
      if (request.method === "POST" && request.url === "/analysis")
        return json(response, 200, await runtime.widgetAnalysis(await body(request, 10_000)));
      return json(response, 404, {});
    } catch (error) {
      return json(response, 400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
  try {
    await chmod(path, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.env.ENERGY_ANALYZER_DEV === "1";
  const home = "/homeassistant";
  const ha = createHomeAssistant({ token: process.env.SUPERVISOR_TOKEN, core: process.env.ENERGY_ANALYZER_HA_URL });
  const runtime = createRuntime({ ha, file: process.env.ENERGY_ANALYZER_DATA ?? "/data/energy-analyzer.json" });
  await runtime.start();
  const bridge = local ? undefined : await startWidgetBridge(runtime, home).catch((error) => console.error(error.message));
  if (!local && (await lstat(join(home, "www", "energy_analyzer")).then((item) => item.isDirectory()).catch(() => false)))
    await installWidgets(home).catch((error) => console.error(error.message));
  const server = createApp(runtime, { home, local });
  server.listen(Number(process.env.ENERGY_ANALYZER_PORT ?? 8099), local ? "127.0.0.1" : "0.0.0.0");
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, async () => {
      server.close();
      bridge?.close();
      bridge?.closeAllConnections?.();
      await runtime.stop();
      process.exit(0);
    });
}
