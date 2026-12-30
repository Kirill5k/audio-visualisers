// Every visualiser of Atlas Mix, in switcher order.
import { createSuiteAnalysis } from '../atlas-suite/suite-analysis.js';
import { SUITE_FFT_SIZE, SUITE_FPS } from '../atlas-suite/suite-analysis-core.js';
import { createMixScene } from './mix-scene.js';
import archipelago from './variations/archipelago.js';
import bloom from './variations/bloom.js';
import galaxy from './variations/galaxy.js';
import ink from './variations/ink.js';
import polaris from './variations/polaris.js';
import print from './variations/print.js';
import reel from './variations/reel.js';
import rings from './variations/rings.js';
import seismic from './variations/seismic.js';
import shell from './variations/shell.js';
import strata from './variations/strata.js';
import vessel from './variations/vessel.js';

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
  shell: mix(shell, 'Shell', 'Nautilus / One chamber per track',
    'The mix grows like a nautilus. Its mouth is the sound right now, every rib a few bars of it, and a chamber is sealed at the end of every track.'),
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
  reel: mix(reel, 'Reel', 'Rolled landscape / One ring per track',
    'The last four bars run off the front as a landscape. It is rolled up as it goes, so the whole mix stays on the reel.'),
  strata: mix(strata, 'Strata', 'Sediment / One layer per track',
    'Every track is a landscape that settles on the ones before it. The cut sides of the block show all the layers so far.'),
  bloom: mix(bloom, 'Bloom', 'Flower / One petal per track',
    'Each track opens a petal of the flower. Low notes run along its middle, high notes along its edges.'),
  archipelago: mix(archipelago, 'Archipelago', 'Sea chart / One island per track',
    'Every track raises an island from the sea. The camera sails from one to the next, and ends on a chart of them all.'),
  galaxy: mix(galaxy, 'Galaxy', 'Spiral arm / One star per note',
    'Every note is a star, born at the end of a spiral arm that winds through the whole mix.'),
});
