import { createPulseAnalysis } from '../pulse/pulse-analysis.js';
import { createPulseAtlasScene } from '../pulse/pulse-scene.js';
import { validatePulseAnalysisOptions } from '../pulse/pulse-analysis-core.js';
import { createPhosphorAnalysis } from '../phosphor/phosphor-analysis.js';
import { createPhosphorAtlasScene } from '../phosphor/phosphor-scene.js';
import { PHOSPHOR_FFT_SIZE } from '../phosphor/phosphor-analysis-core.js';
import { createSuiteAnalysis } from './suite-analysis.js';
import { createSuiteScene } from './suite-scene.js';
import { SUITE_FFT_SIZE, SUITE_FPS } from './suite-analysis-core.js';
import logic from './variations/logic.js';
import star from './variations/star.js';
import orbit from './variations/orbit.js';
import density from './variations/density.js';
import zoom from './variations/zoom.js';
import exchange from './variations/exchange.js';
import seismic from './variations/seismic.js';
import rings from './variations/rings.js';

const pulseOptions = settings => ({ bands: settings.bands, fftSize: settings.fftSize, smoothing: settings.smoothing });

/** Whole-track analyses. Variations that name the same kind share one pass. */
export const ANALYSES = Object.freeze({
  pulse: {
    create: settings => createPulseAnalysis(pulseOptions(settings)),
    key: (settings, sampleRate) => JSON.stringify(validatePulseAnalysisOptions(pulseOptions(settings), sampleRate)),
  },
  phosphor: { create: () => createPhosphorAnalysis(), key: () => '' },
  suite: { create: () => createSuiteAnalysis(), key: () => '' },
});

/** A variation drawn by the shared suite scene from the shared suite analysis. */
const suite = (module, name, eyebrow, summary) => ({
  name, title: module.name, eyebrow, summary, analysis: 'suite', fullFrame: module.fullFrame === true,
  createScene: (stage, settings) => createSuiteScene(stage, settings, module),
  quality: () => ({ fftSize: SUITE_FFT_SIZE, frequencyBins: SUITE_FFT_SIZE / 2, rtaFftSize: 0, featureFps: SUITE_FPS }),
});

/** Every dashboard Atlas can show, in switcher order. Each keeps the Track
 * Overview and replaces the charts above it, except the `fullFrame` ones, which
 * draw the whole mix over the whole frame. */
export const VARIATIONS = Object.freeze({
  pulse: {
    name: 'Pulse', title: 'Pulse Atlas', eyebrow: 'Rhythm / Energy / Motion',
    summary: 'Two charts of your choice: rhythm lanes, energy ribbons, timbre trail or activity strip.',
    analysis: 'pulse', createScene: createPulseAtlasScene,
    quality: settings => ({ fftSize: settings.fftSize, frequencyBins: settings.fftSize / 2, rtaFftSize: 0, bandCount: 3,
      rhythmHistorySeconds: settings.historySeconds, energyHistorySeconds: settings.historySeconds }),
  },
  phosphor: {
    name: 'Phosphor', title: 'Phosphor Atlas', eyebrow: 'Scope / Telemetry / Overview',
    summary: 'A bass-locked oscilloscope with fading afterimages and a wall of twelve telemetry tiles.',
    analysis: 'phosphor', createScene: createPhosphorAtlasScene,
    quality: settings => ({ fftSize: PHOSPHOR_FFT_SIZE, frequencyBins: PHOSPHOR_FFT_SIZE / 2, rtaFftSize: 0,
      scopeWindowMs: settings.scopeWindow, sparklineSeconds: settings.sparkSeconds }),
  },
  logic: suite(logic, 'Logic', 'Logic analyzer / Single-shot capture',
    'Eight octave bands read as digital lines with a hex bus, beside a kick-triggered capture with its measurements.'),
  star: suite(star, 'Star', 'Constellation map / Pitch spiral',
    'Spectral peaks scroll by as a sky of linked stars, beside a spiral that winds one turn per octave.'),
  orbit: suite(orbit, 'Orbit', 'Band orbits / Bass pitch track',
    'Low, mid and high bands drawn as rotating phasors, beside the pitch the bass has held for eight seconds.'),
  density: suite(density, 'Density', 'Persistence spectrum / Amplitude density',
    'A heat map of where the spectrum spends its time, beside a histogram of sample values per channel.'),
  zoom: suite(zoom, 'Zoom', 'Cycle / Beat / Phrase',
    'One waveform at four scales: each strip magnifies the bracket in the strip below, down to the Track Overview.'),
  exchange: suite(exchange, 'Exchange', 'Level candles / Spectral depth',
    'Level read as a candlestick chart with onset volume, beside a depth chart of energy around the balance point.'),
  seismic: suite(seismic, 'Seismic', 'Seismograph record / One page per track',
    'Each track in the setlist gets a page, and the music writes it line by line. Fills the whole frame.'),
  rings: suite(rings, 'Rings', 'Growth rings / Track list',
    'The whole mix grows like a tree trunk, one ring every few bars, beside the tracks played so far. Fills the whole frame.'),
});

export const VARIATION_IDS = Object.freeze(Object.keys(VARIATIONS));
export const DEFAULT_VARIATION = VARIATION_IDS[0];
