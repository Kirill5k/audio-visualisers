// How the night looks: streets under lamplight, windows, traffic, water, cloud and
// the camera's lens. All light is counted in linear units and turned into a picture
// by `LENS`. Places are vec2(metres ahead of the camera along the route, metres to
// the side); `route` functions repeat the ones in route.js.
import { ACROSS, ALONG, AVENUE, BLOCK, BLOCKS, STRETCH, WIDE } from './city.js';
import { CELL } from './journey.js';
import { BENDS, RUNWAYS } from './route.js';

export const DOMES = 8, PULSES = 256, PULSE_RATE = 32, ROW = 2048;   // of light above cities; levels kept; a second; beats in a row of the map
const real = value => { const text = String(value); return value < 0 ? `(${/[.e]/.test(text) ? text : `${text}.`})` : /[.e]/.test(text) ? text : `${text}.`; };
const [[FROM_0, TO_0], [FROM_1, TO_1]] = RUNWAYS.map(runway => runway.map(real));

export const COMMON = `
  precision highp float; precision highp int; precision highp sampler2D;
  uniform mat4 viewMatrix, projectionMatrix;
  uniform vec3 uEye;
  uniform vec2 uRes;
  uniform float uFlip, uPixel, uLens, uCamera, uSide, uEnd, uNow, uTime, uCellPart, uGlow, uReach, uSpeed, uHaze, uDusk, uDawn;
  uniform int uCell, uCells;
  uniform float uBends[${BENDS.length}], uTurns[3];
  uniform sampler2D uMap, uPulse, uCities;
  uniform vec4 uDome[${DOMES}];
  uniform vec3 uDomeTone[${DOMES}];

  float sat(float v) { return clamp(v, 0., 1.); }
  float square(float v) { return v * v; }
  float random(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
  float random(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(random(i), random(i + vec2(1, 0)), f.x), mix(random(i + vec2(0, 1)), random(i + vec2(1, 1)), f.x), f.y);
  }
  // The same as pick() in city.js.
  float pick(int a, int b) {
    uint h = (uint(a + 40503) * 0x27d4eb2du) ^ (uint(b + 9973) * 0x165667b1u);
    h = (h ^ (h >> 15u)) * 0x85ebca6bu; h ^= h >> 13u;
    return float((h >> 8u) & 0xffffu) / 65535.;
  }

  // What the mix says about the land some way ahead: loudness, water, town, city.
  vec4 landAt(float ahead) {
    float p = ahead / ${real(CELL)} + uCellPart, i = floor(p);
    int a = clamp(int(i) + uCell, 0, uCells - 1), b = clamp(int(i) + uCell + 1, 0, uCells - 1);
    vec4 here = texelFetch(uMap, ivec2(a % ${ROW}, a / ${ROW}), 0), next = texelFetch(uMap, ivec2(b % ${ROW}, b / ${ROW}), 0);
    return vec4(mix(here.xyz, next.xyz, p - i), here.w);
  }
  vec3 colorOf(int city) { return texelFetch(uCities, ivec2(city, 0), 0).rgb; }
  // Levels of the bass, the middle and the treble some seconds ago.
  vec3 pulse(float ago) {
    float p = clamp(ago * ${real(PULSE_RATE)}, 0., ${PULSES - 2}.);
    int i = int(p);
    return mix(texelFetch(uPulse, ivec2(i, 0), 0).rgb, texelFetch(uPulse, ivec2(i + 1, 0), 0).rgb, fract(p));
  }
  // The sound that has just reached a place. It spreads over the city from the
  // point below the plane.
  vec3 heard(vec2 q) {
    float away = length(vec2(q.x - uNow, q.y)), ago = away / (2300. * uSpeed);
    return pulse(ago) * exp(-away / (9200. * uReach)) * (1. - smoothstep(6.4, 7.8, ago)) * uGlow;
  }

  // The route: straight at the airports, bent in between.
  float routeStraight(float ahead) { float d = uCamera + ahead; return smoothstep(2400., 8900., d) * smoothstep(3200., 9700., uEnd - d); }
  float routeAway(float d) { return d <= 0. ? 0. : d < 2500. ? 900. * d * d / 6.25e6 : 900. + (d - 2500.) * .72; }
  float routeAside(float d) { return routeAway(d - (uEnd - 5200.)) - routeAway(4700. - d); }
  float routeDeck(float water) { return 30. * smoothstep(.12, .52, water); }
  // Puts a place into the space around the camera. Streets far from the route wander.
  vec3 toWorld(vec2 q, float height) {
    float r = q.x, s = routeStraight(r), far = smoothstep(200., 1500., abs(q.y));
    float x = q.y - uSide + s * (${BENDS.map(([wide, long], i) => `${real(wide)} * sin(r / ${real(long)} + uBends[${i}])`).join(' + ')});
    x += s * 70. * sin(q.y / 900.) * sin(r / 1900. + uBends[1]);
    x += s * far * (260. * sin(q.y / 1500. + 2.) * sin(r / 2300. + uTurns[0]) + 95. * sin(q.y / 640.) * sin(r / 900. + uTurns[1]));
    float z = r + s * 55. * sin(q.y / 1300. + uBends[2]);
    z += s * far * (210. * sin(q.y / 1350. + .8) * sin(r / 2700. + uTurns[2]) + 70. * sin(q.y / 520. + 2.) * sin(r / 900. + uTurns[1] + 2.));
    return vec3(x, height * uFlip, -z);
  }

  // Street lamps run from orange sodium to white, by city and by neighbourhood.
  vec3 lampTone(int city, float local) {
    float t = sat(texelFetch(uCities, ivec2(city, 0), 0).a + (local - .5) * 1.25);
    vec3 c = t < .5 ? mix(vec3(1., .43, .105), vec3(1., .66, .33), t * 2.) : mix(vec3(1., .66, .33), vec3(.74, .88, 1.), t * 2. - 1.);
    return c * mix(vec3(1.), colorOf(city) * 1.2, .07);
  }

  // Light that hangs over the cities ahead.
  vec3 domes(vec3 d) {
    float around = atan(d.x, -d.z), up = max(0., d.y);
    vec3 c = vec3(0.);
    for (int i = 0; i < ${DOMES}; i++) {
      float a = (around - uDome[i].x) / uDome[i].y;
      c += uDomeTone[i] * uDome[i].z * exp(-a * a) * (.72 * exp(-up * uDome[i].w) + .28 * exp(-up * uDome[i].w * .28));
    }
    return c;
  }
  vec3 skyColor(vec3 d) {
    float up = max(0., d.y), around = atan(d.x, -d.z), west = .5 + .5 * cos(around + 1.9), east = .5 + .5 * cos(around - .35);
    vec3 c = mix(vec3(.0050, .0072, .0135), vec3(.0011, .0020, .0052), 1. - exp(-up * 5.));
    c += uDusk * (vec3(.26, .090, .026) * exp(-up * 15.) * (.15 + .85 * west * west) + vec3(.016, .022, .050) * exp(-up * 2.6));
    c += uDawn * (vec3(.80, .25, .055) * exp(-up * 19.) * (.06 + .94 * east * east * east * east) + vec3(.105, .050, .052) * exp(-up * 6.5) * (.25 + .75 * east) + vec3(.014, .026, .056) * exp(-up * 1.7));
    return c;
  }
  vec3 ambient() { return vec3(.0030, .0038, .0066) + uDusk * vec3(.008, .010, .018) + uDawn * vec3(.150, .135, .165); }
  // Light lost and gained on the way through the air.
  vec3 throughAir(vec3 c, vec3 at) {
    vec3 away = at - uEye;
    float distance = length(away), clear = exp(-distance / uHaze);
    vec3 level = normalize(vec3(away.x, 0., away.z));
    level.y = .075 * sqrt(clear);
    return c * clear + (skyColor(level) * mix(1. - clear, 1., .25) + domes(level)) * (1. - clear);
  }
`;

const MASK = `
  uniform sampler2D uMask;
  vec4 maskAt(vec2 q) { return texture(uMask, vec2((q.x / ${real(CELL)} + .5) / ${ACROSS}., ((q.y / ${real(WIDE)} + 1.) * ${(ALONG - 1) / 2}. + .5) / ${ALONG}.)); }
`;

// ── Ground ───────────────────────────────────────────────────────────────────

export const GROUND_VERTEX = `${COMMON}
  in vec2 place;
  uniform float uStart;
  out vec2 vPlace;
  out vec3 vWorld;
  out float vAhead;
  void main() {
    vPlace = place; vAhead = place.x + uStart;
    vWorld = toWorld(vec2(vAhead, place.y), 0.);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  }
`;

const ROAD = `
  // How much of a pixel w metres wide a stripe covers that reaches h to either side
  // and comes back every \`period\`. d is the distance from its middle.
  float stripe(float d, float h, float w, float period) {
    float c = clamp((h - d) / max(w, .001) + .5, 0., 1.);
    return mix(c, 2. * h / period, smoothstep(.35, 1.1, w / period));
  }
  // Light of a lamp h metres up on the ground. \`away\` is the distance squared.
  float pool(float away, float h) { float a = h * h / (h * h + away); return a * sqrt(a); }

  vec3 motorway(vec2 q, vec2 w, vec3 tone, float power, float town) {
    float side = abs(q.y), u = mod(q.x + 17., 34.) - 17., v = mod(q.x, 34.) - 17.;
    float light = pool(u * u + q.y * q.y, 13.) + .8 * step(.2, town) * pool(v * v + (side - 22.) * (side - 22.), 12.);
    light = mix(light, .44, smoothstep(8., 30., w.x));
    float asphalt = (.055 + .012 * noise(q * vec2(.25, 2.))) * (1. - .25 * smoothstep(1.2, .2, abs(mod(side - 3., 4.) - 2.)));
    float lanes = stripe(2. - abs(mod(side - 5., 4.) - 2.), .09, w.y, 4.) * step(5., side) * step(side, 18.) * mix(step(.55, fract(q.x / 12.)), .45, smoothstep(3., 9., w.x));
    float edges = stripe(abs(side - 20.6), .12, w.y, 40.) + stripe(abs(side - 3.2), .12, w.y, 40.);
    return tone * light * mix(asphalt + .42 * (lanes + edges), .035, smoothstep(2.6, 1.6, side)) * power;
  }
`;

export const GROUND_FRAGMENT = `${COMMON} ${MASK} ${ROAD}
  in vec2 vPlace;
  in vec3 vWorld;
  in float vAhead;
  uniform sampler2D uMirror;
  uniform float uAirport;
  uniform int uBar;
  out vec4 color;

  vec2 q, w;                              // the place, and how many metres a pixel covers there
  float wide, far, beat;
  vec3 dim, tone, sound;

  // Fields, woods and hedges, only just there.
  vec3 country() {
    vec2 f = mat2(.92, .39, -.39, .92) * (q + vec2(0., 3000.)) / vec2(310., 210.);
    f.x += .5 * mod(floor(f.y), 2.);
    vec2 field = floor(f), p = fract(f);
    float hedge = stripe(min(p.x, 1. - p.x) * 310., 5., wide, 310.) + stripe(min(p.y, 1. - p.y) * 210., 5., wide, 210.);
    float wood = smoothstep(.52, .60, noise(q / 540. + 9.));
    vec3 land = mix(vec3(.050, .060, .030), vec3(.100, .090, .050), random(field + 17.)) * (.8 + .3 * noise(q * vec2(.02, .16)));
    return mix(land, vec3(.018, .026, .016) * (.6 + .9 * noise(q * .11)), max(wood, sat(hedge) * .8)) * dim;
  }

  // Streets under their lamps. \`over\` is where a main street crosses water on a bridge.
  vec3 streets(float city, float bay, out float over) {
    float i = floor((q.x + ${real(BLOCK / 2)}) / ${real(BLOCK)}), j = floor((q.y + ${real(AVENUE / 2)}) / ${real(AVENUE)});
    float mainD = step(abs(mod(i, 4.)), .1), mainX = step(abs(mod(j, 4.)), .1), d = q.x - i * ${real(BLOCK)}, x = q.y - j * ${real(AVENUE)};
    int blockJ = int(floor(q.y / ${real(AVENUE)})), blockI = int(floor(q.x / ${real(BLOCK)})) + uBar;
    float onD = max(mainD, step(.34, pick(int(i) + uBar, int(floor(float(blockJ) / 4.))))), onX = max(mainX, step(.30, pick(int(j) + 5000, int(floor(float(blockI) / 4.)))));
    float halfD = mix(5., 10.5, mainD), halfX = mix(5., 10.5, mainX);
    float roadD = stripe(abs(d), halfD, w.x, ${real(BLOCK)}) * onD, roadX = stripe(abs(x), halfX, w.y, ${real(AVENUE)}) * onX;
    float walkD = stripe(abs(d), halfD + 3.6, w.x, ${real(BLOCK)}) * onD, walkX = stripe(abs(x), halfX + 3.6, w.y, ${real(AVENUE)}) * onX;
    over = mainD * stripe(abs(d), halfD + 2., w.x, 1e4) * (1. - smoothstep(.08, .25, bay));

    // The lamps stand where city.js puts them.
    float lightD = 0., lightX = 0., offD = mix(6.5, 13., mainD), offX = mix(6.5, 13., mainX), alongX = mod(q.y, ${real(AVENUE)}), alongD = mod(q.x, ${real(BLOCK)});
    for (int n = 0; n < 3; n++) {
      float a = alongX - 17. - 34. * float(n), hand = n == 1 ? 1. : -1.;
      a -= ${real(AVENUE)} * floor(a / ${real(AVENUE)} + .5);
      lightD += pool(a * a + (d - hand * offD) * (d - hand * offD), 9.) + mainD * pool(a * a + (d + hand * offD) * (d + hand * offD), 9.);
    }
    for (int n = 0; n < 4; n++) {
      float a = alongD - 17. - 34. * float(n), hand = (n & 1) == 1 ? 1. : -1.;
      a -= ${real(BLOCK)} * floor(a / ${real(BLOCK)} + .5);
      lightX += pool(a * a + (x - hand * offX) * (x - hand * offX), 9.) + mainX * pool(a * a + (x + hand * offX) * (x + hand * offX), 9.);
    }
    lightD = mix(lightD, stripe(abs(d), 14., w.x, ${real(BLOCK)}) * (.22 + .24 * mainD), smoothstep(7., 26., w.y)) * onD;
    lightX = mix(lightX, stripe(abs(x), 14., w.y, ${real(AVENUE)}) * (.22 + .24 * mainX), smoothstep(7., 26., w.x)) * onX;

    float road = max(roadD, roadX), surface = mix(.040 + .05 * noise(q * .09) * noise(q * .31 + 7.), .17, max(walkD, walkX));
    surface = mix(surface, .062 + .014 * noise(q * 1.1), road);
    surface += .4 * max(stripe(abs(d), .11, w.x, ${real(BLOCK)}) * step(.5, fract(q.y / 9.)) * mainD, stripe(abs(x), .11, w.y, ${real(AVENUE)}) * step(.5, fract(q.x / 9.)) * mainX);
    vec3 lit = tone * (lightD * (.8 + 1.1 * mainD) + lightX * (.8 + 1.1 * mainX)) * surface * (.35 + .65 * city) * 5.2 * beat;
    // Light from yards and car parks, and from shops along the main streets.
    lit += mix(tone, vec3(1., .78, .50), .6) * (.016 + .08 * city * city) * noise(q / 23.) * noise(q / 7. + 3.) * (1. - road) * (1. + .8 * sound.g);
    lit += vec3(1., .72, .42) * .16 * city * city * (walkD * mainD * (1. - roadD) + walkX * mainX * (1. - roadX)) * (.4 + .9 * noise(q / 5.));
    return vec3(surface) * dim * .9 + lit;
  }

  vec3 airport(vec3 c) {
    float d = uCamera + vAhead, side = abs(q.y);
    bool first = d < uEnd * .5;
    // Metres from the start of the runway and to its end.
    vec2 run = first ? vec2(d - ${FROM_0}, ${TO_0} - d) : vec2(d - uEnd - ${FROM_1}, ${TO_1} - d + uEnd);
    float hand = first ? -1. : 1., strip = stripe(side, 30., w.y, 1e4) * step(0., run.x) * step(0., run.y);
    float taxiway = stripe(abs(q.y - hand * 150.), 10., w.y, 1e4) * step(60., run.x) * step(60., run.y);
    float apron = stripe(abs(q.y - hand * 280.), 42., w.y, 1e4) * step(380., run.x) * step(run.x, 1600.);
    // Paint: the dashes in the middle, the threshold, where to touch down, the edges.
    float paint = stripe(abs(mod(run.x, 50.) - 25.), 15., w.x, 50.) * stripe(side, .45, w.y, 1e4);
    paint += step(8., run.x) * step(run.x, 46.) * step(3., side) * step(side, 27.) * step(.5, fract(side / 3.6));
    paint += step(300., run.x) * step(run.x, 345.) * step(9., side) * step(side, 15.);
    paint += (step(150., run.x) * step(run.x, 172.) + step(450., run.x) * step(run.x, 472.)) * step(9., side) * step(side, 18.) * step(.4, fract(side / 3.));
    paint += stripe(abs(side - 29.), .45, w.y, 1e4);
    float rubber = exp(-square((side - 5.) / 3.2)) * smoothstep(150., 420., run.x) * smoothstep(1100., 500., run.x);
    float surface = mix(.055 + .014 * noise(q * 3.1) + .012 * noise(q * vec2(.33, 2.7)) - .030 * rubber, .62, sat(paint) * .85);
    // Lights at the edges and in the middle, and the plane's own on the ground ahead.
    float u = mod(run.x + 25., 50.) - 25., v = mod(run.x + 12.5, 25.) - 12.5;
    float lights = pool(u * u + (side - 31.) * (side - 31.), 2.4) * 2.2 + pool(v * v + side * side, 1.) * .5;
    vec3 nose = vec3(1., .93, .82) * exp(-square((vAhead - 34.) / 26.) - square(q.y / 11.)) * .95 * smoothstep(60., 8., uEye.y);
    vec3 grass = vec3(.050, .066, .030) * (.7 + .5 * noise(q * .4)), flood = vec3(1., .90, .74);
    c = mix(grass * (dim + flood * .02), c, smoothstep(860., 900., side));
    c = mix(c, vec3(surface) * (dim * 1.3 + vec3(1., .88, .70) * lights + nose), strip);
    c = mix(c, vec3(.07) * (dim + flood * .12), taxiway);
    float mast = mod(run.x + 17. - 420., 34.) - 17., off = q.y - hand * 268.;
    return mix(c, vec3(.13) * (dim + flood * pool(mast * mast + off * off, 22.) * 2.6), apron);
  }

  // Water: the city upside down, broken by small waves.
  vec3 waves() {
    vec3 v = normalize(vWorld - uEye);
    float t = uTime, down = sat(-v.y);
    vec2 n = vec2(noise(q * .11 + vec2(t * .5, t * .31)) - .5, noise(q * .13 + vec2(-t * .42, t * .5) + 40.) - .5);
    n += .6 * vec2(noise(q * .37 + vec2(t * 1.1, 0.)) - .5, noise(q * .41 - vec2(0., t * 1.2) + 9.) - .5);
    n *= exp(-far / 2600.);
    float ripple = noise(q * vec2(.10, .018) + vec2(t * .35, 0.)) + .6 * noise(q * vec2(.33, .05) - vec2(t * .6, 3.)) - .8;
    ripple *= exp(-far / 4200.);
    // Every light is drawn out towards the viewer.
    vec2 uv = gl_FragCoord.xy / uRes;
    float smear = (.060 + .075 * sat(-v.y * 1.6)) * (1. + 1.6 * sound.r), sum = 0.;
    vec3 mirrored = vec3(0.);
    for (int i = 0; i < 16; i++) {
      float s = (float(i) - 1.5 + ripple * 1.3) / 14., share = exp(-max(s, 0.) * 2.3) * (s < 0. ? .6 : 1.);
      vec2 p = uv + vec2(n.x * .006, s * smear);
      if (p.y > .998) break;
      mirrored += min(texture(uMirror, p).rgb, vec3(2.6)) * share; sum += share;
    }
    mirrored *= (.25 + 1.15 * sat(.5 + ripple * 1.5)) / max(sum, .001);
    float shine = min(1., 2.2 * (.03 + .97 * pow(1. - sat(-v.y + n.y * .12), 5.)));
    vec3 deep = vec3(.0014, .0027, .0040) * (1. + 20. * dot(dim, vec3(1.)));
    return mix(deep, mirrored, shine) + mirrored * .05 + (skyColor(vec3(0., .35, -1.)) + domes(vec3(0., .02, -1.)) * .3) * shine * .25;
  }

  void main() {
    q = vPlace;
    w = clamp(vec2(length(vec2(dFdx(q.x), dFdy(q.x))), length(vec2(dFdx(q.y), dFdy(q.y)))), 1e-3, 1e4);
    wide = max(w.x, w.y); far = length(vWorld - uEye);
    vec4 mask = maskAt(q), land = landAt(vAhead);
    float inside = smoothstep(${real(WIDE)}, ${real(WIDE - 260)}, abs(q.y));
    mask.g *= inside; mask.r *= mix(1., step(.5, mask.b), 1. - inside);
    sound = heard(vec2(vAhead, q.y)); beat = .62 + 1.75 * sound.r * sound.r;
    tone = lampTone(int(land.w + .5), mask.a); dim = ambient();

    float shore = (noise(q * .031) + .5 * noise(q * .09) - .75) * .16 * (1. - smoothstep(0., .05, abs(mask.r - .5) - .42));
    float water = smoothstep(.46, .46 + max(.03, wide * .0006), mask.r + shore), built = smoothstep(.02, .12, mask.g);
    vec3 c = country();
    if (built > 0.) {
      float over;
      c = mix(c, streets(mask.g, mask.b, over), built);
      water *= 1. - over;
    }
    float side = q.y - routeAside(uCamera + vAhead);
    if (abs(side) < 37. && smoothstep(.12, .52, land.y) <= .5) {
      float away = abs(side) - 22.;
      vec3 verge = vec3(.030, .034, .020) * (.55 + .9 * noise(q * .21)) * (dim + tone * (.10 + .55 * land.z * pool(away * away, 11.)) * 1.9 * beat);
      c = mix(verge, motorway(vec2(q.x, side), w, mix(tone, vec3(1., .74, .46), .3), 2.5 * beat, land.z) + .05 * dim, stripe(abs(side), 22.5, w.y, 1e4));
    }
    if (uAirport > .5) c = airport(c);
    if (water > .001) c = mix(c, waves(), water);
    color = vec4(min(throughAir(c, vWorld), vec3(24.)), 1.);
  }
`;

// ── Buildings ────────────────────────────────────────────────────────────────

export const BOX_VERTEX = `${COMMON} ${MASK}
  in vec3 corner, normal;
  in vec4 spot, body;                     // place, side, depth, width; height, foot, seed, kind
  uniform float uStart;
  out vec3 vWorld, vNormal;
  out vec2 vFace, vPlace;                 // metres on the wall or roof, and on the route
  flat out vec4 vBody, vArea;             // seed, kind, height, foot; how dense, tone, town, loudness
  flat out vec3 vTone, vSound;
  flat out int vCity;
  void main() {
    float ahead = spot.x + uStart, distance = length(vec2(ahead, spot.y));
    // Small buildings are left out where they would be smaller than a pixel.
    float size = body.x + body.y > 38. ? 1e4 : body.x + max(spot.z, spot.w) * .4;
    if (distance > size * 620. + 400.) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vec2 at = vec2(ahead + corner.x * spot.z, spot.y + corner.z * spot.w);
    float height = body.y + (corner.y + .5) * body.x;
    vWorld = toWorld(at, height); vNormal = normal; vPlace = vec2(at.x - uStart, at.y);
    vFace = abs(normal.x) > .5 ? vec2((corner.z + .5) * spot.w, height) : abs(normal.z) > .5 ? vec2((corner.x + .5) * spot.z, height) : corner.xz * spot.zw;
    vec4 land = landAt(ahead), mask = maskAt(spot.xy);
    vCity = int(land.w + .5); vBody = vec4(body.zw, body.xy); vArea = vec4(mask.g, mask.a, land.z, land.x);
    vTone = lampTone(vCity, mask.a); vSound = heard(vec2(ahead, spot.y));
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  }
`;

export const BOX_FRAGMENT = `${COMMON} ${ROAD}
  in vec3 vWorld, vNormal;
  in vec2 vFace, vPlace;
  flat in vec4 vBody, vArea;
  flat in vec3 vTone, vSound;
  flat in int vCity;
  out vec4 color;

  float seed, kind, tall, foot, hit, bright;
  vec2 w;                                 // metres a pixel covers
  vec3 dim, glow;

  vec3 bridge() {
    if (vNormal.y > .5) return motorway(vPlace, w, mix(vTone, vec3(1., .78, .52), .4), 3.2 * (1. + .9 * hit), 1.) + .05 * dim;
    return vec3(.10) * (dim + vTone * .10) + colorOf(vCity) * .5 * stripe(abs(vFace.y - foot - 1.8), .35, w.y, 40.) * (1. + 2. * hit);
  }
  // Pylons, lit from below.
  vec3 steel() {
    float light = .18 + 1.1 * exp(-(vFace.y - 30.) / 60.) * step(28., vFace.y) + .35;
    vec3 lamps = mix(vec3(1., .80, .56), colorOf(vCity), .35) * light * (.75 + .7 * hit) * step(24., tall + foot) * .62;
    return vec3(.16, .155, .15) * (dim * .8 + lamps) * (vNormal.z > .5 ? 1. : .38);
  }
  vec3 roof() {
    if (kind < .5) return vec3(.075, .050, .040) * (glow * 1.3 + vTone * .05);
    float a = (.05 + .07 * random(seed * 91.7)) * (.75 + .5 * noise(vFace * .22 + seed * 70.));
    float plant = step(.80, random(floor(vFace / vec2(7., 6.)) + seed * 31.)) * step(kind, 3.5);
    a = mix(a, .15, plant * (1. - smoothstep(3., 9., max(w.x, w.y))));
    return vec3(a, a * .98, a * .95) * (glow * 1.5 + vTone * .055 * bright * (1. + hit));
  }

  vec3 walls() {
    float office = step(1.5, kind) * step(kind, 3.5), glass = step(2.5, kind) * step(kind, 3.5), hall = step(3.5, kind);
    // Windows, by floors and rooms. Where they are too small to see, several share one.
    vec2 room = vec2(glass > .5 ? 3.1 : mix(2.7 + 1.4 * random(seed * 13.), 3.2, office), mix(3.05, 3.9, office));
    if (hall > .5) room = vec2(7., 5.);
    vec2 g = vec2(vFace.x, vFace.y - foot) / room, px = w / room, group = exp2(max(vec2(0.), ceil(log2(px * 2.4))));
    float many = group.x * group.y, wall = seed * 517.3 + 11. * dot(vNormal, vec3(3., 0., 7.));
    g /= group; px /= group;
    vec2 id = floor(g), p = fract(g), open = mix(vec2(.46, .52), mix(vec2(.74, .60), vec2(.93, .74), glass), office);
    if (hall > .5) open = vec2(.55, .35);
    open = mix(1. - pow(1. - open, 1. / group), vec2(.96), step(1.5, group) * .8);
    vec2 soft = max(px * .6, vec2(.02)), pane = smoothstep(.5 - open * .5 - soft, .5 - open * .5 + soft, p) * (1. - smoothstep(.5 + open * .5 - soft, .5 + open * .5 + soft, p));
    float window = pane.x * pane.y;

    // Who is still up: flats at random, offices by the floor, more with the melody.
    float busy = random(seed * 53.), late = step(.80, random(vec2(id.y * group.y, wall) + floor(id.x * group.x / 5.) * 3.7)) * step(.25, busy);
    float share = hall > .5 ? .35 : mix(.13 + .16 * busy, .03 + .10 * busy + .55 * late, office), want = share * (.62 + .95 * vSound.g) + .02;
    float h = random(id + wall + many), on = many > 1.5 ? want * mix(1., .10 + 2.7 * h * h, 1. / sqrt(sqrt(many))) : smoothstep(h - .07, h + .07, want);
    float warm = random(id * 1.7 + wall + 3.);
    vec3 home = mix(vec3(1., .60, .26), vec3(1., .82, .58), warm), desk = mix(vec3(1., .86, .66), vec3(.80, .92, 1.), step(.45, random(seed * 77.) + .25 * (warm - .5)));
    vec3 lamp = hall > .5 ? vec3(1., .88, .68) : mix(home, desk, office);
    float inside = many > 1.5 ? .42 * mix(.45, .72, office) : (.16 + 1.05 * pow(random(id + wall + 9.), 2.2)) * (.55 + .6 * p.y);
    vec3 light = lamp * on * window * inside * .62;
    // Hats: a few windows that flicker like screens.
    light += vec3(.55, .75, 1.) * step(.965, random(id * 3.1 + wall)) * window * vSound.b * vSound.b * .9;

    float rise = vFace.y;
    vec3 street = vTone * (1.05 * exp(-rise / 7.) + .16 * exp(-rise / 38.) + .045 * exp(-rise / 210.)) * bright * (vNormal.z > .5 ? 1.15 : .75) * (1. + .9 * hit) * .55;
    vec3 c = vec3(mix(.11 + .08 * random(seed * 5.), .035, glass)) * (glow + street) * (1. - window * .6) + light;
    if (glass > .5) c += domes(vec3(0., .05, -1.)) * .03 * (.4 + .6 * rise / (foot + tall));
    c *= .86 + .28 * step(.5, fract(vFace.x / 6.2 + seed * 9.));

    // Shop fronts.
    float shop = random(vec2(floor(vFace.x / 7.), wall)), shops = step(foot, .5) * step(.35, vArea.x) * step(.5, kind) * (1. - hall);
    vec3 sign = mix(vec3(1., .80, .52), mix(colorOf(vCity), vec3(.9, .3, .35), step(.5, fract(shop * 7.))), step(.72, shop));
    c += shops * sign * stripe(abs(rise - 2.), 1.5, w.y, 400.) * (.25 + .9 * shop) * .8;

    // Towers wear light: a strip up every corner, as high as their part of the sound.
    if (foot + tall > 70. && office > .5) {
      float band = random(seed * 3.7), level = band < .34 ? vSound.r : band < .67 ? vSound.g : vSound.b, top = foot + tall, lit = top * sat(.10 + .95 * level);
      float corner = stripe(vFace.x, .55, w.x, 60.), rows = stripe(abs(mod(rise, room.y * 4.) - room.y * 2.), .28, w.y, room.y * 4.) * step(.5, random(seed * 19.));
      vec3 accent = mix(colorOf(vCity), vec3(1.), .12);
      c += accent * (corner * 1.5 + rows * .55) * smoothstep(lit + 9., lit - 9., rise) * (.30 + 1.7 * level) * step(.52, random(seed * 41.));
      c += accent * smoothstep(top - 9., top - 7., rise) * step(.74, random(seed * 23.)) * (.12 + .8 * vSound.g) * (.35 + .65 * window);
    }
    return c;
  }

  void main() {
    seed = vBody.x; kind = vBody.y; tall = vBody.z; foot = vBody.w;
    hit = vSound.r * vSound.r; bright = .35 + .65 * vArea.x; dim = ambient();
    glow = dim * (vNormal.y > .5 ? 1. : .62) + vTone * .010 * vArea.x;
    w = clamp(vec2(length(vec2(dFdx(vFace.x), dFdy(vFace.x))), length(vec2(dFdx(vFace.y), dFdy(vFace.y)))), 1e-3, 1e3);
    vec3 c = kind > 5.5 ? bridge() : kind > 4.5 ? steel() : vNormal.y > .5 ? roof() : walls();
    color = vec4(min(throughAir(c, vWorld), vec3(24.)), 1.);
  }
`;

// ── Lamps and traffic ────────────────────────────────────────────────────────

const HIDE = 'gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; return;';
export const LAMP_VERTEX = `${COMMON} ${MASK}
  in vec3 position;                       // place, side, height
  in vec4 lamp;                           // kind, power, rank, seed
  uniform float uStart;
  out vec3 vLight;
  void main() {
    vec2 q = vec2(position.x + uStart, position.y);
    vec4 at = viewMatrix * vec4(toWorld(q, position.z + .2), 1.);
    float distance = length(at.xyz), kept = 1.18 - .80 * smoothstep(4000., 21000., distance), seen = smoothstep(0., .10, kept - lamp.z);
    if (seen <= 0. || at.z > -.5) { ${HIDE} }
    vec4 land = landAt(q.x), mask = maskAt(position.xy);
    int kind = int(lamp.x + .5), city = int(land.w + .5);
    vec3 sound = heard(q), tone = lampTone(city, mask.a), c = tone;
    // Those that stay on in the distance shine for the others too.
    float power = lamp.y / min(1., kept), size = .62, n = lamp.w, hit = sound.r * sound.r;
    if (kind <= 1) {
      if (n > .93) c = mix(vec3(.8, .92, 1.), tone, .3);
      // Traffic lights and signs along the main streets.
      if (kind == 1 && n < .10 && mask.g > .45) { c = n < .03 ? vec3(1., .16, .12) : n < .06 ? vec3(.2, .95, .55) : colorOf(city) * 1.3; power *= .8; }
      power *= .60 + 2.3 * hit;
    }
    else if (kind == 2) c = vec3(1., .72, .42);
    else if (kind == 3) { c = vec3(1., .07, .03); power *= .35 + 1.6 * pow(.5 + .5 * sin(uTime * 2.1 + n * 6.28), 4.); size = .9; }
    else if (kind == 4) { c = vec3(.92, .97, 1.); power *= 1.1; }
    else if (kind == 5) { c = mix(colorOf(city), vec3(1.), .45); power *= .45 + 3.2 * hit; }
    else if (kind == 7) { c = vec3(1., .93, .80); power *= .9 + .8 * sound.r; size = .35; }
    else if (kind == 8) { c = vec3(.15, 1., .45); size = .35; }
    else if (kind == 9) { c = vec3(1., .10, .05); size = .35; }
    else if (kind == 10) { c = vec3(1., .62, .16); power *= .9 + .8 * sound.r; size = .35; }
    else { c = vec3(.16, .32, 1.); size = .3; }
    // Far lamps twinkle in the warm air above the streets, more with the hats.
    power *= 1. + .55 * smoothstep(1500., 9000., distance) * sin(uTime * (7. + 9. * n) + n * 90.) * (.35 + .9 * sound.b);
    float px = size * uLens / distance, radius = clamp(px, 1.05 * uPixel, (kind >= 7 ? 3.6 : 9.) * uPixel);
    vLight = c * min(power * pow(1100. / max(distance, 60.), 1.45) * 2.1, 16.) * seen * exp(-distance / uHaze) * mix(1., .55, step(1.5 * uPixel, px));
    gl_PointSize = radius * 4.;
    gl_Position = projectionMatrix * at;
  }
`;
export const LAMP_FRAGMENT = `
  precision highp float;
  in vec3 vLight;
  out vec4 color;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float d = dot(p, p);
    if (d > 1.) discard;
    color = vec4(vLight * (exp(-d * 7.) - .0009), 1.);
  }
`;

// The same cars drive through every stretch, so one that leaves it enters the next.
const TRAFFIC = `
  in vec4 car;                            // place, lane, 1 for a cross street, speed
  in vec2 look;                           // seed, rank
  uniform float uStart, uAirport;
  float ways, onRoad, fast;               // direction, whether it is there, whether it is on the motorway
  float height;
  // Where the car is, and whether there is enough traffic for it.
  vec2 drive() {
    float gone = car.w * uTime;
    ways = sign(car.w); fast = car.z < .5 ? step(abs(car.y), 24.) : 0.;
    vec2 q = car.z < .5 ? vec2(mod(car.x + gone, ${real(STRETCH)}), car.y) : vec2(car.y, mod(car.x + gone, ${real(2 * WIDE)}) - ${real(WIDE)});
    q.y += fast * routeAside(uCamera + uStart + q.x);
    vec4 mask = maskAt(q), land = landAt(q.x + uStart);
    onRoad = smoothstep(0., .06, (fast > .5 ? .30 + .55 * land.x * land.z + .1 * land.z : mask.g * 1.05) - look.y);
    if (fast < .5) onRoad *= step(mask.b, .4) * step(.12, mask.g) * (car.z < .5 ? step(mask.r, .45) : 1.) * (1. - step(.5, uAirport) * step(abs(q.y), 900.));
    height = fast > .5 ? routeDeck(land.y) : 0.;
    return q;
  }
`;
export const CAR_VERTEX = `${COMMON} ${MASK} ${TRAFFIC}
  out vec3 vLight;
  void main() {
    vec2 q = drive();
    q.x += uStart;
    vec4 at = viewMatrix * vec4(toWorld(q, height + 1.1), 1.);
    if (onRoad <= 0. || at.z > -1.) { ${HIDE} }
    // Headlamps come towards us, tail lamps go away; cross streets show some of both.
    vec3 head = mix(vec3(1., .90, .72), vec3(.84, .93, 1.), step(.6, look.x)), tail = vec3(1., .055, .02), sound = heard(q);
    bool along = car.z < .5;
    float distance = length(at.xyz), power = along ? ways > 0. ? 1.15 : 1.25 : .55;
    power *= .7 + 2.1 * sound.r * sound.r;
    vLight = mix(head, tail, along ? step(0., ways) : .35) * min(power * 2.2 * pow(1100. / max(distance, 60.), 1.4), 14.) * onRoad * exp(-distance / uHaze);
    gl_PointSize = clamp(.55 * uLens / distance, uPixel, 6. * uPixel) * 4.;
    gl_Position = projectionMatrix * at;
  }
`;
// What a car does to the road: a pool of light in front, two red dots behind.
export const BEAM_VERTEX = `${COMMON} ${MASK} ${TRAFFIC}
  in vec2 corner;
  out vec2 vAt;
  out float vSeen;
  flat out float vPaint;
  void main() {
    vec2 q = drive();
    vAt = vec2(corner.x * 20. + 6., corner.y * 4.2); vPaint = look.x;
    q += car.z < .5 ? vec2(vAt.x * ways, vAt.y) : vec2(vAt.y, vAt.x * ways);
    vec4 at = viewMatrix * vec4(toWorld(vec2(q.x + uStart, q.y), height + .25), 1.);
    vSeen = onRoad * smoothstep(5200., 2400., length(at.xyz));
    if (vSeen <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
    at.xyz *= .9985;
    gl_Position = projectionMatrix * at;
  }
`;
export const BEAM_FRAGMENT = `
  precision highp float;
  in vec2 vAt;
  in float vSeen;
  flat in float vPaint;
  out vec4 color;
  void main() {
    float x = vAt.x - 2.2, y = vAt.y / (1.1 + .10 * max(x, 0.)), reach = smoothstep(0., 2.5, x) * exp(-x / 8. - y * y);
    vec2 b = abs(vAt) - vec2(2.1, .85), t = vec2(vAt.x + 2.3, abs(vAt.y) - .65);
    float body = 1. - smoothstep(-.1, .25, max(b.x, b.y));
    vec3 c = vec3(1., .88, .68) * reach * .30 + vec3(1., .08, .03) * exp(-dot(t, t) * 3.) * 1.1 + body * vec3(.030, .032, .036) * (.5 + vPaint);
    color = vec4(c * vSeen, 1.);
  }
`;

/** Light shows: beams that rise from the towers when the music drops back in. */
export const SHOW_VERTEX = `${COMMON}
  in vec2 corner;
  in vec4 mast;                           // place ahead, side, height, seed
  uniform float uShow;
  out vec2 vAt;
  flat out vec3 vLight;
  void main() {
    float n = mast.w, distance;
    vec3 foot = toWorld(mast.xy, mast.z), way = normalize(vec3(.55 * sin(uTime * (.35 + .3 * n) + n * 40.), uFlip, .40 * cos(uTime * (.28 + .25 * n) + n * 17.)));
    vec4 a = viewMatrix * vec4(foot, 1.), b = viewMatrix * vec4(foot + way * (900. + 500. * n), 1.), p = mix(a, b, corner.y);
    vec2 d = normalize(b.xy / -b.z - a.xy / -a.z + 1e-5);
    p.xy += vec2(-d.y, d.x) * corner.x * mix(3., 30., corner.y);
    distance = length(a.xyz); vAt = corner;
    vLight = mix(colorOf(int(landAt(mast.x).w + .5)), vec3(1.), .35) * uShow * .20 * exp(-distance / uHaze) * smoothstep(200., 900., distance) * (.5 + .9 * pulse(.02 + n * .1).r);
    gl_Position = projectionMatrix * p;
  }
`;
export const SHOW_FRAGMENT = `
  precision highp float;
  in vec2 vAt;
  flat in vec3 vLight;
  out vec4 color;
  void main() {
    float y = clamp(vAt.y, 0., 1.);
    color = vec4(vLight * exp(-vAt.x * vAt.x * 5.) * pow(max(1. - y, 1e-4), 1.7) * smoothstep(0., .02, y), 1.);
  }
`;

// ── Sky and cloud ────────────────────────────────────────────────────────────

export const SCREEN_VERTEX = `
  in vec2 corner;
  out vec2 vUv;
  void main() { vUv = corner * .5 + .5; gl_Position = vec4(corner, 1., 1.); }
`;
const VIEW_RAY = 'uniform mat4 uRay; vec3 rayAt(vec2 uv) { vec4 p = uRay * vec4(uv * 2. - 1., 1., 1.); return normalize(p.xyz / p.w); }';
export const SKY_FRAGMENT = `${COMMON} ${VIEW_RAY}
  in vec2 vUv;
  uniform float uHeader;
  out vec4 color;
  void main() {
    vec3 d = rayAt(vUv);
    d.y *= uFlip;
    if (d.y < -.0005) { vec3 level = normalize(vec3(d.x, 0., d.z)); color = vec4(skyColor(level) + domes(level), 1.); return; }
    vec2 g = vec2(atan(d.x, -d.z), asin(d.y)) * 190., id = floor(g), at = g - id - .5 - .35 * (vec2(random(id + 5.), random(id + 9.)) - .5);
    float h = random(id + 31.), size = pow(random(id + 77.), 7.), star = exp(-dot(at, at) * mix(190., 60., size)) * step(.86, h) * (.10 + 1.8 * size);
    star *= smoothstep(.015, .16, d.y) * (1. - uDawn) * (1. - .7 * uDusk) * (1. + .8 * pulse(h * .2).b * sin(uTime * 9. + h * 400.));
    star *= mix(1., smoothstep(.085, .125, 1. - vUv.y), uHeader);   // none behind the header
    color = vec4(skyColor(d) + domes(d) + mix(vec3(.75, .85, 1.), vec3(1., .86, .7), random(id + 3.)) * star * .55, 1.);
  }
`;

/** Low cloud, lit from below by whatever city lies under it. The alpha is how much
 * of what is behind it still shows. */
export const CLOUD_FRAGMENT = `${COMMON} ${VIEW_RAY}
  in vec2 vUv;
  uniform sampler2D uNoise;
  uniform vec2 uDrift;
  uniform float uBase, uThick, uClear;
  out vec4 color;
  float density(vec3 p) {
    vec2 q = vec2(p.x, -p.z) / 9000. + uDrift + vec2(uTime * .00035, 0.);
    float n = texture(uNoise, q).r * .50 + texture(uNoise, q * 3. + .13).r * .27 + texture(uNoise, q * 7. + .37).r * .17;
    n += texture(uNoise, q * 19. + vec2(.71, p.y * .0011)).r * .13 + texture(uNoise, q * 47. + vec2(.2, -p.y * .003)).r * .075 - .06;
    vec4 land = landAt(-p.z);
    // Thick over the country, thin over the cities.
    float layer = smoothstep(uBase, uBase + uThick * .3, p.y) * smoothstep(uBase + uThick, uBase + uThick * .45, p.y), cover = mix(.43, .10, smoothstep(.05, .7, land.z)) - .10 * land.x * land.z;
    return sat((n - (1. - cover) * .78) * 7.5) * layer * uClear;
  }
  void main() {
    vec3 d = rayAt(vUv);
    float a = (uBase - uEye.y) / d.y, b = (uBase + uThick - uEye.y) / d.y, near = max(0., min(a, b)), end = max(a, b);
    if (d.y < 0.) end = min(end, -uEye.y / d.y);
    end = min(end, near + 7000.);
    color = vec4(0., 0., 0., 1.);
    if (end <= near || near > 32000.) return;
    const int STEPS = 20;
    float size = (end - near) / float(STEPS), shift = mix(fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), .5, smoothstep(40., 260., size));
    for (int i = 0; i < STEPS; i++) {
      float t = near + size * (float(i) + shift);
      vec3 p = uEye + d * t;
      float n = density(p) * (1. - smoothstep(9000., 20000., t));
      if (n <= .002) continue;
      vec4 land = landAt(-p.z);
      float up = (p.y - uBase) / uThick, moon = exp(-2.4 * density(p + vec3(-55., 48., -40.)) - .9 * density(p + vec3(-150., 120., -110.))), kick = heard(vec2(-p.z, p.x)).r;
      vec3 light = lampTone(int(land.w + .5), .5) * land.z * (.15 + .85 * land.x) * exp(-square(p.x / 3800.)) * (1.15 - .9 * up) * .30 * (1. + .8 * kick * kick);
      light += vec3(.024, .029, .040) * moon * (1. - uDusk * .5) + (ambient() - uDawn * .10) * 1.6 * (.35 + .9 * up);
      light += uDawn * (vec3(.42, .17, .085) * moon * (.25 + .75 * up) + vec3(.05, .035, .045));
      float share = 1. - exp(-n * size * .0085);
      color.rgb += color.a * share * throughAir(light, p);
      color.a *= 1. - share;
      if (color.a < .02) break;
    }
  }
`;
export const CLOUD_BLUR = `
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uImage;
  uniform vec2 uStep;
  out vec4 color;
  void main() {
    color = vec4(0.);
    for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) color += texture(uImage, vUv + vec2(i, j) * uStep) * (3. - float(abs(i))) * (3. - float(abs(j)));
    color /= 81.;
  }
`;
export const CLOUD_OVER = `
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uImage, uCloud;
  out vec4 color;
  void main() { vec4 cloud = texture(uCloud, vUv); color = vec4(texture(uImage, vUv).rgb * cloud.a + cloud.rgb, 1.); }
`;

// ── Lens ─────────────────────────────────────────────────────────────────────

export const HALVES = 6;                  // ever smaller copies of the picture behind its glow
/** A copy at half the size. The first one tames single bright points. */
export const HALF = `
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uImage;
  uniform vec2 uStep;
  uniform float uFirst;
  out vec4 color;
  vec3 at(float x, float y) {
    vec3 c = min(texture(uImage, vUv + vec2(x, y) * uStep).rgb, vec3(40.));
    return uFirst > .5 ? c / (1. + max(c.r, max(c.g, c.b)) * .12) : c;
  }
  void main() {
    vec3 c = at(0., 0.) * .125 + (at(-1., -1.) + at(1., -1.) + at(-1., 1.) + at(1., 1.)) * .125;
    c += (at(-2., 0.) + at(2., 0.) + at(0., -2.) + at(0., 2.)) * .0625 + (at(-2., -2.) + at(2., -2.) + at(-2., 2.) + at(2., 2.)) * .03125;
    color = vec4(c, 1.);
  }
`;
/** The finished picture: glow around the lights, exposure, grain, and shade behind
 * the text. \`uHead\` is how bright the picture stays behind the header, \`uFoot\`
 * where it fades out above the text at the bottom and what is left of it there. */
export const LENS = `
  precision highp float;
  in vec2 vUv;
  uniform sampler2D uImage, uHalves[${HALVES}];
  uniform float uBloom, uSeed, uHead;
  uniform vec2 uFoot;
  out vec4 color;
  float random(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  void main() {
    vec3 c = texture(uImage, vUv).rgb;
    c += uBloom * (texture(uHalves[0], vUv).rgb * .30 + texture(uHalves[1], vUv).rgb * .24 + texture(uHalves[2], vUv).rgb * .18
      + texture(uHalves[3], vUv).rgb * .13 + texture(uHalves[4], vUv).rgb * .09 + texture(uHalves[5], vUv).rgb * .06);
    vec2 middle = (vUv - .5) * vec2(1., .8);
    float y = 1. - vUv.y;
    c *= 1. - .84 * dot(middle, middle);
    c *= mix(1., uFoot.y, smoothstep(uFoot.x, uFoot.x + .10, y));
    c *= mix(uHead, 1., smoothstep(0., .115, y)) * mix(1., smoothstep(.085, .155, y), clamp((.42 - uHead) / .42, 0., 1.));
    c = max(c, 0.) * 1.5;
    c = pow(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), vec3(1. / 2.2));
    color = vec4(c + (random(gl_FragCoord.xy + uSeed) + random(gl_FragCoord.xy * 1.3 + uSeed + 7.) - 1.) * .0085, 1.);
  }
`;
