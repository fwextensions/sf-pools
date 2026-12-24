precision highp float;

// ============================================================================
// UNIFORMS
// ============================================================================

uniform vec2 u_resolution;
// The water's two layers, r = height, gb = light's sideways shift, a = focus
uniform sampler2D u_ripples;
uniform sampler2D u_breeze;
uniform vec2 u_poolSize;    // units of 22 CSS px, see water-surface.frag
uniform vec2 u_margin;      // units the surface reaches past the pool's walls
uniform sampler2D u_light;  // light on the floor, 1.0 under flat water: r = ripples', g = breeze's
uniform vec2 u_lightTexel;  // 1.0 / light map resolution
uniform float u_lightScale; // what the light map's values were multiplied by
uniform float u_projected;  // 0.0 without a light map: use the surface's own focus
uniform float u_tilePx;     // tile edge in device px (integer CSS px * density)
// How much sunlight reaches the pool: 1.0 by day, 0.0 at night, easing through
// twilight. Computed in JS from San Francisco's real sun altitude.
uniform float u_daylight;

// ============================================================================
// CONSTANTS
// Every `const float` on its own line is rewritten to a `uniform float` by the
// tuning harness (see shader-params.ts), so keep them one-per-line and keep
// the initialiser a plain numeric literal.
// ============================================================================

// --- Caustics ---
// How strongly the breeze's light shows on the floor, dark and bright alike.
// 1.0 is what a photo exposed for the pool would show; low keeps the logo calm.
const float CAUSTIC_CONTRAST = 0.08;
// The same for the light of drips, wakes and splashes, which only pass through
// and should stand out from the breeze.
const float RIPPLE_CONTRAST = 0.3;
// Where bright lines level off, in multiples of the light under flat water.
// Higher lets the hottest lines burn whiter.
const float CAUSTIC_PEAK = 3.5;
// How much of the brightest light shows as white instead of the tile's color
const float CAUSTIC_WHITE = 0.16;
// Water bends blue light more than red, so the bright lines have faint colored
// edges. This is the spread, as a fraction of how far the light was bent.
const float CAUSTIC_DISPERSION = 0.05;

// --- Refraction ---
// How far the tiles appear to move, as a fraction of how far the light does.
// At 1.0 the two match, as they would looking straight down into a real pool,
// but the grid turns to jelly and the logo is hard to read.
const float REFRACT_SCALE = 0.22;

// --- Surface ---
// Brightening of crests and darkening of troughs
const float CREST_LIGHT = 1.0;
// How steep the surface looks to the light glinting off it
const float GLINT_SLOPE = 0.3;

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
const float NIGHT_CAUSTICS = 1.1;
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

float checkChar(vec2 p, int map) {
	if (p.x < 0.0 || p.x > 2.0 || p.y < 0.0 || p.y > 4.0) return 0.0;
	int bitIndex = int(p.x) + int(p.y) * 3;
	// Integer math rather than floor(map / pow(2.0, bitIndex)): Apple GPUs
	// compute pow() as an approximate exp2, so 2^4 can come out a hair under
	// 16, the floor lands one low and the wrong tiles light up. GLSL ES 1.0
	// has no shifts, and a loop's bound must be a constant.
	int divisor = 1;
	for (int i = 0; i < 15; i++) {
		if (i >= bitIndex) break;
		divisor *= 2;
	}
	int shifted = map / divisor;
	return float(shifted - (shifted / 2) * 2);
}

float getText(vec2 gridID) {
	float spacer = 4.0;
	float charX = 0.0;

	if (checkChar(gridID, 29671) > 0.5) return 1.0;
	charX += spacer;
	if (checkChar(gridID - vec2(charX, 0.0), 29641) > 0.5) return 1.0;
	// put a half-space between "SF" and "POOLS"
	charX += spacer * 1.5;
	if (checkChar(gridID - vec2(charX, 0.0), 31689) > 0.5) return 1.0;
	charX += spacer;
	if (checkChar(gridID - vec2(charX, 0.0), 31599) > 0.5) return 1.0;
	charX += spacer;
	if (checkChar(gridID - vec2(charX, 0.0), 31599) > 0.5) return 1.0;
	charX += spacer;
	if (checkChar(gridID - vec2(charX, 0.0), 4687) > 0.5) return 1.0;
	charX += spacer;
	if (checkChar(gridID - vec2(charX, 0.0), 29671) > 0.5) return 1.0;

	return 0.0;
}

// ============================================================================
// TILE GRID
// ============================================================================

float tiles(vec2 st, float gridScale) {
	st *= gridScale;
	vec2 g = fract(st);
	float t = 0.05;
	float b = 0.02;
	// The far edge fades out as 1 - smoothstep rather than a smoothstep with
	// its edges swapped: GLSL leaves edge0 >= edge1 undefined, even though
	// most GPUs happen to return the mirror image.
	float x = smoothstep(t, t + b, g.x) * (1.0 - smoothstep(1.0 - t - b, 1.0 - t, g.x));
	float y = smoothstep(t, t + b, g.y) * (1.0 - smoothstep(1.0 - t - b, 1.0 - t, g.y));
	return x * y;
}

// ============================================================================
// CAUSTICS
// ============================================================================

// One layer's light arriving at a point on the floor, 1.0 under flat water.
// `shift` is how far light was bent near there, for splitting it into colors,
// and `layer` picks the layer's channel.
vec3 floorLight(vec2 uv, vec2 shift, float focus, vec2 layer) {
	vec2 fringe = shift / u_poolSize * CAUSTIC_DISPERSION;
	// A light-map pixel or so of blur, for the width of the sun
	vec2 t = u_lightTexel * 0.75;
	vec3 light = 0.5 * vec3(
		dot(texture2D(u_light, uv - fringe + t).rg + texture2D(u_light, uv - fringe - t).rg, layer),
		dot(texture2D(u_light, uv + vec2(t.x, -t.y)).rg + texture2D(u_light, uv + vec2(-t.x, t.y)).rg, layer),
		dot(texture2D(u_light, uv + fringe + t).rg + texture2D(u_light, uv + fringe - t).rg, layer)
	);
	return mix(vec3(focus), light / u_lightScale, u_projected);
}

// How much brighter than flat water the light is, leveling off at CAUSTIC_PEAK
vec3 brighter(vec3 light) {
	vec3 over = max(light - 1.0, 0.0);
	return over / (1.0 + over / CAUSTIC_PEAK);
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
	float aspect = u_resolution.x / u_resolution.y;

	// --- The water ---
	// The layers add up to one surface, which the tiles are seen through and
	// the crests and glint are on
	vec2 pos = screenUV * u_poolSize;
	vec2 surfaceUV = (pos + u_margin) / (u_poolSize + 2.0 * u_margin);
	vec4 ripples = texture2D(u_ripples, surfaceUV);
	vec4 breeze = texture2D(u_breeze, surfaceUV);
	float height = ripples.r + breeze.r;
	vec2 shift = ripples.gb + breeze.gb;

	// Looking straight down, we see the floor at the spot where light going
	// straight down here would land
	vec2 seen = pos + shift * REFRACT_SCALE;
	vec2 tileUV = seen / u_poolSize.y;
	// The ripples' light is cast, and seen, as if there were no breeze, so a
	// drip's ring stays round (see water-surface.frag)
	vec2 seenRipples = pos + ripples.gb * REFRACT_SCALE;
	vec3 rippleLight = floorLight(seenRipples / u_poolSize, ripples.gb, ripples.a, vec2(1.0, 0.0));
	vec3 breezeLight = floorLight(seen / u_poolSize, breeze.gb, breeze.a, vec2(0.0, 1.0));

	// --- Tile Grid Layout ---
	// The tile edge length arrives as a uniform so JS, this shader, and the
	// CSS placeholder all share one integer-CSS-pixel tile size:
	// min(22px, floor(width / 33)) — 9 rows on a wide 198px-tall canvas, at
	// least 33 columns (29 for the text + margin) on narrow ones. Integer tiles
	// keep the grid lines on pixel boundaries in both renderers, so the
	// placeholder and canvas can't drift apart, and make the tile counts
	// genuinely fractional, keeping the text snapping off float knife edges.
	float tileCountV = u_resolution.y / u_tilePx;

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
	vec3 grout = vec3(0.28, 0.48, 0.58);
	vec3 tileBase = vec3(0.459, 0.776, 0.894) * colorVar;
	vec3 textTile = vec3(0.95, 0.95, 1.0);
	vec3 color = mix(grout, mix(tileBase, textTile, isText), tileMask);

	// --- Tile Bevel ---
	// Fake a pillowed edge: near each tile border, tilt the surface outward
	// (sign(bg) picks the direction, the smoothstep ramps the tilt in over the
	// outer band of the tile) and light it from the same off-screen upper-left
	// light as the glint. Multiplying by the current color keeps the shading
	// tint-consistent, and by tileMask keeps grout flat. Pure ALU — no extra
	// texture reads. 0.30..0.43 = where the bevel starts and ends (tile face
	// spans |bg| < ~0.45); 0.14 = bevel contrast.
	vec2 bg = fract(tileUV * tileCountV) - 0.5;
	vec2 bevelSlope = sign(bg) * smoothstep(0.30, 0.43, abs(bg));
	float bevelLight = dot(bevelSlope, normalize(vec2(-0.35, 0.55)));
	color += color * bevelLight * 0.14 * tileMask;

	// --- Pool lights ---
	// After dark the sunlit palette gives way to the underwater lights: the
	// floor falls to a dim blue and brightens in pools around each lamp.
	float lamps = 0.0;
	if (u_daylight < 1.0) {
		lamps = poolLights(tileUV, aspect) * POOL_LIGHTS;
		vec3 night = vec3(0.17, 0.25, 0.38) + vec3(0.72, 0.95, 1.0) * lamps * 1.1;
		color *= mix(night, vec3(1.0), u_daylight);
		// light scattering off the water itself, so the lamps glow
		color += vec3(0.04, 0.22, 0.30) * lamps * (1.0 - u_daylight) * 0.35;
	}

	// --- Light on the floor ---
	// The light falls on the tiles, so it scales their color: brighter where
	// waves gathered it, darker where they took it from. By day it is the sun's
	// and at night the lamps', aqua and strongest near them; the 0.35 is lamp
	// light bounced around the whole pool, so the net never dies out.
	float lampLight = (0.35 + min(lamps, 1.2)) * NIGHT_CAUSTICS;
	float strength = mix(min(lampLight, 1.4), 1.0, u_daylight);
	vec3 bright = strength * (
		RIPPLE_CONTRAST * brighter(rippleLight) + CAUSTIC_CONTRAST * brighter(breezeLight)
	);
	vec3 dark = strength * (
		RIPPLE_CONTRAST * min(rippleLight - 1.0, 0.0) + CAUSTIC_CONTRAST * min(breezeLight - 1.0, 0.0)
	);
	color *= max(1.0 + bright + dark, 0.0);
	color += mix(vec3(0.55, 0.95, 1.0), vec3(1.0), u_daylight) * bright * CAUSTIC_WHITE;

	// --- Water ---
	// Absorption: red goes first, so white tiles read pale aqua through the
	// water. Applied to everything below the surface, caustics included.
	color *= mix(vec3(1.0), vec3(0.86, 0.97, 1.0), WATER_TINT);

	// --- Crests and troughs ---
	// The x/(1+x) curves respond linearly to small waves but level off for deep
	// troughs and tall crests, so a fast-moving pointer can't drive the water to
	// black.
	vec3 rippleHighlight = vec3(0.9, 0.97, 1.0);
	vec3 rippleShadow = vec3(0.15, 0.3, 0.4);
	float crest = max(height * CREST_LIGHT, 0.0);
	float trough = max(-height * CREST_LIGHT, 0.0);
	float crestLight = mix(0.35 + 0.5 * min(lamps, 1.0), 1.0, u_daylight);
	// 0.4 / 0.3 = max crest brightening / max trough darkening
	color += rippleHighlight * 0.4 * crestLight * crest / (1.0 + crest);
	color = mix(color, color * rippleShadow, 0.3 * trough / (1.0 + trough));

	// --- Specular Glint ---
	// Blinn-Phong: a facet reflects the light into the eye when its normal lies
	// along the half-vector between the light and view directions. The viewer
	// looks straight down, so with the light at ~41 degrees off vertical that is
	// ~20 degrees. lightDir points toward the off-screen upper-left light; 64 is
	// the glint tightness (higher = smaller, sharper sparkles); 0.4 is the
	// brightness. It fades with steepness, so a gentle breeze doesn't sparkle.
	// At night it is a streetlight's warm glint.
	vec3 surfN = normalize(vec3(-shift * GLINT_SLOPE, 1.0));
	vec3 lightDir = normalize(vec3(-0.35, 0.55, 0.75));
	vec3 halfVec = normalize(lightDir + vec3(0.0, 0.0, 1.0));
	float spec = pow(max(dot(surfN, halfVec), 0.0), 64.0);
	float rippleEnergy = clamp(length(shift) - 0.35, 0.0, 1.0);
	vec3 glintCol = mix(vec3(1.0, 0.82, 0.55) * NIGHT_GLINT, vec3(1.0, 0.98, 0.92), u_daylight);
	color += glintCol * spec * rippleEnergy * 0.4;

	// --- Output ---
	gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
