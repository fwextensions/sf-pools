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
// first paints, and again whenever the page changes width. What it works out
// goes on <html> as inline custom properties that override the media-query
// values in globals.css: the header's --header-h and --header-text-bottom, a
// --tile that keeps 33 tiles across the page below the media queries' 7px
// floor, a --site-strip-rows that keeps the pinned strip tall enough for the
// tab labels, which do grow with the text, and the zoom itself as
// --page-zoom. The water canvas reads its height and pixel density from them
// (see setSize in water.ts).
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
 * Fits the header to the page zoom now and whenever the page changes width.
 * targetPx is HEADER_TARGET_HEIGHT_PX and tileMaxPx TILE_MAX_PX.
 */
export function fitHeaderToPageZoom(win: Window & typeof globalThis, targetPx: number, tileMaxPx: number)
{
	var root = win.document.documentElement;
	var uprightPhone = win.matchMedia("(pointer: coarse) and (orientation: portrait)");
	var props = ["--page-zoom", "--tile", "--header-h", "--header-text-bottom", "--site-strip-rows"];

	function update()
	{
		var style = root.style;
		var screenShort = Math.min(win.screen.width, win.screen.height);
		var zoom = uprightPhone.matches && screenShort < 600 && root.clientWidth
			? screenShort / root.clientWidth
			: 1;

		for (var i = 0; i < props.length; i++) {
			style.removeProperty(props[i]);
		}

		// a page a few px narrower than the screen isn't zoomed
		if (Math.abs(zoom - 1) < 0.05) {
			return;
		}

		var computed = win.getComputedStyle(root);
		// tileCssPx without the 7px floor the media queries give the narrowest
		// widths, which the zoomed page goes below from about 150%: 33 tiles
		// across the page, so "SF POOLS" still fits and the tiles stay about
		// their unzoomed size on screen
		var tile = Math.max(1, Math.min(tileMaxPx, Math.floor(root.clientWidth / 33)));
		// rows enough for the pinned strip to hold the tab labels, which grow
		// with the text: about a line and a half of them (1.25rem lines), and
		// never fewer than the media queries give
		var stripRows = Math.max(
			parseFloat(computed.getPropertyValue("--site-strip-rows")) || 4,
			Math.ceil(1.875 * parseFloat(computed.fontSize) / tile)
		);
		// the same rounding as headerHeightPx, of the target scaled to CSS px.
		// At the largest text sizes the strip is tall enough that the bottom of
		// "SF POOLS" shows in it once the header pins, which is fine; the header
		// only has to be at least as tall as the strip.
		var rows = Math.max(stripRows, Math.round(targetPx / zoom / tile));

		// the canvas renders at this many times its usual density, so the
		// water isn't blurrier for being zoomed
		style.setProperty("--page-zoom", String(zoom));
		style.setProperty("--tile", tile + "px");
		style.setProperty("--site-strip-rows", String(stripRows));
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

function zoomedProp(name: string)
{
	return parseFloat(document.documentElement.style.getPropertyValue(name)) || 0;
}

/**
 * The header height fitHeaderToPageZoom() set, in CSS px, or 0 when the page
 * isn't zoomed and the media-query height applies.
 */
export function zoomedHeaderHeightPx()
{
	return zoomedProp("--header-h");
}

/** The page zoom fitHeaderToPageZoom() found, or 1. */
export function pageZoom()
{
	return zoomedProp("--page-zoom") || 1;
}
