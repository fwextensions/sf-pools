import displayFragShader from "./header-shader.frag";
import simFragShader from "./water-sim.frag";
import { headerHeightPx, TILE_MAX_PX, tileCssPx } from "./HeaderPlaceholder";
import { pageZoom, zoomedHeaderHeightPx } from "./page-zoom";
import { daylight, PRESET_ALTITUDES, sunAltitudeDeg } from "./sun";
import {
	advanceSimClock,
	takeSimSteps,
	createFramePacer,
	createSimClock,
	frameDue,
	dueBucket,
	hash01,
} from "./wave-schedule";
import { QuadRenderer, type Filtering, type Program, type Target } from "./webgl";

// Size the simulation by CSS pixels, not a fixed texel count, so ripples
// have the same on-screen wavelength, dent size, and speed on every device.
// (A fixed 512-wide sim made one texel ~2.7px on desktop but ~0.8px on a
// phone, so phone ripples came out small and overly crisp.) Texels stay
// square on screen so waves propagate isotropically.
const SIM_TEXEL_CSS_PX = 3;
const SIM_MAX_WIDTH = 512;
const SIM_MIN_WIDTH = 96;
// Wave-equation steps per 1/60s of simulated time, whatever the frame rate
// (see takeSimSteps); more = faster waves.
const SIM_SUBSTEPS = 3;
const SIM_IMPULSE_RADIUS = 3.0; // pointer dent radius, in sim texels

// Pointer dent depth: IMPULSE_BASE for a slow drag, rising with pointer speed
// at IMPULSE_PER_PX and capped at IMPULSE_MAX. These were 0.15 / 0.01 / 1.0,
// which let an ordinary flick carve a full-depth trough — fine when curvature
// only scaled a texture, but the caustic lens reads curvature directly, so a
// full-depth dent throws a glare far brighter than the settled ripples that
// follow it. Halved, so the moment of contact is closer in strength to the
// wake it leaves behind.
const IMPULSE_BASE = 0.08;
const IMPULSE_PER_PX = 0.005;
const IMPULSE_MAX = 0.5;
const CLICK_AMP = 0.7; // clicks still splash harder than moves (was 1.2)
const MAX_PIXEL_DENSITY = 1.5; // retina resolution is invisible on blurry water

// Scroll-driven swell: inertia responds to acceleration, not velocity, so
// the water sloshes when scrolling starts, stops, or jerks — a steady
// scroll glides without pumping energy in every frame (a full-width line
// source held for even a second visibly overdrives the pool).
const SWELL_RADIUS = 2.5; // line-source band half-width, in sim texels
const SCROLL_AMP_PER_PX = 0.006; // swell height per px/frame of speed change
const SCROLL_AMP_MAX = 0.4;

// Ambient drips: point impulses on a timer. These are what produce expanding
// rings that reflect off the walls and interfere with each other, the
// character of the reference demo's idle state. Deterministic from the clock,
// so both harness panes drip identically.
const DRIP_AMBIENT_AMP = 0.35; // 0 disables them entirely
// Mean seconds between drips. Set against the ~5s decay time from DAMPING:
// close enough that a new ring arrives while the previous one is still crossing
// the pool, so there are usually two or three generations interfering, but far
// enough apart that each one is still legible as a single expanding ring.
const DRIP_PERIOD_S = 5.0;
const DRIP_RADIUS = 3.0; // drip radius, in sim texels
// Minimum time between swell injections. Scrubbing the scroll thumb up and
// down flips the jerk sign every frame, and a full-width line source fired
// at 60Hz pumps the pool into chaos; a cooldown turns that into a few
// discrete sloshes per second, which the damping can absorb.
const SCROLL_COOLDOWN_MS = 180;

// The breeze (see WIND_AMP in water-sim.frag, which sets its strength). This
// side only steers it: the heading it blows toward, in degrees counterclockwise
// from rightward, and how far that heading wanders either side over a minute
// or two, so the ripples don't march the same way forever.
const WIND_HEADING_DEG = -10;
const WIND_WANDER_DEG = 30;
// The wind's travelled distance wraps after this many sim steps (about two
// minutes), keeping the numbers the shader sees small; see u_windOffset.
const WIND_WRAP_STEPS = 20_000;

// How often the real sun's position is re-read. Twilight takes ~30 minutes, so
// once a minute is smooth enough.
const SUN_REFRESH_MS = 60_000;

// The shaders get time as a 32-bit float, which a tab left open for days
// outgrows: past ~1e5 seconds it advances in visible steps, and the trig it
// feeds is at the mercy of each GPU's handling of huge angles. So the time the
// shaders see restarts from 0, which re-rolls the breeze's eddies.
// It does that when the tab comes back after not drawing for a while, where
// nobody sees the jump, and otherwise every few hours.
const SHADER_TIME_REBASE_S = 600;
const SHADER_TIME_MAX_S = 3 * 3600;

// How often a running instance reads back a row of what it drew, to catch a
// GPU that is drawing black without having lost the context (it also checks
// on the first frame, after a resize, and when the tab comes back). An opaque
// row whose brightest channel stays under BLANK_MAX_CHANNEL (of 255) counts as
// black; the darkest water, at night, still has a blue near 80. A row that
// reads back transparent doesn't count: every pass writes alpha 1, so that
// means the read itself came back empty, which some GPU and driver setups do,
// and a transparent canvas shows the placeholder rather than black anyway.
const HEALTH_CHECK_MS = 10_000;
const BLANK_MAX_CHANNEL = 8;

/**
 * Shared input for the tuning harness. Two sims must receive IDENTICAL input or
 * an A/B comparison is meaningless: each canvas only hears about a pointer that
 * is physically over it, so only that pane would otherwise be stirred.
 */
export type InputBus = {
	/**
	 * Impulse for the next frame, in sim UV (y already flipped).
	 *
	 * `seq` increments on every new pointer event and is what makes an impulse
	 * fire ONCE PER INSTANCE. A plain amp flag cannot work here: leaving it set
	 * re-injects the dent every frame, so it never decays and sits there warping
	 * the water forever; clearing it on read means whichever instance draws
	 * first consumes it and the other never sees it at all, which silently
	 * defeats the point of sharing the bus. Each instance remembers the last seq
	 * it applied instead.
	 */
	impulse: {
		x: number; y: number; prevX: number; prevY: number; amp: number; seq: number;
	};
	/** synthetic scroll position, in px, shared by both instances */
	scrollY: number;
};

/** JS-side tunables, mirrored by the harness so they get sliders too. */
export type JsParams = {
	IMPULSE_BASE: number;
	IMPULSE_PER_PX: number;
	IMPULSE_MAX: number;
	CLICK_AMP: number;
	SIM_IMPULSE_RADIUS: number;
	SIM_SUBSTEPS: number;
	SCROLL_AMP_MAX: number;
	SWELL_RADIUS: number;
	WIND_HEADING_DEG: number;
	WIND_WANDER_DEG: number;
	DRIP_AMBIENT_AMP: number;
	DRIP_PERIOD_S: number;
	DRIP_RADIUS: number;
};

export const JS_PARAM_DEFAULTS: JsParams = {
	IMPULSE_BASE,
	IMPULSE_PER_PX,
	IMPULSE_MAX,
	CLICK_AMP,
	SIM_IMPULSE_RADIUS,
	SIM_SUBSTEPS,
	SCROLL_AMP_MAX,
	SWELL_RADIUS,
	WIND_HEADING_DEG,
	WIND_WANDER_DEG,
	DRIP_AMBIENT_AMP,
	DRIP_PERIOD_S,
	DRIP_RADIUS,
};

export type WaterOptions = {
	/** override the compiled shader sources (the harness promotes consts to uniforms) */
	displaySrc?: string;
	simSrc?: string;
	/** live uniform values, read every frame; keys are shader constant names */
	getUniforms?: () => Record<string, number>;
	/**
	 * Shared clock origin, in performance.now() ms. Each instance otherwise
	 * stamps its own origin at creation, so two instances booting milliseconds
	 * apart drip and blow out of step, which alone would invalidate a
	 * side-by-side comparison.
	 */
	t0?: number;
	/** canvas width in CSS px; defaults to the viewport width */
	getWidth?: () => number;
	/**
	 * Canvas height in CSS px; defaults to the header height derived from the
	 * width. Only the social-preview page overrides this — the production
	 * header's height has to stay the CSS placeholder's whole number of rows.
	 */
	getHeight?: () => number;
	/**
	 * Tile edge in CSS px; defaults to the width-derived tileCssPx(). Also only
	 * for the social-preview page, which wants a big grid at a fixed size
	 * rather than the header's 22px cap.
	 */
	getTilePx?: () => number;
	/**
	 * Live overrides for the JS-side numbers, read every frame. These cannot be
	 * uniforms: they shape the impulse BEFORE it reaches the shader.
	 */
	getJsParams?: () => Partial<JsParams>;
	/** when present, replaces the pointer and scroll handling */
	input?: InputBus;
	/** false skips the black-frame check (see HEALTH_CHECK_MS) */
	healthCheck?: boolean;
	/**
	 * Called when the instance stops being able to draw the water: the browser
	 * took the GL context away (iOS does this to a tab left idle or
	 * backgrounded long enough), the GPU would not allocate the simulation's
	 * buffers, or a frame read back as black. The instance has already stopped
	 * and hidden its canvas, so the placeholder shows; the caller should
	 * remove() it and mount a fresh one. Not called for the loss remove()
	 * itself causes.
	 */
	onBroken?: () => void;
	/**
	 * A fixed time of day ("day" or "night") instead of San Francisco's
	 * real sun. The harness and the social preview pin "day".
	 */
	timeOfDay?: string;
	/**
	 * A live override of timeOfDay, read every frame. Only the harness passes
	 * this.
	 */
	getEffects?: () => { timeOfDay?: string };
};

/** Handle on one mounted instance. */
export type Water = {
	/**
	 * Start or stop the frame loop. The water always draws one frame after
	 * mounting regardless, so an instance that is never started still shows the
	 * lit pool as a still image.
	 */
	setLooping: (on: boolean) => void;
	/** re-read the width and rebuild the canvas and sim if it changed */
	resize: () => void;
	/** tear down the canvas, the GL context, and every listener */
	remove: () => void;
	/** how the display pass samples the simulation (see Filtering in webgl.ts) */
	filtering: Filtering;
};

// ============================================================================
// Mounting
// ============================================================================

/**
 * Mount the water into `host` (which should be positioned; the canvas is
 * absolutely placed over its top-left). Returns null when the GPU cannot run
 * it — no WebGL, or no renderable float texture — in which case the host's
 * static placeholder is all the visitor sees, which is the intended fallback.
 */
export function mountWater(
	host: HTMLElement,
	opts: WaterOptions = {}): Water | null
{
	const canvas = document.createElement("canvas");
	const created = QuadRenderer.create(canvas);
	if (!created) return null;
	// Aliased with an explicit type because TypeScript drops the narrowing above
	// inside the closures below, and this reads better than a `!` on every call.
	const renderer: QuadRenderer = created;

	// Stack the canvas over the SSR tile placeholder, and fade it in on the
	// first drawn frame so it doesn't pop over the static placeholder.
	canvas.style.position = "absolute";
	canvas.style.top = "0";
	canvas.style.left = "0";
	canvas.style.zIndex = "1";
	canvas.style.opacity = "0";
	canvas.style.transition = "opacity 300ms ease";
	// A finger dragged across the water stirs it rather than scrolling the page,
	// as it did under p5 (whose touchMoved returned false). With pan-y the
	// browser took any mostly-vertical drag for a scroll and cancelled the
	// pointer after a move or two, so on a phone the water barely responded.
	// The page still scrolls from anywhere below the header.
	canvas.style.touchAction = "none";
	host.appendChild(canvas);

	// device px per CSS px, capped; set by setSize(), since a zoomed page
	// (page-zoom.ts) scales each CSS px up and the canvas with it
	let density = 1;
	let width = 0; // CSS px
	let height = 0;

	let displayShader: Program;
	let simShader: Program;
	try {
		displayShader = renderer.program(opts.displaySrc ?? displayFragShader);
		simShader = renderer.program(opts.simSrc ?? simFragShader);
	} catch (error) {
		console.error("Error building the header water shaders:", error);
		renderer.dispose();
		host.removeChild(canvas);
		return null;
	}

	let simRead: Target | null = null;
	let simWrite: Target | null = null;
	// A filtered copy of simRead, made each frame for the display pass where
	// the sim's own format won't filter (iPhones; see Filtering in webgl.ts).
	const needsView = renderer.filtering === "copy";
	let simView: Target | null = null;
	let simTexel = [1 / SIM_MAX_WIDTH, 1 / SIM_MAX_WIDTH];

	let firstFrame = true;
	// 1.0 when the display pass can sample the sim filtered, directly or through
	// a copy, 0.0 otherwise. Feeds u_simLens: without linear filtering the sim's
	// second derivative is meaningless, so the caustic lens is switched off
	// rather than rendering per-texel blocks.
	const simLens = renderer.filtering === "none" ? 0.0 : 1.0;

	// pointer impulse pending for the next sim step (consumed each frame);
	// the prev position sweeps the dent along the swipe segment
	let impulseX = 0.5;
	let impulseY = 0.5;
	let impulsePrevX = 0.5;
	let impulsePrevY = 0.5;
	let impulseAmp = 0.0;

	// Sim dimensions in texels, for placing a line source against the pool's
	// edges. Texel space is square on screen, so these are also the pool's
	// on-screen proportions.
	let simDims = [SIM_MAX_WIDTH, SIM_MAX_WIDTH];

	// Simulated seconds, advanced once per drawn frame. Everything time-driven
	// reads this rather than wall clock, because the sim itself advances per
	// frame — see wave-schedule.ts for why the two coming apart is what makes a
	// backgrounded tab come back chaotic.
	const simClock = createSimClock();

	let lastScrollY = 0;
	let lastScrollDelta = 0;
	let lastSwellTime = -Infinity;
	// performance.now() until which scrolling is the page being moved for the
	// reader after a navigation (Back or Forward restoring a position, a tab
	// or anchor link jumping), not the reader scrolling; see the scroll swell
	let navScrollUntil = 0;
	const NAV_SCROLL_SETTLE_MS = 500;
	const handleNavigation = (event: Event) => {
		if (event.type === "click" && !(event.target instanceof Element && event.target.closest("a[href]"))) {
			return;
		}
		navScrollUntil = performance.now() + NAV_SCROLL_SETTLE_MS;
	};
	// Which DRIP_PERIOD_S bucket last fired an ambient drip. The schedule is
	// derived from the clock rather than from Math.random() so that two harness
	// panes, which share a clock origin, drip identically.
	let lastDripBucket = -1;
	// How far the breeze has carried its eddies, in wave-speed sim steps; see
	// u_windOffset in water-sim.frag.
	let windOffset = [0, 0];
	let windSteps = 0;
	// Radius the sim should use for whatever is in the impulse channel this
	// frame: the pointer dent and an ambient drip want different sizes.
	let impulseRadius = SIM_IMPULSE_RADIUS;

	// Last harness impulse this instance applied, so a shared bus fires each
	// event once here rather than every frame until the next one.
	let lastImpulseSeq = -1;

	let sun = daylight(PRESET_ALTITUDES.day);
	let sunReadAt = -Infinity;
	let sunPreset: string | undefined;
	function readSun() {
		const preset = sunPreset ? PRESET_ALTITUDES[sunPreset] : undefined;
		sun = daylight(preset ?? sunAltitudeDeg(new Date()));
		sunReadAt = performance.now();
	}

	const startMs = performance.now();
	// Sim time at which the shaders' u_time was last restarted from 0; see
	// SHADER_TIME_MAX_S.
	let shaderEpoch = 0;
	// Set when the next drawn frame should be read back; see HEALTH_CHECK_MS.
	let checkPending = true;
	let lastCheckMs = -Infinity;

	function createSimBuffers() {
		renderer.deleteTarget(simRead);
		renderer.deleteTarget(simWrite);
		renderer.deleteTarget(simView);
		simRead = null;
		simWrite = null;
		simView = null;
		// A minimized window can report a zero width; there is nothing to
		// simulate until it comes back.
		if (!width || !height) return;

		// texels SIM_TEXEL_CSS_PX unzoomed px across, so a page zoomed to
		// enlarge its text (page-zoom.ts) gets the sim it would have unzoomed:
		// counted in CSS px, its narrower page fell under SIM_MIN_WIDTH, each
		// texel shrank on screen and the ripples crawled
		const simWidth = Math.min(
			SIM_MAX_WIDTH,
			Math.max(SIM_MIN_WIDTH, Math.round((width * pageZoom()) / SIM_TEXEL_CSS_PX))
		);
		// derive height from the clamped width so texels stay square on
		// screen even when the width clamp changes the effective texel size
		const simHeight = Math.max(32, Math.round((simWidth * height) / width));
		simRead = renderer.createTarget(simWidth, simHeight);
		simWrite = renderer.createTarget(simWidth, simHeight);
		if (needsView) simView = renderer.createViewTarget(simWidth, simHeight);
		simTexel = [1 / simWidth, 1 / simHeight];
		simDims = [simWidth, simHeight];
	}

	// The width the CSS placeholder lays itself out at: 100vw, measured off a
	// zero-height probe. Not window.innerWidth, which matches 100vw only until
	// the page is pinch-zoomed: iOS Safari then reports the zoomed-in visual
	// viewport there and fires a resize, and the canvas shrank to a fraction of
	// the header with the placeholder showing beside and below it. A probe's
	// layout size ignores pinch zoom, and it includes the scrollbar like
	// innerWidth did, so the shader's grid still lands on the placeholder's.
	const widthProbe = document.createElement("div");
	widthProbe.style.cssText = "position:absolute;top:0;left:0;width:100vw;height:0;visibility:hidden;pointer-events:none";
	host.appendChild(widthProbe);

	function canvasWidth() {
		return opts.getWidth
			? opts.getWidth()
			: Math.round(widthProbe.getBoundingClientRect().width) || window.innerWidth;
	}

	// Tile edge in CSS px.
	function tilePx() {
		return opts.getTilePx ? opts.getTilePx() : tileCssPx(width);
	}

	function setSize(w: number) {
		width = w;
		density = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_DENSITY) * pageZoom();
		// the zoomed-in height from page-zoom.ts when there is one, so the canvas
		// stays the height of the header it fills
		height = opts.getHeight ? opts.getHeight() : zoomedHeaderHeightPx() || headerHeightPx(w);
		canvas.width = Math.round(width * density);
		canvas.height = Math.round(height * density);
		canvas.style.width = `${width}px`;
		canvas.style.height = `${height}px`;
		createSimBuffers();
	}

	// Seconds since the shared clock origin, or since this instance was mounted
	// in production, where there is only one instance to be in phase with.
	function nowSeconds() {
		return opts.t0 !== undefined
			? (performance.now() - opts.t0) / 1000
			: (performance.now() - startMs) / 1000;
	}

	// --- pointer -------------------------------------------------------------

	// Where the pointer was at its last move over the canvas, in CSS px, or
	// null when it has since left (or never arrived). This is the anchor the
	// dent is swept from. It is cleared on pointerleave — which also fires when
	// the pointer leaves through the window's edge — and after any gap between
	// moves long enough to mean the pointer was away (over an element that
	// swallowed events, or the tab hidden), so a return never sweeps a trough
	// from wherever it left.
	let sweepFrom: { x: number; y: number; t: number } | null = null;
	const SWEEP_MAX_GAP_MS = 150;

	function clearSweep() {
		sweepFrom = null;
	}

	function pointerPos(e: PointerEvent | MouseEvent) {
		const rect = canvas.getBoundingClientRect();
		return { x: e.clientX - rect.left, y: e.clientY - rect.top };
	}

	function handlePointerMove(e: PointerEvent) {
		const { x, y } = pointerPos(e);
		const now = performance.now();
		const from =
			sweepFrom && now - sweepFrom.t <= SWEEP_MAX_GAP_MS ? sweepFrom : null;
		// Distance per 1/60s rather than per event: pointermove arrives once
		// per display frame, so on a 144Hz screen each event covers less than
		// half the distance it would at 60Hz, and the same flick left a weaker
		// dent. IMPULSE_PER_PX was tuned against 60Hz events.
		const speedPx = from
			? Math.hypot(x - from.x, y - from.y) * (1000 / 60) / Math.max(now - from.t, 1)
			: 0;

		// Sweep the dent from where the pending one started, so several moves
		// between sim steps carve the whole path rather than just the last
		// segment. A pointer that just arrived makes a point dent where it
		// landed.
		if (impulseAmp === 0.0 || !from) {
			impulsePrevX = from ? from.x / width : x / width;
			impulsePrevY = from ? 1.0 - from.y / height : 1.0 - y / height;
		}
		impulseX = x / width;
		impulseY = 1.0 - y / height;
		const jp = opts.getJsParams
			? { ...JS_PARAM_DEFAULTS, ...opts.getJsParams() }
			: JS_PARAM_DEFAULTS;
		impulseAmp = Math.min(jp.IMPULSE_MAX, jp.IMPULSE_BASE + speedPx * jp.IMPULSE_PER_PX);
		sweepFrom = { x, y, t: now };
	}

	function handleClick(e: MouseEvent) {
		const { x, y } = pointerPos(e);
		impulseX = x / width;
		impulseY = 1.0 - y / height;
		impulsePrevX = impulseX; // point dent, no sweep
		impulsePrevY = impulseY;
		sweepFrom = { x, y, t: performance.now() };
		impulseAmp = (opts.getJsParams?.().CLICK_AMP) ?? CLICK_AMP;
	}

	// The harness feeds its own input through the bus, so the canvas listens
	// only in production. Passive: nothing here ever prevents a default.
	const ownInput = !opts.input;
	if (ownInput) {
		canvas.addEventListener("pointermove", handlePointerMove, { passive: true });
		canvas.addEventListener("pointerleave", clearSweep, { passive: true });
		canvas.addEventListener("click", handleClick, { passive: true });
	}

	// --- the frame -----------------------------------------------------------

	function draw() {
		if (!width || !height) return;
		if (!simRead || !simWrite || (needsView && !simView)) {
			// The GPU refused the buffers at the last resize. Try once more, and
			// if it still won't, there is no water to draw.
			createSimBuffers();
			if (!simRead || !simWrite || (needsView && !simView)) {
				fail("the GPU would not allocate the simulation buffers");
				return;
			}
		}
		const d = density;
		// One frame of simulated time. `stalled` means the gap since the last
		// frame was too long to be one — the tab was backgrounded, or the device
		// could not keep up — so anything measured as a per-frame difference
		// against the outside world is stale rather than a real change.
		const { simTime: time, stalled } = advanceSimClock(simClock, nowSeconds());
		if (stalled) checkPending = true;
		if (time - shaderEpoch > SHADER_TIME_MAX_S ||
			(stalled && time - shaderEpoch > SHADER_TIME_REBASE_S)) {
			shaderEpoch = time;
		}
		const shaderTime = time - shaderEpoch;
		// JS-side tunables. Production passes nothing and gets the constants.
		const js: JsParams = opts.getJsParams
			? { ...JS_PARAM_DEFAULTS, ...opts.getJsParams() }
			: JS_PARAM_DEFAULTS;

		// The harness feeds both instances the same impulse; without this each
		// pane would only respond to a pointer physically over it. Each new
		// event is applied exactly once per instance — see InputBus.impulse.
		if (opts.input) {
			const i = opts.input.impulse;
			if (i.seq !== lastImpulseSeq) {
				lastImpulseSeq = i.seq;
				impulseX = i.x;
				impulseY = i.y;
				impulsePrevX = i.prevX;
				impulsePrevY = i.prevY;
				impulseAmp = i.amp;
			}
		}

		// --- scroll swell: how much did the scroll speed change? ---
		// Accelerating downward shoves the pool up, piling water against the
		// bottom edge; decelerating (or accelerating upward) piles it
		// against the top.
		//
		// Re-baselined after a stall rather than differenced: the page can be
		// scrolled while the tab is in the background, and the whole distance
		// would otherwise arrive as one frame's worth of acceleration and fire a
		// capped swell the moment you come back.
		//
		// A jump of more than a screen in one frame is re-baselined the same way:
		// nobody scrolls that fast by hand, so it's the page being moved for them
		// (Back restoring the old position, a tab switch, an anchor jump, the
		// page clamping after the section below the tabs swaps for a shorter
		// one), and a swell for it is water reacting to nothing. Those moves can
		// also be shorter than a screen, so for a moment after a link click or
		// Back/Forward every change is treated as a jump too.
		const scrollY = opts.input ? opts.input.scrollY : window.scrollY;
		const jumped =
			Math.abs(scrollY - lastScrollY) > window.innerHeight ||
			performance.now() < navScrollUntil;
		const scrollDelta = stalled || jumped ? 0 : scrollY - lastScrollY;
		const scrollJerk = stalled || jumped ? 0 : scrollDelta - lastScrollDelta;
		lastScrollY = scrollY;
		lastScrollDelta = scrollDelta;
		// The line source fires at most once per frame.
		let lineAmp = 0.0;
		let lineDir = [0, 1]; // unit normal, texel space, pointing where it travels
		const nowMs = time * 1000;
		if (scrollJerk !== 0 && nowMs - lastSwellTime > SCROLL_COOLDOWN_MS) {
			lineAmp = Math.min(js.SCROLL_AMP_MAX, Math.abs(scrollJerk) * SCROLL_AMP_PER_PX);
			// accelerating downward shoves the pool up, piling water against the
			// bottom edge, and the front then travels upward; decelerating (or
			// accelerating upward) piles it against the top
			lineDir = scrollJerk > 0 ? [0, 1] : [0, -1];
			lastSwellTime = nowMs;
		}

		// Place the front tangent to the pool on the edge it leaves from.
		const lineOffset = -(
			Math.abs(lineDir[0]) * simDims[0] * 0.5 +
			Math.abs(lineDir[1]) * simDims[1] * 0.5
		);

		// --- ambient drips: expanding rings that reflect and interfere ---
		// The point-source half of the ambient field. Hashed from the clock, so
		// both harness panes drip identically — see lastDripBucket.
		impulseRadius = js.SIM_IMPULSE_RADIUS;
		if (js.DRIP_AMBIENT_AMP > 0 && js.DRIP_PERIOD_S > 0) {
			const bucket = dueBucket(time, js.DRIP_PERIOD_S, lastDripBucket, 101);
			if (bucket !== null) {
				lastDripBucket = bucket;
				// Skipped rather than queued when the pointer already owns the
				// impulse channel this frame — one lost drip while the user is
				// actively stirring the water is not a drip anyone wanted.
				if (impulseAmp === 0.0) {
					// Deliberately allowed near the walls: a ring breaking against a nearby edge and folding back over
					// itself is most of what makes the reflections read.
					impulseX = 0.04 + hash01(bucket + 211) * 0.92;
					impulseY = 0.04 + hash01(bucket + 307) * 0.92;
					impulsePrevX = impulseX; // point dent, no sweep
					impulsePrevY = impulseY;
					impulseAmp = js.DRIP_AMBIENT_AMP * (0.7 + 0.6 * hash01(bucket + 401));
					impulseRadius = js.DRIP_RADIUS;
				}
			}
		}

		const effects = opts.getEffects?.();
		const preset = effects ? effects.timeOfDay : opts.timeOfDay;
		if (preset !== sunPreset || performance.now() - sunReadAt > SUN_REFRESH_MS) {
			sunPreset = preset;
			readSun();
		}

		// Live tunables, present only under the harness (where the shader's
		// `const float`s have been rewritten into uniforms). A name that does
		// not exist in a program resolves to a null location and is ignored, so
		// the same loop safely feeds both shaders every name.
		const tunables = opts.getUniforms ? opts.getUniforms() : null;

		// --- advance the wave simulation (ping-pong) ---
		simShader.use();
		if (tunables) {
			for (const k in tunables) simShader.set1f(k, tunables[k]);
		}
		simShader.set2f("u_texel", simTexel[0], simTexel[1]);
		simShader.set2f("u_impulsePos", impulseX, impulseY);
		simShader.set2f("u_impulsePrev", impulsePrevX, impulsePrevY);
		simShader.set1f("u_impulseRadius", impulseRadius);
		simShader.set2f("u_lineDir", lineDir[0], lineDir[1]);
		simShader.set1f("u_lineOffset", lineOffset);
		simShader.set1f("u_lineRadius", js.SWELL_RADIUS);
		simShader.set1f("u_time", shaderTime);
		// wave speed in tiles per second, not CSS px: see u_speedScale. The
		// sim's texels are a fixed size in unzoomed px, so the tile is too.
		const tileScale = (tilePx() * pageZoom()) / TILE_MAX_PX;
		simShader.set1f("u_speedScale", tileScale * tileScale);
		const steps = takeSimSteps(simClock, js.SIM_SUBSTEPS * 60, impulseAmp !== 0.0 || lineAmp !== 0.0);
		// The breeze's heading drifts on two incommensurate slow cycles (about
		// 100s and 37s), so it never quite repeats.
		const wander =
			Math.sin((time * Math.PI * 2) / 97) * 0.7 +
			Math.sin((time * Math.PI * 2) / 37 + 1.3) * 0.3;
		const heading = ((js.WIND_HEADING_DEG + js.WIND_WANDER_DEG * wander) * Math.PI) / 180;
		for (let step = 0; step < steps; step++) {
			windSteps++;
			if (windSteps >= WIND_WRAP_STEPS) {
				windSteps = 0;
				windOffset = [0, 0];
			}
			windOffset[0] += Math.cos(heading);
			windOffset[1] += Math.sin(heading);
			simShader.set2f("u_windOffset", windOffset[0], windOffset[1]);
			simShader.set1f("u_impulseAmp", step === 0 ? impulseAmp : 0.0);
			simShader.set1f("u_lineAmp", step === 0 ? lineAmp : 0.0);
			simShader.setTexture("u_state", simRead.tex, 0);
			renderer.draw(simShader, simWrite, simDims[0], simDims[1]);
			[simRead, simWrite] = [simWrite, simRead];
		}
		impulseAmp = 0.0;
		let waterTex = simRead;
		if (simView) {
			renderer.copy(simRead, simView, simDims[0], simDims[1]);
			waterTex = simView;
		}

		// --- render the pool ---
		displayShader.use();
		if (tunables) {
			for (const k in tunables) displayShader.set1f(k, tunables[k]);
		}
		displayShader.set2f("u_resolution", width * d, height * d);
		displayShader.setTexture("u_water", waterTex.tex, 0);
		displayShader.set2f("u_waterTexel", simTexel[0], simTexel[1]);
		displayShader.set1f("u_simLens", simLens);
		displayShader.set1f("u_daylight", sun);
		// integer-CSS-px tile edge, in device px; the CSS placeholder computes
		// the identical value as min(22px, round(down, 100vw / 33, 1px))
		displayShader.set1f(
			"u_tilePx",
			tilePx() * d
		);
		renderer.draw(displayShader, null, canvas.width, canvas.height);

		const nowReal = performance.now();
		if (opts.healthCheck !== false && (checkPending || nowReal - lastCheckMs > HEALTH_CHECK_MS)) {
			checkPending = false;
			lastCheckMs = nowReal;
			const { brightest, alpha } = renderer.middleRowLevels(canvas.width, canvas.height);
			if (alpha > 0 && brightest < BLANK_MAX_CHANNEL) {
				fail(`a frame read back black (brightest ${brightest}, alpha ${alpha})`);
				return;
			}
		}

		if (firstFrame) {
			firstFrame = false;
			canvas.style.opacity = "1";
		}
	}

	// --- the loop --------------------------------------------------------------

	let looping = false;
	let rafId = 0;
	// Set until a frame lands: the first one, and the first after a resize,
	// which clears the canvas. Both must draw even when the loop is stopped.
	let needsDraw = true;
	const pacer = createFramePacer();
	let removed = false;
	let broken = false;

	// Stop drawing, hide the canvas so the placeholder underneath shows, and
	// let the owner replace the whole instance. A lost context can't be drawn
	// into, and restoring it in place would mean rebuilding every program and
	// target anyway; a GPU drawing black is best given a fresh start too.
	function fail(reason: string) {
		if (removed || broken) return;
		// One line in the console, so a header stuck on the placeholder says why.
		console.warn(`Header water stopped: ${reason}.`);
		broken = true;
		looping = false;
		if (rafId) cancelAnimationFrame(rafId);
		rafId = 0;
		canvas.style.opacity = "0";
		opts.onBroken?.();
	}

	function handleContextLost() {
		fail("the browser took the GL context away");
	}

	function frame(rafTime: number) {
		rafId = 0;
		if (!looping) {
			// A one-off still (the first frame under reduced motion, or a redraw
			// after a resize): no time has passed for the water, so neither the
			// sim nor the scroll swell should see the gap since the last frame.
			simClock.lastRealTime = -1;
			lastScrollY = opts.input ? opts.input.scrollY : window.scrollY;
			lastScrollDelta = 0;
		}
		if (needsDraw || frameDue(pacer, rafTime / 1000)) {
			draw();
			needsDraw = false;
		}
		if (looping) rafId = requestAnimationFrame(frame);
	}

	function setLooping(on: boolean) {
		if (broken) return;
		looping = on;
		if (on) {
			if (!rafId) rafId = requestAnimationFrame(frame);
		} else if (rafId && !needsDraw) {
			// A pending first frame or post-resize redraw is always allowed to
			// land, so a stopped instance (reduced motion) still shows the pool.
			cancelAnimationFrame(rafId);
			rafId = 0;
		}
	}

	function resize() {
		// iOS fires window resizes as the browser chrome collapses and
		// expands during scrolling; recreating the sim then would blank
		// the water mid-slosh. Only a width change matters to a
		// fixed-height canvas.
		const w = canvasWidth();
		if (broken || w === width) return;
		setSize(w);
		// Resizing clears the canvas. A running loop repaints it next frame
		// anyway; a stopped one would leave the placeholder showing.
		needsDraw = true;
		checkPending = true;
		if (!rafId) rafId = requestAnimationFrame(frame);
	}

	function remove() {
		// dispose() below loses the context on purpose; that isn't news
		removed = true;
		canvas.removeEventListener("webglcontextlost", handleContextLost);
		looping = false;
		if (rafId) cancelAnimationFrame(rafId);
		rafId = 0;
		window.removeEventListener("resize", resize);
		probeObserver?.disconnect();
		window.removeEventListener("popstate", handleNavigation);
		document.removeEventListener("click", handleNavigation, true);
		if (ownInput) {
			canvas.removeEventListener("pointermove", handlePointerMove);
			canvas.removeEventListener("pointerleave", clearSweep);
			canvas.removeEventListener("click", handleClick);
		}
		renderer.deleteTarget(simRead);
		renderer.deleteTarget(simWrite);
		renderer.deleteTarget(simView);
		displayShader.dispose();
		simShader.dispose();
		renderer.dispose();
		canvas.remove();
		widthProbe.remove();
	}

	setSize(canvasWidth());
	lastScrollY = window.scrollY;
	window.addEventListener("resize", resize);
	// a text size change in iOS Safari narrows the page without a resize
	// event, so the probe's own width change resizes the canvas too, in the
	// same frame as the header. Safari before 13.1 has no ResizeObserver.
	const probeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => resize()) : null;
	probeObserver?.observe(widthProbe);
	window.addEventListener("popstate", handleNavigation);
	document.addEventListener("click", handleNavigation, true);
	canvas.addEventListener("webglcontextlost", handleContextLost);
	// One frame regardless of looping — see setLooping.
	rafId = requestAnimationFrame(frame);

	return { setLooping, resize, remove, filtering: renderer.filtering };
}
