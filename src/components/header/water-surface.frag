precision highp float;

// ============================================================================
// THE WATER SURFACE
//
// Two layers move the water, the simulated ripples and the breeze, and this
// is run once for each. Small waves on water pass through each other and add,
// so the display shader adds the layers for everything seen at the surface.
//
// They stay apart for the light. In a real pool the breeze would also throw a
// ring's light about, and a drip's circle would land on the floor bent out of
// shape. Casting each layer's light on its own keeps rings round.
//
// Lengths are in UNITS of 22 CSS px, a desktop tile. The texture reaches past
// the pool's walls by u_margin, because light that enters out there can still
// land on the floor we see.
//
// Writes: r = height, gb = how far light coming straight down here lands to
// the side, in units, a = how much it is focused on the way (WebGL 1 only,
// see below).
// ============================================================================

// Must match WAVES in breeze.ts
#define WAVES 30

uniform float u_layer;      // 0.0 = ripples, 1.0 = breeze
uniform sampler2D u_water;  // the simulation, r = height
uniform vec2 u_waterSize;   // its size, in texels
uniform vec2 u_poolSize;    // units
uniform vec2 u_margin;      // units
uniform vec4 u_waves[WAVES];  // xy = wave vector, z = phase, w = height
uniform vec4 u_gusts[2];    // xy = wave vector, z = phase, w = strength

varying vec2 vTexCoord;

// How far sideways light lands on the floor for each unit of surface slope.
// It stands for the depth of the pool and for how much water bends light, and
// it is the one number behind the caustics: too low and light only dapples,
// higher and it draws a net of bright lines, higher still and the net breaks
// up into a tangle.
const float LIGHT_BEND = 2.3;
// The furthest light may land from where it went in, in units. A fresh splash
// is far steeper than a travelling ring and would otherwise throw light halfway
// across the pool. Gentle slopes are not affected.
const float LIGHT_REACH = 1.6;

// The simulation continues past the walls as its own mirror image, which is
// how water looks to a wave that reflects off them.
float simTexel(vec2 i) {
	i = mix(i, -1.0 - i, step(i, vec2(-0.5)));
	i = mix(i, 2.0 * u_waterSize - 1.0 - i, step(u_waterSize - 0.5, i));
	return texture2D(u_water, (i + 0.5) / u_waterSize).r;
}

// The weights of a cubic B-spline over four texels, and of its first two
// derivatives. Its curvature is continuous, and curvature is what focuses
// light: anything less smooth shows the simulation's grid in the caustics. It
// needs no texture filtering, which iPhones don't have for 32-bit floats.
void spline(float f, out vec4 w, out vec4 d, out vec4 dd) {
	float g = 1.0 - f;
	float f2 = f * f;
	float g2 = g * g;
	w = vec4(g2 * g, 4.0 - 6.0 * f2 + 3.0 * f2 * f, 4.0 - 6.0 * g2 + 3.0 * g2 * g, f2 * f) / 6.0;
	d = vec4(-0.5 * g2, 1.5 * f2 - 2.0 * f, 2.0 * g - 1.5 * g2, 0.5 * f2);
	dd = vec4(g, 3.0 * f - 2.0, 3.0 * g - 2.0, f);
}

// The simulated ripples: drips, wakes and splashes
void ripples(vec2 pos, inout float height, inout vec2 slope, inout vec3 curve) {
	vec2 texelsPerUnit = u_waterSize / u_poolSize;
	vec2 at = pos * texelsPerUnit - 0.5;
	vec2 base = floor(at);
	vec4 wx, dx, ddx, wy, dy, ddy;
	spline(at.x - base.x, wx, dx, ddx);
	spline(at.y - base.y, wy, dy, ddy);
	for (int j = 0; j < 4; j++) {
		float y = base.y + float(j) - 1.0;
		vec4 row = vec4(
			simTexel(vec2(base.x - 1.0, y)), simTexel(vec2(base.x, y)),
			simTexel(vec2(base.x + 1.0, y)), simTexel(vec2(base.x + 2.0, y))
		);
		vec3 across = vec3(dot(row, wx), dot(row, dx), dot(row, ddx));
		height += across.x * wy.x;
		slope += vec2(across.y * wy.x, across.x * dy.x);
		curve += vec3(across.z * wy.x, across.x * ddy.x, across.y * dy.x);
		// step the row's weights along; WebGL 1 can't index a vector in a loop
		wy = wy.yzwx;
		dy = dy.yzwx;
		ddy = ddy.yzwx;
	}
	slope *= texelsPerUnit;
	curve *= vec3(texelsPerUnit * texelsPerUnit, texelsPerUnit.x * texelsPerUnit.y);
}

// The breeze's waves
void breeze(vec2 pos, inout float height, inout vec2 slope, inout vec3 curve) {
	float wind = 0.0;
	vec2 breezeSlope = vec2(0.0);
	vec3 breezeCurve = vec3(0.0);
	for (int i = 0; i < WAVES; i++) {
		vec4 wave = u_waves[i];
		float a = dot(wave.xy, pos) - wave.z;
		float s = wave.w * sin(a);
		wind += s;
		breezeSlope += wave.w * cos(a) * wave.xy;
		breezeCurve -= s * vec3(wave.xy * wave.xy, wave.x * wave.y);
	}
	// Gusts: broad patches of livelier and calmer water drifting downwind
	float gust = 1.0;
	vec2 gustSlope = vec2(0.0);
	for (int i = 0; i < 2; i++) {
		vec4 g = u_gusts[i];
		float a = dot(g.xy, pos) - g.z;
		gust += g.w * sin(a);
		gustSlope += g.w * cos(a) * g.xy;
	}
	height = wind * gust;
	slope = breezeSlope * gust + wind * gustSlope;
	curve = breezeCurve * gust;
}

void main() {
	vec2 pos = vTexCoord * (u_poolSize + 2.0 * u_margin) - u_margin;

	float height = 0.0;
	vec2 slope = vec2(0.0);
	vec3 curve = vec3(0.0); // xx, yy, xy
	if (u_layer < 0.5) ripples(pos, height, slope, curve);
	else breeze(pos, height, slope, curve);

	// --- Light ---
	vec2 shift = LIGHT_BEND * slope;
	shift *= inversesqrt(1.0 + dot(shift, shift) / (LIGHT_REACH * LIGHT_REACH));

	// Without WebGL 2 there is no light map, so judge from this point's own
	// curvature how tightly its light is gathered: the area a patch of light
	// covers when it lands is the determinant of the map from surface to floor.
	// It misses light arriving from elsewhere, but draws the same bright lines.
	// Half the bend keeps it short of the point where that would matter most.
	vec3 c = 0.5 * LIGHT_BEND * curve;
	float area = abs((1.0 + c.x) * (1.0 + c.y) - c.z * c.z);
	float focus = 1.2 / (area + 0.2);

	gl_FragColor = vec4(height, shift, focus);
}
