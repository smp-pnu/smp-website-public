import { mkdir, writeFile } from "node:fs/promises"
import defaults from "../../data/home-reports.json"
import { parseHomeReports, type HomeReports } from "../../lib/home-reports"
import type { Env } from "../server/types"
import { adminConfig } from "./admin-schema"

// Same path as the accolades: one settings read per publisher run, never per visitor.
export async function prepareHomeReports(env: Env) {
  const saved = await adminConfig(env.CMS_DB, "home_reports_validated")
  let config: HomeReports = parseHomeReports(defaults)
  if (saved) {
    try { config = parseHomeReports(JSON.parse(saved)) }
    catch { console.warn("Saved home reports are invalid; the latest edition is used for this build") }
  }
  const fingerprint = JSON.stringify(config)
  await mkdir(".smp-cache", { recursive: true })
  await writeFile(".smp-cache/home-reports.json", fingerprint)
  const deployed = await adminConfig(env.CMS_DB, "home_reports_deployed")
  return { fingerprint, changed: fingerprint !== (deployed || JSON.stringify(parseHomeReports(defaults))) }
}
