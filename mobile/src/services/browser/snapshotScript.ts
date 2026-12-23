export const SNAPSHOT_SCRIPT = `
  var gen = (window.__smarSnapGen = (window.__smarSnapGen || 0) + 1);
  var idx = 0;
  var links = [];
  var buttons = [];
  var inputs = [];
  var interactive = document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"]');
  for (var i = 0; i < interactive.length && idx < 120; i++) {
    var el = interactive[i];
    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
    if (rect.width === 0 && rect.height === 0) continue;
    idx += 1;
    var ref = 'e' + gen + ':' + idx;
    el.setAttribute('data-smar-ref', ref);
    var tag = el.tagName.toLowerCase();
    var role = el.getAttribute('role') || tag;
    var label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('value') || el.tagName).trim().slice(0, 80);
    if (tag === 'a' || role === 'link') {
      links.push({ text: label, href: el.href || undefined, ref: ref });
    } else if (tag === 'button' || role === 'button') {
      buttons.push({ text: label, disabled: !!el.disabled, ref: ref });
    } else {
      inputs.push({
        label: label,
        name: el.name || undefined,
        type: el.type || tag,
        placeholder: el.placeholder || undefined,
        autocomplete: el.autocomplete || undefined,
        value: el.value ? 'filled' : undefined,
        disabled: !!el.disabled,
        ref: ref
      });
    }
  }
  return {
    title: document.title || '',
    url: window.location.href,
    generation: gen,
    text: (document.body ? document.body.innerText : '').slice(0, 4000),
    links: links,
    buttons: buttons,
    inputs: inputs
  };
`;
