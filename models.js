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

export const providerId = 'workbuddy-account'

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
  // Keep the catalog's display name verbatim; fall back to the raw id.
  return !raw || raw.toLowerCase() === id.toLowerCase() ? id : raw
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

// Current effective catalog. Replaced by applyOfficialModels() when the live
// gateway catalog is available.
let activeCatalog = catalog

function visionOf(id) {
  const off = envIds('WORKBUDDY_DSH_NO_IMAGE_MODELS')
  if (off && (off.has('*') || off.has(id))) return false
  const on = envIds('WORKBUDDY_DSH_IMAGE_MODELS')
  if (on && (on.has('*') || on.has(id))) return true
  return Boolean(activeCatalog.find(entry => entry.id === id)?.vision)
}

export function modelSupportsImage(id) {
  return visionOf(id)
}

// Context window advertised to DSH (tokens). Override with
// WORKBUDDY_DSH_CONTEXT_WINDOW if the upstream limit changes.
export function contextWindow() {
  const raw = process.env.WORKBUDDY_DSH_CONTEXT_WINDOW
  const value = raw === undefined || raw === '' ? 960 * 1024 : Number(raw)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 960 * 1024
}

function buildModels() {
  return activeCatalog.map(entry => ({
    provider: providerId,
    id: entry.id,
    name: entry.name,
    description: entry.credits
      ? `WorkBuddy 账户积分 · ${entry.credits}`
      : 'WorkBuddy 账户积分',
    inputModalities: visionOf(entry.id) ? ['text', 'image'] : ['text'],
  }))
}

export let models = buildModels()
let byId = new Map(models.map(model => [model.id, model]))
let extras = new Map(activeCatalog.map(entry => [entry.id, {
  credits: entry.credits,
  maxOutputTokens: entry.maxOutputTokens,
}]))
// Deprecated ids the gateway still accepts (e.g. step-5-preview -> step-5).
// Keeps in-flight sessions valid after the catalog is refreshed, without
// cluttering the model menu. Augmented by official `aliases` on sync.
const aliases = new Map([['step-5-preview', 'step-5']])

function canonicalId(id) {
  return byId.has(id) ? id : (aliases.get(id) || id)
}

export function findModel(id) {
  return byId.get(canonicalId(id))
}

export function modelExtra(id) {
  return extras.get(canonicalId(id))
}

/**
 * Merge the live gateway catalog (data.models[]) into the offline snapshot.
 * New official models are appended automatically; known models get their
 * name / credits / vision / maxOutputTokens refreshed. Returns the number of
 * models added. Any malformed payload throws and the caller keeps the
 * previous catalog.
 */
export function applyOfficialModels(official) {
  if (!Array.isArray(official) || !official.length) throw new Error('官方模型清单为空')
  const chat = official.filter(isChatModel)
  if (!chat.length) throw new Error('官方模型清单中没有可用的聊天模型')

  const snapshot = new Map(catalog.map(entry => [entry.id, entry]))
  const merged = []
  const seen = new Set()

  for (const model of chat) {
    const id = model.id
    if (seen.has(id)) continue
    seen.add(id)
    const known = snapshot.get(id)
    merged.push({
      id,
      // Keep curated names for models we already ship; use the official name
      // only for models that are genuinely new to this plugin.
      name: known?.name || officialName(id, model.name),
      credits: cleanCredits(model.credits) || known?.credits || '',
      maxOutputTokens: Number(model.maxOutputTokens) > 0
        ? Math.floor(Number(model.maxOutputTokens))
        : (known?.maxOutputTokens || 32768),
      vision: model.supportsImages !== false && model.disabledMultimodal !== true,
    })
    for (const alias of (Array.isArray(model.aliases) ? model.aliases : [])) {
      if (typeof alias === 'string' && alias && alias !== id && !byId.has(alias)) {
        aliases.set(alias, id)
      }
    }
  }

  // Keep offline-only ids (e.g. a model removed from the API) so an in-flight
  // session never loses its selected model.
  for (const entry of catalog) {
    if (!seen.has(entry.id)) merged.push(entry)
    seen.add(entry.id)
  }

  activeCatalog = merged
  models = buildModels()
  byId = new Map(models.map(model => [model.id, model]))
  extras = new Map(merged.map(entry => [entry.id, {
    credits: entry.credits,
    maxOutputTokens: entry.maxOutputTokens,
  }]))
  return merged.length - catalog.length
}

export function catalogSize() {
  return activeCatalog.length
}
