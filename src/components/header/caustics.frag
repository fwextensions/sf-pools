#version 300 es
// Each triangle of the mesh carries the light that fell on it at the surface,
// so the smaller it is by the time it reaches the floor, the brighter it is
// there. Triangles that land on top of each other add up, which is what makes
// the bright lines. 1.0 is the light on the floor under flat water.
precision highp float;

uniform float u_lightScale; // < 1 leaves headroom in a light map of bytes

in vec2 v_entered;
out vec4 color;

void main() {
	vec2 dx = dFdx(v_entered);
	vec2 dy = dFdy(v_entered);
	color = vec4(abs(dx.x * dy.y - dx.y * dy.x) * u_lightScale);
}
