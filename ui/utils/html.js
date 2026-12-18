/**
 * Helpers for putting untrusted text (layer names, comments, display names, model output,
 * remote API fields) into HTML. Everything here works on strings except sanitizeHtml.
 */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Safe for both element content and quoted attribute values. null/undefined become ''. */
export function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/**
 * A complete JS string literal for use as an argument inside an inline handler attribute:
 *   onclick="doThing(${jsStringAttr(name)})"   <- no quotes around the placeholder
 * escapeHtml alone is not enough there: the browser decodes entities before running the JS.
 */
export function jsStringAttr(text) {
  const literal = JSON.stringify(text === null || text === undefined ? '' : String(text))
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return escapeHtml(literal);
}

/** Returns the URL when it uses a harmless scheme, otherwise ''. Not HTML-escaped. */
export function safeLinkUrl(url) {
  const trimmed = String(url ?? '').trim();
  return /^(https?:|mailto:)/i.test(trimmed) ? trimmed : '';
}

const DROPPED_ELEMENTS = 'script,style,iframe,frame,object,embed,link,meta,base,form,template,noscript,foreignObject,animate,set,animateMotion,animateTransform';
const URL_ATTRIBUTES = new Set(['href', 'xlink:href', 'src', 'action', 'formaction', 'poster', 'background']);

function isSafeUrlAttribute(name, value) {
  // Browsers ignore control characters and whitespace inside the scheme.
  // eslint-disable-next-line no-control-regex
  const compact = value.replace(/[\u0000-\u0020]/g, '');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(compact)) return true; // relative URL or #fragment
  if (/^(https?|mailto):/i.test(compact)) return true;
  return name === 'src' && /^(blob:|data:image\/)/i.test(compact);
}

/**
 * Strips anything that could run script from stored HTML. The markup is parsed into an inert
 * <template>, so nothing loads or executes while it is being cleaned.
 */
export function sanitizeHtml(html) {
  if (typeof html !== 'string' || !html) return '';
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll(DROPPED_ELEMENTS).forEach((el) => el.remove());
  template.content.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      const unsafe = name.startsWith('on')
        || name === 'srcdoc'
        || name === 'srcset'
        || (URL_ATTRIBUTES.has(name) && !isSafeUrlAttribute(name, attr.value));
      if (unsafe) el.removeAttribute(attr.name);
    });
  });
  return template.innerHTML;
}
