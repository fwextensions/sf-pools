#version 300 es
// A triangle carries the same light before and after refraction. Its
// original area per destination pixel is the absolute Jacobian of the
// interpolated source coordinates, measured in light-map pixels. Backward
// triangles count too, so a fold adds all its rays instead of going dark.
precision highp float;
in vec2 vSource;
out vec4 color;

void main() {
	vec2 dx = dFdx(vSource);
	vec2 dy = dFdy(vSource);
	float energy = abs(dx.x * dy.y - dx.y * dy.x);
	// Leave headroom for eight times the intensity of flat water.
	color = vec4(energy * 0.125);
}
