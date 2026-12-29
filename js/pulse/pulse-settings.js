export const PULSE_COLOR_PRESETS = Object.freeze({
  atlas: { name: 'Atlas', colors: { colorLow:'#68c8bd',colorMid:'#e3ad73',colorHigh:'#aaa3d7',colorText:'#eee9df',colorGuides:'#8f999a' } },
  cardiogram: { name: 'Cardiogram', colors: { colorLow:'#4dfbd0',colorMid:'#74e8ad',colorHigh:'#9ff7ff',colorText:'#e0fff6',colorGuides:'#4b8f82' } },
  ocean: { name: 'Ocean', colors: { colorLow:'#70d6ff',colorMid:'#5d9eff',colorHigh:'#b9a7ff',colorText:'#e6f2ff',colorGuides:'#788da5' } },
  ember: { name: 'Ember', colors: { colorLow:'#ffbc72',colorMid:'#ff7e79',colorHigh:'#ffd99e',colorText:'#fff0df',colorGuides:'#aa8d81' } },
  orchid: { name: 'Orchid', colors: { colorLow:'#c6a2ff',colorMid:'#f1a5cd',colorHigh:'#92ceff',colorText:'#f4edff',colorGuides:'#a199b2' } },
  aurora: { name: 'Aurora', colors: { colorLow:'#7cf2a4',colorMid:'#b28dff',colorHigh:'#6fd9ff',colorText:'#eafff3',colorGuides:'#7f9a93' } },
  sunset: { name: 'Sunset', colors: { colorLow:'#ff8fb0',colorMid:'#ffb56b',colorHigh:'#a793ff',colorText:'#fff0f3',colorGuides:'#a58f9b' } },
  moss: { name: 'Moss', colors: { colorLow:'#9fce72',colorMid:'#f0e3a6',colorHigh:'#5fb08a',colorText:'#f1f4e3',colorGuides:'#8a967f' } },
  neon: { name: 'Neon', colors: { colorLow:'#e4f25c',colorMid:'#ff79b8',colorHigh:'#62e0ff',colorText:'#fdfff0',colorGuides:'#97997f' } },
  coral: { name: 'Coral', colors: { colorLow:'#ff7f6e',colorMid:'#ffd291',colorHigh:'#66d9cc',colorText:'#fff1ec',colorGuides:'#a68e89' } },
  gold: { name: 'Gold', colors: { colorLow:'#f5c945',colorMid:'#6aaeff',colorHigh:'#f09a6a',colorText:'#fbf5e4',colorGuides:'#9c947d' } },
  indigo: { name: 'Indigo', colors: { colorLow:'#8ea6ff',colorMid:'#5fe0d6',colorHigh:'#dcb2ff',colorText:'#ebeeff',colorGuides:'#858bad' } },
  fuchsia: { name: 'Fuchsia', colors: { colorLow:'#ff7ff0',colorMid:'#93a2ff',colorHigh:'#7df0de',colorText:'#ffeefc',colorGuides:'#a48ca5' } },
  copper: { name: 'Copper', colors: { colorLow:'#dd9468',colorMid:'#7cc7a8',colorHigh:'#f2d3b0',colorText:'#f7ebe1',colorGuides:'#9a897c' } },
  mono: { name: 'Mono', colors: { colorLow:'#ffffff',colorMid:'#b9bec4',colorHigh:'#9aa0a8',colorText:'#c6cace',colorGuides:'#858a90' } },
});

export const PULSE_TRACE_DEFAULTS = Object.freeze({
  gain:1.15, height:1.9, baseline:-1.2, transient:.85,
  waveSmoothness:.1, waveThickness:1.6, waveGlow:.14, head:.98,
});

export const PULSE_CHARTS = Object.freeze({
  'rhythm-lanes': 'Rhythm lanes',
  'energy-ribbons': 'Energy ribbons',
  'timbre-trail': 'Timbre trail',
  'activity-strip': 'Activity strip',
});

export function selectedPulseCharts(settings) {
  const left = Object.hasOwn(PULSE_CHARTS, settings.leftChart) ? settings.leftChart : 'rhythm-lanes';
  const right = Object.hasOwn(PULSE_CHARTS, settings.rightChart) && settings.rightChart !== left
    ? settings.rightChart : Object.keys(PULSE_CHARTS).find(id => id !== left);
  return [left, right];
}

export function matchingPulsePreset(settings) {
  return Object.entries(PULSE_COLOR_PRESETS).find(([, preset]) =>
    Object.entries(preset.colors).every(([key,value]) => String(settings[key]).toLowerCase() === value.toLowerCase()))?.[0] || 'custom';
}
