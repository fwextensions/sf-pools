import displayFragShader from "./header-shader.frag";
import simFragShader from "./water-sim.frag";
import { JS_PARAM_DEFAULTS } from "./water";

// ============================================================================
// TUNABLE SHADER PARAMETERS
//
// The shaders declare their knobs as `const float NAME = value;`, one per line.
// Production compiles them exactly as written, so the GLSL compiler folds them
// into the instructions that use them and they cost nothing.
//
// The tuning harness rewrites those same declarations into `uniform float NAME;`
// and drives them from sliders. That means:
//   - production pays nothing for tunability,
//   - the harness cannot drift out of sync with production, because the slider
//     DEFAULTS are parsed out of the shader source rather than duplicated here,
//   - a tuned value is pasted back by editing the one line the parser read.
//
// A `#define` preamble would be the obvious alternative and is wrong here: a
// `#define SIM_CURV_GAIN 0.2` textually rewrites the declaration itself into
// `const float 0.2 = 0.08;`, which does not compile. #define is still the only
// option for anything that must be a compile-time constant (loop bounds, #if
// switches); there are none left in these shaders.
// ============================================================================

export type ParamDomain = "display" | "sim" | "js";

export type ParamSpec = {
	name: string;
	domain: ParamDomain;
	group: string;
	label: string;
	min: number;
	max: number;
	step: number;
	/** what the number does, and which way to turn it */
	hint: string;
};

// Ranges are chosen to bracket the interesting region, not the legal one — a
// slider that spends most of its travel in a range nobody wants is useless.
export const PARAM_SPECS: ParamSpec[] = [
	// --- Caustics -----------------------------------------------------------
	{
		name: "CAUSTIC_DEPTH", domain: "display", group: "Caustics",
		label: "Refraction depth", min: 0.01, max: 0.12, step: 0.001,
		hint: "The master dial. How far below the surface the floor sits. Too low and the determinant never reaches zero, so there are no filaments at all — just soft shimmer. Too high and much of the frame is past the first fold, where this single-branch model renders a dark core but a real pool is bright. ~3% folded is the sweet spot.",
	},
	{
		name: "CAUSTIC_SOFT", domain: "display", group: "Caustics",
		label: "Filament softness", min: 0.03, max: 0.5, step: 0.005,
		hint: "Width of the Lorentzian core keeping 1/|det| finite. Sets both peak brightness (~1/this) and on-screen filament width. Raise it first if the caustics crawl or sparkle — a sub-pixel bright line aliases.",
	},
	{
		name: "CAUSTIC_KNEE", domain: "display", group: "Caustics",
		label: "Highlight knee", min: 0.2, max: 4.0, step: 0.05,
		hint: "Where the highlight reaches half brightness. Lower = more of the frame lights up; higher = only the hottest cores.",
	},
	{
		name: "CAUSTIC_DISPERSION", domain: "display", group: "Caustics",
		label: "Chromatic dispersion", min: 0.0, max: 0.25, step: 0.005,
		hint: "Spread of the refraction depth across R/G/B. Water's real value is ~3%; more exaggerates the colour fringe to stay visible at 8-bit.",
	},
	{
		name: "CAUSTIC_STRENGTH", domain: "display", group: "Caustics",
		label: "Highlight strength", min: 0.0, max: 1.5, step: 0.02,
		hint: "Overall brightness of the caustic highlight.",
	},
	{
		name: "CAUSTIC_SHADOW", domain: "display", group: "Caustics",
		label: "Shadow strength", min: 0.0, max: 1.0, step: 0.02,
		hint: "Depth of the defocused regions. Free from the same determinant — where light left, it is darker.",
	},

	// --- Wave field ---------------------------------------------------------
	{
		name: "SIM_CURV_GAIN", domain: "display", group: "Wave field",
		label: "Ripple lens gain", min: 0.0, max: 1.5, step: 0.005,
		hint: "How hard the simulated surface bends light: the caustics, and the tile refraction with them. A fresh pointer dent contributes ~968 before this gain, so the lens ceiling below keeps it from flashing.",
	},
	{
		name: "SIM_SLOPE_GAIN", domain: "display", group: "Wave field",
		label: "Ripple slope gain", min: 0.0, max: 40.0, step: 0.5,
		hint: "How hard simulated ripples drive the glint. Independent of the lens gain above; the tile refraction now follows the lens gain, so this no longer moves the tiles.",
	},
	{
		name: "SIM_HEIGHT_SCALE", domain: "display", group: "Wave field",
		label: "Ripple height lighting", min: 0.0, max: 4.0, step: 0.05,
		hint: "Scales raw sim height into the crest/trough brightening. Purely a lighting term — does not affect the caustic lens.",
	},
	{
		name: "SIM_CURV_MAX", domain: "display", group: "Wave field",
		label: "Ripple lens ceiling", min: 5.0, max: 500.0, step: 5.0,
		hint: "Ceiling on the curvature the simulation alone may put into the caustic lens — softens the bright-then-black flash in the frame a drip lands, without touching the settled field. It has to go LOW to do anything: at 100 the flash is indistinguishable from unlimited, and it only visibly softens around 30. Judge it by landing a drip in an A/B, not by the number. Raise toward 500 to disable.",
	},
	{
		name: "CURV_STENCIL", domain: "display", group: "Wave field",
		label: "Derivative stencil (texels)", min: 1.0, max: 4.0, step: 1.0,
		hint: "MUST stay a whole number — the sub-texel smoothing is only valid when every tap sits an integer number of texels away. 2 also nulls the grid's Nyquist mode exactly; at 1 the sim's sharp impulses stripe.",
	},
	{
		name: "REFRACT_SCALE", domain: "display", group: "Wave field",
		label: "Tile refraction (x lens)", min: 0.0, max: 2.0, step: 0.05,
		hint: "How far the tiles are displaced, as a multiple of what the caustic lens implies. At 1.0 the refraction and the caustics are the same map, so bright filaments land where the tiles look most compressed. Anything else is a deliberate departure from the physics — 0 leaves the tiles still under a live caustic web.",
	},
	{
		name: "GLINT_SLOPE", domain: "display", group: "Wave field",
		label: "Glint slope scale", min: 0.0, max: 1.0, step: 0.01,
		hint: "Converts wave slope into the normal's tilt for the specular glint. 1.0 is physical, but these slopes are far steeper than a real pool's, so lower values keep the glint to the steeper flanks. The glint peaks where the normal meets the light/view half-vector, ~20 degrees off vertical.",
	},

	// --- Simulation ---------------------------------------------------------
	{
		name: "WAVE_SPEED", domain: "sim", group: "Simulation",
		label: "Wave speed (c²)", min: 0.0005, max: 0.30, step: 0.0005,
		hint: "How far waves travel per sim step. This is c SQUARED, so the ring speed is its square root — 0.001 is a seventh of 0.05, not a fiftieth, and the bottom of this slider is far less extreme than it looks. MUST stay below 0.5 (CFL) or the sim explodes into checkerboard noise; the top is cut to 0.30 because the useful range turned out to be the bottom. Slow waves also travel less far before damping takes them, since decay distance is speed times decay time.",
	},
	{
		name: "DAMPING", domain: "sim", group: "Simulation",
		label: "Damping", min: 0.95, max: 1.0, step: 0.0005,
		hint: "Energy retained per step, and the parameter that decides whether a travelling front can cross the header at all. At 0.985 with 2 substeps a wave e-folds in ~0.55s while moving ~114 CSS px/s, so it dies ~60px from where it was made — a line swell never gets across. ~0.995 with speed 0.4 and 3 substeps gives ~375px. Finer steps than the other sliders because the decay time is 1/(1-this): 0.995 vs 0.996 is a 20% difference.",
	},
	{
		name: "VISCOSITY", domain: "sim", group: "Simulation",
		label: "Viscosity", min: 0.0, max: 0.03, step: 0.0005,
		hint: "Wavelength-selective damping, unlike Damping above which takes the same cut from everything. Scales with k²: the grid's checkerboard noise loses ~20x more per step than a 10-texel drip ring, so injection noise and stripes die in a few frames while rings survive. 0 is the old sim. Rings do lose a little extra — at 0.003 about 20% per second — so compensate with Damping, not by zeroing this. Keep well below 0.12 or the viscous step goes unstable.",
	},
	// --- Breeze (sim side: the pressure pattern that raises the ripples) -----
	{
		name: "WIND_AMP", domain: "sim", group: "Breeze",
		label: "Breeze strength", min: 0.0, max: 0.003, step: 0.00005,
		hint: "Force the breeze adds to the water each sim step. The ripples settle where this balances damping and viscosity, so their height goes roughly with it. 0 turns the breeze off and the pool goes flat between drips.",
	},
	{
		name: "WIND_SCALE", domain: "sim", group: "Breeze",
		label: "Eddy size (texels)", min: 3.0, max: 20.0, step: 0.5,
		hint: "Size of the wind's pressure eddies. The ripples come out about one to two of these long, so this is the ripple-size knob. Below ~4 the sim's viscosity eats them.",
	},
	{
		name: "WIND_ANGLE", domain: "sim", group: "Breeze",
		label: "Ripple angle (deg)", min: 0.0, max: 70.0, step: 1.0,
		hint: "The eddies travel at wave speed / cos(this), so ripples heading this far either side of the wind keep pace with them and grow. Two trains cross at twice this angle, which nets the caustics into diamonds; 0 gives parallel ridges marching downwind.",
	},
	{
		name: "WIND_CHURN", domain: "sim", group: "Breeze",
		label: "Eddy churn (per s)", min: 0.05, max: 2.0, step: 0.05,
		hint: "How often the eddies re-form. Slower lets each pattern build bigger, more regular ripples; faster reads more turbulent and choppier.",
	},
	{
		name: "GUST_SCALE", domain: "sim", group: "Breeze",
		label: "Gust patch size (texels)", min: 20.0, max: 200.0, step: 5.0,
		hint: "Size of the patches the breeze blows in (cat's paws).",
	},
	{
		name: "GUST_SPEED", domain: "sim", group: "Breeze",
		label: "Gust speed (x wave speed)", min: 0.5, max: 8.0, step: 0.1,
		hint: "How fast the gust patches sweep across the pool, as a multiple of the ripples' own speed.",
	},
	{
		name: "GUST_FLOOR", domain: "sim", group: "Breeze",
		label: "Breeze between gusts", min: 0.0, max: 1.0, step: 0.05,
		hint: "Breeze strength outside the patches, as a fraction of inside one. 1 is an even breeze with no gusts; 0 leaves calm water between them.",
	},
	{
		name: "JITTER_WAVELENGTH", domain: "sim", group: "Simulation",
		label: "Scroll swell roughness (texels)", min: 1.0, max: 24.0, step: 1.0,
		hint: "Texels per noise cell along the scroll swell's leading edge. At 1 this is white noise at the grid's Nyquist frequency, which the caustic lens amplifies into hard vertical stripes; higher keeps the front irregular but band-limited.",
	},

	// --- Pointer input (JS side — these shape the impulse before it reaches
	// the shader, so they cannot be uniforms) --------------------------------
	{
		name: "IMPULSE_BASE", domain: "js", group: "Pointer input",
		label: "Dent depth, slow drag", min: 0.0, max: 0.6, step: 0.01,
		hint: "How deep the dent is when the pointer is barely moving.",
	},
	{
		name: "IMPULSE_PER_PX", domain: "js", group: "Pointer input",
		label: "Depth per px/frame of speed", min: 0.0, max: 0.03, step: 0.001,
		hint: "How much faster pointer movement deepens the dent. The caustic lens reads curvature directly, so a deep dent throws a much brighter flare than the wake it leaves — lower this if the moment of contact overpowers the ripples that follow.",
	},
	{
		name: "IMPULSE_MAX", domain: "js", group: "Pointer input",
		label: "Dent depth cap", min: 0.05, max: 1.5, step: 0.05,
		hint: "Ceiling on dent depth however fast the pointer moves.",
	},
	{
		name: "CLICK_AMP", domain: "js", group: "Pointer input",
		label: "Click splash depth", min: 0.0, max: 2.0, step: 0.05,
		hint: "A click stamps a point dent this deep, with no sweep.",
	},
	{
		name: "SIM_IMPULSE_RADIUS", domain: "js", group: "Pointer input",
		label: "Dent radius (texels)", min: 1.0, max: 12.0, step: 0.5,
		hint: "Width of the Gaussian dent. Wider dents have gentler curvature for the same depth, so they lens more softly.",
	},
	{
		name: "SIM_SUBSTEPS", domain: "js", group: "Pointer input",
		label: "Sim steps per 1/60s", min: 1, max: 4, step: 1,
		hint: "Wave-equation steps per 1/60s of simulated time, at any frame rate. More makes ripples travel and decay faster, at proportional GPU cost.",
	},
	{
		name: "SCROLL_AMP_MAX", domain: "js", group: "Pointer input",
		label: "Scroll swell cap", min: 0.0, max: 1.0, step: 0.02,
		hint: "Ceiling on the swell height a scroll jerk can inject.",
	},
	{
		name: "SWELL_RADIUS", domain: "js", group: "Pointer input",
		label: "Scroll swell width (texels)", min: 1.0, max: 8.0, step: 0.5,
		hint: "Half-width of the band a scroll jerk injects. Narrow fronts carry more of their energy in short wavelengths, which this sim damps at the same rate as long ones and so loses first; wider fronts travel further but lens more softly.",
	},

	// --- Breeze heading (JS side: steers the sim's pressure pattern) --------
	{
		name: "WIND_HEADING_DEG", domain: "js", group: "Breeze",
		label: "Wind heading (deg)", min: -180.0, max: 180.0, step: 5.0,
		hint: "Direction the breeze blows toward, counterclockwise from rightward. Along the header's long axis gives the ripples the longest run.",
	},
	{
		name: "WIND_WANDER_DEG", domain: "js", group: "Breeze",
		label: "Heading wander (deg)", min: 0.0, max: 90.0, step: 5.0,
		hint: "How far the heading drifts either side over a minute or two.",
	},

	// --- Ambient drips -----------------------------------------------------
	{
		name: "DRIP_AMBIENT_AMP", domain: "js", group: "Ambient drips",
		label: "Drip depth", min: 0.0, max: 1.0, step: 0.02,
		hint: "Depth of each timed drip; 0 disables them. A drip radiates a circular front that reflects off all four walls and crosses its own earlier rings — the interference of several drips at different ages is what the reference demo's idle water actually is. Wants a high damping to be worth anything: the rings have to outlive the gap between drips or they never overlap.",
	},
	{
		name: "DRIP_PERIOD_S", domain: "js", group: "Ambient drips",
		label: "Seconds between drips", min: 0.25, max: 10.0, step: 0.25,
		hint: "Mean gap between drips, each firing at a hashed moment inside its window. The number that matters is this against the decay time: shorter and rings from several generations overlap, longer and you watch one ring at a time expand and die.",
	},
	{
		name: "DRIP_RADIUS", domain: "js", group: "Ambient drips",
		label: "Drip radius (texels)", min: 1.0, max: 12.0, step: 0.5,
		hint: "Width of the Gaussian dent, independent of the pointer's. This is the strongest lever on the initial flash, because peak curvature goes as depth/radius² while the water displaced — which is what sets the ripple that follows — goes as depth×radius². So you can trade one against the other: multiply this by k and divide Drip depth by k², and the ripple carries the same energy while the opening curvature drops by k⁴. Radius 3→5 with depth 0.35→0.13 is a 7.7x gentler start for the same wave.",
	},
	// --- Water -------------------------------------------------------------
	{
		name: "WATER_TINT", domain: "display", group: "Water",
		label: "Water tint", min: 0.0, max: 2.0, step: 0.05,
		hint: "Absorption: red goes first, so white tiles read pale aqua. The CSS placeholder colors are scaled for 1.0.",
	},
	// --- Night ----------------------------------------------------------------
	{
		name: "POOL_LIGHTS", domain: "display", group: "Night",
		label: "Pool lights", min: 0.0, max: 3.0, step: 0.05,
		hint: "Brightness of the underwater lights in the long walls. Set the time of day to night to see them.",
	},
	{
		name: "NIGHT_CAUSTICS", domain: "display", group: "Night",
		label: "Night caustics", min: 0.0, max: 4.0, step: 0.05,
		hint: "Lamp light bounced off the underside of the surface, focused into a caustic web around each lamp. 0 leaves the night water only bending the tiles.",
	},
	{
		name: "NIGHT_GLINT", domain: "display", group: "Night",
		label: "Night glint", min: 0.0, max: 3.0, step: 0.05,
		hint: "Warm streetlight glints off the ripples after dark.",
	},
];

/** Parse `const float NAME = <number>;` out of a shader source. */
function parseDefault(src: string, name: string): number | undefined {
	const m = src.match(
		new RegExp(`const\\s+float\\s+${name}\\s*=\\s*(-?[0-9]*\\.?[0-9]+)\\s*;`)
	);
	return m ? Number(m[1]) : undefined;
}

function sourceFor(domain: ParamDomain): string {
	return domain === "sim" ? simFragShader : displayFragShader;
}

/**
 * Slider defaults, read out of the shader source at import time so they are
 * always whatever production actually compiles.
 */
export const PARAM_DEFAULTS: Record<string, number> = (() => {
	const out: Record<string, number> = {};
	for (const spec of PARAM_SPECS) {
		if (spec.domain === "js") {
			// JS-side numbers live in water.ts, not in a shader.
			const v = (JS_PARAM_DEFAULTS as Record<string, number>)[spec.name];
			if (v === undefined) {
				console.warn(`[shader-params] no JS default for ${spec.name}`);
			} else {
				out[spec.name] = v;
			}
			continue;
		}
		const value = parseDefault(sourceFor(spec.domain), spec.name);
		if (value === undefined) {
			// Loud rather than silent: a renamed constant would otherwise give the
			// harness a plausible-looking 0 and quietly misreport production.
			console.warn(
				`[shader-params] no "const float ${spec.name} = ...;" found in the ` +
				`${spec.domain} shader — the slider will not match production.`
			);
			continue;
		}
		out[spec.name] = value;
	}
	return out;
})();

/**
 * Rewrite the listed `const float` declarations into `uniform float`, so they
 * can be driven live. Returns the source unchanged for any name it cannot find,
 * which keeps a typo from silently producing a shader whose uniform is never
 * set (and therefore reads as 0.0).
 */
export function withTunableUniforms(src: string, names: string[]): string {
	let out = src;
	for (const name of names) {
		const decl = new RegExp(
			`const\\s+float\\s+${name}\\s*=\\s*-?[0-9]*\\.?[0-9]+\\s*;`
		);
		if (!decl.test(out)) continue;
		out = out.replace(decl, `uniform float ${name};`);
	}
	return out;
}

export const JS_TUNABLES = PARAM_SPECS.filter(s => s.domain === "js").map(s => s.name);
export const DISPLAY_TUNABLES = PARAM_SPECS.filter(s => s.domain === "display").map(s => s.name);
export const SIM_TUNABLES = PARAM_SPECS.filter(s => s.domain === "sim").map(s => s.name);

/** The two lab shader sources, with every tunable promoted to a uniform. */
export const LAB_DISPLAY_SRC = withTunableUniforms(displayFragShader, DISPLAY_TUNABLES);
export const LAB_SIM_SRC = withTunableUniforms(simFragShader, SIM_TUNABLES);

/** Emit a tuned set as the GLSL lines to paste back over the originals. */
export function toGlsl(values: Record<string, number>): string {
	const groups = new Map<string, string[]>();
	for (const spec of PARAM_SPECS) {
		const v = values[spec.name];
		if (v === undefined || v === PARAM_DEFAULTS[spec.name]) continue;
		if (spec.domain === "js") {
			if (!groups.has("water.ts")) groups.set("water.ts", []);
			const dec = Math.max(0, -Math.floor(Math.log10(spec.step)));
			groups.get("water.ts")!.push(`const ${spec.name} = ${v.toFixed(dec)};`);
			continue;
		}
		const file = spec.domain === "sim" ? "water-sim.frag" : "header-shader.frag";
		if (!groups.has(file)) groups.set(file, []);
		// Range inputs accumulate binary float error (0.1 + 0.2 lands on
		// 0.30000000000000004), so round to the slider's own precision rather
		// than pasting that into the shader. GLSL needs a decimal point on a
		// float literal, hence the toFixed(1) floor.
		const decimals = Math.max(1, -Math.floor(Math.log10(spec.step)));
		groups.get(file)!.push(`const float ${spec.name} = ${v.toFixed(decimals)};`);
	}
	if (groups.size === 0) return "// no changes from the committed defaults";
	return [...groups.entries()]
		.map(([file, lines]) => `// ${file}\n${lines.join("\n")}`)
		.join("\n\n");
}
