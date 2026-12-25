import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { headerHeightPx } from "./HeaderPlaceholder";
import { mountWater, type WaterOptions } from "./water";
import { QuadRenderer } from "./webgl";

jest.mock("./header-shader.frag", () => "display");
jest.mock("./water-sim.frag", () => "simulation");
jest.mock("./water-surface.frag", () => "surface");
jest.mock("./caustics.vert", () => "mesh");
jest.mock("./caustics.frag", () => "light");
jest.mock("./webgl", () => ({ QuadRenderer: { create: jest.fn() } }));

/**
 * Mount the water against a fake GL and DOM, with a hand-cranked clock and
 * animation frames, so a test can play out any frame rate and count the passes
 * that actually reach the GPU.
 */
function setup(opts: WaterOptions = {}, webgl2 = true) {
	let now = 0;
	let nextId = 1;
	let viewportWidth = 1440;
	const frames = new Map<number, FrameRequestCallback>();
	const listeners = new Map<string, (event: PointerEvent) => void>();
	const canvas = {
		style: {}, width: 0, height: 0,
		addEventListener: (name: string, listener: (event: PointerEvent) => void) => listeners.set(name, listener),
		removeEventListener: jest.fn(), remove: jest.fn(),
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
	};
	const probe = {
		style: {}, remove: jest.fn(),
		getBoundingClientRect: () => ({ width: viewportWidth }),
	};
	const host = { appendChild: jest.fn(), removeChild: jest.fn() };
	const program = () => ({
		use: jest.fn(),
		set1f: jest.fn<(name: string, value: number) => void>(),
		set2f: jest.fn<(name: string, a: number, b: number) => void>(),
		set4fv: jest.fn<(name: string, value: Float32Array) => void>(),
		setTexture: jest.fn(), dispose: jest.fn(),
	});
	const display = program();
	const sim = program();
	const surface = program();
	const caustics = program();
	const lightMap = {
		target: { tex: { light: true }, fbo: {} }, scale: 1, draw: jest.fn(), dispose: jest.fn(),
	};
	const renderer = {
		program: jest.fn((src: string) => ({ display, simulation: sim, surface, light: caustics })[src]),
		createSimTarget: jest.fn(() => ({ tex: {}, fbo: {} })),
		createSurfaceTarget: jest.fn(() => ({ tex: { surface: true }, fbo: {} })),
		createLightMap: jest.fn(() => webgl2 ? lightMap : null),
		deleteTarget: jest.fn(),
		draw: jest.fn<(...args: unknown[]) => void>(),
		// the darkest water is well above black; a test can make it read black
		middleRowLevels: jest.fn(() => ({ brightest: 80, alpha: 255 })),
		dispose: jest.fn(),
	};
	jest.mocked(QuadRenderer.create).mockReturnValue(renderer as unknown as QuadRenderer);
	jest.spyOn(performance, "now").mockImplementation(() => now);
	Object.assign(globalThis, {
		window: {
			innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, scrollY: 0,
			addEventListener: jest.fn(), removeEventListener: jest.fn(),
		},
		document: {
			createElement: (tag: string) => tag === "canvas" ? canvas : probe,
			// no page zoom, so the canvas takes the width-derived height
			documentElement: { style: { getPropertyValue: () => "" } },
			addEventListener: jest.fn(), removeEventListener: jest.fn(),
		},
		requestAnimationFrame: (cb: FrameRequestCallback) => {
			const id = nextId++;
			frames.set(id, cb);
			return id;
		},
		cancelAnimationFrame: (id: number) => frames.delete(id),
	});
	// no drips, so the only impulses are the ones a test makes
	const water = mountWater(host as unknown as HTMLElement, {
		getJsParams: () => ({ DRIP_AMBIENT_AMP: 0 }),
		...opts,
	})!;

	function frame(ms: number) {
		now = ms;
		const callbacks = [...frames.values()];
		frames.clear();
		callbacks.forEach(cb => cb(ms));
	}
	function move(ms: number, x: number) {
		now = ms;
		listeners.get("pointermove")!({ clientX: x, clientY: 50 } as PointerEvent);
	}
	function passes(shader: typeof display) {
		return renderer.draw.mock.calls.filter(call => call[0] === shader).length;
	}
	function setViewportWidth(w: number) {
		viewportWidth = w;
	}

	return { water, frame, frames, move, passes, sim, display, surface, lightMap, canvas, renderer, setViewportWidth };
}

beforeEach(() => {
	jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	jest.restoreAllMocks();
	for (const key of ["window", "document", "requestAnimationFrame", "cancelAnimationFrame"]) {
		Reflect.deleteProperty(globalThis, key);
	}
});

describe("frame loop", () => {
	it.each([30, 60, 120, 144])("runs the same physics, and draws at most 60fps, at %iHz", hz => {
		const s = setup();
		s.water.setLooping(true);
		for (let i = 0; i <= hz; i++) s.frame(i * 1000 / hz);
		// a second of water is 180 steps, give or take a frame the pacer
		// skipped at the very end
		expect(s.passes(s.sim)).toBeGreaterThanOrEqual(177);
		expect(s.passes(s.sim)).toBeLessThanOrEqual(180);
		expect(s.passes(s.display)).toBeLessThanOrEqual(61);
		expect(s.passes(s.display)).toBeGreaterThanOrEqual(Math.min(hz, 60) - 1);
		s.water.remove();
	});

	it("redraws a resized canvas while stopped, without running the sim", () => {
		const s = setup();
		s.frame(0);
		expect(s.passes(s.display)).toBe(1);
		expect(s.frames.size).toBe(0);

		s.setViewportWidth(800);
		s.water.resize();
		// a visibility change in between must not cancel the redraw
		s.water.setLooping(false);
		expect(s.frames.size).toBe(1);
		s.frame(5000);

		expect(s.canvas.width).toBe(800);
		expect(s.canvas.height).toBe(headerHeightPx(800));
		expect(s.passes(s.display)).toBe(2);
		expect(s.passes(s.sim)).toBe(0);
		expect(s.frames.size).toBe(0);
		s.water.remove();
	});
});

describe("pointer", () => {
	it("sweeps the dent along every move since the last sim step", () => {
		const s = setup();
		s.water.setLooping(true);
		s.frame(0);
		s.move(1, 100);
		s.move(5, 110);
		s.move(10, 120);
		s.frame(1000 / 60);
		const height = headerHeightPx(1440);
		expect(s.sim.set2f).toHaveBeenCalledWith("u_impulsePrev", 100 / 1440, 1 - 50 / height);
		expect(s.sim.set2f).toHaveBeenCalledWith("u_impulsePos", 120 / 1440, 1 - 50 / height);
		s.water.remove();
	});

	it("makes the same dent at any pointer event rate", () => {
		const amplitudes: number[] = [];
		// 60Hz, 120Hz and 240Hz pointer events, all at 600 CSS px per second
		for (const gap of [1000 / 60, 1000 / 120, 1000 / 240]) {
			const s = setup();
			s.water.setLooping(true);
			s.frame(0);
			s.move(1, 100);
			s.move(1 + gap, 100 + gap * 0.6);
			s.frame(1000 / 60);
			const dents = s.sim.set1f.mock.calls
				.filter(([name, value]) => name === "u_impulseAmp" && value > 0);
			amplitudes.push(dents[dents.length - 1][1]);
			s.water.remove();
		}
		expect(amplitudes[1]).toBeCloseTo(amplitudes[0], 6);
		expect(amplitudes[2]).toBeCloseTo(amplitudes[0], 6);
	});
});

describe("failure", () => {
	it("hides itself and reports it when a frame reads back black", () => {
		const onBroken = jest.fn();
		const s = setup({ onBroken });
		s.water.setLooping(true);
		s.frame(0);
		expect(s.canvas.style).toMatchObject({ opacity: "1" });

		s.renderer.middleRowLevels.mockReturnValue({ brightest: 0, alpha: 255 });
		// checked every 10 seconds, not every frame
		for (let i = 1; i <= 600; i++) s.frame(i * 1000 / 60);
		expect(s.renderer.middleRowLevels).toHaveBeenCalledTimes(1);
		expect(onBroken).not.toHaveBeenCalled();
		s.frame(10_100);

		expect(onBroken).toHaveBeenCalledTimes(1);
		expect(s.canvas.style).toMatchObject({ opacity: "0" });
		expect(s.frames.size).toBe(0);
		s.water.setLooping(true);
		expect(s.frames.size).toBe(0);
		s.water.remove();
	});

	it("keeps going when the read comes back empty rather than black", () => {
		const onBroken = jest.fn();
		const s = setup({ onBroken });
		s.renderer.middleRowLevels.mockReturnValue({ brightest: 0, alpha: 0 });
		s.water.setLooping(true);
		for (let i = 0; i <= 1200; i++) s.frame(i * 1000 / 60);
		expect(s.renderer.middleRowLevels).toHaveBeenCalledTimes(2);
		expect(onBroken).not.toHaveBeenCalled();
		expect(s.canvas.style).toMatchObject({ opacity: "1" });
		s.water.remove();
	});

	it("skips the check when asked to", () => {
		const s = setup({ healthCheck: false });
		s.water.setLooping(true);
		for (let i = 0; i <= 1200; i++) s.frame(i * 1000 / 60);
		expect(s.renderer.middleRowLevels).not.toHaveBeenCalled();
		s.water.remove();
	});

	it("checks the first frame after the tab comes back", () => {
		const s = setup();
		s.water.setLooping(true);
		s.frame(0);
		s.frame(1000 / 60);
		expect(s.renderer.middleRowLevels).toHaveBeenCalledTimes(1);
		s.frame(5000);
		expect(s.renderer.middleRowLevels).toHaveBeenCalledTimes(2);
		s.water.remove();
	});

	it("reports it when the GPU won't allocate the sim after a resize", () => {
		const onBroken = jest.fn();
		const s = setup({ onBroken });
		s.frame(0);
		s.renderer.createSimTarget.mockReturnValue(null as unknown as { tex: object; fbo: object });
		s.setViewportWidth(800);
		s.water.resize();
		s.frame(1000);
		expect(onBroken).toHaveBeenCalledTimes(1);
		expect(s.canvas.style).toMatchObject({ opacity: "0" });
		s.water.remove();
	});
});

describe("light on the pool floor", () => {
	function uniform(s: ReturnType<typeof setup>, name: string) {
		return s.display.set1f.mock.calls.filter(([n]) => n === name).at(-1)?.[1];
	}
	function floorTexture(s: ReturnType<typeof setup>) {
		return s.display.setTexture.mock.calls.filter(([n]) => n === "u_light").at(-1)?.[1];
	}

	it("is cast through both layers of the water once a frame", () => {
		const s = setup();
		s.water.setLooping(true);
		for (let i = 0; i < 10; i++) s.frame(i * 1000 / 60);
		expect(s.water.lighting).toBe("projected");
		expect(s.passes(s.surface)).toBe(20);
		expect(s.lightMap.draw).toHaveBeenCalledTimes(10);
		expect(floorTexture(s)).toEqual({ light: true });
		expect(uniform(s, "u_projected")).toBe(1);
		s.water.remove();
		expect(s.lightMap.dispose).toHaveBeenCalledTimes(1);
	});

	it("comes from the surface's own focus without WebGL 2", () => {
		const s = setup({}, false);
		s.frame(0);
		expect(s.water.lighting).toBe("focus");
		expect(floorTexture(s)).toEqual({ surface: true });
		expect(uniform(s, "u_projected")).toBe(0);
		s.water.remove();
	});
});

describe("breeze", () => {
	it("keeps the surface moving with no drips or visitors", () => {
		const s = setup();
		s.water.setLooping(true);
		const phases: number[] = [];
		s.surface.set4fv.mockImplementation((name, value) => {
			if (name === "u_waves") phases.push(value[2]);
		});
		for (let i = 0; i < 5; i++) s.frame(i * 1000 / 60);
		expect(new Set(phases).size).toBe(5);
		s.water.remove();
	});

	it("doesn't jump ahead after a minute in the background", () => {
		const s = setup();
		s.water.setLooping(true);
		let phase = 0;
		s.surface.set4fv.mockImplementation((name, value) => {
			if (name === "u_waves") phase = value[2];
		});
		s.frame(0);
		s.frame(1000 / 60);
		const before = phase;
		s.frame(60_000);
		expect(phase - before).toBeGreaterThan(0);
		expect(phase - before).toBeLessThan(0.2);
		s.water.remove();
	});
});
