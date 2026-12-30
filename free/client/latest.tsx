import { useApi } from "./api"
import type { ContentResult } from "@/lib/notion-model"
import picks from "@/data/home-reports.json"
import { homeResearch } from "@/lib/home-reports"
import { ResearchShowcase } from "@/components/research-showcase"
export function LatestResearchSection() {
  const { value, error } = useApi<ContentResult>("/api/catalog/research")
  const { items, latest } = value ? homeResearch(value.items, picks) : { items: [], latest: true }
  return <ResearchShowcase items={items} latest={latest} pending={!value && !error} error={error?.message} />
}
