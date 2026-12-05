// Public builds alias this import to the last validated admin copy
// (`.smp-cache/awards.json`); the repository file is the default and fixture.
import data from "@/data/awards.json"
import { awardSearchEntries, homeAwards, parseAwards } from "./awards-model"

export const awards = parseAwards(data)
export const awardGroups = awards.groups
export const featuredAwards = homeAwards(awards)
export const bundledAwardSearchEntries = awardSearchEntries(awards)
