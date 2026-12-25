import { readFileSync } from "node:fs";
import { describe, expect, it } from "@jest/globals";
import { BREEZE_DEFAULTS, createBreeze, WAVES, type Breeze } from "./breeze";

/** [height, curvature] of the breeze's surface at a point, before gusts */
function surfaceAt({ waves }: Breeze, x: number, y: number) {
	let height = 0;
	let curvature = 0;
	for (let i = 0; i < WAVES; i++) {
		const [kx, ky, phase, amp] = waves.slice(i * 4, i * 4 + 4);
		const h = amp * Math.sin(kx * x + ky * y - phase);
		height += h;
		curvature -= h * (kx * kx + ky * ky);
	}
	return [height, curvature];
}

function rmsCurvature(breeze: Breeze) {
	let sum = 0;
	let n = 0;
	for (let x = 0; x < 65; x += 0.9) {
		for (let y = 0; y < 9; y += 0.9) {
			sum += surfaceAt(breeze, x, y)[1] ** 2;
			n++;
		}
	}
	return Math.sqrt(sum / n);
}

/** the way the waves lean on the whole, in radians */
function drift({ waves }: Breeze) {
	let x = 0;
	let y = 0;
	for (let i = 0; i < WAVES; i++) {
		const [kx, ky, , amp] = waves.slice(i * 4, i * 4 + 4);
		const k = Math.hypot(kx, ky);
		x += (amp * k) ** 2 * kx / k;
		y += (amp * k) ** 2 * ky / k;
	}
	return Math.atan2(y, x);
}

describe("breeze", () => {
	it("has as many waves as the shader sums", () => {
		const shader = readFileSync("src/components/header/water-surface.frag", "utf8");
		expect(shader).toContain(`#define WAVES ${WAVES}\n`);
	});

	it("never goes flat and never blows up", () => {
		const breeze = createBreeze();
		for (let s = 0; s < 600; s += 20) {
			for (let i = 0; i < 20 * 30; i++) breeze.advance(1 / 30, BREEZE_DEFAULTS);
			const rms = rmsCurvature(breeze);
			expect(rms).toBeGreaterThan(0.15);
			expect(rms).toBeLessThan(0.5);
		}
	});

	it("changes smoothly from frame to frame", () => {
		const breeze = createBreeze();
		let last = surfaceAt(breeze, 30, 4)[0];
		let swing = 0;
		let step = 0;
		for (let i = 0; i < 60 * 60; i++) {
			breeze.advance(1 / 60, BREEZE_DEFAULTS);
			const h = surfaceAt(breeze, 30, 4)[0];
			swing = Math.max(swing, Math.abs(h));
			step = Math.max(step, Math.abs(h - last));
			last = h;
		}
		expect(step).toBeLessThan(swing / 10);
	});

	it("swings all the way around the pool", () => {
		const breeze = createBreeze();
		const quarters = new Set<number>();
		for (let s = 0; s < BREEZE_DEFAULTS.BREEZE_TURN_S * 2; s++) {
			breeze.advance(1, BREEZE_DEFAULTS);
			quarters.add(Math.floor((drift(breeze) + Math.PI) / (Math.PI / 2)) % 4);
		}
		expect(quarters.size).toBe(4);
	});

	it("is flat calm at strength 0", () => {
		const breeze = createBreeze();
		breeze.advance(1, { ...BREEZE_DEFAULTS, BREEZE_STRENGTH: 0 });
		expect(surfaceAt(breeze, 10, 3)[0]).toBeCloseTo(0, 10);
	});
});
