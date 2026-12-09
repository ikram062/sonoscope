import type { TransitionPresentation, TransitionPresentationComponentProps } from "@remotion/transitions";
import type React from "react";
import { AbsoluteFill, interpolate } from "remotion";
import { layout } from "../theme";

/**
 * Three restrained moves, one camera language:
 * - rise:   the title recedes into the distance as the first window rises into place.
 * - glide:  windows sit side by side in space; the camera drifts from one to the next.
 *           The outgoing window turns a few degrees and sinks back, the next glides in and settles.
 * - warp:   the camera flies through the window: it rushes past, over-bright, as the
 *           next one resolves out of the light behind it.
 * - recede: the last window falls away into the distance as the end card comes forward.
 */
export type Kind = "rise" | "glide" | "warp" | "recede";
type Props = { kind: Kind };

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const PERSPECTIVE = 2600;
const WIN_Y = layout.windowTop + (layout.barHeight + (layout.windowWidth * 9) / 16) / 2;
const tf = (...parts: string[]) => `perspective(${PERSPECTIVE}px) ${parts.join(" ")}`;

function styleFor(kind: Kind, entering: boolean, p: number): React.CSSProperties {
  const t = entering ? 1 - p : p; // 0 = present, 1 = fully away
  // Softness peaks mid-move, like motion blur, and is gone at rest.
  const soft = Math.sin(Math.PI * p);
  switch (kind) {
    case "glide": {
      const dir = entering ? 1 : -1;
      return {
        transformOrigin: `50% ${WIN_Y}px`,
        transform: tf(`translateX(${dir * 78 * t}%)`, `translateZ(${-320 * t}px)`, `rotateY(${dir * -12 * t}deg)`),
        opacity: entering ? interpolate(p, [0, 0.5], [0, 1], clamp) : interpolate(p, [0.5, 1], [1, 0], clamp),
        filter: `blur(${(2.5 * soft + 2 * t).toFixed(2)}px) brightness(${1 - 0.25 * t})`,
      };
    }
    case "warp": {
      if (!entering) {
        return {
          transformOrigin: `50% ${WIN_Y}px`,
          transform: tf(`translateZ(${520 * t * t}px)`),
          opacity: interpolate(p, [0.45, 0.8], [1, 0], clamp),
          filter: `blur(${(10 * t * t).toFixed(2)}px) brightness(${1 + 1.1 * t}) saturate(${1 + 0.6 * t})`,
        };
      }
      return {
        transformOrigin: `50% ${WIN_Y}px`,
        transform: tf(`translateZ(${-380 * t}px)`, `rotateX(${4 * t}deg)`),
        opacity: interpolate(p, [0.3, 0.65], [0, 1], clamp),
        filter: `blur(${(9 * t).toFixed(2)}px) brightness(${1 + 0.9 * t})`,
      };
    }
    case "rise": {
      if (!entering) {
        return {
          transform: tf(`translateZ(${-600 * t}px)`),
          opacity: interpolate(p, [0.1, 0.6], [1, 0], clamp),
          filter: `blur(${(8 * t).toFixed(2)}px)`,
        };
      }
      return {
        transformOrigin: `50% ${WIN_Y}px`,
        transform: tf(`translateY(${140 * t}px)`, `translateZ(${-240 * t}px)`, `rotateX(${10 * t}deg)`),
        opacity: interpolate(p, [0.25, 0.75], [0, 1], clamp),
        filter: `blur(${(6 * t).toFixed(2)}px)`,
      };
    }
    case "recede": {
      if (!entering) {
        return {
          transformOrigin: `50% ${WIN_Y}px`,
          transform: tf(`translateZ(${-700 * t}px)`),
          opacity: interpolate(p, [0.15, 0.7], [1, 0], clamp),
          filter: `blur(${(8 * t).toFixed(2)}px)`,
        };
      }
      return {
        transform: tf(`translateZ(${120 * t}px)`),
        opacity: interpolate(p, [0.35, 0.9], [0, 1], clamp),
        filter: `blur(${(8 * t).toFixed(2)}px)`,
      };
    }
  }
}

const Transition3D: React.FC<TransitionPresentationComponentProps<Props>> = ({
  children,
  presentationDirection,
  presentationProgress: p,
  passedProps: { kind },
}) => (
  <AbsoluteFill style={styleFor(kind, presentationDirection === "entering", p)}>{children}</AbsoluteFill>
);

export const transition3D = (kind: Kind): TransitionPresentation<Props> => ({
  component: Transition3D,
  props: { kind },
});
