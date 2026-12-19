// WorkBuddy account models exposed to the DeepSeek Harness model menu.
// `id` is the model id accepted by WorkBuddy's /v2/chat/completions gateway.
// `credits` is the billing multiplier from the official model catalog.
//
// The authoritative source is the gateway's
//   GET /v2/enterprises/personal/models  ->  data.models[]
// which carries id/name/credits/supportsImages/maxOutputTokens/contextWindow.
// `catalog` below is an offline snapshot (as of 2026-12-05) used as a
// fallback. At runtime `applyOfficialModels()` merges the live catalog so
// newly released models show up in DSH without a plugin update.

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
  const match = /x\s*[0-9.]+/i.exec(String(value ?? ''))
  return match ? match[0].replace(/\s+/g, '') : ''
}

function officialName(id, name) {
  const raw = String(name || '').trim()
  if (!raw || raw === id) return id
  // Official names like "Hy4 flash" / "MiniMax-M4" are nicer than raw ids.
  // Capitalize the first letter for ids such as "minimax-m4" -> not needed:
  // keep the official string verbatim.
  return raw
}

// Offline snapshot. Order follows the official `cli` agent whitelist first,
// then the remaining chat models. `vision` reflects supportsImages.
const catalog = [
  // --- official `cli` agent whitelist (what the WorkBuddy chat box offers) ---
  { id: 'auto',                  name: 'Auto · 自动选择',        credits: '',      maxOutputTokens: 32000,  vision: true },
  { id: 'hy4std',                name: 'Hy4',                    credits: 'x0.29', maxOutputTokens: 64000,  vision: true },
  { id: 'hy4flash-free',         name: 'Hy4 Flash · 免费',       credits: 'x0.00', maxOutputTokens: 64000,  vision: true },
  { id: 'hy4flash',              name: 'Hy4 Flash',              credits: 'x0.03', maxOutputTokens: 64000,  vision: true },
  { id: 'minimax-m4',            name: 'MiniMax-M4',             credits: 'x0.35', maxOutputTokens: 128000, vision: true },
  { id: 'deepseek-v4.1-flash',   name: 'DeepSeek-V4.1-Flash',    credits: 'x0.11', maxOutputTokens: 128000, vision: true },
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
  // --- other chat-capable account models ---
  { id: 'fast-model',            name: 'WorkBuddy · 快速',       credits: 'x0.15', maxOutputTokens: 48000,  vision: true },
  { id: 'balanced-model',        name: 'WorkBuddy · 均衡',       credits: 'x0.50', maxOutputTokens: 48000,  vision: true },
  { id: 'deep-model',            name: 'WorkBuddy · 极致',       credits: 'x1.00', maxOutputTokens: 48000,  vision: true },
  { id: 'hy4-preview-x',         name: 'Hy4 Preview',            credits: 'x0.29', maxOutputTokens: 64000,  vision: true },
  { id: 'glm-5.0',               name: 'GLM-5.0',                credits: 'x0.80', maxOutputTokens: 48000,  vision: false },
  { id: 'glm-4.7',               name: 'GLM-4.7',                credits: 'x0.23', maxOutputTokens: 48000,  vision: false },
  { id: 'glm-4.6',               name: 'GLM-4.6',                credits: 'x0.23', maxOutputTokens: 32000,  vision: false },
  { id: 'glm-4.6v',              name: 'GLM-4.6V',               credits: 'x0.11', maxOutputTokens: 32000,  vision: true },
  { id: 'minimax-m2.5',          name: 'MiniMax-M2.5',           credits: 'x0.18', maxOutputTokens: 48000,  vision: false },
  { id: 'kimi-k2.5',             name: 'Kimi-K2.5',              credits: 'x0.45', maxOutputTokens: 32000,  vision: true },
  { id: 'kimi-k2-thinking',      name: 'Kimi-K2-Thinking',       credits: 'x0.54', maxOutputTokens: 32000,  vision: false },
  { id: 'deepseek-v4-flash',     name: 'DeepSeek-V4-Flash',      credits: 'x0.17', maxOutputTokens: 50000,  vision: true },
  { id: 'deepseek-v3-2-volc',    name: 'DeepSeek-V3.2',          credits: 'x0.29', maxOutputTokens: 32000,  vision: false },
  { id: 'hunyuan-2.0-thinking',  name: 'Hunyuan-2.0-Thinking',   credits: 'x0.04', maxOutputTokens: 24000,  vision: false },
  { id: 'hunyuan-chat',          name: 'Hunyuan-Turbos',         credits: '',      maxOutputTokens: 8192,   vision: false },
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

function entryOf(provider, id) {
  const region = regionForProvider(provider)
  if (!region) return undefined
  return (regionCatalogs.get(region) || []).find(entry => entry.id === id)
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

function buildModels() {
  const out = []
  for (const [region, entries] of regionCatalogs) {
    const provider = providerForRegion(region)
    const account = providerName(provider)
    for (const entry of entries) {
      const badge = badgeFor(entry)
      const gateNote = entry.gated ? ` · ${entry.gateLabel || '需升级'} · 当前账号不可用` : ''
      out.push({
        provider,
        id: entry.id,
        name: entry.name,
        description: entry.credits
          ? `${account} · ${entry.credits}${gateNote}`
          : `${account}${gateNote}`,
        inputModalities: visionOf(entry.id, provider) ? ['text', 'image'] : ['text'],
        ...(badge ? { badge } : {}),
      })
    }
  }
  return out
}

export let models = buildModels()
let byRoute = new Map()
let extras = new Map()

function rebuildIndexes() {
  byRoute = new Map(models.map(model => [routeKey(model.provider, model.id), model]))
  extras = new Map()
  for (const [region, entries] of regionCatalogs) {
    const provider = providerForRegion(region)
    for (const entry of entries) {
      extras.set(routeKey(provider, entry.id), {
        credits: entry.credits,
        maxOutputTokens: entry.maxOutputTokens,
        region,
        provider,
        gated: Boolean(entry.gated),
        gateLabel: entry.gateLabel,
      })
    }
  }
}
rebuildIndexes()

// Deprecated ids the gateway still accepts (e.g. step-5-preview -> step-5).
const aliases = new Map([[routeKey(providerId, 'step-5-preview'), 'step-5']])

function routeOf(provider, id) {
  const ref = resolveModelRef(provider, id)
  return ref ? { provider: ref.provider, id: ref.id } : undefined
}

function lookupModel(provider, id) {
  const route = routeOf(provider, id)
  if (!route) return undefined
  const key = routeKey(route.provider, route.id)
  if (byRoute.has(key)) return byRoute.get(key)
  const target = aliases.get(key)
  return target === undefined ? undefined : byRoute.get(routeKey(route.provider, target))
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
  const target = aliases.get(key)
  return target === undefined ? undefined : extras.get(routeKey(ref.provider, target))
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

// Apply live promotions (limited-time free, discounts) to the credit rate so
// the badge reflects what the account is actually charged right now.
function effectiveCredits(model, carrier) {
  let rate = cleanCredits(model.credits)
  for (const promo of (carrier?.modelPromotions || [])) {
    if (!promo || promo.enabled === false || !Array.isArray(promo.modelIds)) continue
    if (!promo.modelIds.includes(model.id)) continue
    const discounted = promo.discount?.discountedCredits
    if (typeof discounted === 'string' && /x\s*[0-9.]+/i.test(discounted)) {
      rate = cleanCredits(discounted)
    } else if (Number(promo.discount?.factor) === 0) {
      rate = 'x0.00'
    }
  }
  return rate
}

/**
 * Merge a live gateway catalog (data.models[]) into one region's snapshot.
 * @param {Array} official - data.models[] (may carry modelTiers/modelPromotions)
 * @param {string} region - 'cn' | 'intl'
 * Returns the number of models added. Malformed payloads throw so the caller
 * keeps the previous catalog.
 */
export function applyOfficialModels(official, region = REGION_CN) {
  if (!Array.isArray(official) || !official.length) throw new Error('官方模型清单为空')
  const chat = official.filter(isChatModel)
  if (!chat.length) throw new Error('官方模型清单中没有可用的聊天模型')

  const provider = providerForRegion(region)
  const gates = gateMap(official)
  const snapshot = new Map((regionCatalogs.get(region) || []).map(entry => [entry.id, entry]))
  const merged = []
  const seen = new Set()
  const pendingAliases = new Map()

  for (const model of chat) {
    const id = model.id
    if (seen.has(id)) continue
    seen.add(id)
    const known = snapshot.get(id)
    const gate = gates.get(id)
    merged.push({
      id,
      name: known?.name || officialName(id, model.name),
      credits: effectiveCredits(model, official) || known?.credits || '',
      maxOutputTokens: Number(model.maxOutputTokens) > 0
        ? Math.floor(Number(model.maxOutputTokens))
        : (known?.maxOutputTokens || 32768),
      vision: model.supportsImages !== false && model.disabledMultimodal !== true,
      ...(gate ? { gated: gate.gated, gateLabel: gate.gateLabel } : {}),
    })
    for (const alias of (Array.isArray(model.aliases) ? model.aliases : [])) {
      if (typeof alias === 'string' && alias && alias !== id) pendingAliases.set(alias, id)
    }
  }

  // Keep offline-only ids from this region so in-flight sessions stay valid.
  for (const entry of (regionCatalogs.get(region) || [])) {
    if (!seen.has(entry.id)) merged.push(entry)
    seen.add(entry.id)
  }

  for (const [alias, target] of pendingAliases) {
    const key = routeKey(provider, alias)
    if (!seen.has(alias) && !aliases.has(key)) aliases.set(key, target)
  }

  const before = (regionCatalogs.get(region) || []).length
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
