import { Suspense } from "react"
import { getContent } from "@/lib/content-catalog"
import picks from "@/data/home-reports.json"
import { homeResearch } from "@/lib/home-reports"
import { savedReportCover } from "@/lib/saved-cover-reader"
import { ResearchShowcase } from "@/components/research-showcase"

export function LatestResearchSection() {
  return <Suspense fallback={<ResearchShowcase items={[]} pending />}><LatestReports /></Suspense>
}

async function LatestReports() {
  const result = await getContent("research")
  const selection = homeResearch(result.items, picks)
  const items = await Promise.all(selection.items.map(async item => {
    const cover = await savedReportCover(item)
    return { ...item, cover: cover ? { url: cover.url } : undefined }
  }))
  return <ResearchShowcase items={items} latest={selection.latest} error={result.state === "error" ? "리포트를 불러오지 못했습니다. 잠시 후 다시 시도해주세요." : undefined} />
}
