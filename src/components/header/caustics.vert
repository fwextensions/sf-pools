#version 300 es
// Lays a fine mesh over one layer of the water and moves each corner to where the light
// passing through it lands on the pool floor. See caustics.frag.
precision highp float;

uniform highp sampler2D u_surface; // see water-surface.frag
uniform vec2 u_poolSize;  // units
uniform vec2 u_margin;    // units
uniform vec2 u_lightSize; // the light map's size, in pixels

// where this light went in, in light-map pixels
out vec2 v_entered;

void main() {
	// one corner per texel, found from the index alone
	ivec2 size = textureSize(u_surface, 0);
	ivec2 cell = ivec2(gl_VertexID % size.x, gl_VertexID / size.x);
	vec2 pos = (vec2(cell) + 0.5) / vec2(size) * (u_poolSize + 2.0 * u_margin) - u_margin;
	vec2 floorPos = pos + texelFetch(u_surface, cell, 0).gb;
	v_entered = pos / u_poolSize * u_lightSize;
	gl_Position = vec4(floorPos / u_poolSize * 2.0 - 1.0, 0.0, 1.0);
}
