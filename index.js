import { LlmAdapter, LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import { WorkbuddyClient, WorkbuddyError, loadVaults, REGION_CN, REGION_INTL } from './workbuddy-client.js'
import {
  applyOfficialModels, catalogSize, contextWindow, findModel, isModelGated,
  modelExtra, models, providerId, providerIds, providerName, regionCatalogSize,
  regionForProvider, resolveModelRef,
} from './models.js'

// The gateway publishes new account models without any plugin release. Pull
// its catalog once per process (30 min TTL) and merge it into the built-in
// snapshot. Any failure is silent: the offline snapshot always works.
// Set WORKBUDDY_DSH_STATIC_MODELS=1 to disable network sync entirely.
const MODEL_SYNC_TTL_MS = 30 * 60 * 1000
let modelSync = null // { promise, at }

function syncOfficialModels(clients) {
  if (process.env.WORKBUDDY_DSH_STATIC_MODELS === '1') return Promise.resolve()
  const now = Date.now()
  // Reuse an in-flight or recent successful sync. A failed sync clears the
  // entry so the next call retries immediately.
  if (modelSync && now - modelSync.at < MODEL_SYNC_TTL_MS) return modelSync.promise

  const entry = { at: now, promise: null }
  entry.promise = Promise.all(
    [...clients.entries()].map(async ([region, client]) => {
      try {
        const list = await client.fetchOfficialModels()
        const delta = applyOfficialModels(list, region)
        console.warn(
          `[workbuddy] ${region === REGION_INTL ? '国际版' : 'CN'} 模型清单已按官方菜单同步：`
          + `${delta > 0 ? `增加 ${delta} 个，` : delta < 0 ? `移除 ${-delta} 个，` : ''}`
          + `当前 ${regionCatalogSize(region)} 个，合计 ${catalogSize()} 个。`,
        )
      } catch (error) {
        console.warn(`[workbuddy] ${region} 模型清单同步失败，使用内置清单：${error?.message || error}`)
      }
    }),
  )
  modelSync = entry
  return entry.promise
}
import {
  fitPrompt, lastUserText, promptBudget, promptBytes, resolveImages,
  ruleSummary, summarySource, toChatMessages, toChatTools,
} from './messages.js'

function toLlmError(error) {
  if (error instanceof WorkbuddyError) {
    const code = ['AUTH', 'QUOTA', 'RATE_LIMIT', 'SERVER', 'ABORTED', 'INVALID_REQUEST', 'INVALID_RESPONSE']
      .includes(error.code) ? error.code : 'INVALID_RESPONSE'
    return new LlmError(error.message, code, { cause: error })
  }
  return new LlmError('调用 WorkBuddy 模型时发生未知错误。', 'INVALID_RESPONSE', { cause: error })
}

async function* singleText(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

const SUMMARY_PROMPT = [
  '请把下面这段较早的对话压缩成一份简短的交接笔记，用中文写，控制在 400 字以内。',
  '保留：读取或修改过的文件路径、执行过的命令／工具、关键结论、已做的决定，以及尚未完成的事项。',
  '不要粘贴原始工具输出，只输出笔记正文，不要加任何开场白。',
  '',
  '--- 较早的对话（已截断） ---',
].join('\n')

/**
 * Semantic compaction of dropped history. Uses the free model so it costs no
 * credits. Any failure falls back to the rule-based summary in the caller.
 */
async function summarizeDropped(client, dropped, signal) {
  const model = process.env.WORKBUDDY_DSH_SUMMARY_MODEL || 'hy4.1-flash'
  const prompt = `${SUMMARY_PROMPT}\n${summarySource(dropped)}`
  let text = ''
  for await (const event of client.chat({
    model,
    messages: [{ role: 'user', content: prompt }],
    tools: [],
    maxTokens: 512,
    signal,
  })) {
    if (event.type === 'text') text += event.text
  }
  return text.trim().slice(0, 2000)
}

class WorkbuddyAdapter extends LlmAdapter {
  // clients: Map<region, WorkbuddyClient>. The default CN client is also kept
  // as `client` for backwards-compatible helpers (summaries, self-check).
  constructor(clients, lifetime, readImage) {
    super()
    this.clients = clients instanceof Map ? clients : new Map([[REGION_CN, clients]])
    this.client = this.clients.get(REGION_CN) || [...this.clients.values()][0]
    this.lifetime = lifetime
    this.readImage = readImage
  }

  // Pick the account client for a (provider, possibly legacy @intl) model.
  clientFor(provider, id) {
    const ref = resolveModelRef(provider, id)
    const region = ref?.region || REGION_CN
    return this.clients.get(region) || this.client
  }

  providerInfo(provider) {
    return { id: provider, name: providerName(provider) }
  }

  // Never retry automatically: each retry would bill the WorkBuddy account again.
  providerRetryPolicy() {
    return resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, providerId)
  }

  async listModels(provider) {
    if (!regionForProvider(provider)) return []
    await syncOfficialModels(this.clients)
    return models.filter(model => model.provider === provider)
  }

  async resolveModel(provider, id) {
    // A restored session may point at an intl model (whose catalog only
    // exists after the live sync) right at boot, before listModels ran.
    await syncOfficialModels(this.clients)
    const ref = resolveModelRef(provider, id)
    const model = ref ? findModel(ref.id, ref.provider) : undefined
    if (!ref || !model) {
      throw new LlmError('请在模型菜单中选择 WorkBuddy 模型。', 'UNKNOWN_MODEL')
    }
    // Gated models (e.g. Pro Only) must still resolve here: DSH builds the
    // model catalog by resolving every advertised model, and a throw would
    // drop the whole provider group from the menu. They stay greyed-out via
    // their quiet badge and `stream()` rejects them before any request.
    // LlmResolvedModelInfo.context drives DSH's token meter and context
    // occupancy. Advertise the 960K window so long sessions are not treated
    // as overflowing by the host. The exact request identity must be echoed
    // back (legacy @intl selections included).
    return { ...model, provider, id, context: { contextWindow: contextWindow() } }
  }

  async *stream(options) {
    await syncOfficialModels(this.clients)
    const ref = resolveModelRef(options.provider, options.model)
    const model = ref ? findModel(ref.id, ref.provider) : undefined
    if (!ref || !model) throw new LlmError('未找到所选的 WorkBuddy 模型。', 'UNKNOWN_MODEL')
    if (isModelGated(ref.id, ref.provider)) {
      throw new LlmError(`${model.name} 当前账号不可用（需升级），请更换模型。`, 'UNKNOWN_MODEL')
    }
    // Route to the owning account. The gateway expects the bare model id;
    // legacy @intl ids are normalized by resolveModelRef.
    const wireModelId = ref.id
    const client = this.clientFor(options.provider, options.model)

    // Session titles are generated locally so they do not consume credits.
    if (options.purpose === 'session-title') {
      const line = lastUserText(options).split(/\r?\n/, 1)[0] || 'WorkBuddy 对话'
      yield* singleText(Array.from(line).slice(0, 20).join(''))
      return
    }

    // Resolve DSH attachment refs into inline data URLs before conversion.
    // A text-only model never gets here with images: DSH blocks the paste.
    const resolvedOptions = this.readImage
      ? await resolveImages(options, this.readImage)
      : options
    const messages = toChatMessages(resolvedOptions)
    const tools = toChatTools(resolvedOptions)
    if (!messages.some(message => message.role === 'user')) {
      throw new LlmError('请在 DSH 会话中输入要发送给 WorkBuddy 的文本。', 'UNSUPPORTED_CONTENT')
    }

    const signal = AbortSignal.any([
      this.lifetime,
      ...(options.signal ? [options.signal] : []),
    ])

    // The old 512 KiB hard cap was an arbitrary local guard: the gateway
    // accepts bodies up to at least 2 MiB and its real ceiling is the model's
    // ~100000-token context (code 11115). Long agent sessions are normal, so
    // compact automatically instead of rejecting the turn.
    const budget = promptBudget()
    const fitted = fitPrompt(messages, tools, budget)
    let chatMessages = fitted.messages
    const chatTools = fitted.tools

    if (fitted.folded || fitted.trimmed) {
      console.warn(
        `[workbuddy] 上下文自动压缩：折叠 ${fitted.folded} 条工具输出，`
        + `省略 ${fitted.trimmed} 条较早消息；${(promptBytes(messages, tools) / 1024).toFixed(0)} KiB -> `
        + `${(fitted.bytes / 1024).toFixed(0)} KiB（预算 ${(budget / 1024).toFixed(0)} KiB）。`,
      )
    }

    if (fitted.dropped.length) {
      let note = ''
      if (process.env.WORKBUDDY_DSH_NO_SUMMARY !== '1') {
        try {
          note = await summarizeDropped(client, fitted.dropped, signal)
        } catch (error) {
          console.warn(`[workbuddy] 语义压缩失败，改用规则摘要：${error?.message || error}`)
        }
      }
      if (!note) note = ruleSummary(fitted.dropped)
      chatMessages = [
        { role: 'user', content: note },
        ...chatMessages,
      ]
    }

    const configuredMax = options.maxTokens ?? 8192
    const ceiling = Math.min(modelExtra(ref.id, ref.provider)?.maxOutputTokens ?? 32768, 32768)
    const maxTokens = Math.max(1024, Math.min(configuredMax, ceiling))

    // DSH assigns one index per content block. Text stays streaming; tool-call
    // blocks are opened after the text block closes so indexes stay ordered.
    let nextIndex = 0
    let textIndex = null
    let currentText = ''
    let totalText = ''
    let toolCallCount = 0
    let usage
    let finishReason
    const openTools = new Map()

    try {
      for await (const event of client.chat({
        model: wireModelId,
        messages: chatMessages,
        tools: chatTools,
        maxTokens,
        signal,
        onPromptTooLong: () => {
          // 11115 is rejected before prefill and is not billed, so one retry
          // with a tighter budget is safe (no duplicate credit charge).
          const half = Math.max(32 * 1024, Math.floor(fitted.bytes / 2))
          const shrunk = fitPrompt(chatMessages, chatTools, half)
          const retryMessages = shrunk.dropped.length
            ? [
                { role: 'user', content: ruleSummary(shrunk.dropped) },
                ...shrunk.messages,
              ]
            : shrunk.messages
          console.warn(
            `[workbuddy] 网关返回 11115（上下文超过 10 万 token），自动压缩到 `
            + `${(shrunk.bytes / 1024).toFixed(0)} KiB 后重试一次。`,
          )
          return { ...shrunk, messages: retryMessages }
        },
      })) {
        if (event.type === 'text') {
          if (textIndex === null) {
            textIndex = nextIndex++
            currentText = ''
            yield { type: 'block-start', index: textIndex, blockType: 'text' }
          }
          currentText += event.text
          totalText += event.text
          yield { type: 'text-delta', index: textIndex, text: event.text }
        } else if (event.type === 'tool-begin') {
          if (textIndex !== null) {
            yield { type: 'block-end', index: textIndex, block: { type: 'text', text: currentText } }
            textIndex = null
            currentText = ''
          }
          const outIndex = nextIndex++
          openTools.set(event.index, { outIndex, id: event.id, name: event.name, arguments: '' })
          yield { type: 'block-start', index: outIndex, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index: outIndex, id: event.id, name: event.name, argumentsDelta: '' }
        } else if (event.type === 'tool-arg') {
          const block = openTools.get(event.index)
          if (!block) continue
          block.arguments += event.delta
          yield { type: 'tool-call-delta', index: block.outIndex, id: block.id, argumentsDelta: event.delta }
        } else if (event.type === 'tool-end') {
          const block = openTools.get(event.index)
          if (!block) continue
          toolCallCount += 1
          yield {
            type: 'block-end',
            index: block.outIndex,
            block: {
              type: 'tool-call',
              id: block.id,
              name: block.name,
              arguments: block.arguments || '{}',
            },
          }
          openTools.delete(event.index)
        } else if (event.type === 'usage') {
          usage = event.usage
        } else if (event.type === 'done') {
          finishReason = event.finishReason
        }
        // `reasoning` deltas are dropped: long thinking traces would flood the transcript.
      }
    } catch (error) {
      throw toLlmError(error)
    }

    if (textIndex !== null) {
      yield { type: 'block-end', index: textIndex, block: { type: 'text', text: currentText } }
    }
    for (const block of openTools.values()) {
      toolCallCount += 1
      yield {
        type: 'block-end',
        index: block.outIndex,
        block: { type: 'tool-call', id: block.id, name: block.name, arguments: block.arguments || '{}' },
      }
    }

    if (!totalText.trim() && toolCallCount === 0) {
      const hint = '（本轮 WorkBuddy 模型只返回了思考内容，没有生成正文。请重试，或换用非思考模型。）'
      const index = nextIndex++
      yield { type: 'block-start', index, blockType: 'text' }
      yield { type: 'text-delta', index, text: hint }
      yield { type: 'block-end', index, block: { type: 'text', text: hint } }
    }

    if (usage && (usage.prompt_tokens || usage.completion_tokens)) {
      const reported = {
        inputTokens: Number(usage.prompt_tokens) || 0,
        outputTokens: Number(usage.completion_tokens) || 0,
      }
      if (Number(usage.total_tokens)) reported.totalTokens = Number(usage.total_tokens)
      const reasoningTokens = Number(usage.completion_tokens_details?.reasoning_tokens)
      if (reasoningTokens) reported.reasoningTokens = reasoningTokens
      yield { type: 'usage', usage: reported }
    }
    const kind = toolCallCount ? 'tool-calls' : (finishReason === 'length' ? 'max-tokens' : 'stop')
    yield { type: 'finish', reason: { kind } }
  }
}

export const name = 'llm-workbuddy-model'
export const inject = ['llm']

export async function apply(ctx) {
  const lifetime = new AbortController()
  ctx.on('dispose', () => lifetime.abort())

  // Image bytes live in DSH's durable attachment store, keyed by the ref
  // carried in each image block. Resolve lazily at request time: the service
  // may mount after this bundle is applied.
  const readImage = async ref => {
    const attachments = ctx.get('attachments')
    if (!attachments?.readImage) return null
    const stored = await attachments.readImage(ref)
    return { ref: stored?.ref || ref, data: stored?.data }
  }

  // Build one client per available account (CN + international). If a vault
  // cannot be read, fall back to the default client so the plugin still loads.
  const clients = new Map()
  try {
    for (const vault of await loadVaults()) {
      clients.set(vault.region, new WorkbuddyClient({ vaultFile: vault.file, region: vault.region }))
    }
  } catch (error) {
    console.warn(`[workbuddy] 读取账号失败，使用默认凭证：${error?.message || error}`)
  }
  if (!clients.size) clients.set(REGION_CN, new WorkbuddyClient())

  // Both accounts are separate providers so the selector can render them as
  // side-by-side columns: CN = "WorkBuddy", intl = "WorkBuddy AI".
  ctx.llm.registerAdapter([...providerIds], new WorkbuddyAdapter(
    clients, lifetime.signal, readImage,
  ))
  // Warm the catalog in the background. Never blocks startup; listModels()
  // also awaits it, so the model menu is live on first open.
  void syncOfficialModels(clients)
}
