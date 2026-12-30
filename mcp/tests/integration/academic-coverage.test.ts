import { describe, expect, it } from "vitest";
import { adapterFor } from "../../src/ingestion/adapters";
import { CENTER_SITES } from "../../src/ingestion/adapters/centers";
import { HTML_SITES } from "../../src/ingestion/adapters/html-sites";
import { fetchSource } from "../../src/ingestion/fetch-source";
import { enabledSources, getSource, sourceUnits } from "../../src/ingestion/source-registry";
import { resolveRequestUrl } from "../../src/ingestion/url-policy";
import { systemClock } from "../../src/shared/clock";

const units = "humanities cl history dafl fach icsi ipug aiam ssdm itcsl clc ee".split(" ");
const sources = enabledSources().filter(s => units.includes(s.sourceUnit));
const now = systemClock.nowIso();

describe("academic sources", () => {
  it("has news and website pages for all 12, with one shared GMBA", () => {
    for (const unit of [...units, "gmba"]) {
      for (const suffix of ["announcements", "site-pages"]) {
        expect(getSource(`${unit}-${suffix}`)?.enabled, unit).toBe(true);
      }
    }
    expect(getSource("humanities-documents")?.parser).toBe("strapi-documents");
    expect(sourceUnits("announcement")).toEqual(expect.arrayContaining(units));
    expect(sourceUnits("page")).toEqual(expect.arrayContaining(units));
    expect(sources).toHaveLength(25);
  });

  it.each(sources)("plans only registered destinations for $id", (source) => {
    const steps = adapterFor(source).start(source, now);
    expect(steps.length).toBeGreaterThan(0);
    for (const {request} of steps) expect(resolveRequestUrl(source, request).origin).toBe(source.origin);
  });

  it("rejects arbitrary EE paths and parameters", () => {
    const ee = getSource("ee-announcements")!;
    const invalid: Parameters<typeof resolveRequestUrl>[1][] = [
      { path: "/other" }, { path: "/", query: { unregistered: "123" } }, { path: "/", query: { page_id: "invalid" } },
    ];
    for (const request of invalid) {
      expect(() => resolveRequestUrl(ee,request)).toThrow();
    }
  });
});

// Opt in only. No D1 writes, R2 writes or paid model calls. Check one page per source.
describe.runIf(process.env.AIA_LIVE_ACADEMIC === "1")("public academic sources", () => {
  it.each(sources)("samples $id", async source => {
    const ctx = { source, nowIso: now, activeCount: async () => 0, known: async () => new Map() };
    const read = async (request: Parameters<typeof fetchSource>[1]) => {
      await new Promise(resolve => setTimeout(resolve, Math.max(300, source.fetch.minIntervalMs)));
      return (await fetchSource(source, request, {fetch,clock:systemClock})).bytes;
    };
    const [step] = adapterFor(source).start(source, now);
    if (!step) throw Error("No first request");
    const bytes = await read(step.request);
    if (source.adapter.kind === "html-news") {
      const site = { ...HTML_SITES, ...CENTER_SITES }[source.adapter.site];
      const [item] = site.parseList(new TextDecoder().decode(bytes), 1).items;
      if (!item) throw Error("No news in first list");
      const detail = await read(site.detailRequest(item.id,item));
      const parsed = site.parseDetail(new TextDecoder().decode(detail),item.id);
      expect((parsed.title || item.title).trim().length).toBeGreaterThan(0);
      expect(parsed.bodyHtml.length + parsed.attachments.length).toBeGreaterThan(0);
      return;
    }
    const outcome = await step.handle(bytes,ctx);
    expect(outcome.records.length + (outcome.next?.length ?? 0)).toBeGreaterThan(0);
  },60000);
});
