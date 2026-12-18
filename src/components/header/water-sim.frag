precision highp float;

// ============================================================================
// WATER HEIGHTFIELD SIMULATION (ping-pong pass)
// Discrete 2D wave equation over a small float texture:
//   next = (2h - hPrev + c^2 * laplacian(h)) * damping
// r = current height, g = previous height. Texels are square in screen
// space (the JS side sizes the texture to the canvas aspect), so the
// Laplacian propagates waves isotropically.
// ============================================================================

uniform sampler2D u_state;     // r = height, g = previous height
uniform vec2 u_texel;          // 1.0 / simulation resolution
uniform vec2 u_impulsePos;     // pointer impulse position, texture UV
uniform vec2 u_impulsePrev;    // pointer position last frame, texture UV
uniform float u_impulseAmp;    // 0.0 when there is no impulse this step
uniform float u_impulseRadius; // impulse radius, in texels
// Line source, for the scroll swell: a straight front off the top or bottom
// edge.
uniform vec2 u_lineDir;        // unit normal of the front, texel space, pointing where it travels
uniform float u_lineOffset;    // signed distance from the pool centre to the front, in texels
uniform float u_lineAmp;       // 0.0 when nothing is firing this step
uniform float u_lineRadius;    // band half-width, in texels
uniform float u_time;          // seconds, for re-rolling the swell's roughness
// A gust front: an arc of a circle, bowed the way it is travelling. The JS
// side moves it a little every step (see GUST_AMP in water.ts).
uniform vec2 u_gustCentre;     // the circle's centre, in texels from the pool's centre
uniform vec2 u_gustDir;        // unit vector from that centre to the middle of the arc
// x = the circle's radius, y = the front's thickness (a Gaussian radius), both
// in texels; z = cosine of the angle from the arc's middle to either end;
// w = how far the front moves per step, in texels
uniform vec4 u_gustShape;
uniform float u_gustAmp;       // height added this step; 0.0 when no gust is blowing
// Multiplies WAVE_SPEED so waves cross the same number of TILES per second on
// every screen: (tile px / 22)^2, since the sim's texels are a fixed 3 CSS px
// but tiles shrink to ~11px on phones. 1.0 on desktop, where WAVE_SPEED was
// tuned; see the JS side.
uniform float u_speedScale;

varying vec2 vTexCoord;

// c^2 in texel units: how far waves travel per sim step (ring speed ~=
// sqrt(WAVE_SPEED) texels/step, times SIM_SUBSTEPS per 1/60s on the JS
// side). Must stay below 0.5 for numerical stability (CFL condition) —
// above that the simulation explodes into checkerboard noise.
//
// This is c SQUARED, so the ring speed is its square root and this reads as
// more extreme than it is: 0.01 gives 0.1 texels/step, which at 180 steps/s
// is 18 texels/s — 54 CSS px/s, or ~2.5 tiles/s at the desktop's 22px tiles.
// Picked by eye in /header-lab. If the tiles are taken to be 8" square that
// is ~50 cm/s, the speed of real ripples ~20 cm long. It was 0.0025 (half
// this ring speed), which read as heavy, barely-moving water. Scaled by
// u_speedScale so phones, with smaller tiles, match in tiles per second.
const float WAVE_SPEED = 0.01;
// Amplitude retained per sim step. At 0.999 and 180 steps/s waves keep ~84%
// per second, e-folding in ~5.6s (less with VISCOSITY below) — so a ring
// travels a good part of the header before it fades, and reaches the long
// walls and reflects. Together with WAVE_SPEED this is what decides whether
// rings from successive drips ever overlap; drop it back toward 0.985 and
// each one dies where it lands.
const float DAMPING = 0.999;
// Viscous damping coefficient, applied to the Laplacian of the velocity. Per
// step a mode of wavenumber k loses roughly VISCOSITY * k^2 of its velocity,
// with k^2 in texel units: 8 for the checkerboard, ~0.4 for a 10-texel ring,
// ~0.1 for a 20-texel one. At 0.003 the checkerboard e-folds in ~40 steps
// (a quarter second at 3 substeps and 60fps) while a drip ring loses an extra
// ~20% per second on top of DAMPING — enough to matter, so if rings stop
// reaching the walls, raise DAMPING a touch rather than lowering this. Must
// stay well below 1/8 (~0.12) or the viscous step itself goes unstable.
const float VISCOSITY = 0.003;

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// Value noise along a line: hash every JITTER_WAVELENGTH-th cell and smoothstep
// between. Plain per-texel hash() is white noise at the grid's Nyquist
// frequency, which the header shader's curvature term amplifies into hard
// stripes. Correlating the noise over several texels keeps the swell front
// irregular while staying well below Nyquist.
const float JITTER_WAVELENGTH = 6.0; // texels per noise cell

float smoothNoise(float texels, float seed) {
	float c = texels / JITTER_WAVELENGTH;
	float i = floor(c);
	float f = smoothstep(0.0, 1.0, fract(c));
	return mix(hash(vec2(i, seed)), hash(vec2(i + 1.0, seed)), f);
}

void main() {
	vec2 uv = vTexCoord;
	vec2 state = texture2D(u_state, uv).rg;

	// clamped edge sampling makes borders reflect like pool walls. Both
	// channels are read: the viscous term below needs the neighbours' previous
	// heights too, and they come from the same four fetches.
	vec2 sN = texture2D(u_state, uv + vec2(0.0, u_texel.y)).rg;
	vec2 sS = texture2D(u_state, uv - vec2(0.0, u_texel.y)).rg;
	vec2 sE = texture2D(u_state, uv + vec2(u_texel.x, 0.0)).rg;
	vec2 sW = texture2D(u_state, uv - vec2(u_texel.x, 0.0)).rg;

	vec2 lap2 = sN + sS + sE + sW - 4.0 * state; // (laplacian of h, of hPrev)
	float laplacian = lap2.x;
	// Viscosity: damp the Laplacian of the VELOCITY (h - hPrev), which is what
	// a viscous fluid does. Unlike DAMPING, which takes the same fraction from
	// every wavelength, this scales with k^2: the grid's checkerboard mode
	// (k^2 = 8 here) loses ~20x more per step than a 10-texel drip ring
	// (k^2 ~ 0.4), so injection noise and the stripes it seeds die in a few
	// frames while the rings barely notice. See VISCOSITY for the numbers.
	float viscous = VISCOSITY * (lap2.x - lap2.y);
	// capped well inside the 0.5 CFL limit, whatever a lab slider times a big
	// social-preview tile asks for
	float c2 = min(WAVE_SPEED * u_speedScale, 0.45);
	float next = (2.0 * state.r - state.g + c2 * laplacian + viscous) * DAMPING;
	// Height carried into the .g channel as next step's "previous". Injections
	// below displace it alongside `next` so they add no velocity — see the
	// note on the pointer dent.
	float prev = state.r;

	// press the pointer into the surface as a Gaussian dent; the wave
	// equation turns it into an expanding, interfering ring on its own.
	// Pulling toward a target depth (rather than subtracting) keeps
	// back-to-back frames from stacking the dent ever deeper. The dent is
	// swept along the segment the pointer traveled since last frame — a
	// fast swipe carves a continuous trough instead of stamping a dotted
	// line of separate circles.
	//
	// The dent is pressed into BOTH height channels by the same weight. This
	// scheme stores velocity implicitly as (height - prevHeight), so
	// displacing only the height would hand the dent a velocity of roughly
	// its own depth — every frame the pointer moves. Rapid back-and-forth
	// re-dents the same water before it can radiate away, compounding those
	// kicks until DAMPING can no longer drain them and the surface breaks up
	// into checkerboard noise. Displacing both channels injects the dent at
	// rest: it still radiates (its Laplacian is nonzero) but pumps no
	// momentum, so the pool can only get as deep as the dent itself.
	if (u_impulseAmp != 0.0) {
		vec2 pt = uv / u_texel; // work in texel space, square on screen
		vec2 a = u_impulsePrev / u_texel;
		vec2 ab = u_impulsePos / u_texel - a;
		float t = clamp(dot(pt - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
		vec2 rel = (pt - (a + ab * t)) / u_impulseRadius;
		float w = exp(-dot(rel, rel));
		next = mix(next, -u_impulseAmp, w);
		prev = mix(prev, -u_impulseAmp, w);
	}

	// A gust: a little height added along an arc, every step, as the arc moves
	// outward at the speed of the waves. Each step's slice lands on top of the
	// last one's, which has travelled just as far, so they pile into a single
	// front that goes on across the pool when the gust stops. Added rather than
	// pressed toward a height like the pointer's dent, so the waves it passes
	// over are left alone. It fades toward the arc's two ends, which keeps them
	// from throwing off rings of their own.
	//
	// Unlike the other injections, this one is put in MOVING: the slice goes
	// into the previous height one step's travel further back, which is where
	// an outward-bound wave would have been. Put in at rest, half of every
	// slice would head back the way the gust came, and each front would trail
	// a mirror image of itself.
	if (u_gustAmp != 0.0) {
		vec2 rel = (uv - 0.5) / u_texel - u_gustCentre;
		float dist = length(rel);
		float along = dot(rel, u_gustDir) / max(dist, 1e-4); // cosine of the angle off the middle
		float taper = smoothstep(0.0, 1.0, (along - u_gustShape.z) / max(1.0 - u_gustShape.z, 1e-4));
		float amp = u_gustAmp * taper * taper;
		float off = (dist - u_gustShape.x) / u_gustShape.y;
		float offPrev = (dist - u_gustShape.x + u_gustShape.w) / u_gustShape.y;
		next += amp * exp(-off * off);
		prev += amp * exp(-offPrev * offPrev);
	}

	// A line source: water piled along a straight front, which the wave equation
	// then sends across the surface as a travelling linear wavefront. Scrolling
	// fires one off the leading edge (the pool's inertia piling water against
	// it).
	//
	// Band-limited noise roughens the line so it doesn't read as a
	// ruler-straight artifact — unlike a smooth wobble, irregular noise diffuses
	// into an imperfect front instead of forming lobes that radiate circular
	// arcs.
	if (u_lineAmp != 0.0) {
		// Texel space relative to the pool centre. Texels are square on screen,
		// so a distance here is the distance the eye sees — which is what makes
		// one radius look the same at any heading.
		vec2 pt = (uv - 0.5) / u_texel;
		float dist = dot(pt, u_lineDir) - u_lineOffset;
		// Coordinate ALONG the front. The old code roughened by screen column,
		// which only coincides with "along the front" for a horizontal line; at
		// an oblique heading that smears the noise into diagonal banding.
		float along = dot(pt, vec2(-u_lineDir.y, u_lineDir.x));

		float seed = floor(u_time); // re-roll the roughness each second
		// The band shifts by up to ±0.8 texels (the 1.6 span) and its strength
		// varies 75%–125%. Both vary over JITTER_WAVELENGTH texels rather than
		// per texel — see smoothNoise. 43.0 decorrelates the two noise fields.
		float jitterTexels = (smoothNoise(along, seed) - 0.5) * 1.6;
		float amp = u_lineAmp * (0.75 + 0.5 * smoothNoise(along, seed + 43.0));
		float rel = (dist + jitterTexels) / u_lineRadius;
		float w = exp(-rel * rel);
		// injected at rest, for the same reason as the pointer dent above
		next = mix(next, amp, w);
		prev = mix(prev, amp, w);
	}

	// Backstop: the wave equation is stable at the shipped WAVE_SPEED (0.01,
	// far below the 0.5 CFL limit), but nothing else bounds the state, so any
	// future injection bug can drive it to infinity rather than merely looking
	// wrong. Waves live well inside +/-1.5.
	next = clamp(next, -1.5, 1.5);
	prev = clamp(prev, -1.5, 1.5);

	gl_FragColor = vec4(next, prev, 0.0, 1.0);
}
