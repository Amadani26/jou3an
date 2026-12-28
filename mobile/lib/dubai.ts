/**
 * Where Jou3an works. MIRRORS `isInDubai` in server/src/lib/geo.ts.
 *
 * Generous on purpose: it takes in the Sharjah side of the border, where
 * "nearby in Dubai" is still a sensible question. It exists to catch someone in
 * another city or country, for whom every distance would be nonsense.
 */
export interface Coords {
  lat: number
  lng: number
}

const COVERAGE = [
  { south: 24.75, north: 25.4, west: 54.85, east: 55.65 }, // the city and its desert
  { south: 24.7, north: 24.9, west: 56.0, east: 56.2 }, // Hatta
]

export const isInDubai = ({ lat, lng }: Coords): boolean =>
  COVERAGE.some((b) => lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east)
