/** Reads the overlay and gates the performance diagnosis switches on perf=1. */
export function readPerformanceOptions(query) {
  const isMeasuring = query.get('perf') === '1';
  const hasSunbeams = !isMeasuring || query.get('light') !== '0';
  const upscale = query.get('upscale');
  const dpr = query.get('dpr');
  return {
    showOverlay: isMeasuring || (query.has('debug') && query.has('fps')),
    hasSunbeams,
    isSmooth: !isMeasuring || upscale !== '0',
    hasGrass: !isMeasuring || query.get('grass') !== '0',
    dprCap: isMeasuring && (dpr === '1' || dpr === '2') ? Number(dpr) : undefined
  };
}
