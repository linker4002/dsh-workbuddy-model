#!/usr/bin/env node
/**
 * Import an existing WorkBuddy credential into the vault this plugin reads.
 *
 * Useful when:
 *   - dsh-connect-workbuddy is already installed and signed in (it writes the
 *     same ~/.dsh/workbuddy-vault/<region>/<id>.json format), or
 *   - you have a plain-text credential JSON from another tool / another DSH_HOME.
 *
 * It deliberately does NOT decrypt the desktop app's $wbEncrypted fields.
 * For those, run `node scripts/login.mjs` (OAuth sign-in) or let
 * dsh-connect-workbuddy handle it.
 *
 * Usage:
 *   node scripts/import-vault.mjs                      # auto-detect
 *   node scripts/import-vault.mjs /path/to/vault.json
 *   node scripts/import-vault.mjs /path/to/auth.info --region cn --force
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { basename, join } from 'node:path'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const REGION = option('--region', 'cn')
const FORCE = args.includes('--force')
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const VAULT_ROOT = process.env.WORKBUDDY_DSH_VAULT_DIR || join(DSH_HOME, 'workbuddy-vault')
const VAULT_DIR = join(VAULT_ROOT, REGION)
const positional = []
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--region' || args[i] === '--base') { i += 1; continue }
  if (args[i].startsWith('--')) continue
  positional.push(args[i])
}
const explicit = positional[0]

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

/** Absolute epoch timestamp (seconds or milliseconds) -> epoch seconds. */
function absoluteEpoch(source, keys) {
  for (const key of keys) {
    const raw = source?.[key]
    const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.floor(value > 1e12 ? value / 1000 : value)
    }
  }
  return 0
}

/** Relative TTL in seconds; 0 when the source does not state one. */
function ttlSeconds(source, keys) {
  for (const key of keys) {
    const value = Number(source?.[key])
    if (Number.isFinite(value) && value > 0) return value
  }
  return 0
}

function isEncrypted(value) {
  return Boolean(value && typeof value === 'object' && value.$wbEncrypted)
}

function jwtIdentity(token) {
  try {
    const parts = token.split('.')
    if (parts.length < 2) return {}
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return payload && typeof payload === 'object' ? payload : {}
  } catch { return {} }
}

/** Common locations of the WorkBuddy desktop app auth document. */
function desktopAuthDirs() {
  const os = platform()
  const home = homedir()
  if (os === 'darwin') {
    return [join(home, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', 'auth')]
  }
  if (os === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming')
    const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    return [appData, localAppData].map(root => join(root, 'CodeBuddyExtension', 'Data', 'Public', 'auth'))
  }
  return [
    join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'CodeBuddyExtension', 'Data', 'Public', 'auth'),
    join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'CodeBuddyExtension', 'Data', 'Public', 'auth'),
  ]
}

async function infoFiles() {
  const found = []
  for (const dir of desktopAuthDirs()) {
    try {
      for (const entry of await readdir(dir)) {
        if (entry.endsWith('.info') && /workbuddy|codebuddy/i.test(entry)) found.push(join(dir, entry))
      }
    } catch { /* directory absent on this machine */ }
  }
  return found
}

async function existingVaultFiles() {
  const found = []
  try {
    for (const region of await readdir(VAULT_ROOT, { withFileTypes: true })) {
      if (!region.isDirectory()) continue
      const dir = join(VAULT_ROOT, region.name)
      for (const entry of await readdir(dir)) {
        if (entry.endsWith('.json')) found.push(join(dir, entry))
      }
    }
  } catch { /* no vault yet */ }
  return found
}

/** Turn any supported shape into the vault document this plugin reads. */
function normalize(raw) {
  const auth = raw?.auth && typeof raw.auth === 'object' ? raw.auth : raw
  const account = (raw?.account && typeof raw.account === 'object' && !Array.isArray(raw.account))
    ? raw.account
    : (Array.isArray(raw?.accounts) ? raw.accounts[0] : undefined)
      || (Array.isArray(raw?.allAccounts) ? raw.allAccounts[0] : undefined)
      || {}

  if (isEncrypted(auth?.accessToken) || isEncrypted(auth?.refreshToken)) {
    return { encrypted: true }
  }
  const accessToken = firstString(auth, ['accessToken', 'access_token', 'AccessToken'])
  if (!accessToken) return { invalid: '缺少 auth.accessToken' }

  const refreshToken = firstString(auth, ['refreshToken', 'refresh_token', 'RefreshToken'])
  const jwt = jwtIdentity(accessToken)
  const uid = firstString(account, ['uid', 'Uid', 'userId', 'UserID']) || firstString(jwt, ['sub']) || 'unknown'
  const nickname = firstString(account, ['nickname', 'NickName', 'ScreenName'])
    || firstString(jwt, ['nickname', 'preferred_username', 'preferredUsername']) || ''
  const uin = firstString(account, ['uin', 'Uin']) || firstString(jwt, ['uin']) || ''
  const domain = firstString(auth, ['domain', 'Domain']) || 'www.workbuddy.cn'
  const nowSeconds = Math.floor(Date.now() / 1000)
  const expiresIn = ttlSeconds(auth, ['expiresIn', 'expires_in'])
  const refreshExpiresIn = ttlSeconds(auth, ['refreshExpiresIn', 'refresh_expires_in'])
  const expiresAt = absoluteEpoch(auth, ['expiresAtMs', 'expiresAt', 'expires_at'])
    || (expiresIn ? nowSeconds + expiresIn : 0)
  const refreshExpiresAt = absoluteEpoch(auth, ['refreshExpiresAtMs', 'refreshExpiresAt', 'refresh_expires_at'])
    || (refreshExpiresIn ? nowSeconds + refreshExpiresIn : 0)
  const lastRefreshTime = absoluteEpoch(auth, ['lastRefreshTime', 'lastRefreshAtMs'])
  const accountIdSeed = uin || uid || nickname || accessToken
  const accountId = createHash('sha256').update(accountIdSeed).digest('hex').slice(0, 16)

  return {
    document: {
      version: 1,
      accountId,
      refreshedAtMs: Date.now(),
      auth: {
        accessToken,
        refreshToken,
        // Unknown expiry -> one hour, so the client uses the token instead of
        // refreshing before every message. The refresh endpoint is authoritative.
        expiresAt: expiresAt || nowSeconds + 3600,
        ...(refreshExpiresAt ? { refreshExpiresAt } : {}),
        lastRefreshTime: lastRefreshTime || nowSeconds,
        domain,
      },
      account: {
        uid,
        ...(nickname ? { nickname } : {}),
        ...(uin ? { uin } : {}),
      },
    },
  }
}

// ---- Resolve the source ----------------------------------------------------
if (!explicit) {
  const existing = await existingVaultFiles()
  if (existing.length) {
    console.log('检测到已有凭证，插件可以直接使用，无需导入：')
    for (const file of existing) console.log(`  ${file}`)
    console.log('\n如需重新登录，运行：node scripts/login.mjs')
    process.exit(0)
  }
  const candidates = await infoFiles()
  if (!candidates.length) {
    die([
      '没有找到任何可导入的凭证文件。请选择以下任一方式：',
      '  1) 浏览器登录（推荐，不依赖其他插件）：node scripts/login.mjs',
      '  2) 已有凭证文件：node scripts/import-vault.mjs <文件路径>',
      '  3) 先安装并登录 dsh-connect-workbuddy，再运行本脚本自动发现。',
    ].join('\n'))
  }
  console.log('发现 WorkBuddy 桌面端登录态文件：')
  for (const file of candidates) console.log(`  ${file}`)
  console.log('\n检查是否可直接导入…')
  for (const file of candidates) {
    try {
      const result = normalize(JSON.parse(await readFile(file, 'utf8')))
      if (result.encrypted) {
        console.log(`  ${basename(file)} : token 为加密字段（$wbEncrypted），无法直接导入`)
      } else if (result.document) {
        console.log(`  ${basename(file)} : 可用`)
        await persist(result.document)
        process.exit(0)
      }
    } catch (error) {
      console.log(`  ${basename(file)} : 无法解析（${error.message}）`)
    }
  }
  die([
    '桌面端文件的 token 是加密字段，本插件不实现解密。请改用：',
    '  node scripts/login.mjs            # 浏览器扫码/登录一次（推荐）',
    '  或安装 dsh-connect-workbuddy 并完成登录，它会写出可复用的 vault。',
  ].join('\n'))
}

// ---- Explicit source file --------------------------------------------------
let raw
try {
  raw = JSON.parse(await readFile(explicit, 'utf8'))
} catch (error) {
  die(`无法读取 ${explicit}：${error.message}`)
}
const result = normalize(raw)
if (result.encrypted) {
  die([
    `${explicit} 中的 accessToken/refreshToken 是 $wbEncrypted 加密字段。`,
    '本插件不实现桌面端加密凭证的解密（需要调用 WorkBuddy 客户端原生模块）。',
    '请改用：node scripts/login.mjs  （浏览器登录一次）',
  ].join('\n'))
}
if (result.invalid) die(`${explicit} 不是有效的 WorkBuddy 凭证：${result.invalid}`)
await persist(result.document)

async function persist(document) {
  const file = join(VAULT_DIR, `${document.accountId}.json`)
  await mkdir(VAULT_DIR, { recursive: true, mode: 0o700 })
  if (!FORCE) {
    try {
      const previous = JSON.parse(await readFile(file, 'utf8'))
      if (previous.auth?.accessToken === document.auth.accessToken) {
        console.log(`\n[OK] 凭证已存在且未变化：${file}`)
        return
      }
      console.log(`\n注意：${file} 已存在，使用 --force 覆盖。`)
      return
    } catch { /* no existing file */ }
  }
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 })
  await rename(temp, file)
  console.log(`\n[OK] 凭证已导入：${file}`)
  console.log(`  账号   : ${document.account.nickname || '(未命名)'} ${document.account.uid === 'unknown' ? '' : `(${document.account.uid})`}`)
  console.log(`  域名   : ${document.auth.domain}`)
  console.log(`  到期   : ${new Date(document.auth.expiresAt * 1000).toLocaleString()}`)
  console.log(`  自动续期: ${document.auth.refreshToken ? '可用' : '不可用（过期后需重新登录）'}`)
  console.log('\n下一步：重启 DeepSeek Harness，在模型菜单选择 WorkBuddy 分组。')
  console.log('自检：node scripts/check.mjs')
  console.log('\n提示：这个文件等同于你的 WorkBuddy 登录态，请勿分享或提交到仓库。')
}
