precision highp float;

attribute vec3 a_cubeVertexPosition;

uniform mat3 u_rotation;
uniform vec3 u_position;
uniform vec3 u_scale;

uniform mat4 u_viewMatrix;
uniform mat4 u_projectionMatrix;

varying vec3 v_cubePosition;

void main () {
    v_cubePosition = a_cubeVertexPosition;

    vec3 centered = (a_cubeVertexPosition - vec3(0.5)) * u_scale;
    vec3 rotated = u_rotation * centered;

    gl_Position = u_projectionMatrix * u_viewMatrix * vec4(rotated + u_position, 1.0);
}
