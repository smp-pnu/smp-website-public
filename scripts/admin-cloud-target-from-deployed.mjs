// CI only. Rebuilds .smp-tools/admin-cloud-target.json from the settings the admin Worker
// already runs with, so a CI deployment can never silently change the database, the Drive
// account or the reports folder. Values are written to the runner's disk and never printed.
import { mkdir, writeFile } from 'node:fs/promises'

const name = 'smp-pdf-admin-trial'
const account = process.env.CLOUDFLARE_ACCOUNT_ID, token = process.env.CLOUDFLARE_API_TOKEN
if (!account || !token) throw Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required')

const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${name}/settings`, { headers: { authorization: `Bearer ${token}` } })
const body = await response.json().catch(() => null)
if (!response.ok || !body?.success) throw Error(`Could not read the deployed admin settings (HTTP ${response.status}); refusing deployment`)

const bindings = body.result?.bindings ?? []
const text = key => bindings.find(binding => binding.type === 'plain_text' && binding.name === key)?.text
const database = bindings.find(binding => binding.type === 'd1' && binding.name === 'ADMIN_DB')
const databaseId = database?.id ?? database?.database_id
const driveAccountEmail = text('DRIVE_ACCOUNT_EMAIL'), driveReportsFolderId = text('DRIVE_REPORTS_FOLDER_ID')
if (!databaseId || !driveAccountEmail) throw Error('The deployed admin has no database or Drive account setting to carry over; refusing deployment')

await mkdir('.smp-tools', { recursive: true })
await writeFile('.smp-tools/admin-cloud-target.json', JSON.stringify({ databaseId, driveAccountEmail, ...(driveReportsFolderId ? { driveReportsFolderId } : {}) }) + '\n')
console.log(`Carried over deployed settings: database, Drive account${driveReportsFolderId ? ', reports folder' : ''}`)
