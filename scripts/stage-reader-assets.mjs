import { mkdir, readdir, readFile, link } from 'node:fs/promises'
import path from 'node:path'

// The publisher lists the files of currently public reports. The cache may
// also hold editions of withdrawn reports; those must never be deployed.
async function deploymentList(manifest) {
  if (!manifest) return
  let list
  try { list = JSON.parse(await readFile(manifest, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return; throw error }
  if (!Array.isArray(list) || list.some(name => typeof name !== 'string')) throw new Error('Invalid reader deployment list')
  return new Set(list)
}

// The cache and deployment live on the same runner filesystem. Link immutable,
// hash-named assets instead of making a second multi-GiB copy before upload.
// Both directories may be removed independently; never modify a linked file.
export async function stageReaderAssets(source, destination, fixture = false, manifest) {
  const deploy = await deploymentList(manifest)
  let reports
  try { reports = await readdir(source, { withFileTypes: true }) }
  catch (error) { if (error.code === 'ENOENT') return; throw error }
  for (const report of reports) {
    if (report.isSymbolicLink()) throw new Error('Reader asset links are not allowed')
    if (!report.isDirectory() || !/^[a-f0-9]{32}$/.test(report.name)) continue
    if (fixture && report.name !== 'a0000000000000000000000000000001') continue
    const from = path.join(source, report.name), to = path.join(destination, report.name)
    const files = (await readdir(from, { withFileTypes: true })).filter(file => {
      if (file.isSymbolicLink()) throw new Error('Reader asset links are not allowed')
      return file.isFile() && /^[a-f0-9]{64}(\.pack|\.pdf|\.\d{4}\.bin)$/.test(file.name) && (!deploy || deploy.has(`${report.name}/${file.name}`))
    })
    if (!files.length) continue
    await mkdir(to, { recursive: true })
    for (const file of files) await link(path.join(from, file.name), path.join(to, file.name))
  }
}
