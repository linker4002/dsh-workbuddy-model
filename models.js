// WorkBuddy account models exposed to the DeepSeek Harness model menu.
// `id` is the model id accepted by WorkBuddy's /v2/chat/completions gateway.
// `credits` is the billing multiplier from the official model catalog.
//
// The authoritative source is the gateway's
//   CN:  GET /v2/enterprises/personal/models
//   INTL: GET /v3/config
// which returns:
//   data.agents[name='cli'].models  -> exact whitelist shown in the official UI
//   data.models[]                   -> id/name/credits/capabilities for all models
//   data.modelPromotions[]          -> live discounts (e.g. limited-time free)
//   data.modelTiers[]               -> paywall / Pro Only gates
// `catalog` below is an offline snapshot of the CN whitelist used only when
// the live catalog cannot be fetched. `applyOfficialModels()` replaces the
// region catalog with the official whitelist on every sync, so retired models
// disappear from DSH's menu exactly when they disappear from WorkBuddy's.

// Both accounts are separate DSH providers so the selector can show them as
// side-by-side columns: CN is "WorkBuddy", international is "WorkBuddy AI".
export const providerId = 'workbuddy-account'
export const intlProviderId = 'workbuddy-ai'
export const providerIds = [providerId, intlProviderId]

export const REGION_CN = 'cn'
export const REGION_INTL = 'intl'

export function providerForRegion(region) {
  return region === REGION_INTL ? intlProviderId : providerId
}
export function regionForProvider(provider) {
  if (provider === intlProviderId) return REGION_INTL
  if (provider === providerId) return REGION_CN
  return null
}
export function providerName(provider) {
  return provider === intlProviderId ? 'WorkBuddy AI' : 'WorkBuddy'
}

// Legacy encoding from v0.2.x: international models were `id@intl` under the
// CN provider. New selections use the separate `workbuddy-ai` provider with
// bare ids, but resolveModel/stream still normalize the old form so saved
// sessions keep working.
export const INTL_SUFFIX = '@intl'
export function modelId(id) {
  return String(id || '')
}
export function splitModelId(id) {
  const str = String(id || '')
  if (str.endsWith(INTL_SUFFIX)) return { id: str.slice(0, -INTL_SUFFIX.length), region: REGION_INTL }
  return { id: str, region: REGION_CN }
}

// Canonical provider route for a (provider, model id) pair.
export function resolveModelRef(provider, id) {
  const str = String(id || '')
  if (provider === intlProviderId) {
    return { provider: intlProviderId, id: splitModelId(str).id, region: REGION_INTL }
  }
  if (provider === providerId) {
    const legacy = splitModelId(str)
    if (legacy.region === REGION_INTL) {
      return { provider: intlProviderId, id: legacy.id, region: REGION_INTL }
    }
    return { provider: providerId, id: str, region: REGION_CN }
  }
  return undefined
}

function routeKey(provider, id) {
  return `${provider}\u0000${id}`
}

// Models that generate images/video instead of chat text. The gateway lists
// them in data.models too, but they have no tool-call/chat capability and
// must never appear in an LLM adapter's model menu.
function isChatModel(model) {
  if (!model || typeof model.id !== 'string' || !model.id) return false
  // 'default' is the gateway's internal fallback, not a selectable option
  // (absent from the official `cli` agent whitelist).
  if (model.id === 'default') return false
  if (model.supportsToolCall === false) return false
  if (Number(model.maxOutputTokens) <= 0) return false
  const tags = Array.isArray(model.tags) ? model.tags : []
  return !tags.some(tag => /^(text|image)-to-(image|video)$/.test(tag))
}

function cleanCredits(value) {
  const match = /(?:x\s*([0-9.]+)|([0-9.]+)\s*x)/i.exec(String(value ?? ''))
  return match ? `x${match[1] ?? match[2]}` : ''
}

function officialName(id, name) {
  const raw = String(name || '').trim()
  return !raw || raw === id ? id : raw
}

// Offline snapshot of the CN `cli` agent whitelist (as of 2026-12-28).
// Used only when the live catalog cannot be fetched; a successful sync
// replaces this list with the official one, including removals.
const catalog = [
  { id: 'auto',                  name: 'Auto',                   credits: '',      maxOutputTokens: 32000,  vision: true },
  { id: 'hy4std',                name: 'Hy4',                    credits: 'x0.29', maxOutputTokens: 64000,  vision: true },
  { id: 'hy4.1-flash',           name: 'Hy4.1 flash',            credits: 'x0.00', maxOutputTokens: 64000,  vision: true },
  { id: 'hy4.1-flash-paid',      name: 'Hy4.1 flash',            credits: 'x0.03', maxOutputTokens: 64000,  vision: true },
  { id: 'minimax-m4',            name: 'MiniMax-M4',             credits: 'x0.35', maxOutputTokens: 128000, vision: true },
  { id: 'qwen4-max',             name: 'Qwen4-Max',              credits: 'x0.53', maxOutputTokens: 128000, vision: true },
  { id: 'minimax-m4-highspeed',  name: 'MiniMax-M4-Highspeed',   credits: 'x0.70', maxOutputTokens: 128000, vision: true },
  { id: 'deepseek-v4.1-flash',   name: 'DeepSeek-V4.1-Flash',    credits: 'x0.00', maxOutputTokens: 128000, vision: true },
  { id: 'kimi-k3.2-flash',       name: 'Kimi-K3.2-Flash',        credits: 'x0.10', maxOutputTokens: 128000, vision: true },
  { id: 'glm-5.4',               name: 'GLM-5.4',                credits: 'x0.69', maxOutputTokens: 32768,  vision: true },
  { id: 'glm-5.3',               name: 'GLM-5.3',                credits: 'x0.69', maxOutputTokens: 64000,  vision: true },
  { id: 'glm-5.3-flash',         name: 'GLM-5.3-Flash',          credits: 'x0.08', maxOutputTokens: 131072, vision: true },
  { id: 'glm-5.2',               name: 'GLM-5.2',                credits: 'x0.79', maxOutputTokens: 64000,  vision: true },
  { id: 'kimi-k3.1-pro',         name: 'Kimi-K3.1-Pro',          credits: 'x0.97', maxOutputTokens: 32000,  vision: true },
  { id: 'kimi-k3-1',             name: 'Kimi-K3',                credits: 'x1.62', maxOutputTokens: 32000,  vision: true },
  { id: 'kimi-k2.8-preview',     name: 'Kimi-K2.8-Preview',      credits: 'x0.77', maxOutputTokens: 64000,  vision: true },
  { id: 'space-bunny',           name: 'Space-Bunny',            credits: 'x0.08', maxOutputTokens: 128000, vision: true },
  { id: 'minimax-m3.1-flash',    name: 'MiniMax-M3.1-Flash',     credits: 'x0.08', maxOutputTokens: 128000, vision: true },
  { id: 'deepseek-v4-pro',       name: 'DeepSeek-V4-Pro',        credits: 'x0.51', maxOutputTokens: 128000, vision: true },
  { id: 'step-5',                name: 'Step-5',                 credits: 'x0.33', maxOutputTokens: 64000,  vision: true },
  { id: 'mimo-v2.6-pro',         name: 'Xiaomi MiMo-V2.6-Pro',   credits: 'x0.13', maxOutputTokens: 128000, vision: true },
]

// Optional per-model image overrides (highest priority). Kept from earlier
// versions so operators can force a model on/off without editing this file.
function envIds(name) {
  const raw = process.env[name]
  if (!raw || !raw.trim()) return null
  return new Set(raw.split(',').map(item => item.trim()).filter(Boolean))
}

// Catalogs keyed by region. CN starts with the offline snapshot; intl is
// populated only when a live intl catalog is synced.
const regionCatalogs = new Map([[REGION_CN, catalog]])
// Models removed from the official whitelist, plus duplicate-name variants of
// a displayed model (e.g. `hy4.1-flash-paid` alongside `hy4.1-flash`), stay
// here so saved sessions and explicit ids still resolve. They are never
// advertised in the selector (buildModels only reads regionCatalogs).
const retiredCatalogs = new Map([[REGION_CN, new Map()]])

function entryOf(provider, id) {
  const region = regionForProvider(provider)
  if (!region) return undefined
  return (regionCatalogs.get(region) || []).find(entry => entry.id === id)
    || (retiredCatalogs.get(region) || new Map()).get(id)
}

function visionOf(id, provider = providerId) {
  const off = envIds('WORKBUDDY_DSH_NO_IMAGE_MODELS')
  if (off && (off.has('*') || off.has(id))) return false
  const on = envIds('WORKBUDDY_DSH_IMAGE_MODELS')
  if (on && (on.has('*') || on.has(id))) return true
  const ref = resolveModelRef(provider, id)
  return Boolean(ref && entryOf(ref.provider, ref.id)?.vision)
}

export function modelSupportsImage(id, provider = providerId) {
  return visionOf(id, provider)
}

// Context window advertised to DSH (tokens). Override with
// WORKBUDDY_DSH_CONTEXT_WINDOW if the upstream limit changes.
export function contextWindow() {
  const raw = process.env.WORKBUDDY_DSH_CONTEXT_WINDOW
  const value = raw === undefined || raw === '' ? 960 * 1024 : Number(raw)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 960 * 1024
}

// Build a selector badge from the model's credit multiplier and gate state.
// DSH 0.3.0 renders LlmModelInfo.badge beside the model name; putting the
// consumption rate here surfaces it in the model menu instead of burying it
// in the description. Gated models stay visible but get a muted ('quiet')
// tone, and still carry their rate so users can compare upgrade options.
function badgeFor(entry) {
  const rate = entry.credits ? entry.credits.replace(/^x/i, '') : ''
  const rateText = rate ? `x${rate}` : ''
  if (entry.gated) {
    const label = entry.gateLabel || '当前账号不可用'
    return { text: rateText ? `${label} · ${rateText}` : label, tone: 'quiet' }
  }
  if (rateText) return { text: rateText, tone: 'neutral' }
  return undefined
}

function modelFromEntry(provider, entry) {
  const account = providerName(provider)
  const badge = badgeFor(entry)
  const gateNote = entry.gated ? ` · ${entry.gateLabel || '需升级'} · 当前账号不可用` : ''
  return {
    provider,
    id: entry.id,
    name: entry.name,
    description: entry.credits
      ? `${account} · ${entry.credits}${gateNote}`
      : `${account}${gateNote}`,
    inputModalities: visionOf(entry.id, provider) ? ['text', 'image'] : ['text'],
    ...(badge ? { badge } : {}),
  }
}

function buildModels() {
  const out = []
  for (const [region, entries] of regionCatalogs) {
    const provider = providerForRegion(region)
    // One selector entry per display name; official variants such as the
    // free/paid routes of "Hy4.1 flash" share a name and must not duplicate.
    const winnerByName = new Map()
    for (const entry of entries) {
      const current = winnerByName.get(entry.name)
      if (!current || creditNumber(entry.credits) < creditNumber(current.credits)) {
        winnerByName.set(entry.name, entry)
      }
    }
    const shown = new Set()
    for (const entry of entries) {
      if (winnerByName.get(entry.name)?.id !== entry.id || shown.has(entry.name)) continue
      shown.add(entry.name)
      out.push(modelFromEntry(provider, entry))
    }
  }
  return out
}

function creditNumber(credits) {
  const match = /x\s*([0-9.]+)/i.exec(String(credits || ''))
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY
}

function extraFromEntry(region, provider, entry) {
  return {
    credits: entry.credits,
    maxOutputTokens: entry.maxOutputTokens,
    region,
    provider,
    gated: Boolean(entry.gated),
    gateLabel: entry.gateLabel,
  }
}

export let models = buildModels()
let byRoute = new Map()
let extras = new Map()
let retiredByRoute = new Map()
let retiredExtras = new Map()

function rebuildIndexes() {
  byRoute = new Map(models.map(model => [routeKey(model.provider, model.id), model]))
  extras = new Map()
  retiredByRoute = new Map()
  retiredExtras = new Map()
  for (const [region, entries] of regionCatalogs) {
    const provider = providerForRegion(region)
    for (const entry of entries) {
      const key = routeKey(provider, entry.id)
      extras.set(key, extraFromEntry(region, provider, entry))
      if (!byRoute.has(key)) {
        retiredByRoute.set(key, modelFromEntry(provider, entry))
      }
    }
  }
  for (const [region, entries] of retiredCatalogs) {
    const provider = providerForRegion(region)
    for (const entry of entries.values()) {
      const key = routeKey(provider, entry.id)
      retiredByRoute.set(key, modelFromEntry(provider, entry))
      retiredExtras.set(key, extraFromEntry(region, provider, entry))
    }
  }
}
rebuildIndexes()

// Deprecated ids the gateway still accepts (e.g. step-5-preview -> step-5).
const aliases = new Map([
  [routeKey(providerId, 'step-5-preview'), 'step-5'],
  [routeKey(providerId, 'hy4free'), 'hy4std'],
])

function routeOf(provider, id) {
  const ref = resolveModelRef(provider, id)
  return ref ? { provider: ref.provider, id: ref.id } : undefined
}

function lookupModel(provider, id) {
  const route = routeOf(provider, id)
  if (!route) return undefined
  const key = routeKey(route.provider, route.id)
  if (byRoute.has(key)) return byRoute.get(key)
  if (retiredByRoute.has(key)) return retiredByRoute.get(key)
  const target = aliases.get(key)
  if (target === undefined) return undefined
  return byRoute.get(routeKey(route.provider, target))
    || retiredByRoute.get(routeKey(route.provider, target))
}

export function findModel(id, provider) {
  if (provider !== undefined) return lookupModel(provider, id)
  // Single-argument lookup keeps the old behaviour: legacy @intl suffix picks
  // the international catalog; a bare id prefers CN, then falls back to intl.
  const legacy = splitModelId(id)
  if (legacy.region === REGION_INTL) return lookupModel(intlProviderId, legacy.id)
  return lookupModel(providerId, id) || lookupModel(intlProviderId, id)
}

export function modelExtra(id, provider) {
  let ref
  if (provider !== undefined) {
    ref = resolveModelRef(provider, id)
  } else {
    const legacy = splitModelId(id)
    ref = { provider: providerForRegion(legacy.region), id: legacy.id }
  }
  if (!ref) return undefined
  const key = routeKey(ref.provider, ref.id)
  if (extras.has(key)) return extras.get(key)
  if (retiredExtras.has(key)) return retiredExtras.get(key)
  const target = aliases.get(key)
  if (target === undefined) return undefined
  return extras.get(routeKey(ref.provider, target))
    || retiredExtras.get(routeKey(ref.provider, target))
}

/** Whether a model is gated (e.g. Pro Only) for the current account. */
export function isModelGated(id, provider) {
  return Boolean(modelExtra(id, provider)?.gated)
}

// Map model id -> gated metadata from the live catalog's tier definitions.
// A paywall tier (e.g. Pro Only) means the current account cannot use the
// model, but it must still be advertised so users can see and plan upgrades.
function gateMap(carrier) {
  const map = new Map()
  for (const tier of (carrier?.modelTiers || [])) {
    if (!tier || tier.enabled === false) continue
    const gated = tier.accessMode === 'paywall' || /paywall|paid|upgrade/i.test(String(tier.accessMode || ''))
    if (!gated) continue
    const label = tier.badge?.labelEn || tier.badge?.label || '需升级'
    const zh = tier.badge?.label || label
    for (const id of (Array.isArray(tier.modelIds) ? tier.modelIds : [])) {
      if (typeof id === 'string' && id) map.set(id, { gated: true, gateLabel: zh })
    }
  }
  return map
}

function parseDay(value, endOfDay = false) {
  if (!value) return NaN
  const str = String(value)
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return Date.parse(`${str}T${endOfDay ? '23:59:59.999' : '00:00:00'}+08:00`)
  }
  return Date.parse(str)
}

function promoActive(promo, now) {
  if (!promo || promo.enabled === false) return false
  const from = parseDay(promo.schedule?.validFrom)
  const until = parseDay(promo.schedule?.validUntil, true)
  if (Number.isFinite(from) && now < from) return false
  if (Number.isFinite(until) && now > until) return false
  for (const matcher of (Array.isArray(promo.matchers) ? promo.matchers : [])) {
    const range = matcher?.date_range
    if (!range) continue
    const start = parseDay(range.start)
    const end = parseDay(range.end, true)
    if (Number.isFinite(start) && now < start) return false
    if (Number.isFinite(end) && now > end) return false
  }
  return true
}

function rateFromDiscount(discount) {
  const raw = String(discount?.discountedCredits ?? '')
  const match = /(?:x\s*([0-9.]+)|([0-9.]+)\s*x)/i.exec(raw)
  if (match) {
    const value = match[1] ?? match[2]
    return Number(value) === 0 ? 'x0.00' : `x${value}`
  }
  if (Number(discount?.factor) === 0) return 'x0.00'
  return ''
}

// Apply only currently active promotions (limited-time free, discounts) so the
// badge reflects what the account is actually charged right now.
function effectiveCredits(model, carrier, now = Date.now()) {
  let rate = cleanCredits(model.credits)
  for (const promo of (carrier?.modelPromotions || [])) {
    if (!promoActive(promo, now) || !Array.isArray(promo.modelIds)) continue
    if (!promo.modelIds.includes(model.id)) continue
    const discounted = rateFromDiscount(promo.discount)
    if (discounted) rate = discounted
  }
  return rate
}

/**
 * Replace one region's menu with the official `cli` agent whitelist.
 * @param {Array} official - data.models[] carrying non-enumerable cliModels /
 *   modelTiers / modelPromotions from fetchOfficialModels()
 * @param {string} region - 'cn' | 'intl'
 * Returns the net change in menu size. Malformed payloads throw so the caller
 * keeps the previous catalog.
 */
export function applyOfficialModels(official, region = REGION_CN) {
  if (!Array.isArray(official) || !official.length) throw new Error('官方模型清单为空')
  const chat = official.filter(isChatModel)
  if (!chat.length) throw new Error('官方模型清单中没有可用的聊天模型')

  // `agents[name='cli'].models` is the exact picker whitelist in the official
  // client. data.models[] alone includes retired models (e.g. hy4flash) that
  // the gateway still knows but the UI no longer offers. When the whitelist
  // is absent (older payloads / synthetic tests), use the full chat catalog —
  // but never union with the offline snapshot, or retired models resurrect.
  const whitelist = Array.isArray(official.cliModels) ? official.cliModels : null
  const byId = new Map(chat.map(model => [model.id, model]))
  const ordered = whitelist ? whitelist.map(id => byId.get(id)).filter(Boolean) : chat
  if (!ordered.length) throw new Error('官方 cli 白名单中没有可用的聊天模型')

  const provider = providerForRegion(region)
  const gates = gateMap(official)
  const snapshot = new Map((regionCatalogs.get(region) || []).map(entry => [entry.id, entry]))
  const retired = retiredCatalogs.get(region) || new Map()
  const promoted = new Set()
  for (const promo of (official.modelPromotions || [])) {
    if (promoActive(promo)) {
      for (const id of (Array.isArray(promo.modelIds) ? promo.modelIds : [])) promoted.add(id)
    }
  }

  // The official whitelist can contain multiple ids with the same display
  // name for one model (e.g. `hy4.1-flash` x0.00 free-trial route and
  // `hy4.1-flash-paid` x0.03 paid route, or regional `-sg` variants). The
  // official picker shows a single entry per name; prefer the promoted /
  // free route and keep the other ids resolvable in the background.
  const winnerByName = new Map()
  for (const model of ordered) {
    const name = officialName(model.id, model.name)
      || (snapshot.get(model.id) || retired.get(model.id))?.name
      || model.id
    const current = winnerByName.get(name)
    if (!current || (promoted.has(model.id) && !promoted.has(current.id))) {
      winnerByName.set(name, model)
    }
  }

  const merged = []
  const hidden = new Map()
  const seen = new Set()
  const pendingAliases = new Map()

  for (const model of ordered) {
    const id = model.id
    if (seen.has(id)) continue
    seen.add(id)
    const known = snapshot.get(id) || retired.get(id)
    const gate = gates.get(id)
    const entry = {
      id,
      name: officialName(id, model.name) || known?.name || id,
      credits: effectiveCredits(model, official),
      maxOutputTokens: Number(model.maxOutputTokens) > 0
        ? Math.floor(Number(model.maxOutputTokens))
        : (known?.maxOutputTokens || 32768),
      vision: model.supportsImages !== false && model.disabledMultimodal !== true,
      ...(gate ? { gated: gate.gated, gateLabel: gate.gateLabel } : {}),
    }
    if (winnerByName.get(entry.name)?.id === id) merged.push(entry)
    else hidden.set(id, entry)
    for (const alias of (Array.isArray(model.aliases) ? model.aliases : [])) {
      if (typeof alias === 'string' && alias && alias !== id) pendingAliases.set(alias, id)
    }
  }

  // Retire models no longer on the official whitelist: keep them for saved
  // session resolution, remove them from the selector.
  for (const entry of (regionCatalogs.get(region) || [])) {
    if (!seen.has(entry.id)) retired.set(entry.id, entry)
  }
  for (const id of [...retired.keys()]) {
    if (seen.has(id)) retired.delete(id)
  }
  for (const [id, entry] of hidden) retired.set(id, entry)
  retiredCatalogs.set(region, retired)

  for (const [alias, target] of pendingAliases) {
    const key = routeKey(provider, alias)
    if (!seen.has(alias) && !aliases.has(key)) aliases.set(key, target)
  }

  const before = models.filter(model => model.provider === provider).length
  regionCatalogs.set(region, merged)
  models = buildModels()
  rebuildIndexes()
  return merged.length - before
}

export function catalogSize() {
  let total = 0
  for (const entries of regionCatalogs.values()) total += entries.length
  return total
}

export function regionCatalogSize(region) {
  return (regionCatalogs.get(region) || []).length
}
