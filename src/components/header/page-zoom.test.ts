import { describe, expect, it } from "@jest/globals";
import { HEADER_TARGET_HEIGHT_PX, headerHeightPx, tileCssPx } from "./HeaderPlaceholder";
import { fitHeaderToPageZoom, MIN_ZOOMED_ROWS } from "./page-zoom";

// just enough of a window for fitHeaderToPageZoom: a screen, a layout width,
// the --tile globals.css would give that width, and an inline style
function fakeWindow({ screenWidth, pageWidth, phone = true }: { screenWidth: number; pageWidth: number; phone?: boolean })
{
	const props = new Map<string, string>();
	const listeners: (() => void)[] = [];
	const observers: (() => void)[] = [];
	const root = {
		clientWidth: pageWidth,
		style: {
			setProperty: (name: string, value: string) => props.set(name, value),
			removeProperty: (name: string) => props.delete(name),
		},
	};
	const win = {
		document: { documentElement: root },
		screen: { width: screenWidth, height: screenWidth * 2.2 },
		matchMedia: () => ({ matches: phone }),
		getComputedStyle: () => ({
			getPropertyValue: () => `${Math.max(7, tileCssPx(root.clientWidth))}px`,
		}),
		addEventListener: (type: string, listener: () => void) => listeners.push(listener),
		ResizeObserver: class {
			constructor(private callback: () => void) {}
			observe() { observers.push(this.callback); }
		},
	};

	fitHeaderToPageZoom(win as unknown as Window & typeof globalThis, HEADER_TARGET_HEIGHT_PX, MIN_ZOOMED_ROWS);

	return {
		props,
		resize(width: number) {
			root.clientWidth = width;
			listeners.forEach(listener => listener());
		},
		// a new layout width with no resize event, as Safari's text size gives
		relayout(width: number) {
			root.clientWidth = width;
			observers.forEach(observer => observer());
		},
	};
}

describe("fitHeaderToPageZoom", () => {
	it("leaves an unzoomed page to the media queries", () => {
		expect(fakeWindow({ screenWidth: 390, pageWidth: 390 }).props.size).toBe(0);
	});

	it("leaves desktops alone", () => {
		expect(fakeWindow({ screenWidth: 390, pageWidth: 260, phone: false }).props.size).toBe(0);
	});

	it("keeps the header about as tall on screen at 150%", () => {
		const { props } = fakeWindow({ screenWidth: 390, pageWidth: 260 });
		// 7px tiles at 260px wide; 198 / 1.5 = 132 CSS px is nearest 19 rows
		expect(props.get("--header-h")).toBe("133px");
		expect(props.get("--header-text-bottom")).toBe(`${7 * 7}px`);
		// 133 CSS px at 150% is 199.5px on screen, against 198 unzoomed
		expect(133 * 1.5).toBeCloseTo(headerHeightPx(390), -1);
	});

	it("grows the rows when the text is made smaller", () => {
		// 85%: 459px wide, 13px tiles, 198 / 0.85 = 233 nearest 18 rows
		const { props } = fakeWindow({ screenWidth: 390, pageWidth: 459 });
		expect(props.get("--header-h")).toBe(`${18 * 13}px`);
	});

	it("keeps enough rows for the pinned strip at the largest text", () => {
		const { props } = fakeWindow({ screenWidth: 390, pageWidth: 130 });
		expect(props.get("--header-h")).toBe(`${MIN_ZOOMED_ROWS * 7}px`);
		expect(props.get("--header-text-bottom")).toBe(`${4 * 7}px`);
	});

	it("follows a zoom change", () => {
		const page = fakeWindow({ screenWidth: 390, pageWidth: 390 });
		page.resize(312);
		// 125%: 9px tiles, 158 CSS px nearest 18 rows
		expect(page.props.get("--header-h")).toBe("162px");
		page.resize(390);
		expect(page.props.size).toBe(0);
	});

	it("follows a text size change that fires no resize", () => {
		const page = fakeWindow({ screenWidth: 390, pageWidth: 390 });
		page.relayout(260);
		expect(page.props.get("--header-h")).toBe("133px");
	});
});
