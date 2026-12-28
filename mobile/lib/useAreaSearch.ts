import { useEffect, useState } from 'react'
import { searchAreas, type AreaSuggestion } from './api'
import {
  AREA_SEARCH_DEBOUNCE_MS,
  areaQuery,
  areaSearchMessage,
  rememberAnswers,
} from './areaSearch'

const search = rememberAnswers(searchAreas)

/**
 * "Pick an area", shared by the Decide flow and Swipe's sheet.
 *
 * The `cancelled` flag drops answers to superseded keystrokes, so a slow early
 * request can't overwrite a newer result.
 */
export function useAreaSearch(query: string) {
  const [suggestions, setSuggestions] = useState<AreaSuggestion[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The search the current results answer — null until one has finished. */
  const [answered, setAnswered] = useState<string | null>(null)

  const q = areaQuery(query)

  useEffect(() => {
    setError(null)
    if (!q) {
      setSuggestions([])
      setSearching(false)
      setAnswered(null)
      return
    }

    let cancelled = false
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const results = await search(q)
        if (cancelled) return
        setSuggestions(results)
        setAnswered(q)
      } catch (err) {
        if (cancelled) return
        setSuggestions([])
        setError(areaSearchMessage(err))
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, AREA_SEARCH_DEBOUNCE_MS)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [q])

  return {
    suggestions,
    searching,
    error,
    /** We looked and there really is nothing there. */
    noMatches: !searching && !error && q !== null && answered === q && !suggestions.length,
  }
}
