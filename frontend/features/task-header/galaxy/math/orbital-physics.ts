const TAU = Math.PI * 2;

/** Shared visual time scale; r and stellarMass are physical relative units, not screen pixels. */
export function orbitalSpeed(radius: number, stellarMass: number) {
  return .04 * Math.sqrt(stellarMass / radius ** 3);
}

/** Observer is on +z; the near-side planet presents its night side. */
export function lightDepth(orbitalDepth: number, flatten: number) {
  return -orbitalDepth * Math.sqrt(Math.max(0, 1 - flatten * flatten));
}

export interface KeplerPoint { x: number; y: number; vx: number; vy: number; distance: number; mean: number }
export function sampleKeplerOrbit(meanAnomaly: number, eccentricity: number, result: KeplerPoint) {
  const mean = ((meanAnomaly + Math.PI) % TAU + TAU) % TAU - Math.PI;
  // e <= .8 for this illustration; fixed work with no integrator or accumulated drift.
  let anomaly = mean;
  for (let i = 0; i < 7; i++) anomaly -= (anomaly - eccentricity * Math.sin(anomaly) - mean) / (1 - eccentricity * Math.cos(anomaly));
  const cos = Math.cos(anomaly), sin = Math.sin(anomaly), minor = Math.sqrt(1 - eccentricity * eccentricity);
  const distance = 1 - eccentricity * cos;
  result.x = cos - eccentricity; result.y = minor * sin;
  result.vx = -sin / distance; result.vy = minor * cos / distance;
  result.distance = distance; result.mean = mean;
  return result;
}
