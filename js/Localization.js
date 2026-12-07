/*
  Applies chrome.i18n strings to the markup after the panel is built.

  A missing key returns an empty string, which would blank the element, so the
  English text already in the HTML is kept as the fallback. Untranslated locales
  fall back to the default locale automatically.

  data-i18n       replaces textContent
  data-i18n-html  replaces innerHTML (for strings with inline <b> emphasis)
  data-i18nt      sets title (and aria-label when absent)
  data-i18n-aria  sets aria-label only, for containers with no visible label
*/
[...document.querySelectorAll("[data-i18n]")].forEach(function (e) {
  var message = chrome.i18n.getMessage(e.dataset.i18n);
  if (message) e.textContent = message;
});

[...document.querySelectorAll("[data-i18n-html]")].forEach(function (e) {
  var message = chrome.i18n.getMessage(e.dataset.i18nHtml);
  if (message) e.innerHTML = message;
});

[...document.querySelectorAll("[data-i18n-aria]")].forEach(function (e) {
  var message = chrome.i18n.getMessage(e.dataset.i18nAria);
  if (message) e.setAttribute("aria-label", message);
});

[...document.querySelectorAll("[data-i18nt]")].forEach(function (e) {
  var message = chrome.i18n.getMessage(e.dataset.i18nt);
  if (message) {
    e.title = message;
    if (!e.hasAttribute("aria-label")) e.setAttribute("aria-label", message);
  }
});
