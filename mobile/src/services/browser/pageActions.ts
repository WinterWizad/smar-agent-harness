/**
 * Scripts injected into the page WebView for agent actions.
 *
 * Pure string builders so Node checks can exercise them without React Native.
 * Elements are located by scanning `[data-smar-ref]` and comparing the exact
 * attribute value instead of interpolating the ref into a CSS selector (refs
 * contain ':' which breaks unquoted attribute selectors).
 */

function findElementPrelude(ref: string): string {
  return `
    var ref = ${JSON.stringify(ref)};
    var nodes = document.querySelectorAll('[data-smar-ref]');
    var el = null;
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node && typeof node.getAttribute === 'function' && node.getAttribute('data-smar-ref') === ref) {
        el = node;
        break;
      }
    }
    if (!el) throw new Error('Element not found: ' + ref);
  `;
}

export function buildClickScript(ref: string): string {
  return `
    ${findElementPrelude(ref)}
    try {
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', inline: 'center' });
    } catch (e) {}
    if (el.disabled === true) throw new Error('Element is disabled: ' + ref);
    el.click();
    return true;
  `;
}

export function buildTypeScript(ref: string, text: string, submit?: boolean): string {
  return `
    ${findElementPrelude(ref)}
    el.focus();
    var value = ${JSON.stringify(text)};
    var proto = null;
    try {
      if (typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement) {
        proto = HTMLTextAreaElement.prototype;
      } else if (typeof HTMLInputElement !== 'undefined' && el instanceof HTMLInputElement) {
        proto = HTMLInputElement.prototype;
      }
    } catch (e) {}
    var setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (setter && typeof setter.set === 'function') {
      setter.set.call(el, value);
    } else if (el.isContentEditable) {
      el.textContent = value;
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (${Boolean(submit)} && el.form && typeof el.form.requestSubmit === 'function') {
      el.form.requestSubmit();
    } else if (${Boolean(submit)} && el.form) {
      el.form.submit();
    }
    return true;
  `;
}
