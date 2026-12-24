/**
 * Request rules for the OpenAI chat-completions API, which Ollama and other compatible servers
 * also speak. The app cannot know the rules of every model a user can select, so it sends its
 * defaults and, when the provider rejects one of them by name, repairs that one and sends again.
 */

/** Models that take text only. Every other model is sent images as selected. */
const TEXT_ONLY_MODEL_PREFIXES = ['gpt-3.5', 'o1-mini', 'o1-preview', 'o3-mini'];

export function isTextOnlyOpenAIModel(modelId) {
  const id = String(modelId || '').toLowerCase();
  return TEXT_ONLY_MODEL_PREFIXES.some(prefix => id.startsWith(prefix));
}

/**
 * @param {object} body the request body that was rejected
 * @param {number} status the HTTP status of the rejection
 * @param {object | null} errorBody the parsed error response
 * @returns {object | null} the body to send again, or null when the rejection is about
 *   something this cannot repair
 */
export function repairChatRequestBody(body, status, errorBody) {
  if (!body || typeof body !== 'object' || (status !== 400 && status !== 422)) return null;
  const apiError = errorBody && errorBody.error;
  const message = String((apiError && typeof apiError === 'object' ? apiError.message : apiError) || '');
  const param = apiError && typeof apiError === 'object' ? String(apiError.param || '') : '';
  if (!message && !param) return null;

  const limitKey = 'max_completion_tokens' in body ? 'max_completion_tokens' : 'max_tokens' in body ? 'max_tokens' : null;
  const namesLimit = /^max_(completion_)?tokens$/.test(param) || /max_(completion_|output_)?tokens/i.test(message);
  if (limitKey && namesLimit) {
    // "'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."
    if (limitKey === 'max_tokens' && /max_completion_tokens/i.test(message) && /not supported|unsupported|instead/i.test(message)) {
      const { max_tokens: limit, ...rest } = body;
      return { ...rest, max_completion_tokens: limit };
    }
    // "max_tokens is too large: 65536. This model supports at most 16384 completion tokens, ..."
    const stated = message.match(/(?:at most|no more than|less than or equal to|<=|maximum of|max(?:imum)? is)\s*(\d[\d,]*)/i);
    const allowed = stated ? Number(stated[1].replace(/,/g, '')) : NaN;
    if (Number.isFinite(allowed) && allowed > 0 && allowed < Number(body[limitKey])) {
      return { ...body, [limitKey]: allowed };
    }
    // The limit is the problem, but the provider did not say what it accepts: send no limit, and
    // the model uses its own.
    if (/too large|too high|exceed|at most|maximum|invalid/i.test(message)) {
      const { [limitKey]: dropped, ...rest } = body;
      return rest;
    }
  }

  // "Unsupported value: 'temperature' does not support 0.3 with this model. Only the default (1) value is supported."
  if ('temperature' in body && (param === 'temperature' || /temperature/i.test(message)) &&
      /not support|unsupported|only the default/i.test(message)) {
    const { temperature: dropped, ...rest } = body;
    return rest;
  }

  return null;
}
