precision highp float;

// ============================================================================
// UNIFORMS
// ============================================================================

uniform vec2 u_resolution;
uniform float u_time;
uniform vec4 u_gust[3]; // four amplitudes per wave band, computed once per draw
uniform sampler2D u_water;  // simulated heightfield, r = height
uniform vec2 u_waterTexel;  // 1.0 / simulation resolution
uniform float u_tilePx;     // tile edge in device px (integer CSS px * density)
uniform vec2 u_bandFade;    // antialias fade for ambient wave groups B and C
// 1.0 normally; 0.0 where the GPU cannot linearly filter a float texture, in
// which case the sim's second derivative is garbage (see createSimBuffers) and
// only the analytic ambient field drives the caustic lens. Ripples still
// refract tiles, glint, and light their own crests — they just stop lensing.
uniform float u_simLens;
// How much sunlight reaches the pool: 1.0 by day, 0.0 at night, easing through
// twilight. Computed in JS from San Francisco's real sun altitude.
uniform float u_daylight;

// ============================================================================
// CONSTANTS
// Every `const float` on its own line is rewritten to a `uniform float` by the
// tuning harness (see shader-params.ts), so keep them one-per-line and keep
// the initialiser a plain numeric literal.
// ============================================================================

// --- Simulated heightfield ---
// Scales raw simulation heights (roughly -1..1 at a fresh dent) before the
// crest/trough ripple lighting. Raise it and ripples brighten/darken more.
const float SIM_HEIGHT_SCALE = 1.5;
// Half-width of the derivative stencil, in texels. MUST be a whole number: the
// sub-texel smoothing in sampleWater rewrites only the fractional part of the
// texel coordinate, which is valid for every tap at once only if all taps sit
// an integer number of texels away. 2.0 also nulls the grid's Nyquist
// checkerboard mode exactly (a tap at +/-2 samples it identically on both
// sides), which 1.0 does not — the sim injects sharp impulses and a tight
// stencil turns them into stripes. Raise it and sim ripples read as broader,
// softer lenses.
const float CURV_STENCIL = 2.0;
// Sim gradient gain. The gradient is divided by the real stencil width in uv
// units, so unlike the old SIM_GRAD_SCALE (400.0) this does not silently
// change meaning when the header is resized. ~12 reproduces the previous
// visual strength. Raise it and sim ripples refract the tiles and glint harder.
const float SIM_SLOPE_GAIN = 12.0;
// Simulated curvature relative to the analytic field. A hard tap
// contributes much more curvature than the steady drip rings.
const float SIM_CURV_GAIN = 0.600;
// Ceiling on the curvature the SIMULATION alone may put into the caustic lens.
//
// A settled ripple sits in the tens; a drip in the frame it lands contributes
// ~580 after the gain above. That is far enough past the first fold that the
// core sweeps from peak highlight to peak shadow within a couple of texels, and
// the drip starts with a hard flash before relaxing into the ripple you
// actually want.
//
// 30 comes from A/B in /header-lab against an unlimited pane, watching the same
// drip land in both. It has to be this low to do anything: an analytic model of
// the injected Gaussian suggested the darkest point stopped improving by ~100,
// and that was simply wrong on screen — at 100 the flash is indistinguishable
// from unlimited, and it only visibly softens around 30. Trust the panes over
// the algebra here; the drip's real curvature is far past what the model said,
// and the stencil, the quintic warp and the ambient sum all sit between the
// injected dent and what the determinant finally sees.
//
// Also tempting and also wrong: 2/CAUSTIC_DEPTH (~42), where a radially
// symmetric feature's determinant (1 + c*h)^2 reaches zero. Aiming AT the fold
// maximises the area at peak brightness. The fold is a place to stay below.
//
// The settled field is unaffected at this value — an A/B of the whole header
// with and without the limit is indistinguishable away from a fresh drip, which
// is the property that matters: this should only bite where curvature is
// extreme, and a drip in the frame it lands is the only thing that gets there.
//
// Raise it toward 500 to effectively disable the limit and get the old flash.
const float SIM_CURV_MAX = 30.0;

// --- Ambient spectrum ---
// Weight of the analytic swell relative to the (SIM_*_GAIN-scaled) simulation.
// The swell carries the daylight pattern even before the first drip.
const float AMBIENT_WEIGHT = 0.46;

// --- Caustics ---
// Distance to the floor times the refractive bend. Too much pushes the
// light past the first fold, where the single-branch model loses detail.
// Raise it for more variation in brightness along the light paths.
const float CAUSTIC_DEPTH = 0.048;
// Soften both the focus peak and the thin core of each filament.
const float CAUSTIC_SOFT = 0.13;
// Where the highlight reaches half brightness, in units of focus excess.
// Lower = more of the frame lights up; higher = only the hottest cores.
const float CAUSTIC_KNEE = 3.8;
// Fractional spread of CAUSTIC_DEPTH across R/G/B. Blue refracts more than
// red, so each channel focuses at a slightly different depth.
const float CAUSTIC_DISPERSION = 0.03;
// Overall highlight brightness and shadow depth.
const float CAUSTIC_STRENGTH = 0.56;
const float CAUSTIC_SHADOW = 0.40;

// --- Refraction ---
// Fraction of the refracted ray displacement to apply to the mosaic.
// Keep the grid legible through the stronger lens, especially on small tiles.
const float REFRACT_SCALE = 0.25;
// --- Glint ---
// Converts the wave slope into the normal's tilt for the specular highlight.
// Physically this would be 1.0 (the normal of z = h(x,y) is (-grad, 1)), but
// the slopes in this shader are ~10x steeper than any real pool, so the glint
// would fire everywhere; this scales them back into a range where only the
// steeper flanks catch the light.
const float GLINT_SLOPE = 0.21;
const float SKY_REFLECTION = 0.12;

// --- The water itself ---
// Absorption: water takes out red first, so a white tile a metre down reads as
// pale aqua and the blue tiles get a touch deeper. 0.0 disables it.
const float WATER_TINT = 1.0;

// --- Night ---
// Brightness of the underwater pool lights after dark.
const float POOL_LIGHTS = 1.0;
// Caustics from the pool lights. Lamp light bounces off the underside of the
// surface back onto the floor, and the ripples focus it the same way they focus
// sunlight, so the web stays alive around each lamp after dark. Without it the
// night water only bends the tiles and loses its depth.
const float NIGHT_CAUSTICS = 0.72;
// Glint off the ripples at night, from the streetlights around the pool.
const float NIGHT_GLINT = 1.0;

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// ============================================================================
// TEXT RENDERING (bitmap font for "SF POOLS")
// ============================================================================

// The 3x5 mosaic, read from the bottom left. Pick the glyph once and
// test its strokes directly; no integer division or variable bit shifts.
float getText(vec2 p) {
	if (p.x < 0.0 || p.x > 28.0 || p.y < 0.0 || p.y > 4.0) return 0.0;
	if (p.x >= 8.0 && p.x < 10.0) return 0.0;
	float col = p.x >= 10.0 ? p.x - 2.0 : p.x;
	float glyph = floor(col * 0.25);
	float x = col - 4.0 * glyph;
	if (x > 2.0) return 0.0;
	if (glyph == 0.0 || glyph == 6.0) { // S
		return float(p.y == 1.0 ? x == 2.0 : p.y != 3.0 || x == 0.0);
	}
	if (glyph == 1.0 || glyph == 2.0) { // F or P
		return float(x == 0.0 || p.y == 4.0 || p.y == 2.0 ||
			(glyph == 2.0 && x == 2.0 && p.y == 3.0));
	}
	if (glyph == 5.0) return float(x == 0.0 || p.y == 0.0); // L
	return float(x != 1.0 || p.y == 0.0 || p.y == 4.0); // O
}

// ============================================================================
// TILE GRID
// ============================================================================

float tiles(vec2 st, float gridScale) {
	st *= gridScale;
	vec2 g = fract(st);
	// Let a grout edge soften across one render pixel at lower densities.
	float b = max(0.02, 1.0 / u_tilePx);
	float t = 0.06 - 0.5 * b;
	// The far edge fades out as 1 - smoothstep rather than a smoothstep with
	// its edges swapped: GLSL leaves edge0 >= edge1 undefined, even though
	// most GPUs happen to return the mirror image.
	float x = smoothstep(t, t + b, g.x) * (1.0 - smoothstep(1.0 - t - b, 1.0 - t, g.x));
	float y = smoothstep(t, t + b, g.y) * (1.0 - smoothstep(1.0 - t - b, 1.0 - t, g.y));
	return x * y;
}

// ============================================================================
// AMBIENT WAVE SPECTRUM
//
// Twelve travelling sine waves. Each contributes height, an exact gradient,
// and — the reason there are twelve now instead of four — an exact Hessian,
// which is what the caustic pass reads. For h = A*sin(a) with a = k.p + w*t:
//     dh/dx    =  A*k.x*cos(a)        dh/dy    =  A*k.y*cos(a)
//     d2h/dx2  = -A*k.x*k.x*sin(a)    d2h/dy2  = -A*k.y*k.y*sin(a)
//     d2h/dxdy = -A*k.x*k.y*sin(a)
// sin(a) and cos(a) are needed for the height and gradient regardless, so all
// three second derivatives cost three multiply-adds and no extra sin/cos.
//
// Above the first group, amplitudes follow A = 8.0 / |k|^2, giving every wave
// the SAME curvature contribution (A*|k|^2) while giving it steeply less
// height. That is what a real wind sea does, and it keeps the caustic detailed
// at small scales without the finest ripples swamping the broad structure.
// Under the more usual A ~ 1/|k| the top octave would dominate the Hessian by
// ~12x and the caustic would collapse into uniform fizz.
// ============================================================================

void addWave(vec2 p, float t, vec2 k, float amp, float omega, float phase,
             float gust, inout float h, inout vec2 grad, inout vec3 hess) {
	amp *= gust;
	float a = dot(k, p) + omega * t + phase;
	float s = sin(a);
	float c = cos(a);
	h    += amp * s;
	grad += (amp * c) * k;
	hess -= (amp * s) * vec3(k.x * k.x, k.y * k.y, k.x * k.y); // (xx, yy, xy)
}

void ambientSpectrum(vec2 p, float t, out float h, out vec2 grad,
                     out vec2 coarseGrad, out vec3 hess) {
	h = 0.0;
	grad = vec2(0.0);
	hess = vec3(0.0);

	float fadeB = u_bandFade.x;
	float fadeC = u_bandFade.y;

	// Headings follow the golden angle: wave i points at (i * 137.508) mod 180
	// degrees. This is not decoration — the caustic filaments of a wave train
	// run perpendicular to its wave vector, so the direction set IS the
	// filament direction set, and clustering shows up as visible grain.
	//
	// Measured filament-orientation anisotropy (peak histogram bin over a flat
	// one, so 1.00 is perfectly directionless):
	//   headings on 0/45/90/135 + the old chop set    2.46x, 46% diagonal
	//   twelve headings spaced evenly over 180 deg    2.86x  <- WORSE
	//   golden angle                                  1.25x, 38% diagonal
	// Even spacing is the trap: equal steps put many pairs at the same relative
	// angle, and their interference lines reinforce. The golden angle is the
	// least-resonant rotation there is, which is exactly what is wanted here.
	//
	// --- Group A: swell, |k| 3.5-8.5.
	addWave(p, t, vec2(  3.500,  0.000), 0.400,  0.9, 0.0, u_gust[0].x, h, grad, hess);
	addWave(p, t, vec2( -3.687,  3.377), 0.300, -1.1, 0.0, u_gust[0].y, h, grad, hess);
	addWave(p, t, vec2( -0.495,  5.635), 0.250,  0.7, 0.0, u_gust[0].z, h, grad, hess);
	addWave(p, t, vec2(  5.163,  6.734), 0.150, -0.8, 0.0, u_gust[0].w, h, grad, hess);

	// --- Group B: chop, |k| 11-17 (~3x the swell). Drift speeds follow the
	// deep-water relation w = 0.42*sqrt(|k|), so short waves outrun long ones
	// and the twelve components stay permanently out of step. The per-wave
	// phase offsets keep them from all aligning at the origin.
	addWave(p, t, vec2( 12.787,  2.262), 0.0475 * fadeB,  1.51, 1.7, u_gust[1].x, h, grad, hess);
	addWave(p, t, vec2(-12.661,  8.054), 0.0355 * fadeB, -1.63, 3.9, u_gust[1].y, h, grad, hess);
	addWave(p, t, vec2( -4.412, 16.411), 0.0277 * fadeB,  1.73, 5.2, u_gust[1].z, h, grad, hess);
	addWave(p, t, vec2(  5.070,  9.763), 0.0661 * fadeB, -1.39, 2.4, u_gust[1].w, h, grad, hess);

	// Keep fine ripples out of the specular lobe to avoid crawling speckle.
	coarseGrad = grad;

	// Carry short ripples along the face of the swell. Freeze the offset
	// locally when evaluating derivatives: the lens sees the transported
	// waves without taking a third derivative of the carrier.
	p += coarseGrad * 0.026;

	// --- Group C: ripple, |k| 29-43.
	addWave(p, t, vec2( 29.137, 10.641), 0.00832 * fadeC,  2.34, 0.8, u_gust[2].x, h, grad, hess);
	addWave(p, t, vec2(-34.167, 14.103), 0.00586 * fadeC, -2.55, 4.6, u_gust[2].y, h, grad, hess);
	addWave(p, t, vec2(-12.309, 26.303), 0.00949 * fadeC,  2.26, 3.1, u_gust[2].z, h, grad, hess);
	addWave(p, t, vec2( 12.853, 40.978), 0.00434 * fadeC, -2.75, 1.2, u_gust[2].w, h, grad, hess);
}

// ============================================================================
// SIMULATED HEIGHTFIELD
//
// A 3x3 stencil at CURV_STENCIL spacing yields the gradient AND all three
// second derivatives — nine taps, the same count the old gradient plus
// wide-Laplacian pair used, because the diagonal corners the mixed partial
// needs also serve the two pure second derivatives.
// ============================================================================

void sampleWater(vec2 screenUV, out float height, out vec2 grad, out vec3 hess) {
	// Bilinear texture filtering is only C0: its second derivative is zero
	// inside a texel and a spike on the boundary. The old code got away with
	// that because curvature merely SCALED a rich procedural texture, but the
	// determinant below turns any kink into a visible crease running along
	// texel edges through every caustic filament. Replacing the fractional
	// texel coordinate with a quintic smootherstep makes the reconstructed
	// field C2 for ~14 ALU and no extra taps. Because every tap below sits a
	// whole number of texels away, this one warp is correct for all nine.
	vec2 tc = screenUV / u_waterTexel - 0.5;
	vec2 ti = floor(tc);
	vec2 f  = tc - ti;
	f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	vec2 uv = (ti + 0.5 + f) * u_waterTexel;

	vec2 d = u_waterTexel * CURV_STENCIL;

	float hC  = texture2D(u_water, uv).r;
	float hE  = texture2D(u_water, uv + vec2( d.x, 0.0)).r;
	float hW  = texture2D(u_water, uv + vec2(-d.x, 0.0)).r;
	float hN  = texture2D(u_water, uv + vec2( 0.0, d.y)).r;
	float hS  = texture2D(u_water, uv + vec2( 0.0,-d.y)).r;
	float hNE = texture2D(u_water, uv + vec2( d.x, d.y)).r;
	float hNW = texture2D(u_water, uv + vec2(-d.x, d.y)).r;
	float hSE = texture2D(u_water, uv + vec2( d.x,-d.y)).r;
	float hSW = texture2D(u_water, uv + vec2(-d.x,-d.y)).r;

	// The sim texture is sized to the canvas aspect, so its texels are square
	// on screen and one texel spans u_waterTexel.y in uv units on BOTH axes.
	// Dividing by the true stencil width is what makes SIM_SLOPE_GAIN and
	// SIM_CURV_GAIN resolution-independent — without it the balance between
	// simulated and analytic curvature inside the determinant would shift every
	// time the header resized. Using u_waterTexel.x here instead would be the
	// easiest thing in this file to get wrong: it is in screen-U, which the
	// aspect stretch squashes by ~7x on a wide header.
	float s     = u_waterTexel.y * CURV_STENCIL;
	float inv2s = 1.0 / (2.0 * s);
	float invss = 1.0 / (s * s);

	height = hC * SIM_HEIGHT_SCALE;
	// The slope is returned UNSCALED — the same units as the Hessian below before
	// its gain — because it feeds two things that want different gains: the
	// tile refraction, which must use SIM_CURV_GAIN to follow the ripple lens,
	// and the glint, which
	// keeps its own SIM_SLOPE_GAIN. main() applies each.
	grad   = vec2(hE - hW, hN - hS) * inv2s;
	hess   = vec3(
		(hE + hW - 2.0 * hC) * invss,
		(hN + hS - 2.0 * hC) * invss,
		(hNE + hSW - hNW - hSE) * (0.25 * invss)
	) * (SIM_CURV_GAIN * u_simLens);

	// Soft-limit the curvature to SIM_CURV_MAX (see the note there). Three
	// properties matter and all three come from applying ONE scalar to the whole
	// Hessian rather than clamping its components:
	//   - it is rotationally invariant, so the lens keeps its shape and
	//     orientation and only loses strength;
	//   - x/sqrt(1 + x^2) is flat near the origin (0.5% down at a fifth of the
	//     ceiling), so settled ripples and their filaments are untouched — this
	//     only bites in the few texels where a drip has just landed;
	//   - it is smooth everywhere. A hard clamp would put a kink in the second
	//     derivative, and this shader goes to some trouble upstream (the quintic
	//     texel warp) to keep that field C2, because a kink in curvature shows
	//     up as a visible crease running through every filament that crosses it.
	// inversesqrt is a single GPU instruction, so this costs almost nothing.
	//
	// Only the lens is limited. The gradient above is left alone, so a fresh
	// drip still refracts the tiles and drives the glint at full strength — the
	// flash being fixed here is specific to the caustic determinant. (This is
	// the one place the tile refraction and the caustic lens part company: in
	// the few texels where a drip has just landed, the lens is softened and the
	// refraction is not.)
	float lapMag = abs(hess.x + hess.y);
	hess *= inversesqrt(1.0 + (lapMag * lapMag) / (SIM_CURV_MAX * SIM_CURV_MAX));
}

// ============================================================================
// CAUSTICS — the refraction Jacobian
//
// Light entering the surface vertically lands on the floor at
// q(p) = p + c*grad(h). The area a small patch covers when it arrives is
// |det(dq/dp)| = |det(I + c*H)|, and irradiance is the reciprocal:
//     det = 1 + c*(hxx + hyy) + c*c*(hxx*hyy - hxy*hxy)
// The shader's previous "focus" term was exactly the first-order piece of
// this. The c*c determinant term is what turns broad brightening into thin
// braided lines, because det actually REACHES zero — a caustic fold — instead
// of merely getting small. Verified numerically: this two-term form tracks
// directly measured area compression to within 0.3%, where the first-order
// term alone drifts up to 25%.
// ============================================================================

float focusGain(float lap, float detH, float c) {
	// det = 0 is a genuine singularity — that IS the caustic — so CAUSTIC_SOFT
	// is doing real work here, not guarding against a bug.
	//
	// CAVEAT: past the first fold det goes NEGATIVE and this single-branch
	// model is wrong. A real caustic there is the sum of 1/|det| over three
	// overlapping ray branches, so it is bright; this returns one branch, so it
	// is dark. CAUSTIC_DEPTH is chosen to keep the folded area to a small fraction
	// — push it much higher and bright loops grow dark centres, which no real
	// pool has.
	float d = abs(1.0 + c * lap + c * c * detH);
	return (1.0 + CAUSTIC_SOFT) / (d + CAUSTIC_SOFT); // exactly 1.0 on flat water
}

// The lens alone outlines closed loops where it folds. Trace longer
// branching paths along warped Voronoi edges, then use the lens to light
// short stretches of each path. A tilted frame keeps them off the grout.
float filament(vec2 uv, vec2 slope, float focus) {
	// Bend mostly across the slope. Displacing straight down it pinches
	// the lines into broad spots exactly where the lens is brightest.
	vec2 p = (uv + mat2(0.029, 0.050, -0.050, 0.029) * slope) * 2.45;
	p = mat2(0.91, 0.41, -0.41, 0.91) * p + vec2(10.1, 2.3);
	// Reuse the slow wave envelopes for drift and relative site motion.
	// Jitter stays inside each cell, so only its eight neighbours matter
	// near a seam. The inner loop needs no texture fetches or trig.
	vec2 drift = vec2(u_gust[0].y, u_gust[2].w) - 1.0;
	p += 0.26 * drift;
	vec2 spread = 0.76 + (u_gust[1].xz - 1.0) * 0.17;
	vec2 cell = floor(p);
	vec2 local = p - cell;
	vec2 nearest = vec2(8.0);
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			vec2 offset = vec2(float(x), float(y));
			vec2 id = cell + offset;
			vec2 seed = mat2(0.763, -0.521, 0.389, 0.927) * id;
			vec2 jitter = fract(seed * (seed + 2.73));
			vec2 d = offset + 0.5 + (jitter - 0.5) * spread - local;
			float r = dot(d, d);
			nearest = vec2(min(nearest.x, r), min(nearest.y, max(nearest.x, r)));
		}
	}
	// The distance gap vanishes at a shared edge. Give the bright core
	// a soft shoulder and keep it wide enough to sample at low density.
	vec2 distances = sqrt(nearest);
	float gap = distances.y - distances.x;
	float width = max(3.0 / u_resolution.y, CAUSTIC_SOFT * (0.092 + 0.069 * min(focus, 1.5)));
	float core = 1.0 / (1.0 + gap * gap / (width * width));
	return core * (0.09 + 0.91 * smoothstep(0.42, 1.68, focus));
}

// ============================================================================
// NIGHT: underwater pool lights in the two long walls
// ============================================================================

float poolLights(vec2 p, float aspect) {
	float sum = 0.0;
	// lamps per wall, about one every 2.4 header heights
	float n = max(1.0, floor(aspect / 2.4 + 0.5));
	float spacing = aspect / n;
	// Rounding n means a slightly narrower header can drop a lamp and open
	// the gaps by half again, which read as the whole pool going darker. So
	// each glow is widened along the wall by however far the spacing is from
	// 2.4: the light between lamps is then the same at any width, and only
	// the lamps' positions change.
	float stretch = spacing / 2.4;
	for (int i = 0; i < 9; i++) {
		if (float(i) > n) break;
		// The far wall's lamps sit between the near wall's, starting in the
		// upper-left corner. That puts n + 1 of them on the far wall, the
		// first and last half off screen, so both upper corners are lit.
		vec2 dFar = p - vec2(float(i) * spacing, 1.06);
		dFar.x /= stretch;
		float b = 1.0 / (1.0 + dot(dFar, dFar) * 2.2);
		sum += b * b;
		if (float(i) < n) {
			vec2 dNear = p - vec2((float(i) + 0.5) * spacing, -0.06);
			dNear.x /= stretch;
			float a = 1.0 / (1.0 + dot(dNear, dNear) * 2.2);
			sum += a * a;
		}
	}
	return sum;
}

// ============================================================================
// MAIN
// ============================================================================

void main() {
	// --- Setup ---
	vec2 screenUV = gl_FragCoord.xy / u_resolution.xy;
	vec2 uv = screenUV;
	float aspect = u_resolution.x / u_resolution.y;
	uv.x *= aspect;

	// --- Wave Field ---
	// Ambient swell stays analytic; interactive ripples come from the simulated
	// heightfield, where they expand, interfere, and reflect off the edges on
	// their own. Both now contribute a Hessian as well as a gradient, and the
	// caustics are derived from their sum — so a user-made ripple bends light
	// through the same lens equation the ambient swell does.
	float ambH; vec2 ambGrad, coarseGrad; vec3 ambHess;
	ambientSpectrum(uv, u_time * 0.58, ambH, ambGrad, coarseGrad, ambHess);

	float simH; vec2 simGrad; vec3 simHess;
	sampleWater(screenUV, simH, simGrad, simHess);

	// Both the lens and refraction use the same waves, with extra weight
	// on fine curvature for the lens and on simulated slopes for glints.
	vec2 grad      = ambGrad * AMBIENT_WEIGHT + simGrad * SIM_CURV_GAIN;
	vec3 hess      = ambHess * AMBIENT_WEIGHT + simHess;
	vec2 glintGrad = coarseGrad * AMBIENT_WEIGHT + simGrad * SIM_SLOPE_GAIN;

	// --- Tile UV Distortion ---
	// The floor point seen through the surface at p is q = p + c*grad(h), the
	// same map the caustics use. Limit displacement on phone-sized tiles.
	float tileCountV = u_resolution.y / u_tilePx;
	float bend = min(1.0, 11.0 / tileCountV);
	vec2 tileUV = uv + grad * (CAUSTIC_DEPTH * REFRACT_SCALE * bend);

	// --- Caustics ---
	float lap  = hess.x + hess.y;
	float detH = hess.x * hess.y - hess.z * hess.z;

	// Blue refracts more than red, so each channel focuses at a slightly
	// different depth. Three determinants are cheaper than the three pow()
	// calls the old fake dispersion used, and the fringes land on the right
	// side of the filament.
	vec3 gain = vec3(
		focusGain(lap, detH, CAUSTIC_DEPTH * (1.0 - CAUSTIC_DISPERSION)),
		focusGain(lap, detH, CAUSTIC_DEPTH),
		focusGain(lap, detH, CAUSTIC_DEPTH * (1.0 + CAUSTIC_DISPERSION))
	);

	// Above 1.0 the surface converges light, below it spreads light.
	// x/(x+knee) maps the unbounded excess into 0..1; squaring thins it into
	// filaments rather than a general glow.
	vec3 hi = max(gain - 1.0, 0.0);
	vec3 causticRGB = hi / (hi + CAUSTIC_KNEE);
	causticRGB *= causticRGB;

	// A little extra short-wave slope breaks up the straight segments.
	// Fade the web out with the swell for the lab's simulation-only mode.
	vec2 fineSlope = (ambGrad - coarseGrad) * AMBIENT_WEIGHT;
	float strand = filament(uv, grad + 0.28 * fineSlope, gain.g);
	causticRGB += strand * min(1.0, AMBIENT_WEIGHT * 3.0);

	// Where the lens spreads light, the floor falls into shadow.
	float causticShadow = max(1.0 - gain.g, 0.0);
	causticShadow *= causticShadow;

	// Each tile's shade travels with the tile, refracted like its grout lines
	// and lettering. Hashing the unrefracted grid instead left the bent grout
	// sliding over a flat patchwork of shades, so the shade changes didn't
	// line up with the tile edges.
	vec2 gridID = floor(tileUV * tileCountV);
	float colorVar = mix(0.96, 1.04, hash(gridID));

	// --- Text Positioning ---
	float totalTilesH = tileCountV * aspect;
	float textWidth = 29.0;
	float textHeight = 5.0;
	// The 0.01 nudges keep the floor/ceil off float knife edges: on narrow
	// canvases (totalTilesH - 29)/2 is exactly 2, and on wide ones
	// (tileCountV - 5)/2 is exactly 2, so GPU rounding decides which tile the
	// text lands on — and different GPUs decide differently. Biasing floor up
	// and ceil down makes the result deterministic (and match the CSS
	// placeholder, which snaps the same way).
	vec2 textStart = vec2(floor((totalTilesH - textWidth) / 2.0 + 0.01), ceil((tileCountV - textHeight) / 2.0 - 0.01));
	float isText = getText(gridID - textStart);

	// --- Base Color ---
	float tileMask = tiles(tileUV, tileCountV);
	// The lettering changes only the ceramic glaze. Every tile shares the
	// water tint, light, shadow, refraction and bevel.
	float depth = clamp(1.0 - tileUV.y + 0.2 * ambH * AMBIENT_WEIGHT, 0.0, 1.0);
	vec3 tileBase = mix(vec3(0.33, 0.69, 0.84), vec3(0.28, 0.62, 0.79), depth);
	vec3 grout = tileBase * vec3(0.70, 0.79, 0.82);
	vec3 glaze = mix(tileBase, vec3(0.93, 0.95, 0.98), isText);
	vec3 color = mix(grout, glaze * colorVar, tileMask);

	// --- Tile Bevel ---
	// Fake a pillowed edge: near each tile border, tilt the surface outward
	// (sign(bg) picks the direction, the smoothstep ramps the tilt in over the
	// outer band of the tile) and light it from the same off-screen upper-left
	// light as the glint. Multiplying by the current color keeps the shading
	// tint-consistent, and by tileMask keeps grout flat. Pure ALU — no extra
	// texture reads. 0.30..0.43 = where the bevel starts and ends (tile face
	// spans |bg| < ~0.45); 0.095 = bevel contrast.
	vec2 bg = fract(tileUV * tileCountV) - 0.5;
	vec2 bevelSlope = sign(bg) * smoothstep(0.30, 0.43, abs(bg));
	float bevelLight = dot(bevelSlope, normalize(vec2(-0.35, 0.55)));
	color += color * bevelLight * 0.095 * tileMask;

	// --- Pool lights ---
	// After dark the sunlit palette gives way to the underwater lights: the
	// floor falls to a dim blue and brightens in pools around each lamp.
	float lamps = 0.0;
	if (u_daylight < 1.0) {
		lamps = poolLights(tileUV, aspect) * POOL_LIGHTS;
		vec3 night = vec3(0.51, 0.52, 0.56) + vec3(0.43, 0.56, 0.62) * lamps;
		// Blue ambient light fills the gaps between underwater lamps.
		color *= mix(night, vec3(1.0), u_daylight);
		color += vec3(0.06, 0.27, 0.26) * lamps * (1.0 - u_daylight) * 0.45;
	}

	// --- Caustic Lighting ---
	// Warm sunlight at twilight and cool light from below after dark.
	float sunset = 4.0 * u_daylight * (1.0 - u_daylight);
	vec3 sunColor = mix(vec3(1.0, 0.99, 0.94), vec3(1.25, 0.84, 0.54), sunset);
	float lampLight = (0.32 + min(lamps, 1.2)) * (1.0 - u_daylight) * NIGHT_CAUSTICS;
	vec3 light = sunColor * u_daylight + vec3(0.55, 0.94, 1.0) * lampLight;
	color *= 1.0 - causticShadow * CAUSTIC_SHADOW * (u_daylight + 0.5 * lampLight);
	color += light * causticRGB * CAUSTIC_STRENGTH;

	// --- Water ---
	// Absorption: red goes first, so white tiles read pale aqua through the
	// water. Applied to everything below the surface, caustics included.
	color *= mix(vec3(1.0), vec3(0.86, 0.97, 1.0), WATER_TINT);

	// --- Ripple Lighting (height, independent of the caustic lens) ---
	// The x/(1+x) curves respond linearly to small waves but level off for deep
	// troughs and tall crests, so a fast-moving pointer can't drive the water to
	// black (the old factor could exceed 1 and extrapolate the mix past the
	// shadow color).
	vec3 rippleHighlight = vec3(0.9, 0.97, 1.0);
	vec3 rippleShadow = vec3(0.15, 0.3, 0.4);
	float crest = max(simH, 0.0);
	float trough = max(-simH, 0.0);
	float rippleLight = mix(0.35 + 0.5 * min(lamps, 1.0), 1.0, u_daylight);
	// 0.4 / 0.3 = max crest brightening / max trough darkening
	color += rippleHighlight * 0.4 * rippleLight * crest / (1.0 + crest);
	color = mix(color, color * rippleShadow, 0.3 * trough / (1.0 + trough));

	// --- Specular Glint ---
	// The water reflects a broad strip of sky and, inside it, a much
	// tighter sun glint. Use the slope already computed for the lens so
	// both reflections break apart around a finger or an incoming wave.
	vec3 surfN = normalize(vec3(-glintGrad * GLINT_SLOPE, 1.0));
	vec3 halfVec = normalize(normalize(vec3(-0.35, 0.55, 0.75)) + vec3(0.0, 0.0, 1.0));
	float spec = pow(max(dot(surfN, halfVec), 0.0), 128.0);
	float sky = smoothstep(0.15, 0.48, surfN.y - 0.38 * surfN.x + 0.16 * (uv.y - 0.5));
	vec3 glintCol = mix(vec3(1.0, 0.74, 0.41) * NIGHT_GLINT, sunColor, u_daylight);
	// Catch a thin rim on the sloping front of a splash, even in shade.
	float rim = smoothstep(0.12, 0.62, length(simGrad));
	color += vec3(0.47, 0.91, 1.0) * rim * 0.27 * rippleLight;
	color += SKY_REFLECTION * (vec3(0.73, 0.94, 1.0) * sky * rippleLight + glintCol * spec * 0.65);

	// --- Output ---
	gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
