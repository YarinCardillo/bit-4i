/** Discards user-agent versions and model details before building a session summary. */
export function coarsePlatform({ userAgent, maxTouchPoints }) {
  const has = (pattern) => pattern.test(userAgent);
  const isTablet = has(/iPad|Tablet/i) || (has(/Macintosh/) && maxTouchPoints > 1)
    || (has(/Android/) && !has(/Mobile/));
  const device = isTablet ? 'tablet' : has(/Mobile|iPhone|iPod/i) ? 'phone' : 'desktop';
  const families = (rules) => rules.find(([pattern]) => has(pattern))?.[1] ?? 'Other';
  const os = isTablet && has(/Macintosh/) ? 'iOS' : families([
    [/iPad|iPhone|iPod/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'],
    [/Macintosh|Mac OS X/, 'macOS'], [/Linux/, 'Linux']
  ]);
  const browser = families([
    [/Edg(?:e|A|iOS)?\//, 'Edge'], [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|Chromium|CriOS/, 'Chrome'], [/Safari/, 'Safari']
  ]);
  return { device, os, browser };
}

/** Selects the anonymous metrics used by version 2 of the performance API. */
export function buildSummary({ seconds, avgFps, lowFps, minFps, drawCalls, stalls, stallCounts }, { navigator, screen, dpr, look, gl }) {
  const extension = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = (extension && gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER);
  return {
    v: 2, ...coarsePlatform(navigator), gpu: gpu?.trim().slice(0, 120) || 'Unknown',
    screen: [screen.width, screen.height], dpr, look, seconds, avgFps, lowFps, minFps, drawCalls, stalls, stallCounts
  };
}

/** Both hide events share one delivery flag for a foreground session. */
export function createPerfReporter(snapshot, environment) {
  let sent = false;
  return () => {
    const { navigator } = environment;
    if (sent || navigator.webdriver || !navigator.sendBeacon) return;
    const metrics = snapshot();
    if (metrics.seconds < 10) return;
    const summary = buildSummary(metrics, environment);
    sent = navigator.sendBeacon('/api/perf', new Blob([JSON.stringify(summary)], { type: 'application/json' }));
  };
}
