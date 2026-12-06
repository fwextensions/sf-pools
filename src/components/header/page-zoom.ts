// ============================================================================
// HEADER HEIGHT UNDER PAGE ZOOM
// ============================================================================
// On an iPhone, Safari's text size control (the aA menu) is a page zoom: it
// lays the page out at a narrower width in CSS px and scales the result up to
// fill the screen. The header's tiles follow the narrower width down, so they
// stay the same size on screen, but its height is about 198 CSS px whatever
// the width, so at 150% it took half again as much of the screen. A reader
// who asked for bigger text doesn't need a bigger header.
//
// CSS can't see that zoom (every width media query sees the narrower page), so
// this works it out from how much narrower the page is than the screen and
// gives the header fewer rows, as many as keep it about 198 screen px tall.
// It runs from an inline script at the top of the body, before the header
// first paints, and again whenever the page changes width, since --tile
// changes with the width. The new height goes on <html> as inline --header-h and
// --header-text-bottom, which override the media-query values in globals.css,
// and the water canvas reads it from there (see setSize in water.ts).
//
// Only on phones held upright: there the page fills the screen's short side
// unless it's zoomed. A desktop window can be any width, and a phone on its
// side can lose some width to the notch, so both keep the usual sizes. Android
// Chrome scales text without a page zoom once the page opts in with the
// text-scale meta tag (in the root layout), which leaves the px-sized header
// alone.
//
// It's serialized into the page with toString(), so it can use nothing from
// outside itself and has to stay plain ES5 for old iOS: no const or let, no
// arrow functions, no optional chaining.

/**
 * Fits the header to the page zoom now and on every resize. targetPx is
 * HEADER_TARGET_HEIGHT_PX, and minRows keeps "SF POOLS" clear of the four
 * rows of water left showing once the header pins on a phone.
 */
export function fitHeaderToPageZoom(win: Window & typeof globalThis, targetPx: number, minRows: number)
{
	var root = win.document.documentElement;
	var uprightPhone = win.matchMedia("(pointer: coarse) and (orientation: portrait)");

	function update()
	{
		var style = root.style;
		var screenShort = Math.min(win.screen.width, win.screen.height);
		var zoom = uprightPhone.matches && screenShort < 600 && root.clientWidth
			? screenShort / root.clientWidth
			: 1;

		style.removeProperty("--header-h");
		style.removeProperty("--header-text-bottom");

		// a page a few px narrower than the screen isn't zoomed
		if (Math.abs(zoom - 1) < 0.05) {
			return;
		}

		var tile = parseFloat(win.getComputedStyle(root).getPropertyValue("--tile"));

		if (!tile) {
			return;
		}

		// the same rounding as headerHeightPx, of the target scaled to CSS px,
		// and "SF POOLS" ceil((rows - 5) / 2) rows up, as the shader puts it
		var rows = Math.max(minRows, Math.round(targetPx / zoom / tile));

		style.setProperty("--header-h", rows * tile + "px");
		style.setProperty("--header-text-bottom", Math.ceil((rows - 5) / 2) * tile + "px");
	}

	update();
	win.addEventListener("resize", update);

	// Safari doesn't fire a resize when the text size changes, only later (on
	// the next scroll that moves its toolbars, say), so the header stayed at
	// the old size until then. The page's own box changes width as soon as it
	// lays out at the new zoom, and an observer hears that before the frame
	// paints. Safari before 13.1 has none and makes do with the resize.
	if (typeof win.ResizeObserver === "function") {
		new win.ResizeObserver(update).observe(root);
	}
}

// "SF POOLS" sits ceil((rows - 5) / 2) rows up, so 12 rows put its bottom 4
// rows up, just above the 4-row strip a phone keeps when the header pins.
export const MIN_ZOOMED_ROWS = 12;

/**
 * The header height fitHeaderToPageZoom() set, in CSS px, or 0 when the page
 * isn't zoomed and the media-query height applies.
 */
export function zoomedHeaderHeightPx()
{
	return parseFloat(document.documentElement.style.getPropertyValue("--header-h")) || 0;
}
