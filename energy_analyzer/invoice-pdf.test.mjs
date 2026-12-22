import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { pdfText } from "./pdf.mjs";
import { parseInvoiceLines, parseInvoicePdf } from "./invoice-pdf.mjs";

// Builds a minimal one-page PDF with a Helvetica font and the given content stream.
function makePdf(content, { compress = false } = {}) {
  const stream = compress ? deflateSync(Buffer.from(content, "latin1")) : Buffer.from(content, "latin1");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const parts = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = [];
  let size = parts[0].length;
  const push = (buffer) => { parts.push(buffer); size += buffer.length; };
  objects.forEach((body, i) => { offsets.push(size); push(Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, "latin1")); });
  offsets.push(size);
  push(Buffer.from(`5 0 obj\n<< /Length ${stream.length}${compress ? " /Filter /FlateDecode" : ""} >>\nstream\n`, "latin1"));
  push(stream);
  push(Buffer.from("\nendstream\nendobj\n", "latin1"));
  const xref = size;
  push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

const text = (x, y, s) => `BT /F1 10 Tf ${x} ${y} Td (${s}) Tj ET\n`;

test("extracts positioned text lines from a PDF", () => {
  for (const compress of [false, true]) {
    const pdf = makePdf(text(50, 800, "Invoice") + text(50, 780, "Energy") + text(300, 780, "12,50"), { compress });
    const [page] = pdfText(pdf);
    assert.deepEqual(page.map((line) => line.map((c) => c.text)), [["Invoice"], ["Energy", "12,50"]]);
    assert.ok(page[1][1].x > page[1][0].x);
  }
});

test("rejects files that are not PDFs", () => {
  assert.throws(() => pdfText(new TextEncoder().encode("hello")));
});

const row = (...cells) => cells.map((text, i) => ({ x: 40 + i * 60, text }));

test("parses a synthetic invoice into standard lines", () => {
  const pages = [[
    row("Numer faktury"),
    row("FV/1/2026"),
    row("Okres rozliczeniowy: 01.03.2026 - 31.03.2026"),
    row("Licznik 123 (pobór)"),
    row("szczytowa", "100"),
    row("pozaszczytowa", "200"),
    row("Sprzedaż energii"),
    row("Nazwa", "Ilość", "j.m.", "Cena netto", "Wartość netto", "VAT %", "VAT", "Brutto"),
    row("Energia czynna"),
    row("szczytowa", "100", "kWh", "0,6", "60,00", "23", "13,80", "73,80"),
    row("pozaszczytowa", "200", "kWh", "0,4", "80,00", "23", "18,40", "98,40"),
    row("Razem", "140,00"),
    row("Dystrybucja"),
    row("Nazwa", "Ilość", "j.m.", "Cena netto", "Wartość netto", "VAT %", "VAT", "Brutto"),
    row("Opłata OZE", "300", "kWh", "0,0073", "2,19", "23", "0,50", "2,69"),
    row("Opłata mocowa", "1", "mc", "24,05", "24,05", "23", "5,53", "29,58"),
    row("Razem", "26,24"),
  ]];
  const result = parseInvoiceLines(pages);
  assert.equal(result.number, "FV/1/2026");
  assert.equal(result.from, "2026-03-01");
  assert.equal(result.to, "2026-03-31");
  assert.equal(result.kind, "full");
  assert.deepEqual(result.zones, [{ label: "szczytowa", hint: "peak", kwh: 100 }, { label: "pozaszczytowa", hint: "offpeak", kwh: 200 }]);
  assert.deepEqual(result.lines.map((l) => [l.name, l.by, l.type, l.zoneHint, l.quantity, l.unit, l.price, l.vat]), [
    ["Energia czynna", "seller", "energy", "peak", 100, "kWh", 0.6, 23],
    ["Energia czynna", "seller", "energy", "offpeak", 200, "kWh", 0.4, 23],
    ["Opłata OZE", "operator", "charge", "", 300, "kWh", 0.0073, 23],
    ["Opłata mocowa", "operator", "fee", "", 1, "mc", 24.05, 23],
  ]);
  assert.equal(result.amount, 204.47);
});

test("operator-only invoices and PDFs without invoice data", () => {
  const result = parseInvoiceLines([[
    row("Dystrybucja"),
    row("Nazwa", "Ilość", "j.m.", "Cena netto", "Wartość netto", "VAT %", "VAT", "Brutto"),
    row("Składnik zmienny stawki sieciowej"),
    row("całodobowa", "50", "kWh", "0,3", "15,00", "23", "3,45", "18,45"),
  ]]);
  assert.equal(result.kind, "operator");
  assert.deepEqual(result.zones, [{ label: "całodobowa", hint: "all", kwh: 50 }]);
  assert.equal(result.lines[0].name, "Składnik zmienny stawki sieciowej");
  assert.throws(() => parseInvoicePdf(makePdf(text(50, 800, "Hello"))), /No invoice data/);
});
