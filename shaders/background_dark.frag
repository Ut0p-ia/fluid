precision highp float;

varying vec2 v_coordinates;

void main () {
    vec3 topColor = vec3(0.115, 0.125, 0.150);
    vec3 bottomColor = vec3(0.055, 0.060, 0.075);
    vec3 color = mix(bottomColor, topColor, v_coordinates.y);
    gl_FragColor = vec4(color, 1.0);
}
