// Compatibility hooks must run before YouTube's own bootstrap. TizenTube itself
// is bundled locally and starts asynchronously in bootstrap.js.
// HDR selection follows fupzlito/mutube PR #34 (e9d1997).
(function () {
// The patcher wraps the complete bundle in the one-time injection guard.

// Cobalt goes straight from readyState "loading" to "complete" without ever firing
// DOMContentLoaded. TizenTube is injected while still "loading", so its modules that
// wait for that event (player buttons incl. Speed Controls, extra subtitles) never
// start. Fire it ourselves at load if Cobalt didn't. Dispatched on document and
// window separately (non-bubbling) so listeners on either get it exactly once.
var dclFired = false;
document.addEventListener('DOMContentLoaded', function () { dclFired = true; });
window.addEventListener('load', function () {
  if (dclFired) return;
  document.dispatchEvent(new Event('DOMContentLoaded'));
  window.dispatchEvent(new Event('DOMContentLoaded'));
});

var originalJsonParse = JSON.parse;
var HDR_MIME_RE = /vp09\.02|vp9\.2|smpte2084|arib-std-b67|bt2020/i;

function isHdrEnabled() {
  try {
    var config = originalJsonParse(window.localStorage.getItem('ytaf-configuration') || '{}');
    return !config || config.enableHdr !== false;
  } catch (e) {
    return true;
  }
}

function isHdrFormat(format) {
  if (!format || typeof format !== 'object') return false;
  return HDR_MIME_RE.test(format.mimeType || '') ||
    /HDR/i.test(format.qualityLabel || '') ||
    (format.colorInfo && /2084|B67|2020/i.test(JSON.stringify(format.colorInfo)));
}

// Do not infer decoder limits from an allowlist of older Apple TV models.
// New models such as AppleTV18,1 retain the native capability result.
if (window.MediaSource && typeof window.MediaSource.isTypeSupported === 'function') {
  var originalIsTypeSupported = window.MediaSource.isTypeSupported.bind(window.MediaSource);
  window.MediaSource.isTypeSupported = function (mimeType) {
    var s = String(mimeType);
    if (!isHdrEnabled() && HDR_MIME_RE.test(s)) return false;
    return originalIsTypeSupported(s.replace(/;\s*(width|height)=\d+/gi, ''));
  };
}

JSON.parse = function () {
  var result = originalJsonParse.apply(this, arguments);
  try {
    if (result && result.streamingData &&
        Array.isArray(result.streamingData.adaptiveFormats) && !isHdrEnabled()) {
      var formats = result.streamingData.adaptiveFormats;
      var hasSdr = formats.some(function (format) {
        return format && format.mimeType && format.mimeType.indexOf('video/') === 0 && !isHdrFormat(format);
      });
      // Preserve the response if the server supplied no SDR video alternative.
      if (hasSdr) result.streamingData.adaptiveFormats = formats.filter(function (format) {
        return !isHdrFormat(format);
      });
    }
  } catch (e) {}
  return result;
};
})();
