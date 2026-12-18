/** Turns provider failures into a reason the user can act on. */

/** Builds an Error from a failed provider response, keeping the status for describeAiError. */
export function createAiHttpError(response, body, fallbackMessage) {
  const apiError = body && body.error;
  const message = (apiError && typeof apiError === 'object' ? apiError.message : apiError)
    || fallbackMessage
    || `Request failed with status ${response.status}`;
  const error = new Error(String(message));
  error.status = response.status;
  return error;
}

/**
 * @returns one of 'auth' | 'quota' | 'model' | 'tooLong' | 'server' | 'network' | 'timeout'
 *   | 'badRequest' | 'unknown'
 */
export function classifyAiError(error) {
  const status = Number(error && error.status) || 0;
  const message = String((error && error.message) || '').toLowerCase();

  if (/timed? ?out/.test(message)) return 'timeout';
  if (/context (length|window)|too many tokens|maximum context|token count.*exceeds|too large|request entity/.test(message) || status === 413) return 'tooLong';
  if (status === 401 || status === 403 || /api[_ ]key|invalid authentication|unauthorized|permission denied/.test(message)) return 'auth';
  if (status === 429 || /quota|rate limit|resource.*exhausted|billing/.test(message)) return 'quota';
  if (status === 404 || /model.*(not found|does not exist|not supported)/.test(message)) return 'model';
  if (status >= 500 || /overloaded|unavailable/.test(message)) return 'server';
  if (/failed to fetch|networkerror|network error|load failed|connection refused|econnrefused/.test(message)) return 'network';
  if (status === 400 || status === 422) return 'badRequest';
  return 'unknown';
}
