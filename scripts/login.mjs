#!/usr/bin/env node
/**
 * Sign in to WorkBuddy once and write a credential vault entry that
 * dsh-workbuddy-model reads at runtime.
 *
 * The flow mirrors dingminhua/dsh-connect-workbuddy (src/oauth.ts):
 *   POST {base}/v2/plugin/auth/state?platform=workbuddy   -> state + authUrl
 *   open authUrl in a browser and complete the sign-in
 *   GET  {base}/v2/plugin/auth/token?state=<state>        -> tokens
 *   GET  {base}/v2/plugin/account                         -> uid / nickname / uin
 *
 * The resulting document is written in the SAME vault format used by
 * dsh-connect-workbuddy, so either plugin can consume it:
 *   ~/.dsh/workbuddy-vault/cn/<accountId>.json
 *
 * Usage:
 *   node scripts/login.mjs
 *   node scripts/login.mjs --no-open          # do not launch a browser
 *   node scripts/login.mjs --base https://www.workbuddy.cn
 *   node scripts/login.mjs --region cn
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

const DEFAULT_BASE = 'https://www.workbuddy.cn'
const API_PREFIX = '/v2/plugin'
const POLL_MS = 2000
const TIMEOUT_MS = 10 * 60 * 1000

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const BASE = (option('--base', process.env.WORKBUDDY_DSH_AUTH_BASE || DEFAULT_BASE)).replace(/\/+$/, '')
const REGION = option('--region', 'cn')
// International (www.workbuddy.ai) uses platform=workbuddy-ai; CN uses workbuddy.
const PLATFORM = option('--platform', process.env.WORKBUDDY_DSH_PLATFORM || (REGION === 'cn' ? 'workbuddy' : 'workbuddy-ai'))
const NO_OPEN = args.includes('--no-open')
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const VAULT_ROOT = process.env.WORKBUDDY_DSH_VAULT_DIR || join(DSH_HOME, 'workbuddy-vault')
const VAULT_DIR = join(VAULT_ROOT, REGION)

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const die = message => {
  console.error(`\n[失败] ${message}`)
  process.exit(1)
}

function firstString(source, keys) {
  for (const key of keys) {
    const value = source?.[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

function dataOf(document) {
  const data = document?.data
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
}

async function readJson(response) {
  try { return JSON.parse(await response.text()) } catch { return undefined }
}

/** Absolute epoch (s or ms) or relative TTL in seconds -> epoch seconds. */
function toEpochSeconds(source, absoluteKeys, ttlKeys) {
  for (const key of absoluteKeys) {
    const raw = source[key]
    const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.floor(value > 1e12 ? value / 1000 : value)
    }
  }
  for (const key of ttlKeys) {
    const value = Number(source[key])
    if (Number.isFinite(value) && value > 0) return Math.floor(Date.now() / 1000 + value)
  }
  return 0
}

function jwtIdentity(token) {
  try {
    const parts = token.split('.')
    if (parts.length < 2) return {}
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (!payload || typeof payload !== 'object') return {}
    return {
      sub: firstString(payload, ['sub']),
      nickname: firstString(payload, ['nickname', 'NickName']),
      uin: firstString(payload, ['uin']),
      preferredUsername: firstString(payload, ['preferred_username', 'preferredUsername']),
    }
  } catch { return {} }
}

function openBrowser(url) {
  try {
    const os = platform()
    const child = os === 'darwin'
      ? spawn('open', [url], { detached: true, stdio: 'ignore' })
      : os === 'win32'
        ? spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' })
    child.unref()
    console.log('（已尝试自动打开浏览器；若没弹出，请手动复制上面的链接）')
  } catch {
    console.log('（无法自动打开浏览器，请手动复制上面的链接）')
  }
}

// ---- 1. Ask the upstream for a login state ---------------------------------
console.log(`登录服务 : ${BASE}`)
let response
try {
  response = await fetch(`${BASE}${API_PREFIX}/auth/state?platform=${encodeURIComponent(PLATFORM)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(30_000),
  })
} catch (error) {
  die(`无法连接登录服务 ${BASE}：${error.message}`)
}
const stateDocument = await readJson(response)
const stateData = dataOf(stateDocument)
const state = firstString(stateData, ['state', 'State'])
if (!state) die(`登录服务未返回 state（HTTP ${response.status}）：${JSON.stringify(stateDocument).slice(0, 300)}`)
const authUrl = firstString(stateData, ['authUrl', 'auth_url', 'url', 'Url'])
  || `${BASE}/login?platform=${encodeURIComponent(PLATFORM)}&state=${encodeURIComponent(state)}`

console.log('\n请在浏览器打开下面的链接并登录 WorkBuddy 账号：\n')
console.log(`  ${authUrl}\n`)
console.log('（登录完成后本脚本会自动继续，最长等待 10 分钟；Ctrl+C 取消）')
if (!NO_OPEN) openBrowser(authUrl)

// ---- 2. Poll until the sign-in is confirmed --------------------------------
const started = Date.now()
let tokenData = null
while (Date.now() - started < TIMEOUT_MS) {
  await sleep(POLL_MS)
  let poll
  try {
    poll = await fetch(`${BASE}${API_PREFIX}/auth/token?state=${encodeURIComponent(state)}`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    process.stdout.write('.')
    continue
  }
  const document = await readJson(poll)
  if (!document) { process.stdout.write('.'); continue }
  const code = Number(document.code)
  // Pending states answer with a business error; only 0 / 200 carry tokens.
  if (code !== 0 && code !== 200) { process.stdout.write('.'); continue }
  const data = dataOf(document)
  if (!firstString(data, ['accessToken', 'access_token', 'AccessToken'])) {
    process.stdout.write('.')
    continue
  }
  tokenData = data
  break
}
process.stdout.write('\n')
if (!tokenData) die('登录超时或授权未完成，请重新运行 node scripts/login.mjs')

// ---- 3. Collect account identity ------------------------------------------
const accessToken = firstString(tokenData, ['accessToken', 'access_token', 'AccessToken'])
const refreshToken = firstString(tokenData, ['refreshToken', 'refresh_token', 'RefreshToken'])
const domain = firstString(tokenData, ['domain', 'Domain']) || new URL(BASE).host
const headers = {
  Authorization: `Bearer ${accessToken}`,
  Accept: 'application/json',
  'X-Domain': domain,
}
let profile = {}
for (const path of [`${API_PREFIX}/account`, `${API_PREFIX}/login/account`]) {
  try {
    const result = await fetch(`${BASE}${path}`, { headers, signal: AbortSignal.timeout(30_000) })
    const candidate = dataOf(await readJson(result))
    if (firstString(candidate, ['uid', 'Uid', 'userId', 'UserID'])) { profile = candidate; break }
  } catch { /* identity is display metadata; the JWT fallback below covers it */ }
}
const jwt = jwtIdentity(accessToken)
const uid = firstString(profile, ['uid', 'Uid', 'userId', 'UserID']) || jwt.sub || 'unknown'
const nickname = firstString(profile, ['nickname', 'NickName', 'ScreenName'])
  || jwt.nickname || jwt.preferredUsername || ''
const uin = firstString(profile, ['uin', 'Uin']) || jwt.uin || ''
const expiresAt = toEpochSeconds(tokenData, ['expiresAt', 'expires_at'], ['expiresIn', 'expires_in'])
const refreshExpiresAt = toEpochSeconds(
  tokenData, ['refreshExpiresAt', 'refresh_expires_at'], ['refreshExpiresIn', 'refresh_expires_in'],
)
if (!refreshToken) {
  console.log('注意：本次登录没有返回 refreshToken，token 过期后需要重新运行本脚本登录。')
}

// ---- 4. Write the vault entry ---------------------------------------------
const accountIdSeed = uin || uid || nickname || accessToken
const accountId = createHash('sha256').update(accountIdSeed).digest('hex').slice(0, 16)
const file = join(VAULT_DIR, `${accountId}.json`)
// If the upstream omitted an expiry, assume one hour so the client uses the
// freshly issued token instead of refreshing on every single message.
const nowSeconds = Math.floor(Date.now() / 1000)
const document = {
  version: 1,
  accountId,
  refreshedAtMs: Date.now(),
  auth: {
    accessToken,
    refreshToken,
    expiresAt: expiresAt || nowSeconds + 3600,
    ...(refreshExpiresAt ? { refreshExpiresAt } : {}),
    lastRefreshTime: nowSeconds,
    domain,
  },
  account: {
    uid,
    ...(nickname ? { nickname } : {}),
    ...(uin ? { uin } : {}),
  },
}
await mkdir(VAULT_DIR, { recursive: true, mode: 0o700 })
const temp = `${file}.${process.pid}.tmp`
await writeFile(temp, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 })
await rename(temp, file)

console.log(`\n[OK] 登录成功，凭证已写入：${file}`)
console.log(`  账号   : ${nickname || '(未命名)'} ${uid === 'unknown' ? '' : `(${uid})`}`)
console.log(`  域名   : ${domain}`)
console.log(`  到期   : ${new Date(document.auth.expiresAt * 1000).toLocaleString()}`)
console.log('\n下一步：重启 DeepSeek Harness，在模型菜单选择 WorkBuddy 分组。')
console.log('自检：node scripts/check.mjs')
console.log('\n提示：这个文件等同于你的 WorkBuddy 登录态，请勿分享或提交到仓库。')
