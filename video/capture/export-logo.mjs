// Exports web/src/components/brand/logo.tsx's <Mark> (full variant, resting/open
// state) as a static SVG. The geometry is the component's own: same seam
// formula, same polygons, same rings, colours and slip.
import fs from "node:fs";
const palette = { mint: "#8ef0c9", iris: "#9fb4ff", orchid: "#e6a8ff", peach: "#ffc29a" };
const seamX = (y) => 24 + 6 * Math.sin((2 * Math.PI * (y - 24)) / 44);
function halfPolygon(side, gap) {
  const pts = [];
  for (let y = -2; y <= 50; y += 0.5) pts.push(`${(seamX(y) + (side * gap) / 2).toFixed(2)},${y}`);
  const edge = side < 0 ? -4 : 52;
  pts.push(`${edge},50`, `${edge},-2`);
  return pts.join(" ");
}
const v = {
  rings: [[4.6, palette.peach], [9.2, palette.orchid], [13.8, palette.iris], [18.4, palette.mint]],
  stroke: 2.6, slip: 1.6, left: halfPolygon(-1, 2.4), right: halfPolygon(1, 2.4),
};
const rings = v.rings.map(([r, c]) => `<circle cx="24" cy="24" r="${r}" stroke="${c}" stroke-width="${v.stroke}"/>`).join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" fill="none">
<defs><clipPath id="l"><polygon points="${v.left}"/></clipPath><clipPath id="r"><polygon points="${v.right}"/></clipPath></defs>
<g clip-path="url(#l)"><g transform="translate(0 ${-v.slip})">${rings}</g></g>
<g clip-path="url(#r)"><g transform="translate(0 ${v.slip})">${rings}</g></g>
</svg>
`;
fs.writeFileSync(new URL("../public/logo.svg", import.meta.url), svg);
fs.writeFileSync(new URL("../src/logo-geometry.json", import.meta.url), JSON.stringify(v, null, 1));
console.log("wrote public/logo.svg and src/logo-geometry.json");
