import { randomUUID, createHash } from 'node:crypto'
import { readFile, writeFile, readdir, rename, mkdir, appendFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Agent, fetch as undiciFetch } from 'undici'

const DEFAULT_BASE_URL = 'https://www.workbuddy.cn'
const CHAT_PATH = '/v2/chat/completions'
const REFRESH_PATH = '/v2/plugin/auth/token/refresh'
const MODELS_PATH = '/v2/enterprises/personal/models'
const APP_VERSION = '5.11.3'
const REFRESH_SKEW_MS = 5 * 60 * 1000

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
  loaded.sort((a, b) => (b.data.refreshedAtMs ?? 0) - (a.data.refreshedAtMs ?? 0))
  if (!loaded.length) {
    throw new WorkbuddyError(
      `凭证库（${root}）中没有可用的 WorkBuddy 会话，可能全是加密字段或格式不符。${AUTH_HINT}`,
      'AUTH',
    )
  }
  return loaded[0]
}

async function saveVault(file, data) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, file)
}

// --- Optional device identifiers ------------------------------------------
// Some gateways use device headers for usage attribution and diagnostics.
// When a local salt file is present, derive stable account-scoped ids so a
// given installation sends consistent values across sessions. Without the
// salt file no device headers are sent. WORKBUDDY_DSH_NO_DEVICE_HEADERS=1
// disables them explicitly.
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
  // Send both or neither: a lone header is not a meaningful combination.
  return machineId && sessionId
    ? { 'X-Machine-ID': machineId, 'X-Session-ID': sessionId }
    : {}
}

function identityHeaders(vault) {
  const { auth, account } = vault
  const headers = {
    ...deviceHeaders(account?.uid),
    'X-Product': 'SaaS',
    'X-IDE-Type': 'WorkBuddy',
    'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Version': APP_VERSION,
    'X-Private-Data': 'true',
    'X-Client-Product': 'workbuddy-desktop',
    'X-Client-Platform': process.platform === 'darwin' ? 'macos' : process.platform,
    'X-Client-Version': APP_VERSION,
    'User-Agent': `WorkBuddy/${APP_VERSION}`,
  }
  if (account?.uid) headers['X-User-Id'] = account.uid
  headers['X-Domain'] = auth?.domain || new URL(DEFAULT_BASE_URL).host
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
      'WorkBuddy 网关未接受该请求格式（code 11128）：通常是请求里带了 system 角色的提示词。请升级插件到最新版并重启 DSH。',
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

  constructor({ baseUrl } = {}) {
    this.#baseUrl = (baseUrl || process.env.WORKBUDDY_DSH_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '')
  }

  async #vaultState(forceReload = false) {
    if (!this.#vault || forceReload) this.#vault = await loadVault()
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
    const headers = {
      ...identityHeaders(vault),
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
      'x-codebuddy-request': '1',
      'X-Agent-Intent': 'craft',
      'X-Agent-Purpose': 'conversation',
      'X-Request-ID': randomUUID(),
      Authorization: `Bearer ${vault.auth.accessToken}`,
    }
    const signal = AbortSignal.timeout(8000)
    const response = await request(this.#baseUrl + MODELS_PATH, {
      method: 'GET', headers, signal,
    })
    const body = await parseBody(response)
    if (!response.ok) throw mapError(response.status, body)
    const list = body?.data?.models
    if (!Array.isArray(list) || !list.length) {
      throw new WorkbuddyError('官方模型清单响应格式不正确或为空。', 'INVALID_RESPONSE')
    }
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
    const headers = {
      ...identityHeaders(vault),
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
    const buildPayload = (msgs, tls) => {
      const payload = { model, messages: msgs, stream: true }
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
