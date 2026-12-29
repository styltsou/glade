import { layerFill, type FragmentLayer } from "sigma/rendering";

/**
 * Soft light from above over a node's own color, as on the graph's icon: no gloss and no shadow, which
 * hundreds of dots would turn into noise. A small dot stays nearly flat and a hub, or any node zoomed
 * in on, gets all of it.
 */
const light: FragmentLayer = {
  name: "light",
  uniforms: [],
  attributes: [],
  glsl: /* glsl */ `
vec4 layer_light() {
  // From the middle of the upper half: -1 at the brightest point, 1 on the far edge.
  float away = distance(context.uv / context.shapeSize, vec2(0.0, 0.5));
  float shade = clamp(away / 0.75 - 1.0, -1.0, 1.0);
  float strength = mix(0.6, 1.0, smoothstep(8.0, 20.0, context.pixelSize));
  return shade < 0.0 ? vec4(vec3(1.0), -shade * 0.5 * strength) : vec4(vec3(0.0), shade * 0.42 * strength);
}
`,
};

/** Made when a graph is drawn: Sigma's fill needs WebGL to be there. */
export const litNodeLayers = () => [layerFill(), light];
