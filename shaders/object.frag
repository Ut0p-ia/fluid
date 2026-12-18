precision highp float;

varying vec3 v_cubePosition;

uniform vec4 u_color;

void main () {
    float shade = 0.8 + 0.2 * v_cubePosition.y;
    gl_FragColor = vec4(u_color.rgb * shade, u_color.a);
}
