import { mkdir, writeFile } from "node:fs/promises"
import defaultAwards from "../../data/awards.json"
import { parseAwards, type Awards } from "../../lib/awards-model"
import type { Env } from "../server/types"
import { adminConfig } from "./admin-schema"

// One settings read per publisher run, never per visitor. The saved copy was
// validated by the admin API; an unreadable copy keeps the bundled default
// instead of blocking report and notice publication.
export async function prepareAwards(env: Env) {
  const saved = await adminConfig(env.CMS_DB, "awards_validated")
  let config: Awards = parseAwards(defaultAwards)
  if (saved) {
    try { config = parseAwards(JSON.parse(saved)) }
    catch { console.warn("Saved accolades are invalid; the bundled list is used for this build") }
  }
  await mkdir(".smp-cache", { recursive: true })
  await writeFile(".smp-cache/awards.json", JSON.stringify(config))
  const fingerprint = JSON.stringify(config)
  return { config, fingerprint, changed: fingerprint !== await adminConfig(env.CMS_DB, "awards_deployed") }
}
