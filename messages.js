// Message conversion shared by the LlmAdapter and the self-check script.
//
// Gateway compatibility notes:
//
// 1. `system` role: some agent-style system prompts are rejected by the
//    gateway (HTTP 400, code 11128), while the same text inside a `user`
//    message is accepted. toChatMessages() therefore never emits a `system`
//    role.
//
// 2. No injected preamble: by default the user's own words are forwarded
//    verbatim. Keeping the wire format minimal avoids surprising the model
//    and matches the native client. Soft hints are opt-in via
//    WORKBUDDY_DSH_CHAT_CONTEXT / WORKBUDDY_DSH_KEEP_SYSTEM.
//
// 3. Tool-call history: an assistant message carrying `tool_calls` must use
//    content: '' (empty string), NOT null. With null the model tends to issue
//    another tool call instead of answering after the tool result.
//
// 4. Images: DSH carries images as `{type:'image', attachment: ref}` blocks;
//    the bytes live in the attachment store, not in the block. resolveImages()
//    reads them and normalizes to OpenAI `{type:'image_url', image_url:{url}}`,
//    which is the form the gateway accepts.

// Kept for backwards compatibility with external importers. Empty by
// default; see the injection block in toChatMessages().
export const CHAT_CONTEXT = ''

function blocksOf(message) {
  const content = message?.content
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return Array.isArray(content) ? content : []
}

function textOfBlocks(blocks) {
  return blocks
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

export function textOf(message) {
  return textOfBlocks(blocksOf(message))
}

export function imageBlocksOf(message) {
  return blocksOf(message).filter(block => block && block.type === 'image')
}

/** Whether the request carries any DSH image block that needs resolving. */
export function hasImages(options) {
  return (options.messages || []).some(message => imageBlocksOf(message).length > 0)
}

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
export const DEFAULT_MAX_IMAGE_BYTES = 4 * 1024 * 1024 // raw bytes, pre-base64

function maxImageBytes() {
  const raw = process.env.WORKBUDDY_DSH_MAX_IMAGE_BYTES
  const value = raw === undefined || raw === '' ? DEFAULT_MAX_IMAGE_BYTES : Number(raw)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_MAX_IMAGE_BYTES
}

function bytesOf(data) {
  if (!data) return null
  if (Buffer.isBuffer(data)) return data
  if (data instanceof Uint8Array) return Buffer.from(data)
  if (typeof data === 'string') {
    const match = /^data:[^;,]+(?:;[^,]*)?;base64,([\s\S]*)$/i.exec(data)
    return Buffer.from(match ? match[1] : data, 'base64')
  }
  if (Array.isArray(data)) return Buffer.from(data)
  return null
}

/**
 * Resolve image blocks into inline data URLs before toChatMessages().
 * `readImage(ref)` is DSH's `attachments.readImage`, returning `{ ref, data }`.
 * Unreadable or oversized images are replaced with a short text note instead
 * of failing the whole turn. Requires an image-capable model upstream.
 */
export async function resolveImages(options, readImage) {
  if (!hasImages(options)) return options
  const limit = maxImageBytes()
  let resolved = 0
  let dropped = 0
  const messages = []
  for (const message of options.messages || []) {
    const blocks = blocksOf(message)
    if (!blocks.some(block => block?.type === 'image')) {
      messages.push(message)
      continue
    }
    const content = []
    for (const block of blocks) {
      if (block.type !== 'image') {
        content.push(block)
        continue
      }
      let bytes = null
      let mediaType = IMAGE_MEDIA_TYPES.has(block.mediaType) ? block.mediaType : null
      if (block.data !== undefined) {
        bytes = bytesOf(block.data)
        mediaType ||= (typeof block.mediaType === 'string' ? block.mediaType : 'image/png')
      } else if (block.attachment) {
        const ref = block.attachment
        mediaType = IMAGE_MEDIA_TYPES.has(ref?.mediaType) ? ref.mediaType : 'image/png'
        try {
          const stored = await readImage(ref)
          bytes = bytesOf(stored?.data)
        } catch (error) {
          console.warn(`[workbuddy] 读取图片附件失败：${error?.message || error}`)
        }
      }
      if (bytes && bytes.length > limit) {
        console.warn(`[workbuddy] 图片 ${(bytes.length / 1024).toFixed(0)} KiB 超过 ${(limit / 1024).toFixed(0)} KiB 上限，已跳过。`)
        bytes = null
      }
      if (bytes && bytes.length) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:${mediaType};base64,${bytes.toString('base64')}` },
        })
        resolved += 1
      } else {
        dropped += 1
        content.push({ type: 'text', text: '[图片附件读取失败或过大，未随本轮发送。]' })
      }
    }
    messages.push({ ...message, content })
  }
  if (resolved || dropped) {
    console.warn(`[workbuddy] 图片附件：已附加 ${resolved} 张，跳过 ${dropped} 张。`)
  }
  return { ...options, messages }
}

export function lastUserText(options) {
  const messages = options.messages || []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message?.role === 'user') return textOf(message)
  }
  return ''
}

/** DSH ToolSchema[] (+ dynamic tool history) -> OpenAI tools[]. */
export function toChatTools(options) {
  const sources = [
    ...(options.toolHistory?.tools || []),
    ...(options.toolHistory?.updates || []).flatMap(update => update.additions || []),
    ...(options.tools || []),
  ]
  const seen = new Set()
  const tools = []
  for (const tool of sources) {
    if (!tool?.name || seen.has(tool.name)) continue
    seen.add(tool.name)
    tools.push({
      type: 'function',
      function: {
        name: tool.name,
        description: typeof tool.description === 'string' ? tool.description : '',
        parameters: tool.parameters && typeof tool.parameters === 'object'
          ? tool.parameters
          : { type: 'object', properties: {} },
      },
    })
  }
  return tools
}

/** Convert DSH request messages to OpenAI-compatible chat messages. */
export function toChatMessages(options) {
  const systemParts = []
  if (options.system?.trim()) systemParts.push(options.system.trim())

  const out = []
  for (const message of options.messages || []) {
    const blocks = blocksOf(message)
    const role = message.role

    if (role === 'system' || role === 'developer') {
      const text = textOfBlocks(blocks)
      if (text) systemParts.push(text)
      continue
    }

    if (role === 'tool') {
      const id = message.toolCallId || message.source?.callId
      if (!id) continue
      out.push({ role: 'tool', tool_call_id: String(id), content: textOfBlocks(blocks) || '' })
      continue
    }

    if (role === 'user') {
      const text = textOfBlocks(blocks)
      const images = blocks.filter(block => block?.type === 'image_url' && block.image_url?.url)
      if (images.length) {
        const content = []
        if (text) content.push({ type: 'text', text })
        content.push(...images.map(image => ({
          type: 'image_url',
          image_url: { url: String(image.image_url.url) },
        })))
        out.push({ role: 'user', content })
      } else if (text) {
        out.push({ role: 'user', content: text })
      }
      continue
    }

    if (role === 'assistant') {
      const text = textOfBlocks(blocks)
      const calls = blocks
        .filter(block => block?.type === 'tool-call')
        .map(block => ({
          id: String(block.id || ''),
          type: 'function',
          function: {
            name: String(block.name || ''),
            arguments: typeof block.arguments === 'string'
              ? block.arguments
              : JSON.stringify(block.arguments ?? {}),
          },
        }))
        .filter(call => call.id && call.function.name)
      if (calls.length) {
        // content: '' is required here, see the header comment.
        out.push({ role: 'assistant', content: text || '', tool_calls: calls })
      } else if (text) {
        out.push({ role: 'assistant', content: text })
      }
      continue
    }

    // image / file / reasoning / tool-addition / tool-removal blocks are
    // intentionally omitted: this bridge is text + tools only.
  }

  // No preamble by default: the user's own words are sent verbatim, keeping
  // the wire format minimal and consistent with the native client.
  // Opt-ins, both default-off:
  //   WORKBUDDY_DSH_KEEP_SYSTEM=1   -> merge the full DSH system prompt
  //   WORKBUDDY_DSH_CHAT_CONTEXT=t  -> use `t` as a custom soft hint
  const keepFull = process.env.WORKBUDDY_DSH_KEEP_SYSTEM === '1'
  const custom = process.env.WORKBUDDY_DSH_CHAT_CONTEXT
  const context = keepFull && systemParts.length
    ? systemParts.join('\n\n')
    : (typeof custom === 'string' && custom.trim() ? custom.trim() : '')

  if (context) {
    // Attach the instruction to the last user message (the current turn) so it
    // sits closest to generation, while leaving the history untouched.
    let lastUser = -1
    for (let i = out.length - 1; i >= 0; i -= 1) {
      if (out[i].role === 'user') { lastUser = i; break }
    }
    if (lastUser >= 0) {
      const target = out[lastUser]
      if (!Array.isArray(target.content)) {
        // Image turn: some models return an empty body when a text preamble
        // precedes an image. The instruction is only a soft hint — keep the
        // structured parts untouched.
        target.content = `${context}\n\n${target.content}`
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Client-side context compaction
// ---------------------------------------------------------------------------
// /v2/chat/completions is stateless: every request must carry the full message
// list, and the gateway neither remembers nor compacts history. The WorkBuddy
// desktop app does compaction before sending; DSH compacts its own projection
// but still hands this adapter the expanded messages. So compaction belongs
// here, in the bridge.
//
// The gateway accepts HTTP bodies up to at least 2 MiB; the effective
// ceiling is the model's ~100000-token context (code 11115).
//
// Three layers, cheapest first:
//   A. fold older/duplicate tool results (lossy but keeps every message and
//      every tool_call_id, so OpenAI tool pairing stays valid);
//   B. if still over budget, drop the oldest complete groups and replace them
//      with a short summary (semantic, via the free model; rule-based on
//      failure or when disabled);
//   C. if the gateway still returns 11115, compact harder and retry once.

export const DEFAULT_PROMPT_BUDGET = 2 * 1024 * 1024
const MAX_SINGLE_TOOL_BYTES = 256 * 1024
const RECENT_FULL_TOOLS = 8
const FOLDED_TOOL_BYTES = 2048

export function promptBudget() {
  const raw = process.env.WORKBUDDY_DSH_MAX_PROMPT_BYTES
  if (raw === undefined || raw === '') return DEFAULT_PROMPT_BUDGET
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_PROMPT_BUDGET
}

export function promptBytes(messages, tools) {
  return Buffer.byteLength(JSON.stringify({ messages, tools }))
}

function contentKey(text) {
  // Cheap near-unique fingerprint; a false positive only shortens one tool
  // result, it never breaks tool-call pairing.
  return `${text.length}:${text.slice(0, 240)}:${text.slice(-240)}`
}

function foldText(text, limit, label) {
  const buf = Buffer.from(text)
  if (buf.length <= limit) return text
  const marker = Buffer.from(`\n\n[... ${label}已折叠，省略约 ${Math.round((buf.length - limit) / 1024)} KiB ...]\n\n`)
  const room = Math.max(0, limit - marker.length)
  const headLen = Math.floor(room * 0.65)
  const tailLen = room - headLen
  return buf.subarray(0, headLen).toString('utf8')
    + marker.toString('utf8')
    + (tailLen > 0 ? buf.subarray(buf.length - tailLen).toString('utf8') : '')
}

/**
 * An assistant message with tool_calls and the tool results that follow it
 * must either both survive or both be dropped: OpenAI-compatible gateways
 * reject an orphaned role:'tool' message.
 */
function groupsOf(messages) {
  const groups = []
  let i = 0
  while (i < messages.length) {
    const message = messages[i]
    if (message.role === 'assistant' && message.tool_calls?.length) {
      const group = [message]
      i += 1
      while (i < messages.length && messages[i].role === 'tool') {
        group.push(messages[i])
        i += 1
      }
      groups.push(group)
    } else {
      groups.push([message])
      i += 1
    }
  }
  return groups
}

/** Rule-based fallback summary when semantic compaction is unavailable. */
export function ruleSummary(dropped) {
  const names = new Map()
  let userTurns = 0
  let toolResults = 0
  let bytes = 0
  for (const message of dropped) {
    bytes += Buffer.byteLength(String(message.content ?? ''))
    if (message.role === 'user') userTurns += 1
    if (message.role === 'tool') toolResults += 1
    for (const call of message.tool_calls || []) {
      const name = call.function?.name || 'unknown'
      names.set(name, (names.get(name) || 0) + 1)
    }
  }
  const tools = [...names.entries()].sort((a, b) => b[1] - a[1])
    .slice(0, 12).map(([name, count]) => `${name}(${count})`).join(', ')
  return [
    `已自动压缩 ${dropped.length} 条较早消息（约 ${Math.round(bytes / 1024)} KiB），其中 ${userTurns} 轮用户输入、${toolResults} 条工具结果。`,
    tools ? `此前调用过的工具：${tools}。` : '',
    '原始内容不再随本请求发送；如需历史细节，请重新调用相应工具获取。',
  ].filter(Boolean).join('\n')
}

/** Compact source text handed to the (free) summary model. */
export function summarySource(dropped, limitBytes = 60 * 1024) {
  const ROLE_LABELS = { user: '用户', assistant: '模型', tool: '工具', system: '系统', developer: '系统' }
  const label = role => ROLE_LABELS[role] || role
  const lines = dropped.map(message => {
    if (message.role === 'tool') {
      return `工具结果（${message.tool_call_id}）：${String(message.content ?? '').slice(0, 700)}`
    }
    if (message.role === 'assistant' && message.tool_calls?.length) {
      const calls = message.tool_calls
        .map(call => `${call.function?.name}(${String(call.function?.arguments ?? '').slice(0, 160)})`)
        .join('，')
      return `模型调用过工具：${calls}`
    }
    return `${label(message.role)}消息：${String(message.content ?? '').slice(0, 700)}`
  })
  const text = lines.join('\n')
  return Buffer.byteLength(text) <= limitBytes
    ? text
    : Buffer.from(text).subarray(0, limitBytes).toString('utf8')
}

/** Fit {messages, tools} under `budgetBytes`. Pure/synchronous. */
export function fitPrompt(messages, tools, budgetBytes = promptBudget()) {
  const currentTools = tools || []
  if (!budgetBytes) {
    return {
      messages, tools: currentTools, trimmed: 0, folded: 0,
      bytes: promptBytes(messages, currentTools), dropped: [],
    }
  }

  // Layer A: fold older and duplicate tool results. Messages are never removed
  // here, so assistant tool_calls <-> role:tool pairing survives intact.
  // Fold limits shrink with the budget: otherwise one 256 KiB result would
  // eat the entire budget on a 11115 retry and every older group gets dropped.
  const hardLimit = Math.max(4 * 1024, Math.min(MAX_SINGLE_TOOL_BYTES, Math.floor(budgetBytes * 0.25)))
  const softLimit = Math.max(512, Math.min(FOLDED_TOOL_BYTES, Math.floor(hardLimit / 2)))
  const toolIndices = []
  messages.forEach((message, index) => { if (message.role === 'tool') toolIndices.push(index) })
  const keepFull = new Set(toolIndices.slice(-RECENT_FULL_TOOLS))
  const seen = new Set()
  let folded = 0
  const capped = messages.map((message, index) => {
    if (message.role !== 'tool') return message
    const text = String(message.content ?? '')
    const size = Buffer.byteLength(text)
    const key = contentKey(text)
    if (seen.has(key)) {
      folded += 1
      return { ...message, content: `[与前面某次工具调用的结果相同（约 ${Math.round(size / 1024)} KiB），已去重；如需细节请重新调用工具。]` }
    }
    seen.add(key)
    let next = text
    if (size > hardLimit) {
      next = foldText(next, hardLimit, '单条工具输出')
      folded += 1
    }
    if (!keepFull.has(index) && Buffer.byteLength(next) > softLimit) {
      next = foldText(next, softLimit, '较早的工具输出')
      folded += 1
    }
    return next === text ? message : { ...message, content: next }
  })

  const original = promptBytes(capped, currentTools)
  if (original <= budgetBytes) {
    return {
      messages: capped, tools: currentTools, trimmed: 0, folded,
      bytes: original, dropped: [],
    }
  }

  // Layer B: drop the oldest complete groups, keeping the newest contiguous
  // history. The caller turns `dropped` into a summary message.
  const groups = groupsOf(capped)
  const last = groups.length - 1
  const sizeOf = group => Buffer.byteLength(JSON.stringify(group)) + 2
  const overhead = Buffer.byteLength(JSON.stringify({ messages: [], tools: currentTools }))
  let used = overhead + sizeOf(groups[last])
  let keepStart = last
  for (let i = last - 1; i >= 0; i -= 1) {
    const size = sizeOf(groups[i])
    if (used + size > budgetBytes) break
    used += size
    keepStart = i
  }

  const kept = groups.slice(keepStart).flat()
  const dropped = groups.slice(0, keepStart).flat()
  return {
    messages: kept,
    tools: currentTools,
    trimmed: capped.length - kept.length,
    folded,
    bytes: promptBytes(kept, currentTools),
    dropped,
  }
}
