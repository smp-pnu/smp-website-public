import { test } from "node:test"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { readFileSync } from "node:fs"
import type { Database, Statement } from "../cloudflare/bindings"
import type { Env } from "../free/server/types"
import data from "../data/awards.json"
import { awardLimits, awardSearchEntries, homeAwards, parseAwards, type Awards } from "../lib/awards-model"
import { awardGroups, featuredAwards } from "../lib/awards"
import { documentStatements, staticSearchStatement } from "../free/server/catalog"
import { pageEntries } from "../lib/site-search-static"

const one = (patch: Record<string, unknown> = {}, year = "2026") => ({ groups: [{ year, awards: [{ title: "대회", result: "대상", ...patch }] }] })
const canonical = (value: unknown) => JSON.stringify(parseAwards(value))

test("the bundled list keeps every previously hardcoded award, link and home card", () => {
  assert.deepEqual(awardGroups.map(g => [g.year, g.awards.length]), [["2026", 3], ["2025", 18], ["2024", 13], ["2023", 11]])
  assert.equal(awardGroups.flatMap(g => g.awards).filter(a => a.source?.startsWith("https://biz.pusan.ac.kr/")).length, 5)
  assert.deepEqual(featuredAwards.map(a => a.title), ["2025/26 CFA Research Challenge Korea Final", "제9회 부증련 기업분석대회", "제1회 UIC 포트폴리오 운용대회", "제5기 한국거래소 KRX FutureStar"])
  assert.equal(canonical(data), JSON.stringify(data), "the repository file is already canonical")
})

test("saved awards are canonical, so publisher fingerprints and dispatch checks settle", () => {
  const messy = { groups: [
    { year: " 2024 ", awards: [{ title: "  제1회\n  대회 ", result: "1위\t· 2위", source: "  https://example.com/a?b=1  ", featured: true, extra: "dropped" }] },
    { year: "2026", awards: [{ title: "다음 대회", result: "대상", featured: false, source: "" }] },
    { year: "2025", awards: [] },
  ] }
  const first = parseAwards(messy)
  assert.deepEqual(first, { groups: [
    { year: "2026", awards: [{ title: "다음 대회", result: "대상" }] },
    { year: "2024", awards: [{ title: "제1회 대회", result: "1위 · 2위", source: "https://example.com/a?b=1", featured: true }] },
  ] })
  assert.equal(canonical(first), JSON.stringify(first))
})

test("invalid accolades are rejected with an operator-facing message", () => {
  for (const [value, message] of [
    [one({ source: "http://example.com" }), /https:\/\//],
    [one({ source: "javascript:alert(1)" }), /https:\/\//],
    [one({ source: "https://user:pass@example.com" }), /https:\/\//],
    [one({ title: "   " }), /대회명 입력/],
    [one({ result: "" }), /수상 내역 입력/],
    [one({ title: "가".repeat(awardLimits.title + 1) }), /120자/],
    [one({ title: "제어\u0007문자" }), /형식/],
    [one({}, "26"), /네 자리/],
    [{ groups: [one().groups[0], one().groups[0]] }, /두 번/],
    [{ groups: [{ year: "2026", awards: Array.from({ length: 5 }, (_, i) => ({ title: `대회 ${i}`, result: "대상", featured: true })) }] }, /최대 4건/],
    [{ groups: Array.from({ length: 5 }, (_, i) => ({ year: String(2000 + i), awards: Array.from({ length: 81 }, () => ({ title: "대회", result: "대상" })) })) }, /400건/],
    [{}, /형식/],
  ] as const) assert.throws(() => parseAwards(value), message)
})

test("home cards fall back to the newest awards and search anchors follow the sorted years", () => {
  const awards: Awards = parseAwards({ groups: [
    { year: "2024", awards: [{ title: "C", result: "3" }] },
    { year: "2026", awards: [{ title: "A", result: "1" }, { title: "B", result: "2" }] },
  ] })
  assert.deepEqual(homeAwards(awards).map(a => `${a.year}:${a.title}`), ["2026:A", "2026:B", "2024:C"])
  const picked = parseAwards({ groups: [...awards.groups, { year: "2023", awards: [{ title: "D", result: "4" }, { title: "E", result: "5", featured: true }] }] })
  assert.deepEqual(homeAwards(picked).map(a => a.title), ["E", "A", "B", "C"], "selected cards lead and free slots keep the grid full")
  assert.deepEqual(awardSearchEntries(awards).map(e => e.href), ["/achievements#awards-0", "/achievements#awards-0", "/achievements#awards-1"])
})

test("search uses the publisher's static entries, so an older Worker bundle cannot restore stale awards", async () => {
  const sqlite = new DatabaseSync(":memory:")
  for (const name of ["0002_free_runtime", "0003_free_guards", "0004_document_versions"]) sqlite.exec(readFileSync(new URL(`../cloudflare/migrations/${name}.sql`, import.meta.url), "utf8"))
  const prepare = (sql: string, params: unknown[] = []): Statement => ({ bind: (...args) => prepare(sql, args), async first<T>() { return (sqlite.prepare(sql).get(...params as any[]) ?? null) as T | null }, async all<T>() { return { results: sqlite.prepare(sql).all(...params as any[]) as T[] } }, async run() { return sqlite.prepare(sql).run(...params as any[]) } })
  const db: Database = { prepare, batch: async statements => { const out = []; for (const s of statements) out.push(await s.run()); return out } }
  const env = { CMS_DB: db } as Env
  const search = () => JSON.parse((sqlite.prepare("SELECT body FROM free_documents WHERE name='search'").get() as { body: string }).body).entries as { title: string; label: string }[]
  try {
    await db.batch(documentStatements(env, []))
    assert.ok(search().some(e => e.title === "제9회 부증련 기업분석대회" && e.label === "수상"), "bundled awards remain the fallback")
    const published = parseAwards(one({ title: "새 대회" }, "2027"))
    await db.batch([staticSearchStatement(env, [...pageEntries, ...awardSearchEntries(published)]), ...documentStatements(env, [])])
    assert.deepEqual(search().filter(e => e.label === "수상").map(e => e.title), ["새 대회"])
    // Any later rebuild, e.g. after a report approval in the admin Worker, keeps the published copy.
    await db.batch(documentStatements(env, ["research"]))
    assert.deepEqual(search().filter(e => e.label === "수상").map(e => e.title), ["새 대회"])
    assert.equal(search().filter(e => e.label === "페이지").length, pageEntries.length)
  } finally { sqlite.close() }
})
