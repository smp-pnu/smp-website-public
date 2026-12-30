// Queued reports are published batch after batch in one run instead of waiting
// for the next one. A new batch starts only while the runner has time for it.
export const batchWindow = 28 * 60_000

export async function publishBatches(publish: () => Promise<boolean>, renewLock: () => Promise<boolean>, window = batchWindow) {
  const started = Date.now()
  let more = await publish() // A failure here fails the run, as before.
  while (more && Date.now() - started < window && await renewLock()) {
    try { more = await publish() }
    catch (error) {
      // Earlier batches are live and their files must still reach the cache.
      // The failed jobs keep their attempt count and are retried by a later run.
      console.warn("Later publication batch stopped; finished batches are kept", error instanceof Error ? error.message.slice(0, 160) : "unknown")
      return
    }
  }
}
