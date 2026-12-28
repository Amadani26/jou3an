import * as Location from 'expo-location'
import { isInDubai, type Coords } from './dubai'

export type Located =
  | { kind: 'here'; coords: Coords }
  /** A real position, but not one we have restaurants for. */
  | { kind: 'outside' }
  | { kind: 'denied' }
  | { kind: 'unavailable' }

const toCoords = (pos: Location.LocationObject): Coords => ({
  lat: pos.coords.latitude,
  lng: pos.coords.longitude,
})

/**
 * "Nearby", for the Decide flow and Swipe. Asks permission; never throws.
 *
 * ⚠️ The last known position is only trusted when it is IN Dubai. Someone who
 * has just landed still has their departure city cached, and telling them they
 * are outside Dubai would be wrong — so an outside answer always gets a fresh fix.
 */
export async function locate(): Promise<Located> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync()
    if (status !== 'granted') return { kind: 'denied' }

    const last = await Location.getLastKnownPositionAsync()
    if (last && isInDubai(toCoords(last))) return { kind: 'here', coords: toCoords(last) }

    const fresh = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    })
    if (!fresh) return { kind: 'unavailable' }
    const coords = toCoords(fresh)
    return isInDubai(coords) ? { kind: 'here', coords } : { kind: 'outside' }
  } catch {
    return { kind: 'unavailable' }
  }
}
