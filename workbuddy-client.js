import { randomUUID, createHash } from 'node:crypto'
import { readFile, writeFile, readdir, rename, mkdir, appendFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Agent, fetch as undiciFetch } from 'undici'

const DEFAULT_BASE_URL = 'https://www.workbuddy.cn'
const INTL_BASE_URL = 'https://www.workbuddy.ai'
const CHAT_PATH = '/v2/chat/completions'
const REFRESH_PATH = '/v2/plugin/auth/token/refresh'
const MODELS_PATH = '/v2/enterprises/personal/models'
// International (WorkBuddy AI) publishes its model catalog inside /v3/config.
const INTL_MODELS_PATH = '/v3/config'
const APP_VERSION = '5.11.3'
const INTL_APP_VERSION = '5.12.5'
const REFRESH_SKEW_MS = 5 * 60 * 1000

// Region tags used to namespace models from each account in one DSH menu.
export const REGION_CN = 'cn'
export const REGION_INTL = 'intl'
export const INTL_SUFFIX = '@intl'

export function isIntlBaseUrl(baseUrl) {
  return /workbuddy\.ai|codebuddy\.ai/i.test(String(baseUrl || ''))
}

export class WorkbuddyError extends Error {
  constructor(message, code, options) {
    super(message, options)
    this.code = code
  }
}

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function vaultDir() {
  return process.env.WORKBUDDY_DSH_VAULT_DIR || join(dshHome(), 'workbuddy-vault')
}

function isVault(value) {
  // The desktop app's $wbEncrypted wrapper is an object, not a usable token.
  // Reject it here so we never send "Bearer [object Object]".
  return Boolean(
    value && typeof value === 'object'
    && typeof value.auth?.accessToken === 'string'
    && value.auth.accessToken.length > 0,
  )
}

async function readVault(file) {
  const parsed = JSON.parse(await readFile(file, 'utf8'))
  if (!isVault(parsed)) throw new WorkbuddyError('凭证文件格式不正确（accessToken 缺失或为加密字段）。', 'AUTH')
  return parsed
}

const AUTH_HINT = '请先运行 node scripts/login.mjs 浏览器登录一次；'
  + '或安装 dsh-connect-workbuddy 并登录后复用它的凭证；'
  + '已有明文凭证文件可用 node scripts/import-vault.mjs <文件> 导入。'

/** Pick the most recently refreshed WorkBuddy account vault. */
export async function loadVault() {
  const explicit = process.env.WORKBUDDY_DSH_VAULT?.trim()
  if (explicit) return { file: explicit, data: await readVault(explicit) }

  const root = vaultDir()
  let candidates = []
  try {
    for (const region of await readdir(root, { withFileTypes: true })) {
      if (!region.isDirectory()) continue
      const dir = join(root, region.name)
      for (const entry of await readdir(dir)) {
        if (entry.endsWith('.json')) candidates.push(join(dir, entry))
      }
    }
  } catch (error) {
    throw new WorkbuddyError(
      `找不到 WorkBuddy 凭证库（${root}）。${AUTH_HINT}`,
      'AUTH',
      { cause: error },
    )
  }

  const loaded = []
  for (const file of candidates) {
    try { loaded.push({ file, data: await readVault(file) }) } catch { /* skip broken files */ }
  }
  // Prefer the CN account by default for backward compatibility: existing
  // sessions and scripts assume the CN vault. The intl account is reachable
  // via an explicit vaultFile / WORKBUDDY_DSH_VAULT, or through loadVaults().
  loaded.sort((a, b) => {
    const aCn = regionOf(a.data) === REGION_CN ? 1 : 0
    const bCn = regionOf(b.data) === REGION_CN ? 1 : 0
    if (aCn !== bCn) return bCn - aCn
    return (b.data.refreshedAtMs ?? 0) - (a.data.refreshedAtMs ?? 0)
  })
  if (!loaded.length) {
    throw new WorkbuddyError(
      `凭证库（${root}）中没有可用的 WorkBuddy 会话，可能全是加密字段或格式不符。${AUTH_HINT}`,
      'AUTH',
    )
  }
  return loaded[0]
}

/**
 * Load every usable vault, grouped by region. Each region (cn / intl) may
 * have its own account and gateway; the adapter creates one client per region
 * so both catalogs can appear in DSH's model menu at the same time.
 */
export async function loadVaults() {
  const explicit = process.env.WORKBUDDY_DSH_VAULT?.trim()
  if (explicit) {
    const data = await readVault(explicit)
    return [{ file: explicit, data, region: regionOf(data) }]
  }

  const root = vaultDir()
  const groups = []
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = join(root, entry.name)
      for (const file of await readdir(dir)) {
        if (!file.endsWith('.json')) continue
        try {
          const data = await readVault(join(dir, file))
          groups.push({ file: join(dir, file), data, region: regionOf(data, entry.name) })
        } catch { /* skip broken files */ }
      }
    }
  } catch (error) {
    throw new WorkbuddyError(`找不到 WorkBuddy 凭证库（${root}）。${AUTH_HINT}`, 'AUTH', { cause: error })
  }
  // One account per region: keep the most recently refreshed in each.
  const best = new Map()
  for (const item of groups) {
    const current = best.get(item.region)
    if (!current || (item.data.refreshedAtMs ?? 0) > (current.data.refreshedAtMs ?? 0)) {
      best.set(item.region, item)
    }
  }
  return [...best.values()].sort((a, b) => a.region.localeCompare(b.region))
}

function regionOf(data, fallback = REGION_CN) {
  const domain = String(data?.auth?.domain || '')
  if (isIntlBaseUrl(domain) || isIntlBaseUrl(data?.auth?.baseUrl)) return REGION_INTL
  return fallback === REGION_INTL ? REGION_INTL : REGION_CN
}

function baseUrlFromVault(data) {
  const domain = String(data?.auth?.domain || '').trim()
  if (!domain || /^\[|^\{/.test(domain)) return ''
  return `https://${domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
}

async function saveVault(file, data) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, file)
}

// --- WorkBuddy device identity ---------------------------------------------
// Stable, account-scoped device ids derived from a local salt file, following
// the same convention as the community connector.
const DEVICE_ID_NAMESPACE = 'dsh-connect-workbuddy/device/v1'
const DEVICE_SALT_PATTERN = /^[0-9a-f]{64}$/u

let cachedSalt
function deviceSalt() {
  if (cachedSalt !== undefined) return cachedSalt
  cachedSalt = '' // absent by default; never fabricate a salt
  try {
    const file = join(dshHome(), '.workbuddy-device.json')
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (DEVICE_SALT_PATTERN.test(parsed?.salt || '')) cachedSalt = parsed.salt
  } catch { /* no salt file -> no device headers (safe) */ }
  return cachedSalt
}

function deriveDeviceId(uid, purpose, salt) {
  if (!uid || !salt) return ''
  return createHash('sha256')
    .update(`${DEVICE_ID_NAMESPACE}\0${salt}\0${purpose}\0${uid}`, 'utf8')
    .digest('hex')
    .slice(0, 36)
}

function deviceHeaders(uid) {
  if (process.env.WORKBUDDY_DSH_NO_DEVICE_HEADERS === '1') return {}
  const salt = deviceSalt()
  if (!salt || !uid) return {}
  const machineId = deriveDeviceId(uid, 'machine', salt)
  const sessionId = deriveDeviceId(uid, 'session', salt)
  // Send both or neither: a single one is a shape a real client never emits.
  return machineId && sessionId
    ? { 'X-Machine-ID': machineId, 'X-Session-ID': sessionId }
    : {}
}

let cachedIntlDeviceId
function intlDeviceId() {
  if (cachedIntlDeviceId !== undefined) return cachedIntlDeviceId
  cachedIntlDeviceId = ''
  // The international client keeps its own device id next to its config dir.
  for (const dir of [join(dshHome(), '..', '.workbuddy-ai'), join(homedir(), '.workbuddy-ai')]) {
    try {
      const value = readFileSync(join(dir, 'device-id'), 'utf8').trim()
      if (value) { cachedIntlDeviceId = value; break }
    } catch { /* no intl client installed */ }
  }
  return cachedIntlDeviceId
}

function identityHeaders(vault, intl = false) {
  const { auth, account } = vault
  const version = intl ? INTL_APP_VERSION : APP_VERSION
  const headers = {
    ...(intl
      // Intl gateway binds to its own device id; the CN salt-derived ids are
      // rejected by its channel check.
      ? (() => { const id = intlDeviceId(); return id ? { 'X-Machine-ID': id, 'X-Session-ID': id } : {} })()
      : deviceHeaders(account?.uid)),
    'X-Product': 'SaaS',
    'X-IDE-Type': 'WorkBuddy',
    'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Version': version,
    'X-Private-Data': 'true',
    'X-Client-Product': 'workbuddy-desktop',
    'X-Client-Platform': process.platform === 'darwin' ? 'macos' : process.platform,
    'X-Client-Version': version,
    'User-Agent': `WorkBuddy/${version}`,
  }
  if (account?.uid) headers['X-User-Id'] = account.uid
  headers['X-Domain'] = auth?.domain || new URL(intl ? INTL_BASE_URL : DEFAULT_BASE_URL).host
  return headers
}

function conversationHeaders(intent = 'craft') {
  return {
    'Accept': 'text/event-stream, application/json',
    'Content-Type': 'application/json',
    'x-requested-with': 'XMLHttpRequest',
    'X-Agent-Intent': intent,
    'X-Agent-Purpose': 'conversation',
    'x-codebuddy-request': '1',
    'X-Conversation-ID': randomUUID(),
    'X-Conversation-Request-ID': randomUUID(),
    'X-Conversation-Message-ID': randomUUID(),
    'X-Request-ID': randomUUID(),
  }
}

function errorMessage(body, status) {
  if (!body) return `WorkBuddy 模型服务返回 HTTP ${status}。`
  if (typeof body === 'string') return body.slice(0, 400)
  return String(body.displayMsg?.zh || body.msg || body.message || body.error?.message || `HTTP ${status}`).slice(0, 400)
}

function mapError(status, body) {
  const text = errorMessage(body, status)
  const code = typeof body === 'object' && body !== null ? body.code : undefined
  const quota = /额度|余额|credit|quota|insufficient|余额不足|14018|6004|6005/i
  if (status === 401 || status === 403 && /登录|token|auth|unauthor/i.test(text)) {
    return new WorkbuddyError('WorkBuddy 登录态已失效，请重新导出会话凭证。', 'AUTH')
  }
  if (status === 402 || status === 429 || quota.test(`${text} ${code ?? ''}`)) {
    return new WorkbuddyError(`WorkBuddy 积分/额度不足或触发限流：${text}`, 'QUOTA')
  }
  if (status === 429) return new WorkbuddyError(`WorkBuddy 请求过于频繁：${text}`, 'RATE_LIMIT')
  const upstreamMsg = typeof body === 'object' && body !== null ? String(body.msg || '') : ''
  if (Number(code) === 11128 || /unapproved channel|渠道校验|请求被拦截/i.test(`${text} ${upstreamMsg}`)) {
    return new WorkbuddyError(
      'WorkBuddy 网关拒绝了请求格式（code 11128）：CN 与国际版对 system 消息要求不同。请升级插件到最新版并重启 DSH。',
      'INVALID_REQUEST',
    )
  }
  if (Number(code) === 11115 || /prompt is too long|内容过长|maximum/i.test(`${text} ${upstreamMsg}`)) {
    return new WorkbuddyError(
      `WorkBuddy 模型上下文已达上限（约 10 万 token）：${text}。插件已自动精简过历史；若仍失败请新开会话。`,
      'INVALID_REQUEST',
    )
  }
  if (status >= 500) return new WorkbuddyError(`WorkBuddy 模型服务暂时不可用：${text}`, 'SERVER')
  return new WorkbuddyError(`WorkBuddy 拒绝请求：${text}`, 'INVALID_REQUEST')
}

async function parseBody(response) {
  const text = await response.text()
  try { return JSON.parse(text) } catch { return text }
}

/** Read an SSE stream from a fetch Response body, yielding each `data:` payload. */
async function* sseData(body, signal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let dataLines = []
  const flush = () => {
    if (!dataLines.length) return null
    const payload = dataLines.join('\n')
    dataLines = []
    return payload
  }
  try {
    for (;;) {
      if (signal?.aborted) throw new WorkbuddyError('本次对话已取消。', 'ABORTED')
      let done, value
      try {
        ({ done, value } = await reader.read())
      } catch (error) {
        if (signal?.aborted) throw new WorkbuddyError('本次对话已取消。', 'ABORTED', { cause: error })
        throw new WorkbuddyError('WorkBuddy 流式响应中断。', 'INVALID_RESPONSE', { cause: error })
      }
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        let line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)
        if (line === '') {
          const payload = flush()
          if (payload !== null) yield payload
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart())
        }
        // `: heartbeat` and other comment lines are ignored.
      }
    }
    buffer += decoder.decode()
    if (buffer.startsWith('data:')) dataLines.push(buffer.slice(5).trimStart())
    const payload = flush()
    if (payload !== null) yield payload
  } finally {
    try { reader.releaseLock() } catch { /* already released */ }
  }
}

// A private HTTP/1.1 dispatcher, independent of the global one that DSH
// replaces with a long-lived H2/proxy dispatcher. Its keep-alive timeout is
// short so a socket silently closed by an intermediary is never reused.
// This is the fix for the recurring UND_ERR_SOCKET inside the DSH app.
const directAgent = new Agent({
  allowH2: false,
  keepAliveTimeout: 4000,
  keepAliveMaxTimeout: 8000,
  connections: 8,
})

// Call undici's own fetch with our private dispatcher — NEVER globalThis.fetch.
// DSH's runtime reassigns globalThis.fetch (and calls setGlobalDispatcher with
// a long-lived H2 proxy agent). Wrappers of the global fetch commonly rebuild
// init and silently drop the non-standard `dispatcher` field, which puts the
// request back on DSH's broken H2 connection and surfaces UND_ERR_SOCKET.
// A direct undici fetch cannot be intercepted that way (verified by simulating
// a global-fetch wrapper that strips `dispatcher`: old code returned "", new
// code succeeds).
// Test seam: scripts/check.mjs swaps this to simulate gateway responses
// without hitting the network. Production never calls it.
let fetchImpl = undiciFetch
export function __setFetchImpl(fn) {
  fetchImpl = fn || undiciFetch
}

async function request(url, init) {
  return fetchImpl(url, { ...init, dispatcher: directAgent })
}

export class WorkbuddyClient {
  #vault
  #refreshing
  #baseUrl
  #explicitVault

  constructor({ baseUrl, vaultFile, region } = {}) {
    // An explicit vault pins this client to one account. Otherwise fall back
    // to the environment / most-recent vault (backward compatible).
    this.#explicitVault = vaultFile || process.env.WORKBUDDY_DSH_VAULT?.trim() || undefined
    const envBase = process.env.WORKBUDDY_DSH_BASE_URL
    const inferred = this.#explicitVault ? undefined : envBase
    this.#baseUrl = (baseUrl || inferred || DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.region = region || (isIntlBaseUrl(this.#baseUrl) ? REGION_INTL : REGION_CN)
  }

  get baseUrl() { return this.#baseUrl }

  async #vaultState(forceReload = false) {
    if (!this.#vault || forceReload) {
      this.#vault = this.#explicitVault
        ? { file: this.#explicitVault, data: await readVault(this.#explicitVault) }
        : await loadVault()
      // Pin the gateway to the vault's own domain so an intl account always
      // talks to workbuddy.ai, even if no baseUrl was supplied.
      const fromVault = baseUrlFromVault(this.#vault.data)
      if (fromVault && !process.env.WORKBUDDY_DSH_BASE_URL) this.#baseUrl = fromVault
    }
    return this.#vault
  }

  async status() {
    const { file, data } = await this.#vaultState(true)
    const expiresAt = Number(data.auth.expiresAt) || 0
    return {
      file,
      account: data.account?.nickname || data.account?.uid,
      uid: data.account?.uid,
      domain: data.auth.domain,
      expiresAt: expiresAt ? new Date(expiresAt * 1000).toISOString() : null,
      expired: Boolean(expiresAt && expiresAt * 1000 <= Date.now()),
      hasRefreshToken: Boolean(data.auth.refreshToken),
    }
  }

  /**
   * Fetch the official account model catalog (data.models[]). Uses the same
   * private undici dispatcher as chat requests, so DSH's global fetch/H2
   * hijacking cannot break it. A short timeout keeps model listing snappy;
   * callers fall back to the built-in snapshot on any failure.
   */
  async fetchOfficialModels() {
    const vault = await this.#token()
    const intl = this.region === REGION_INTL || isIntlBaseUrl(this.#baseUrl)
    const headers = {
      ...identityHeaders(vault, intl),
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
      'x-codebuddy-request': '1',
      'X-Agent-Intent': 'craft',
      'X-Agent-Purpose': 'conversation',
      'X-Request-ID': randomUUID(),
      Authorization: `Bearer ${vault.auth.accessToken}`,
    }
    const signal = AbortSignal.timeout(10000)
    const path = intl ? INTL_MODELS_PATH : MODELS_PATH
    const response = await request(this.#baseUrl + path, { method: 'GET', headers, signal })
    const body = await parseBody(response)
    if (!response.ok) throw mapError(response.status, body)
    // CN: { data: { models: [] } }; Intl: /v3/config -> { data: { models: [] } }
    const list = body?.data?.models
    if (!Array.isArray(list) || !list.length) {
      throw new WorkbuddyError('官方模型清单响应格式不正确或为空。', 'INVALID_RESPONSE')
    }
    // Carrier metadata as non-enumerable props so array consumers are unaffected.
    // `agents[name='cli'].models` is the exact whitelist the official client
    // renders in its model picker; data.models[] is the full account catalog
    // and still contains retired models the UI no longer offers. Using the
    // whitelist keeps DSH's menu identical to WorkBuddy's.
    // modelTiers marks gated models (e.g. paywall / Pro Only); modelPromotions
    // carries live discounts. models.js turns these into selector badges.
    const cliAgent = Array.isArray(body?.data?.agents)
      ? body.data.agents.find(agent => agent?.name === 'cli')
      : undefined
    Object.defineProperties(list, {
      cliModels: { value: Array.isArray(cliAgent?.models) ? cliAgent.models : [] },
      modelTiers: { value: Array.isArray(body?.data?.modelTiers) ? body.data.modelTiers : [] },
      modelPromotions: { value: Array.isArray(body?.data?.modelPromotions) ? body.data.modelPromotions : [] },
    })
    return list
  }

  async #refresh() {
    if (this.#refreshing) return this.#refreshing
    this.#refreshing = (async () => {
      const { file, data } = await this.#vaultState()
      const refreshToken = data.auth?.refreshToken
      if (!refreshToken) throw new WorkbuddyError('凭证中没有 refreshToken，无法自动续期。', 'AUTH')
      let response
      try {
        response = await request(this.#baseUrl + REFRESH_PATH, {
          method: 'POST',
          headers: {
            ...identityHeaders(data),
            'Connection': 'close',
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-Refresh-Token': refreshToken,
            'X-Auth-Refresh-Source': 'plugin',
          },
          body: '{}',
        })
      } catch (error) {
        const reason = error?.cause?.code || error?.cause?.message || error?.message || '未知网络错误'
        throw new WorkbuddyError(`无法连接 WorkBuddy 续期服务（${String(reason).slice(0, 120)}）。`, 'SERVER', { cause: error })
      }
      const body = await parseBody(response)
      if (!response.ok) throw mapError(response.status, body)
      const next = body?.data?.auth || (body?.data?.accessToken ? body.data : null)
        || body?.auth || (body?.accessToken ? body : null)
      if (!next?.accessToken) throw new WorkbuddyError('WorkBuddy 续期响应中没有新的 accessToken。', 'AUTH')
      data.auth = { ...data.auth, ...next }
      data.refreshedAtMs = Date.now()
      await saveVault(file, data)
      return data
    })().finally(() => { this.#refreshing = undefined })
    return this.#refreshing
  }

  async #token(forceRefresh = false) {
    let { data } = await this.#vaultState()
    const expiresAt = Number(data.auth.expiresAt) || 0
    const stale = !expiresAt || expiresAt * 1000 - Date.now() < REFRESH_SKEW_MS
    if (forceRefresh || stale) data = await this.#refresh()
    return data
  }

  async #send(vault, payload, signal) {
    const intl = this.region === REGION_INTL || isIntlBaseUrl(this.#baseUrl)
    const headers = {
      ...identityHeaders(vault, intl),
      ...conversationHeaders(payload.tools?.length ? 'agent' : 'craft'),
      // Always open a fresh connection so a stale keep-alive socket (closed
      // silently by an intermediary) cannot surface as UND_ERR_SOCKET.
      'Connection': 'close',
      Authorization: `Bearer ${vault.auth.accessToken}`,
    }
    let lastError
    // A dropped socket / stale proxy dispatcher usually recovers on the next
    // attempt. Retry once before surfacing; a failed fetch means no response
    // was received, so this cannot double-charge credits.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 400))
      try {
        return await request(this.#baseUrl + CHAT_PATH, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal,
        })
      } catch (error) {
        if (signal?.aborted) throw new WorkbuddyError('本次对话已取消。', 'ABORTED', { cause: error })
        lastError = error
      }
    }
    const reason = lastError?.cause?.code || lastError?.cause?.message || lastError?.message || '未知网络错误'
    // Persistent diagnostics: capture the full undici cause so a recurring
    // UND_ERR_SOCKET can be traced even when it only happens inside the DSH app.
    try {
      await appendFile(
        join(homedir(), '.dsh', 'dsh-workbuddy-model.errors.log'),
        `${new Date().toISOString()} reason=${reason}\n`
        + `  code=${lastError?.code} message=${lastError?.message}\n`
        + `  cause.code=${lastError?.cause?.code} cause.message=${lastError?.cause?.message}\n`
        + `  stack=${String(lastError?.cause?.stack || lastError?.stack || '').split('\n').slice(0, 8).join(' | ')}\n`,
      )
    } catch { /* diagnostic only */ }
    throw new WorkbuddyError(`无法连接 WorkBuddy 模型服务（${String(reason).slice(0, 120)}）。`, 'SERVER', { cause: lastError })
  }

  /**
   * Stream one chat completion. Yields:
   *   { type: 'text' | 'reasoning', text }
   *   { type: 'tool-begin', index, id, name }
   *   { type: 'tool-arg', index, delta }
   *   { type: 'tool-end', index, id, name, arguments }
   *   { type: 'usage', usage } | { type: 'done', finishReason }
   */
  async *chat({ model, messages, tools, maxTokens, signal, toolChoice, onPromptTooLong }) {
    const intl = this.region === REGION_INTL || isIntlBaseUrl(this.#baseUrl)
    const buildPayload = (msgs, tls) => {
      let wire = msgs
      // The international gateway rejects calls whose first message is not
      // role:'system' (code 11128). The CN gateway rejects the opposite, so
      // only intl calls get this leading system message.
      if (intl && !wire.some(m => m.role === 'system')) {
        wire = [{ role: 'system', content: 'You are a helpful assistant.' }, ...wire]
      }
      const payload = { model, messages: wire, stream: true }
      if (maxTokens) payload.max_tokens = maxTokens
      if (tls?.length) {
        payload.tools = tls
        // The gateway only accepts a string here ('auto' | 'required' | 'none');
        // an object tool_choice returns code 11101.
        payload.tool_choice = toolChoice || process.env.WORKBUDDY_DSH_TOOL_CHOICE || 'auto'
      }
      return payload
    }
    let payload = buildPayload(messages, tools)

    let vault = await this.#token(false)
    let response = await this.#send(vault, payload, signal)
    if (response.status === 401) {
      await response.body?.cancel?.().catch(() => {})
      vault = await this.#token(true)
      response = await this.#send(vault, payload, signal)
    }
    if (!response.ok) {
      let body = await parseBody(response)
      const code = typeof body === 'object' && body !== null ? Number(body.code) : 0
      // 11115 is rejected before prefill, so the rejected call is not billed.
      // One compact-and-retry is therefore safe (no duplicate credit charge).
      if (code === 11115 && typeof onPromptTooLong === 'function') {
        const shrunk = onPromptTooLong(body)
        if (shrunk?.messages?.length) {
          payload = buildPayload(shrunk.messages, shrunk.tools || tools)
          response = await this.#send(vault, payload, signal)
          if (!response.ok) body = await parseBody(response)
        }
      }
      if (!response.ok) throw mapError(response.status, body)
    }
    if (!response.body) throw new WorkbuddyError('WorkBuddy 未返回流式响应。', 'INVALID_RESPONSE')

    let usage
    let finishReason
    let sawDone = false
    // OpenAI-compatible streaming tool calls arrive as fragments keyed by index.
    const toolCalls = new Map()
    for await (const data of sseData(response.body, signal)) {
      if (data === '[DONE]') { sawDone = true; break }
      let chunk
      try { chunk = JSON.parse(data) } catch { continue }
      if (chunk.error) {
        throw new WorkbuddyError(`WorkBuddy 模型返回错误：${errorMessage(chunk.error, 200)}`, 'INVALID_RESPONSE')
      }
      const choice = chunk.choices?.[0]
      const delta = choice?.delta || {}
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        yield { type: 'reasoning', text: delta.reasoning_content }
      }
      if (typeof delta.content === 'string' && delta.content) {
        yield { type: 'text', text: delta.content }
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const call of delta.tool_calls) {
          const index = Number.isInteger(call.index) ? call.index : 0
          let acc = toolCalls.get(index)
          if (!acc) {
            acc = { id: call.id || `chatcmpl-tool-${randomUUID()}`, name: '', arguments: '' }
            toolCalls.set(index, acc)
          }
          if (call.id) acc.id = call.id
          if (typeof call.function?.name === 'string') acc.name += call.function.name
          if (typeof call.function?.arguments === 'string') acc.arguments += call.function.arguments
        }
      }
      if (chunk.usage) usage = chunk.usage
      if (choice?.finish_reason) finishReason = choice.finish_reason
    }
    if (!sawDone && signal?.aborted) throw new WorkbuddyError('本次对话已取消。', 'ABORTED')

    // Tool calls are emitted after the text stream so DSH can close the text
    // block before opening tool-call blocks (block indexes must be ordered).
    for (const [index, acc] of [...toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
      const name = acc.name || 'unknown'
      const args = acc.arguments || '{}'
      yield { type: 'tool-begin', index, id: acc.id, name }
      yield { type: 'tool-arg', index, delta: args }
      yield { type: 'tool-end', index, id: acc.id, name, arguments: args }
    }
    yield { type: 'usage', usage }
    yield { type: 'done', finishReason }
  }
}
