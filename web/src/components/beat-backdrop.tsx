import { useEffect, useRef, useState, type RefObject } from "react";
import { approach, useFrame } from "../lib/use-frame";
import { quietSignal, type BeatSignal } from "../lib/beat-signal";

/**
 * The cover behind the whole screen (a WebGL shader): the art itself, huge, soft and
 * slowly turning like liquid, with its main colours drifting over it as light. Dark
 * covers get their shadows lifted and more of the light, so there's always colour.
 * With the music it comes alive: the flow quickens with the energy, everything
 * breathes in toward the cover and brightens on each kick, and strong hits send a
 * soft wave of light out from the cover, bending the art as it passes. It leans a
 * little with the pointer, for depth. Falls back to a plain blurred cover where
 * WebGL, or reading the cover's pixels, isn't possible.
 */
export function BeatBackdrop({
  artwork,
  signal,
  focus,
  ghost = false,
  live = true,
  className,
}: {
  artwork: string;
  signal: RefObject<BeatSignal>;
  /** Moves with the music; false while another song than this cover's plays. */
  live?: boolean;
  /** The element the light comes from (the cover); none: from high in the middle. */
  focus: () => HTMLElement | null;
  /** Shows the cover itself, large and soft, behind its element (on the song's page). */
  ghost?: boolean;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const gl = useRef<Scene | null>(null);
  const [fallback, setFallback] = useState(false);
  const [ready, setReady] = useState(false);

  const state = useRef({
    t: 37, // the flow's clock: runs faster with the music
    kick: 0, // the beat on a spring: it swells and settles, never snaps
    kickVel: 0,
    beatIn: 0,
    pulse: 0, // the beat's average over a few, for the flow's pace
    energy: 0,
    high: 0,
    on: 0,
    lastRaw: 0,
    sinceHit: 1e3,
    ripples: Array.from({ length: RIPPLES }, () => [99, 0]) as [number, number][],
    focus: [0.22, 0.6] as [number, number],
    target: [0.22, 0.6] as [number, number],
    lean: [0, 0] as [number, number],
    leanTo: [0, 0] as [number, number],
    ghost: 0,
  });

  // Set up the shader, then the cover as a texture once it loads.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const scene = createScene(el);
    if (!scene) {
      setFallback(true);
      return;
    }
    gl.current = scene;
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!alive) return;
      if (scene.setCover(img)) setReady(true);
      else setFallback(true);
    };
    img.onerror = () => alive && setFallback(true);
    img.src = artwork;
    const lost = (e: Event) => {
      e.preventDefault();
      setFallback(true);
    };
    el.addEventListener("webglcontextlost", lost);
    return () => {
      alive = false;
      el.removeEventListener("webglcontextlost", lost);
      scene.dispose();
      gl.current = null;
    };
  }, [artwork]);

  // Render at a fraction of the size: it's all soft colour, and CSS scales it up smoothly.
  const visible = useRef(true);
  useEffect(() => {
    const el = canvas.current;
    if (!el || fallback) return;
    const size = () => {
      const r = el.getBoundingClientRect();
      const k = Math.min(0.5, 720 / Math.max(1, r.width));
      el.width = Math.max(2, Math.round(r.width * k));
      el.height = Math.max(2, Math.round(r.height * k));
      place();
    };
    // Where the cover sits, as a point in the canvas (0–1, y up): layout and scroll
    // move it, and so does a change of page (checked a few times a second).
    const place = () => {
      const f = focus();
      const a = el.getBoundingClientRect();
      if (!a.width || !a.height) return;
      if (!f) {
        state.current.target = [0.5, 0.78];
        return;
      }
      const b = f.getBoundingClientRect();
      state.current.target = [
        (b.left + b.width / 2 - a.left) / a.width,
        1 - (b.top + b.height / 2 - a.top) / a.height,
      ];
    };
    // The pointer, -0.5–0.5 from the middle of the screen: the backdrop leans after it.
    const move = (e: PointerEvent) => {
      state.current.leanTo = [
        e.clientX / window.innerWidth - 0.5,
        0.5 - e.clientY / window.innerHeight,
      ];
    };
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("pointermove", move, { passive: true });
    const ro = new ResizeObserver(size);
    ro.observe(el);
    const every = window.setInterval(place, 300);
    const io = new IntersectionObserver(([e]) => {
      visible.current = e.isIntersecting;
    });
    io.observe(el);
    size();
    const t = window.setTimeout(place, 900); // after the cover's entrance
    return () => {
      window.removeEventListener("scroll", place);
      window.removeEventListener("pointermove", move);
      ro.disconnect();
      io.disconnect();
      window.clearTimeout(t);
      window.clearInterval(every);
    };
  }, [fallback, focus]);


  useFrame((dt) => {
    const scene = gl.current;
    if (!scene || !ready || !visible.current) return;
    const s = state.current;
    const sig = (live && signal.current) || QUIET;
    const sec = dt / 1000;

    s.on = approach(s.on, sig.on ? 1 : 0, dt, sig.on ? 300 : 900);
    // The kick through a critically damped spring (in small steps, so it stays stable):
    // it eases into each beat and out again, with no jump in speed.
    s.beatIn = approach(s.beatIn, sig.on ? sig.raw : 0, dt, 45);
    const w = 13; // rad/s: about 150 ms to swell
    for (let left = sec; left > 0; left -= 0.008) {
      const h = Math.min(0.008, left);
      s.kickVel += ((s.beatIn - s.kick) * w * w - 2 * w * s.kickVel) * h;
      s.kick = Math.max(0, s.kick + s.kickVel * h);
    }
    s.pulse = approach(s.pulse, s.kick, dt, 900);
    const level = (sig.low * 1.2 + sig.mid + sig.high * 0.6) / 2.8;
    s.energy = approach(s.energy, sig.on ? level : 0, dt, 400);
    s.high = approach(s.high, sig.on ? sig.high : 0, dt, 160);
    // The flow's pace follows the music's level, not each beat, so it never lurches.
    s.t += sec * (0.22 + 0.9 * s.energy + 0.8 * s.pulse);

    // A hit: the beat rising through a threshold, not too soon after the last one.
    s.sinceHit += dt;
    const rising = sig.raw > 0.3 && s.lastRaw <= 0.3;
    if (sig.on && rising && s.sinceHit > 200) {
      // The oldest wave makes room (by then it has all but faded).
      let oldest = 0;
      for (let i = 1; i < s.ripples.length; i++)
        if (s.ripples[i][0] > s.ripples[oldest][0]) oldest = i;
      s.ripples[oldest] = [0, 0.45 + 0.55 * Math.min(1, sig.raw)];
      s.sinceHit = 0;
    }
    s.lastRaw = sig.raw;
    for (let i = 0; i < s.ripples.length; i++) s.ripples[i][0] += sec;

    s.focus[0] = approach(s.focus[0], s.target[0], dt, 200);
    s.focus[1] = approach(s.focus[1], s.target[1], dt, 200);
    s.ghost = approach(s.ghost, ghost ? 1 : 0, dt, 500);
    s.lean[0] = approach(s.lean[0], s.leanTo[0], dt, 900);
    s.lean[1] = approach(s.lean[1], s.leanTo[1], dt, 900);

    scene.draw({
      t: s.t,
      kick: s.kick,
      energy: s.energy,
      high: s.high,
      on: s.on,
      focus: s.focus,
      lean: s.lean,
      ghost: s.ghost,
      ripples: s.ripples,
    });
  });

  if (fallback)
    return (
      <div className={className}>
        <div className="relative size-full overflow-hidden opacity-30">
          {/* Blurred small and scaled up: the same look as a 90 px blur at a fraction of the cost. */}
          <div
            className="absolute left-1/2 top-1/2 h-[10%] w-[10%] -translate-x-1/2 -translate-y-1/2 scale-[10] bg-cover bg-center blur-[9px] saturate-150"
            style={{ backgroundImage: `url(${artwork})` }}
          />
        </div>
      </div>
    );

  return (
    <div className={className}>
      <canvas
        ref={canvas}
        className="size-full transition-opacity duration-[1400ms] ease-out"
        style={{ opacity: ready ? 1 : 0 }}
      />
    </div>
  );
}

/** Waves alive at once: enough that a fast song's waves all run their course. */
const RIPPLES = 12;
const QUIET = quietSignal();

type Frame = {
  t: number;
  kick: number;
  energy: number;
  high: number;
  on: number;
  focus: [number, number];
  lean: [number, number];
  ghost: number;
  ripples: [number, number][];
};

type Scene = {
  setCover: (img: HTMLImageElement) => boolean;
  draw: (f: Frame) => void;
  dispose: () => void;
};

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * .5 + .5;
  gl_Position = vec4(aPos, 0., 1.);
}`;

const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uArt;   // the cover with more of its detail, to be seen as itself
uniform vec2 uRes;
uniform vec2 uFocus;
uniform vec2 uLean;
uniform vec3 uTint;
uniform vec3 uCol[5];
uniform float uShare[5];
uniform float uDark;
uniform float uGhost; // 0–1: the cover itself behind the song  // 0 for a bright cover, 1 for a nearly black one
uniform float uT, uKick, uEnergy, uHigh, uOn;
uniform vec2 uRip[12]; // age (s), strength

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x),
             mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0., a = .5;
  mat2 m = rot(.6) * 2.;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = m * p + 3.1; a *= .5; }
  return v;
}

// The cover's colours as five soft blobs of light drifting over the screen, bent into
// each other like ink in water (c: centred on the screen, in heights).
vec3 lights(vec2 c, float aspect) {
  float t = uT;
  vec2 w = vec2(fbm(c * 1.1 + vec2(3., t * .08)), fbm(c * 1.1 + vec2(8.2, 4.3) - t * .07));
  vec2 cc = c + (w - .5) * (1.1 + .2 * uKick + .3 * uEnergy);
  vec3 acc = vec3(0.);
  float sharp = 0., sum = 0.;
  for (int i = 0; i < 5; i++) {
    float f = float(i);
    vec2 o = vec2(.48 * sin(t * (.11 + f * .023) + f * 2.4),
                  .4 * cos(t * (.09 + f * .031) + f * 1.7)) * vec2(aspect, 1.);
    float r = (.34 + .4 * uShare[i]) * (1. + .1 * uKick);
    vec2 dv = cc - o;
    float g = exp(-dot(dv, dv) / (r * r));
    acc += uCol[i] * g * g;
    sharp += g * g;
    sum += g;
  }
  vec3 col = acc / max(sharp, 1e-4) * (1. - exp(-sum * 1.7));
  return col * (.78 + .44 * fbm(cc * 2.2 + t * .05));  // a silky grain of light and shade
}

// Soft specks of light drifting upward, out of focus like dust in a beam: one in a
// few cells of a grid (in units of scale), swaying and slowly twinkling.
float motes(vec2 c, float scale, float rise, float seed, float soft) {
  vec2 q = c / scale - vec2(0., uT * rise);
  vec2 id = floor(q);
  float h = hash(id + seed);
  if (h > .4) return 0.;
  vec2 o = (vec2(hash(id + seed + 1.7), hash(id + seed + 3.1)) - .5) * .6
         + .12 * vec2(sin(uT * .3 + h * 20.), cos(uT * .25 + h * 13.));
  float r = mix(.05, .13, hash(id + seed + 5.3));
  float disc = smoothstep(r, r * soft, length(fract(q) - .5 - o));
  return disc * (.55 + .45 * sin(uT * (.5 + h * 1.4) + h * 40.));
}

// Aurora: curtains of the cover's own colours hanging from the top of the screen,
// swaying and folding slowly, finely streaked like the real thing. The music sways
// them a little faster and lights them up.
vec3 aurora(vec2 c) {
  vec3 acc = vec3(0.);
  for (int i = 0; i < 3; i++) {
    float f = float(i);
    float x = c.x * (1.1 + f * .4) + uT * (.035 + f * .012) + f * 1.9;
    x += .25 * sin(c.y * 2.3 + uT * .07 + f);   // the folds lean as they fall
    float band = smoothstep(.38, .78, fbm(vec2(x, f * 3.1 + uT * .025)));
    float edge = .05 + .3 * fbm(vec2(x * 1.6, uT * .04 + f * 2.));
    float hang = smoothstep(edge - .45, edge + .35, c.y + .08 * f);
    float streak = .55 + .45 * noise(vec2(x * 22., f * 5. + uT * .15));
    acc += uCol[i] * band * hang * streak * (.55 + .45 * uShare[i]);
  }
  return acc / (1. + acc * .6);
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 c = (vUv - .5) * vec2(aspect, 1.);        // centred on the screen, in heights
  vec2 p = (vUv - uFocus) * vec2(aspect, 1.);    // centred on the cover
  float d = length(p);
  vec2 dir = p / max(d, 1e-3);
  float t = uT;

  // Waves of light: each hit sends one soft swell out from the cover, widening as it
  // fades (never quite round, like water).
  float dw = d + (noise(p * 3. + t * .3) - .5) * .04;
  float wave = 0.;
  for (int i = 0; i < 12; i++) {
    float age = uRip[i].x, s = uRip[i].y;
    float x = (dw - age * .9) / (.07 + age * .11);
    // Rises gently at the cover, then carries on outward, fading slowly.
    wave += s * exp(-x * x) * smoothstep(0., .18, age) * exp(-age * .55);
  }
  wave = 1. - exp(-wave * 1.1);   // overlapping waves blend, never blow out

  // Everything breathes in toward the cover on the kick; the waves push it outward.
  vec2 moved = -p * .05 * uKick - dir * wave * .1;

  // The art, filling the screen: slowly turning, bent like liquid, leaning after the
  // pointer. Far back, so it moves least. A dark cover's shadows are lifted.
  vec2 a = c + moved * .8 + uLean * .05;
  vec2 w = vec2(fbm(a * 1.2 + vec2(0., t * .07)), fbm(a * 1.2 + vec2(5.2, 1.3) - t * .06));
  a += (w - .5) * (.55 + .15 * uKick + .2 * uEnergy);
  vec2 uv = rot(t * .025) * a / (max(aspect, 1.) * .78) + .5;
  // ...and over it the cover as itself: big, soft, barely moving, so it reads.
  vec2 k = c + moved * .6 + uLean * .04 + (w - .5) * .08;
  vec2 uvc = rot(sin(t * .05) * .04) * k / (max(aspect, 1.) * .95) + .5;
  vec3 art = mix(texture2D(uTex, uv).rgb, texture2D(uArt, uvc).rgb, .55);

  // On the song's page, the cover itself right behind it: large, soft, nearly still,
  // breathing with the kick and bent by the waves like everything else.
  // Centred a little to the right of the cover, behind the title, where it shows.
  vec2 gp = p - vec2(.55, -.04);
  vec2 g = rot(sin(t * .04) * .03) * (gp + moved * .5) / (1.3 * (1. + .03 * uKick))
         + (w - .5) * .03 + .5;
  vec2 ge = abs(g - .5);
  float gm = (1. - smoothstep(.22, .5, max(ge.x, ge.y))) * smoothstep(.75, .25, length(g - .5));
  gm *= uGhost;
  art = mix(art, texture2D(uArt, g).rgb, gm * .9);
  art = pow(art, vec3(mix(1., .45, uDark))) * mix(1., 1.8, uDark);
  float l = dot(art, vec3(.2126, .7152, .0722));
  art = max(mix(vec3(l), art, 1.35), 0.) * (.62 / (1. + l * .9));

  // The light, in front: leans more, for depth; stronger over a dark cover.
  vec3 glow = lights(c + moved + uLean * .1, aspect);
  vec3 col = 1. - (1. - art) * (1. - glow * mix(.6, 1., uDark) * (1. - .6 * gm));

  // Held down so white text stays easy to read, however bright the cover (a soft
  // ceiling, not a clip); the beat and the waves lift it from there.
  float lum = dot(col, vec3(.2126, .7152, .0722));
  col += col * col * .45;   // highlights bloom a little, as if lit from within
  col *= mix(.66, .95, uDark) / (1. + max(lum - .22, 0.) * 2.5);
  col *= 1. + .3 * uKick + .7 * wave;
  col += uTint * wave * .08;
  col += uTint * exp(-d * d * 3.) * (.04 + .06 * uEnergy + .16 * uKick) * (.4 + .6 * uOn);

  // The highs: a faint shimmer in the light.
  col *= 1. + uHigh * .25 * (noise(c * 14. + t * 3.) - .5);

  // The air: light the colour of the cover, paled.
  vec3 air = mix(uTint, vec3(1.), .45);

  // The aurora, behind the mist, strongest at the top where the page is quietest.
  vec3 au = aurora(c + uLean * .08);
  col = 1. - (1. - col) * (1. - au * (.34 + .14 * uEnergy + .16 * uKick + .2 * wave) * (1. - .4 * gm));

  // Mist: two slow veils at different depths, drifting up and across, each in one of
  // the cover's colours so the haze is its own.
  float m1 = smoothstep(.4, .85, fbm(c * .9 + uLean * .15 + vec2(t * .02, -t * .035)));
  float m2 = smoothstep(.46, .9, fbm(c * 1.8 + uLean * .25 + vec2(-t * .03, -t * .05) + 4.));
  vec3 veil1 = mix(air, mix(uCol[0], vec3(1.), .35), .55);
  vec3 veil2 = mix(air, mix(uCol[1], vec3(1.), .35), .55);
  col = 1. - (1. - col) * (1. - (veil1 * m1 * .14 + veil2 * m2 * .09) * (1. + .6 * wave));

  // Shafts of light fanning out from the cover, turning slowly; the kick lifts them.
  float rays = smoothstep(.4, .85, fbm(dir * 2.2 + vec2(t * .05, -t * .03)));
  rays *= rays * exp(-d * 1.3) * smoothstep(.05, .3, d);
  col += air * rays * (.07 + .07 * uKick + .05 * uEnergy);

  // Specks of light: near ones sharper and quicker, far ones softer. A passing wave
  // makes them flare, the highs make them glint.
  float sp = motes(c + uLean * .12, .2, .05, 0., .12) * .6
           + motes(c + uLean * .06, .34, .03, 7., 0.) * .35;
  col += air * sp * (.12 + .3 * wave + .12 * uHigh) * (.5 + .5 * uOn);

  // Quieter toward the edges and the bottom, where the page's cards sit.
  float v = smoothstep(1.35, .25, length((vUv - vec2(.5, .62)) * vec2(1., 1.25)));
  col *= mix(.55, 1., v);

  // Dither, so the dark gradients don't band.
  col += (hash(gl_FragCoord.xy + fract(t * 7.)) - .5) / 160.;
  gl_FragColor = vec4(col, 1.);
}`;

function createScene(canvas: HTMLCanvasElement): Scene | null {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    premultipliedAlpha: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;

  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT);
  const fs = shader(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(prog, name);
  const loc = {
    res: u("uRes"),
    focus: u("uFocus"),
    lean: u("uLean"),
    ghost: u("uGhost"),
    dark: u("uDark"),
    tint: u("uTint"),
    t: u("uT"),
    kick: u("uKick"),
    energy: u("uEnergy"),
    high: u("uHigh"),
    on: u("uOn"),
    rip: u("uRip"),
    col: u("uCol"),
    share: u("uShare"),
  };
  const rip = new Float32Array(RIPPLES * 2);

  const texture = (unit: number, name: string) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    gl.uniform1i(u(name), unit);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); // the image's top at the top
    return t;
  };
  const tex = texture(0, "uTex");
  const artTex = texture(1, "uArt");

  return {
    // The cover, small and soft (its detail would only flicker when it's this big),
    // how dark it is, its main colours, and the one the light takes.
    setCover(img) {
      try {
        const art = document.createElement("canvas");
        art.width = art.height = 64;
        const a = art.getContext("2d")!;
        a.filter = "blur(1.5px)";
        a.drawImage(img, -4, -4, 72, 72);
        const sharp = document.createElement("canvas");
        sharp.width = sharp.height = 128; // a power of two: WebGL 1 only repeats those
        const sh = sharp.getContext("2d")!;
        sh.filter = "blur(1.5px)";
        sh.drawImage(img, -4, -4, 136, 136);
        const n = 32;
        const c = document.createElement("canvas");
        c.width = c.height = n;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(img, 0, 0, n, n);
        const px = g.getImageData(0, 0, n, n).data; // throws when the cover isn't CORS-readable

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, art);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, artTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, sharp);
        gl.uniform1f(loc.dark, darkness(px));
        const { colors, shares } = palette(px);
        gl.uniform3fv(loc.col, colors.flat());
        gl.uniform1fv(loc.share, shares);
        gl.uniform3fv(loc.tint, vividMean(px));
        return true;
      } catch {
        return false;
      }
    },
    draw(f) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(loc.res, canvas.width, canvas.height);
      gl.uniform2f(loc.focus, f.focus[0], f.focus[1]);
      gl.uniform2f(loc.lean, f.lean[0], f.lean[1]);
      gl.uniform1f(loc.ghost, f.ghost);
      gl.uniform1f(loc.t, f.t);
      gl.uniform1f(loc.kick, f.kick);
      gl.uniform1f(loc.energy, f.energy);
      gl.uniform1f(loc.high, f.high);
      gl.uniform1f(loc.on, f.on);
      f.ripples.forEach(([age, s], i) => {
        rip[i * 2] = age;
        rip[i * 2 + 1] = s;
      });
      gl.uniform2fv(loc.rip, rip);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteTexture(tex);
      gl.deleteTexture(artTex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}

type RGB = [number, number, number];

/**
 * Five colours that stand for the cover (k-means over its pixels, vivid ones
 * weighted up), each lifted to a rich, glowing version of itself, with how much of
 * the cover it covers. Near-blacks are left out: the dark between the blobs is theirs.
 */
function palette(px: Uint8ClampedArray): { colors: RGB[]; shares: number[] } {
  const pts: { c: RGB; w: number }[] = [];
  for (let i = 0; i < px.length; i += 4) {
    const c: RGB = [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
    const hi = Math.max(...c),
      lo = Math.min(...c);
    if (hi < 0.1) continue;
    pts.push({ c, w: 0.12 + (hi - lo) * hi * 2 });
  }
  if (!pts.length) pts.push({ c: [0.35, 0.35, 0.4], w: 1 });
  const k = 5;
  // Seeds: the most vivid pixel, then each next one farthest from those taken.
  const dist = (a: RGB, b: RGB) =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const seeds: RGB[] = [[...pts.reduce((m, p) => (p.w > m.w ? p : m)).c]];
  while (seeds.length < k) {
    let best = pts[0],
      far = -1;
    for (const p of pts) {
      const dd = Math.min(...seeds.map((s) => dist(p.c, s))) * p.w;
      if (dd > far) [far, best] = [dd, p];
    }
    seeds.push([...best.c]);
  }
  let weight = new Array<number>(k).fill(0);
  for (let it = 0; it < 8; it++) {
    const sum = seeds.map(() => [0, 0, 0] as RGB);
    weight = new Array<number>(k).fill(0);
    for (const p of pts) {
      let j = 0;
      for (let s = 1; s < k; s++) if (dist(p.c, seeds[s]) < dist(p.c, seeds[j])) j = s;
      for (let ch = 0; ch < 3; ch++) sum[j][ch] += p.c[ch] * p.w;
      weight[j] += p.w;
    }
    for (let s = 0; s < k; s++)
      if (weight[s] > 0) seeds[s] = sum[s].map((v) => v / weight[s]) as RGB;
  }
  // Vivid colours get the room; greys stay as a dimmer haze between them.
  const vivid = seeds.map((c) => {
    const hi = Math.max(...c);
    return hi > 0 ? (hi - Math.min(...c)) / hi : 0;
  });
  const room = weight.map((w, i) => w * (0.35 + vivid[i]));
  const total = room.reduce((a, b) => a + b, 0) || 1;
  const colors = seeds.map((c, i) =>
    glowing(c).map((v) => v * (0.55 + 0.45 * Math.min(1, vivid[i] * 2.5))) as RGB,
  );
  return { colors, shares: room.map((w) => Math.min(1, (w / total) * 2.5)) };
}

/** A colour made richer: more saturated, its brightest channel brought up toward 1. */
function glowing(c: RGB): RGB {
  const hi = Math.max(...c, 1e-3);
  const l = (c[0] + c[1] + c[2]) / 3;
  const sat = c.map((v) => Math.max(0, l + (v - l) * 1.35)) as RGB;
  const top = Math.max(...sat, 1e-3);
  const lift = Math.min(1, 0.35 + hi * 0.75) / top;
  return sat.map((v) => Math.min(1, v * lift)) as RGB;
}

/** How dark the cover is: 0 at a mean brightness of 0.18 or more, 1 when it's black. */
function darkness(px: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < px.length; i += 4)
    sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
  const mean = sum / (px.length / 4);
  return Math.max(0, Math.min(1, 1 - mean / 0.18));
}

/** The cover's colour for the light: vivid pixels count most, lifted so it glows. */
function vividMean(px: Uint8ClampedArray): [number, number, number] {
  let r = 0,
    g = 0,
    b = 0,
    w = 0;
  for (let i = 0; i < px.length; i += 4) {
    const R = px[i] / 255,
      G = px[i + 1] / 255,
      B = px[i + 2] / 255;
    const hi = Math.max(R, G, B),
      lo = Math.min(R, G, B);
    const k = 0.05 + (hi - lo) * hi; // saturation × brightness
    r += R * k;
    g += G * k;
    b += B * k;
    w += k;
  }
  const c = [r / w, g / w, b / w];
  const top = Math.max(...c, 1e-3);
  return c.map((v) => Math.min(1, (v / top) * 0.9)) as [number, number, number];
}
