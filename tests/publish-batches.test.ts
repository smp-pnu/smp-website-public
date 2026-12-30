import test from "node:test"
import assert from "node:assert/strict"
import { publishBatches } from "../free/jobs/publish-batches"

const runner = (results: (boolean | Error)[]) => {
  let calls = 0
  return { count: () => calls, run: async () => { const next = results[calls++]; if (next instanceof Error) throw next; return next ?? false } }
}
test("one run keeps publishing until the queue is empty", async () => {
  const jobs = runner([true, true, true, false]); let renewals = 0
  await publishBatches(jobs.run, async () => { renewals++; return true })
  assert.deepEqual([jobs.count(), renewals], [4, 3])
})
test("a run stops at its time window or when it no longer holds the lock", async () => {
  const late = runner([true, true]); await publishBatches(late.run, async () => true, 0); assert.equal(late.count(), 1)
  const lost = runner([true, true]); await publishBatches(lost.run, async () => false); assert.equal(lost.count(), 1)
})
test("the first failure fails the run; a later one keeps the finished batches", async t => {
  t.mock.method(console, "warn", () => {})
  await assert.rejects(publishBatches(runner([Error("deploy")]).run, async () => true), /deploy/)
  const later = runner([true, Error("deploy"), true]); await publishBatches(later.run, async () => true); assert.equal(later.count(), 2)
})
