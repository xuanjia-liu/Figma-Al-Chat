/**
 * Reads the text out of a provider's reply, and says why when there is none.
 *
 * A reply without text is normal for the providers: a blocked prompt, a filtered answer, or a
 * model that spent its whole token limit on reasoning. Reading `candidates[0].content.parts[0]`
 * or `choices[0].message.content` directly turned each of those into "Cannot read properties of
 * undefined" or an empty chat bubble.
 */

/** Finish reasons that mean the provider withheld the answer, as opposed to running out of room. */
const GEMINI_WITHHELD = new Set([
  'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'LANGUAGE'
]);

/** `kind` is read by classifyAiError, which picks the sentence the user sees. */
function replyError(kind, detail) {
  const error = new Error(detail);
  error.kind = kind;
  return error;
}

/**
 * @param {object} data the parsed generateContent response
 * @param {{ imageIsEnough?: boolean }} [options] with imageIsEnough, a reply that holds an image
 *   and no text is returned (with text ''), for callers that place the image themselves
 * @returns {{ text: string, finishReason: string | undefined, parts: object[] }} `parts` are the
 *   reply's parts as sent
 */
export function readGeminiReply(data, { imageIsEnough = false } = {}) {
  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  // A thinking model can send its reasoning as parts marked `thought`. They are not the answer.
  const text = parts
    .filter(part => part && typeof part.text === 'string' && !part.thought)
    .map(part => part.text)
    .join('');
  const hasImage = parts.some(part => part?.inlineData?.data || part?.inline_data?.data);
  const finishReason = candidate?.finishReason;
  if (text.trim() || (imageIsEnough && hasImage)) return { text, finishReason, parts };

  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) throw replyError('blocked', `Prompt blocked: ${blockReason}`);
  if (GEMINI_WITHHELD.has(finishReason)) throw replyError('blocked', `Finish reason: ${finishReason}`);
  if (finishReason === 'MAX_TOKENS') throw replyError('tokenLimit', 'Finish reason: MAX_TOKENS');
  throw replyError('empty', finishReason ? `Finish reason: ${finishReason}` : 'The reply had no content.');
}

/**
 * For the OpenAI chat completions format, which Ollama and other compatible servers also use.
 * @returns {{ text: string, finishReason: string | undefined }}
 */
export function readOpenAIReply(data) {
  const choice = data?.choices?.[0];
  const message = choice?.message;
  const content = message?.content;
  // Some compatible servers send the content as a list of parts.
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter(part => part && typeof part.text === 'string').map(part => part.text).join('')
      : '';
  const finishReason = choice?.finish_reason;
  if (text.trim()) return { text, finishReason };

  if (typeof message?.refusal === 'string' && message.refusal.trim()) throw replyError('blocked', message.refusal.trim());
  if (finishReason === 'content_filter') throw replyError('blocked', 'Finish reason: content_filter');
  if (finishReason === 'length') throw replyError('tokenLimit', 'Finish reason: length');
  // A server can answer 200 with an error object in place of choices.
  const apiError = data?.error;
  const apiMessage = apiError && typeof apiError === 'object' ? apiError.message : apiError;
  if (apiMessage) throw replyError('empty', String(apiMessage));
  throw replyError('empty', finishReason ? `Finish reason: ${finishReason}` : 'The reply had no content.');
}
