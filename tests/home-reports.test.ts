import test from "node:test"
import assert from "node:assert/strict"
import type { ContentItem } from "../lib/content-model"
import { homeReportLimit, homeResearch, parseHomeReports } from "../lib/home-reports"

const id = (n: number) => n.toString(16).padStart(32, "0")
const report = (n: number, date: string, semester: string) => ({ id: id(n), kind: "research", title: `R${n}`, date, semester, category: "기업분석", pinned: false }) as unknown as ContentItem
const items = [...Array.from({ length: 9 }, (_, i) => report(i + 1, "2026-11-18", "2026-2")), report(20, "2026-09-27", "2026-2"), report(30, "2025-03-28", "2025-1")]

test("picks keep their order, skip unpublished reports and fall back to the capped latest edition", () => {
  const titles = (ids: string[]) => homeResearch(items, { ids }).items.map(item => item.title)
  assert.deepEqual(titles([id(20), id(99), id(3)]), ["R20", "R3"])
  assert.equal(titles([]).length, homeReportLimit)
  assert.equal(titles([id(99)]).length, homeReportLimit)
  assert.ok(!titles([]).includes("R20"))
  assert.equal(homeResearch(items, { ids: [id(20), id(3)] }).latest, true)
  assert.equal(homeResearch(items, { ids: [id(30), id(3)] }).latest, false)
  assert.deepEqual(homeResearch([], { ids: [id(1)] }).items, [])
})

test("saved picks accept at most seven distinct report ids", () => {
  const ids = Array.from({ length: homeReportLimit }, (_, i) => id(i))
  assert.deepEqual(parseHomeReports({ ids, extra: 1 }), { ids })
  assert.throws(() => parseHomeReports({ ids: [...ids, id(8)] }), /최대 7건/)
  assert.throws(() => parseHomeReports({ ids: [id(1), id(1)] }), /두 번/)
  for (const value of [null, {}, { ids: "a" }, { ids: ["<script>"] }]) assert.throws(() => parseHomeReports(value), /형식/)
})
