// Every visualiser of Atlas Mix, in switcher order.
import { createSuiteAnalysis } from '../atlas-suite/suite-analysis.js';
import { SUITE_FFT_SIZE, SUITE_FPS } from '../atlas-suite/suite-analysis-core.js';
import { createMixScene } from './mix-scene.js';
import archipelago from './variations/archipelago.js';
import garden from './variations/garden.js';
import ink from './variations/ink.js';
import plume from './variations/plume.js';
import polaris from './variations/polaris.js';
import pool from './variations/pool.js';
import print from './variations/print.js';
import rings from './variations/rings.js';
import roto from './variations/roto.js';
import sand from './variations/sand.js';
import seed from './variations/seed.js';
import seismic from './variations/seismic.js';
import silk from './variations/silk.js';
import vessel from './variations/vessel.js';
import zodiac from './variations/zodiac.js';

/** One whole-track analysis serves them all, so switching never analyses again. */
export const ANALYSES = Object.freeze({ suite: { create: () => createSuiteAnalysis(), key: () => '' } });

const mix = (module, name, eyebrow, summary) => ({
  name, title: module.name, eyebrow, summary, analysis: 'suite',
  // Where the playing track's number and name stand, which is also where their
  // size and position are remembered (see textOf in mix-frame.js).
  names: module.names,
  // In 3D, with a camera that can be moved (see viewOf in relief-model.js).
  solid: Boolean(module.solid),
  createScene: (stage, settings) => createMixScene(stage, settings, module),
  quality: () => ({ fftSize: SUITE_FFT_SIZE, frequencyBins: SUITE_FFT_SIZE / 2, rtaFftSize: 0, featureFps: SUITE_FPS }),
});

export const VARIATIONS = Object.freeze({
  ink: mix(ink, 'Ink', 'Marbled water / One unbroken line',
    'The whole mix is one line of ink. The pen goes round once every few bars, and with every kick more ink pushes all the turns before it outwards.'),
  polaris: mix(polaris, 'Polaris', 'Star trails / One note per star',
    'A long exposure of a sky that turns. Every star is a note, its trail how loud that note was. Kicks drift past as northern lights, and the hills are the energy of the mix.'),
  vessel: mix(vessel, 'Vessel', 'Pottery wheel / Outline of the set',
    'A pot thrown on a wheel that turns with the bars. Its outline is the energy of the mix, with each track named where it began.'),
  print: mix(print, 'Print', 'Fingerprints / One per track',
    'Every track leaves a fingerprint, drawn ridge by ridge and swelling with the bass, and joins the others on the card.'),
  rings: mix(rings, 'Rings', 'Growth rings / Track list',
    'The whole mix grows like a tree trunk, one ring every few bars, beside the tracks played so far.'),
  seismic: mix(seismic, 'Seismic', 'Seismograph record / One page per track',
    'Each track in the setlist gets a page, and the music writes it line by line.'),
  garden: mix(garden, 'Garden', 'Raked gravel / One stone per track',
    'Every track sets down a stone. The rake draws rings round it and then lines across the garden, which flow round all the stones and swell with their part of the sound.'),
  plume: mix(plume, 'Plume', 'Feathers / One per track',
    'A fan with a feather for every track. Every bar adds a pair of barbs, with the bass at the quill and the hats at the tips.'),
  seed: mix(seed, 'Seed', 'Sunflower / One seed per bar',
    'Every bar adds a seed in the middle and pushes the others outwards. Loud bars make large seeds, and every track bends the spirals another way.'),
  sand: mix(sand, 'Sand', 'Ringing plate / One figure per 16 bars',
    'Sand gathers where a ringing plate stands still. The bass throws it up, without bass the figure comes loose, and every track leaves its figure on a small plate.'),
  zodiac: mix(zodiac, 'Zodiac', 'Constellations / One per track',
    'A chart of the whole mix. Every track is a constellation of its strongest notes, and every star flares when its own note sounds.'),
  archipelago: mix(archipelago, 'Archipelago', 'Sea chart / One island per track',
    'Every track raises an island from the sea. The camera sails from one to the next, and ends on a chart of them all.'),
  pool: mix(pool, 'Pool', 'Light on water / Ripples from the bass',
    'The net of light on the floor of a pool. Every kick shakes it into another pattern for a moment and sends out a ripple, and every track has waves from other directions.'),
  roto: mix(roto, 'Roto', 'Turning circles / One per beat',
    'Every beat adds a circle in the middle and pushes the others outwards, loud ones thicker. None is quite centred, so together they turn like a funnel.'),
  silk: mix(silk, 'Silk', 'Threads / One note each',
    'One band of threads that the sound runs along. Kicks lift its edge, every thread lights up on its own note, and every track folds the band another way.'),
});
