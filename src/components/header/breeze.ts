/**
 * The breeze: what keeps the pool moving between drips and visitors.
 *
 * It is a few dozen small waves crossing the pool in every direction, each
 * moving at the speed water gives a wave of its length: long ones quickly,
 * short ones slowly. That difference is why real water never repeats itself or
 * marches along as a rigid pattern, and it is what the simulation can't do,
 * since its ripples all travel at one speed. So these waves aren't pushed into
 * the simulation; water-surface.frag adds them to the ripples it makes.
 *
 * The wind only decides how high each wave is. As it swings around and rises
 * and falls, waves heading downwind grow and the rest shrink, smoothly, with
 * no fronts sent out and nothing that starts or stops.
 *
 * Lengths are in units of 22 CSS px, a desktop tile.
 */

/** Must match WAVES in water-surface.frag */
export const WAVES = 30;

export type BreezeParams = {
	/** overall height of the waves; 0 is flat calm */
	BREEZE_STRENGTH: number;
	/** how fast the waves run; real water with 8 inch tiles would be about 4 */
	BREEZE_SPEED: number;
	/** wavelength that focuses the most light, in units */
	BREEZE_WAVELENGTH: number;
	/** 0 = waves run every way equally, 1 = none run upwind */
	BREEZE_FOCUS: number;
	/** seconds for the wind to swing once around the pool */
	BREEZE_TURN_S: number;
	/** how much livelier a gust is than the lull around it, 0..1 */
	BREEZE_GUSTS: number;
};

export const BREEZE_DEFAULTS: BreezeParams = {
	BREEZE_STRENGTH: 1,
	BREEZE_SPEED: 0.7,
	BREEZE_WAVELENGTH: 2.8,
	BREEZE_FOCUS: 0.7,
	BREEZE_TURN_S: 80,
	BREEZE_GUSTS: 0.45,
};

const SHORTEST = 0.5; // wavelengths, as multiples of BREEZE_WAVELENGTH
const LONGEST = 3;
// A wave k units^-1 long turns over sqrt(GRAVITY * k) radians a second, as
// waves in deep water do. True gravity would be about 48 here, with 8 inch
// tiles; this runs them at about a quarter of the speed, and BREEZE_SPEED slows them
// further, to be calm behind a header.
const GRAVITY = 3.5;
// Curvature the whole set adds up to (RMS, per unit), before gusts. Curvature
// is what focuses light, so it is held steady whatever the wavelength.
const CURVATURE = 0.29;
// The gusts' patches: how long, lying which way, and carried how fast (units
// a second)
const GUST_LENGTHS = [31, 19];
const GUST_HEADINGS = [0.5, -0.8];
const GUST_DRIFT = 2.5;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TAU = Math.PI * 2;

export type Breeze = {
	/** xy = wave vector, z = phase, w = height, for each wave */
	waves: Float32Array;
	/** xy = wave vector, z = phase, w = strength, for the two gust patterns */
	gusts: Float32Array;
	/** let `dt` seconds of wind blow */
	advance: (dt: number, params: BreezeParams) => void;
};

export function createBreeze(): Breeze {
	const waves = new Float32Array(WAVES * 4);
	const gusts = new Float32Array(2 * 4);
	// Phases are kept here, wrapped, rather than worked out from a time in the
	// shader, which would lose precision in a tab left open for days.
	const phases = Array.from({ length: WAVES }, (_, i) => (i * i * 2.39996) % TAU);
	const gustPhases = [0.8, 3.9];
	let time = 0;

	function advance(dt: number, params: BreezeParams) {
		time += dt;
		// Swings around the pool, now quicker, now hesitating or backing a little
		const turn = params.BREEZE_TURN_S > 0 ? TAU / params.BREEZE_TURN_S : 0;
		const wind = 0.6 + turn * time + 0.8 * Math.sin(turn * 2.7 * time) + 0.4 * Math.sin(turn * 6.1 * time + 1);

		let total = 0;
		for (let i = 0; i < WAVES; i++) {
			// Neighbours in length are the golden angle apart in heading, so no
			// two line up into a visible grain
			const t = (i + 0.5) / WAVES;
			const length = params.BREEZE_WAVELENGTH * SHORTEST * Math.pow(LONGEST / SHORTEST, t);
			const k = TAU / length;
			const heading = i * GOLDEN_ANGLE;
			phases[i] = (phases[i] + Math.sqrt(GRAVITY * k) * params.BREEZE_SPEED * dt) % TAU;

			const downwind = 0.5 + 0.5 * Math.cos(heading - wind);
			const push = 1 - params.BREEZE_FOCUS + params.BREEZE_FOCUS * downwind * downwind;
			// Most curvature near BREEZE_WAVELENGTH, tapering either side
			const octaves = Math.log2(length / params.BREEZE_WAVELENGTH);
			const curvature = push * Math.exp(-octaves * octaves * 0.9);
			total += curvature * curvature / 2;
			waves[i * 4] = Math.cos(heading) * k;
			waves[i * 4 + 1] = Math.sin(heading) * k;
			waves[i * 4 + 2] = phases[i];
			waves[i * 4 + 3] = curvature / (k * k);
		}
		const scale = total > 0 ? params.BREEZE_STRENGTH * CURVATURE / Math.sqrt(total) : 0;
		for (let i = 0; i < WAVES; i++) waves[i * 4 + 3] *= scale;

		// Two broad patterns that cross, so patches of stronger wind have no
		// regular shape. The wind carries them along but never turns them: that
		// would whip the far end of the pool around.
		for (let i = 0; i < 2; i++) {
			const k = TAU / GUST_LENGTHS[i];
			const heading = GUST_HEADINGS[i];
			const speed = GUST_DRIFT * params.BREEZE_SPEED * Math.cos(heading - wind);
			gustPhases[i] = (gustPhases[i] + k * speed * dt) % TAU;
			gusts[i * 4] = Math.cos(heading) * k;
			gusts[i * 4 + 1] = Math.sin(heading) * k;
			gusts[i * 4 + 2] = gustPhases[i];
			gusts[i * 4 + 3] = params.BREEZE_GUSTS / 2;
		}
	}

	advance(0, BREEZE_DEFAULTS);
	return { waves, gusts, advance };
}
