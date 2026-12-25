import displayFragShader from "./header-shader.frag";
import simFragShader from "./water-sim.frag";
import surfaceFragShader from "./water-surface.frag";
import { BREEZE_DEFAULTS } from "./breeze";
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
// `#define LIGHT_BEND 0.2` textually rewrites the declaration itself into
// `const float 0.2 = 2.3;`, which does not compile. #define is still the only
// option for anything that must be a compile-time constant (loop bounds, #if
// switches); there are none left in these shaders.
// ============================================================================

export type ParamDomain = "display" | "surface" | "sim" | "js";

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
	// --- Breeze ---------------------------------------------------------------
	{
		name: "BREEZE_STRENGTH", domain: "js", group: "Breeze",
		label: "Strength", min: 0.0, max: 2.0, step: 0.05,
		hint: "Height of the breeze's waves. 0 is flat calm between drips; low values dapple; past about 1.3 the net of light breaks up into a tangle.",
	},
	{
		name: "BREEZE_WAVELENGTH", domain: "js", group: "Breeze",
		label: "Wavelength (tiles)", min: 1.5, max: 8.0, step: 0.1,
		hint: "The wavelength that does the most focusing, which sets the size of the net of light. Waves from half to three times this are in the mix.",
	},
	{
		name: "BREEZE_SPEED", domain: "js", group: "Breeze",
		label: "Speed", min: 0.0, max: 3.0, step: 0.05,
		hint: "How fast the breeze's waves run. Real water with 8 inch tiles would be about 4.",
	},
	{
		name: "BREEZE_FOCUS", domain: "js", group: "Breeze",
		label: "Downwind focus", min: 0.0, max: 1.0, step: 0.05,
		hint: "0 = waves run every way equally, so the water moves on the spot; 1 = none run upwind, so it visibly drifts with the wind.",
	},
	{
		name: "BREEZE_TURN_S", domain: "js", group: "Breeze",
		label: "Wind turns once in (s)", min: 10.0, max: 300.0, step: 5.0,
		hint: "How long the wind takes to swing all the way around the pool. Moving this slider makes the wind jump.",
	},
	{
		name: "BREEZE_GUSTS", domain: "js", group: "Breeze",
		label: "Gustiness", min: 0.0, max: 1.0, step: 0.05,
		hint: "Difference between the livelier patches drifting across the pool and the lulls between them.",
	},

	// --- Caustics -----------------------------------------------------------
	{
		name: "LIGHT_BEND", domain: "surface", group: "Caustics",
		label: "Light bend", min: 0.0, max: 6.0, step: 0.1,
		hint: "How far sideways the surface throws light, which stands for the depth of the pool. The one number behind the net of light: low only dapples, high tangles.",
	},
	{
		name: "LIGHT_REACH", domain: "surface", group: "Caustics",
		label: "Light reach (tiles)", min: 0.4, max: 1.9, step: 0.1,
		hint: "The furthest light may land from where it went in. Only steep new splashes get near it.",
	},
	{
		name: "CAUSTIC_CONTRAST", domain: "display", group: "Caustics",
		label: "Breeze contrast", min: 0.0, max: 1.0, step: 0.02,
		hint: "How strongly the breeze's light shows on the tiles, bright and dark alike. Lower keeps the logo calmer.",
	},
	{
		name: "RIPPLE_CONTRAST", domain: "display", group: "Caustics",
		label: "Drip and drag contrast", min: 0.0, max: 1.0, step: 0.02,
		hint: "The same for the light of drips, wakes and splashes, so they can stand out from the breeze.",
	},
	{
		name: "CAUSTIC_PEAK", domain: "display", group: "Caustics",
		label: "Peak brightness", min: 0.5, max: 10.0, step: 0.1,
		hint: "Where the brightest lines level off.",
	},
	{
		name: "CAUSTIC_WHITE", domain: "display", group: "Caustics",
		label: "Whiteness", min: 0.0, max: 1.0, step: 0.02,
		hint: "How much of the brightest light shows as white rather than as the tile's own color.",
	},
	{
		name: "CAUSTIC_DISPERSION", domain: "display", group: "Caustics",
		label: "Color fringes", min: 0.0, max: 0.3, step: 0.01,
		hint: "Spread between red and blue at the edges of the bright lines.",
	},

	// --- Surface --------------------------------------------------------------
	{
		name: "REFRACT_SCALE", domain: "display", group: "Surface",
		label: "Tile refraction", min: 0.0, max: 1.0, step: 0.02,
		hint: "How far the tiles appear to move, as a fraction of how far the light does. 1.0 is a real pool seen from above, and turns the grid to jelly.",
	},
	{
		name: "CREST_LIGHT", domain: "display", group: "Surface",
		label: "Crest lighting", min: 0.0, max: 4.0, step: 0.1,
		hint: "Brightening of crests and darkening of troughs.",
	},
	{
		name: "GLINT_SLOPE", domain: "display", group: "Surface",
		label: "Glint", min: 0.0, max: 1.0, step: 0.02,
		hint: "How steep the surface looks to the light glinting off it. Only the steeper flanks should catch it.",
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
	{
		name: "JITTER_WAVELENGTH", domain: "sim", group: "Simulation",
		label: "Swell front roughness (texels)", min: 1.0, max: 24.0, step: 1.0,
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
		hint: "Half-width of the front a scroll sends out. Narrow fronts carry more of their energy in short wavelengths, which this sim damps at the same rate as long ones and so loses first; wider fronts travel further but lens more softly.",
	},

	// --- Drips ----------------------------------------------------------------
	{
		name: "DRIP_AMBIENT_AMP", domain: "js", group: "Ambient drips",
		label: "Drip depth", min: 0.0, max: 1.0, step: 0.02,
		hint: "Depth of each timed drip; 0 disables them. A drip sends out a ring that reflects off all four walls and crosses the rings before it.",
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
		hint: "Lamp light bounced off the underside of the surface, focused into a net of light around each lamp. 0 leaves the night water only bending the tiles.",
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
	if (domain === "sim") return simFragShader;
	return domain === "surface" ? surfaceFragShader : displayFragShader;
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
export const SURFACE_TUNABLES = PARAM_SPECS.filter(s => s.domain === "surface").map(s => s.name);

/** The lab's shader sources, with every tunable promoted to a uniform. */
export const LAB_DISPLAY_SRC = withTunableUniforms(displayFragShader, DISPLAY_TUNABLES);
export const LAB_SIM_SRC = withTunableUniforms(simFragShader, SIM_TUNABLES);
export const LAB_SURFACE_SRC = withTunableUniforms(surfaceFragShader, SURFACE_TUNABLES);

/** Emit a tuned set as the GLSL lines to paste back over the originals. */
export function toGlsl(values: Record<string, number>): string {
	const groups = new Map<string, string[]>();
	for (const spec of PARAM_SPECS) {
		const v = values[spec.name];
		if (v === undefined || v === PARAM_DEFAULTS[spec.name]) continue;
		if (spec.domain === "js") {
			const isBreeze = spec.name in BREEZE_DEFAULTS;
			const file = isBreeze ? "breeze.ts" : "water.ts";
			if (!groups.has(file)) groups.set(file, []);
			const dec = Math.max(0, -Math.floor(Math.log10(spec.step)));
			groups.get(file)!.push(isBreeze
				? `${spec.name}: ${v.toFixed(dec)},`
				: `const ${spec.name} = ${v.toFixed(dec)};`);
			continue;
		}
		const file = { sim: "water-sim.frag", surface: "water-surface.frag", display: "header-shader.frag" }[spec.domain];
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
