import { useCallback, useEffect, useRef, useState } from 'react'
import {
  View,
  Text,
  Image,
  Pressable,
  ScrollView,
  Dimensions,
  StyleSheet,
  ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Haptics from 'expo-haptics'
import { GestureDetector, Gesture } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeOut,
  LinearTransition,
  ZoomIn,
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import RedButton from '../../components/RedButton'
import RestaurantDetailSheet from '../../components/RestaurantDetailSheet'
import AreaSearchSheet from '../../components/AreaSearchSheet'
import LoadError from '../../components/LoadError'
import RatingBadge from '../../components/RatingBadge'
import {
  getNearbyRestaurants,
  aedRange,
  callablePhone,
  displayArea,
  prettyDistance,
  photoUrls,
  type AreaSuggestion,
  type Restaurant,
} from '../../lib/api'
import { openCallFor, openDirectionsFor, openOrderFor } from '../../lib/actions'
import { locate } from '../../lib/locate'
import { getPlaceholderImage } from '../../lib/placeholderImages'
import { usePressed } from '../../lib/usePressed'

const { width: W, height: H } = Dimensions.get('window')
const THRESHOLD = W * 0.28
const SWIPE_OUT = W * 1.5
const SPRING = { damping: 18, stiffness: 180 }

/* ---------------- Deck paging ---------------- */

/** Rows per fetch. Small enough to be instant, big enough to outrun a thumb. */
const PAGE_SIZE = 20
/** Refill this many cards from the end, so the next batch lands before it's needed. */
const REFILL_AT = 3
/**
 * How far a located deck reaches, as the user sets it.
 *
 * ⚠️ THIS REPLACED AN AUTOMATIC LADDER (5 km → 15 km → whole city). The ladder
 * was right while the radius was invisible: "nothing within 5 km" is a
 * statement about the radius, not about Dubai, so widening silently was the
 * kinder answer. It is wrong now. Once the radius is a control the user has
 * set, quietly overriding it is the app telling them their choice didn't
 * count — somebody who drags down to 2 km means 2 km.
 *
 * The ONE exception is at the top of the range: see `loadDeck`.
 */
const RADIUS_MIN = 2
const RADIUS_MAX = 15
const RADIUS_DEFAULT = 5
/**
 * Settle time between letting go of the slider and reloading.
 *
 * Long enough to coalesce a quick re-grab, short enough that the deck feels
 * like it responded to the release rather than to a timer.
 */
const RADIUS_RELOAD_DELAY_MS = 260
/** The server caps this too — matching it here keeps the URL honest. */
const EXCLUDE_CAP = 300

/** Height of the always-present "Liked" tray. Reserved so the deck never jumps. */
const TRAY_H = 86
/**
 * One chip in the "Liked" tray: a photo and the restaurant's NAME.
 *
 * ⚠️ The tray used to be a stack of overlapping photos with no text at all.
 * It looked tidy and told you nothing — a row of 46px food photos is a row of
 * food photos, and the whole point of the tray is to answer "what have I said
 * yes to?" without opening anything. The name is the recognisable part; the
 * photo is what makes it scannable.
 *
 * CHIP_H is derived (thumb + padding top and bottom) rather than typed, so the
 * chip cannot drift out of the reserved slot when the thumb size is tuned.
 */
const CHIP_THUMB = 38
const CHIP_THUMB_RADIUS = 8
const CHIP_PAD = 4
const CHIP_H = CHIP_THUMB + CHIP_PAD * 2
/**
 * ⚠️ CONCENTRIC WITH THE PHOTO: its radius plus the inset, NOT half the chip's
 * height. A fully-round pill (radius 23 here) curves away faster than the
 * photo's own corners do, so the square-ish thumbnail pokes out through the
 * rounded end — the Pressable does not clip, so it just looks broken.
 */
const CHIP_RADIUS = CHIP_THUMB_RADIUS + CHIP_PAD
/** Enough for ~15 characters before the ellipsis — a recognisable prefix. */
const CHIP_NAME_MAX = 110

type LocationMode = 'nearby' | 'anywhere' | 'area'

interface DeckLocation {
  mode: LocationMode
  /** Null for 'anywhere', and for 'nearby' until permission is granted. */
  coords: { lat: number; lng: number } | null
  /** The picked area's name, shown on the pill. Null unless mode is 'area'. */
  areaLabel: string | null
}

const ANYWHERE: DeckLocation = { mode: 'anywhere', coords: null, areaLabel: null }

/**
 * The location choice, remembered for the session.
 *
 * Module-level on purpose: the tab unmounts when you leave it, and re-deciding
 * "where am I eating" every time you come back to the deck is exactly the kind
 * of re-work this app exists to remove. It is NOT persisted to disk — a new
 * launch starts from Anywhere, because yesterday's area is rarely today's.
 */
let sessionLocation: DeckLocation = ANYWHERE

/**
 * The radius, remembered for the session alongside the location — same
 * reasoning, same lifetime: it survives leaving the tab, and dies with the
 * process rather than being persisted.
 */
let sessionRadiusKm = RADIUS_DEFAULT

/**
 * The seed that deals this session's deck.
 *
 * ⚠️ Computed ONCE at module load, which is once per app launch, and that is the
 * whole contract. The server pages the deck with `offset`, so the shuffle has to
 * be identical across every page of a session — a fresh seed per request would
 * re-deal the pack between pages and show the same restaurant twice while
 * skipping others. A new launch gets a new seed, so the deck is not the same
 * tour of Dubai every day.
 *
 * Why it exists at all: without it the pool comes back in id order, which on
 * "Anywhere" marched through the catalogue area by area — twenty cards from one
 * neighbourhood, then twenty from the next. Discovery is the entire point of
 * this screen, and an unshuffled list is the opposite of it.
 */
const sessionSeed = Math.floor(Math.random() * 2_147_483_647)

/** One judged card, in the order it was judged. Left swipes count too. */
interface SwipeRecord {
  restaurantId: string
  direction: 'LEFT' | 'RIGHT'
}

/* ---------------- Card photo slideshow ---------------- */

const CARD_W = W - 40
const SLIDE_MS = 2500 // time each photo is held
const FADE_MS = 400 // cross-fade duration
const BAR_PAD = 12
const BAR_GAP = 4
const BAR_H = 2.5

/**
 * One cross-fading layer of the slideshow.
 *
 * The active slide sits on top and fades IN; the outgoing slide stays fully
 * opaque underneath until the fade finishes, then snaps off while hidden. A
 * symmetric fade would dip to the dark card background mid-transition.
 */
function Slide({ uri, active }: { uri: string; active: boolean }) {
  const opacity = useSharedValue(active ? 1 : 0)

  useEffect(() => {
    opacity.value = active
      ? withTiming(1, { duration: FADE_MS })
      : withDelay(FADE_MS, withTiming(0, { duration: 0 }))
  }, [active, opacity])

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))

  return (
    <Animated.Image
      source={{ uri }}
      resizeMode="cover"
      style={[StyleSheet.absoluteFill, { zIndex: active ? 2 : 1 }, style]}
    />
  )
}

type SegmentState = 'done' | 'active' | 'todo'

/** One bar of the stories-style progress indicator. */
function Segment({
  width,
  state,
  paused,
}: {
  width: number
  state: SegmentState
  paused: boolean
}) {
  const p = useSharedValue(state === 'done' ? 1 : 0)

  useEffect(() => {
    if (state === 'done') {
      cancelAnimation(p)
      p.value = 1
      return
    }
    if (state === 'todo') {
      cancelAnimation(p)
      p.value = 0
      return
    }
    // Active: pausing freezes the fill where it is; resuming finishes the
    // remaining time so the bar stays in step with the photo timer.
    if (paused) {
      cancelAnimation(p)
      return
    }
    p.value = withTiming(1, {
      duration: Math.max(0, SLIDE_MS * (1 - p.value)),
      easing: Easing.linear,
    })
  }, [state, paused, p])

  const fill = useAnimatedStyle(() => ({ width: p.value * width }))

  return (
    <View
      style={{
        width,
        height: BAR_H,
        borderRadius: BAR_H,
        backgroundColor: 'rgba(255,255,255,0.22)',
        overflow: 'hidden',
      }}
    >
      <Animated.View
        style={[
          { height: '100%', borderRadius: BAR_H, backgroundColor: 'rgba(255,255,255,0.85)' },
          fill,
        ]}
      />
    </View>
  )
}

/**
 * Auto-advancing photo slideshow for the swipe card.
 *
 * Mount it with `key={restaurant.id}` — a new card remounts this, which resets
 * to photo 1 and disposes the timer in one step. `paused` holds the timer while
 * the card is being dragged, preserving the elapsed time so resuming doesn't
 * restart the current photo.
 */
function CardSlideshow({ photos, paused }: { photos: string[]; paused: boolean }) {
  const [index, setIndex] = useState(0)
  // Time left on the current photo, carried across pause/resume.
  const remainingRef = useRef(SLIDE_MS)
  const startedRef = useRef(0)

  useEffect(() => {
    if (photos.length < 2) return

    if (paused) {
      // The previous effect's cleanup already cleared the timer; bank whatever
      // time was left so the next resume picks up where it stopped.
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedRef.current),
      )
      return
    }

    startedRef.current = Date.now()
    const id = setTimeout(() => {
      remainingRef.current = SLIDE_MS
      setIndex((i) => (i + 1) % photos.length)
    }, remainingRef.current)

    return () => clearTimeout(id)
  }, [index, paused, photos.length])

  if (photos.length === 0) return null

  const segW =
    (CARD_W - BAR_PAD * 2 - BAR_GAP * (photos.length - 1)) / photos.length

  return (
    // Own stacking context: the slides' zIndex must order them against each
    // other WITHOUT lifting them above the card's scrim and info overlay.
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {photos.map((uri, i) => (
        <Slide key={uri} uri={uri} active={i === index} />
      ))}

      {/* Segmented progress — only meaningful with more than one photo */}
      {photos.length > 1 ? (
        <View
          style={{
            position: 'absolute',
            top: 12,
            left: BAR_PAD,
            right: BAR_PAD,
            zIndex: 3,
            flexDirection: 'row',
            gap: BAR_GAP,
          }}
        >
          {photos.map((uri, i) => (
            <Segment
              key={uri}
              width={segW}
              state={i < index ? 'done' : i === index ? 'active' : 'todo'}
              paused={paused}
            />
          ))}
        </View>
      ) : null}
    </View>
  )
}

/**
 * A transient line over the top of the card.
 *
 * ⚠️ ABSOLUTELY POSITIONED on purpose. Its predecessor sat in the layout flow,
 * so the card jumped every time it appeared or was dismissed. Nothing about the
 * deck's geometry may depend on whether there is something to say.
 */
function Notice({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const { pressed, pressHandlers } = usePressed()

  return (
    <Animated.View
      entering={FadeIn.duration(220)}
      exiting={FadeOut.duration(180)}
      style={{
        position: 'absolute',
        top: 0,
        left: 20,
        right: 20,
        zIndex: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 10,
        paddingLeft: 12,
        paddingRight: 6,
        backgroundColor: 'rgba(20,20,20,0.96)',
        borderWidth: 1,
        borderColor: '#242424',
        borderRadius: 12,
      }}
    >
      <Ionicons name="information-circle-outline" size={16} color="#FFB547" />
      <Text
        style={{
          flex: 1,
          fontFamily: 'DMSans_400Regular',
          fontSize: 12,
          lineHeight: 16,
          color: '#8A847E',
        }}
      >
        {text}
      </Text>
      <Pressable
        {...pressHandlers}
        onPress={onDismiss}
        hitSlop={8}
        style={{ padding: 6, opacity: pressed ? 0.6 : 1 }}
      >
        <Ionicons name="close" size={16} color="#504B47" />
      </Pressable>
    </Animated.View>
  )
}

/** One option in the location filter. */
function LocationPill({
  icon,
  label,
  active,
  flex,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap
  label: string
  active: boolean
  flex?: boolean
  onPress: () => void
}) {
  const { pressed, pressHandlers } = usePressed()

  return (
    <Pressable
      onPress={onPress}
      {...pressHandlers}
      // Plain style, NOT ({ pressed }) => [...] — see lib/usePressed.
      style={{
        ...(flex ? { flexShrink: 1 } : {}),
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        height: 34,
        paddingHorizontal: 13,
        borderRadius: 999,
        backgroundColor: active ? '#1a0d0d' : '#141414',
        borderWidth: 1,
        borderColor: active ? '#E8272A' : '#242424',
        opacity: pressed ? 0.75 : 1,
      }}
    >
      <Ionicons name={icon} size={14} color={active ? '#E8272A' : '#8A847E'} />
      <Text
        numberOfLines={1}
        style={{
          fontFamily: active ? 'DMSans_700Bold' : 'DMSans_500Medium',
          fontSize: 13,
          color: active ? '#E8272A' : '#8A847E',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

/* ---------------- Radius slider ---------------- */

/** Reserved height for the slider row. See the layout note at its call site. */
const RADIUS_ROW_H = 40
const SLIDER_LABEL_W = 84
const SLIDER_GAP = 12
const SLIDER_TRACK_H = 4
const SLIDER_THUMB = 18
/**
 * Where a radius sits on the track, 0..1.
 *
 * ⚠️ MODULE-LEVEL AND MARKED `'worklet'`. As a plain arrow inside the
 * component it was a JS function, and calling it from the pan's `onEnd` —
 * which runs on the UI thread — threw "Tried to synchronously call a Remote
 * Function". A worklet declared up here is callable from both threads.
 */
function radiusPct(km: number): number {
  'worklet'
  return (km - RADIUS_MIN) / (RADIUS_MAX - RADIUS_MIN)
}

/** Track is whatever the row's padding and the fixed label leave behind. */
const SLIDER_TRACK_W = W - 40 - SLIDER_LABEL_W - SLIDER_GAP
/** The thumb's centre travels this far; it is inset so it never clips out. */
const SLIDER_SPAN = SLIDER_TRACK_W - SLIDER_THUMB

/**
 * How far to look, as a drag.
 *
 * ⚠️ Hand-built on Gesture.Pan rather than a slider package. The value has to
 * follow the finger on the UI thread — a JS-driven slider on a screen that is
 * also running a card gesture and a photo cross-fade is exactly where dropped
 * frames show up. Nothing here crosses to JS except the integer km, and only
 * when it actually changes.
 *
 * ⚠️ The label is a FIXED WIDTH. "Within 2 km" and "Within 15 km" are different
 * lengths, and a label that resizes mid-drag would resize the track with it —
 * the thumb would slide out from under the finger that is holding it.
 */
function RadiusSlider({
  value,
  onChange,
  onRelease,
}: {
  /** Current radius in km. Drives the thumb when it changes from outside. */
  value: number
  /** Fires on each whole-km change during the drag — label only, no network. */
  onChange: (km: number) => void
  /** Fires once, on release. This is what reloads the deck. */
  onRelease: (km: number) => void
}) {
  const x = useSharedValue(radiusPct(value) * SLIDER_SPAN)
  /** Last km handed to JS, so a drag emits one event per whole kilometre. */
  const lastKm = useSharedValue(value)

  // Keep the thumb honest when the value is changed from outside the drag
  // (a fresh session default, or a mode switch).
  useEffect(() => {
    if (lastKm.value !== value) {
      lastKm.value = value
      x.value = withTiming(radiusPct(value) * SLIDER_SPAN, { duration: 160 })
    }
    // radiusPct is pure; x and lastKm are stable shared values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const kmAt = (px: number) => {
    'worklet'
    const pct = Math.min(1, Math.max(0, px / SLIDER_SPAN))
    return Math.round(RADIUS_MIN + pct * (RADIUS_MAX - RADIUS_MIN))
  }

  const settle = (px: number) => {
    'worklet'
    const clamped = Math.min(SLIDER_SPAN, Math.max(0, px))
    const km = kmAt(clamped)
    if (km !== lastKm.value) {
      lastKm.value = km
      runOnJS(onChange)(km)
    }
    return clamped
  }

  const pan = Gesture.Pan()
    // The card behind this row has its own Pan. Without this the deck would
    // steal a horizontal drag that started on the slider.
    .activeOffsetX([-4, 4])
    .onBegin((e) => {
      // Tap-to-set: jump to where the finger landed. Touching the thumb is a
      // no-op visually, because that is already where it is.
      x.value = settle(e.x - SLIDER_THUMB / 2)
    })
    .onUpdate((e) => {
      x.value = settle(e.x - SLIDER_THUMB / 2)
    })
    .onEnd(() => {
      // Snap to the whole kilometre the label has been showing, so the thumb
      // never comes to rest between two values it never reported.
      x.value = withTiming(radiusPct(lastKm.value) * SLIDER_SPAN, { duration: 120 })
      runOnJS(onRelease)(lastKm.value)
    })

  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  const fillStyle = useAnimatedStyle(() => ({ width: x.value + SLIDER_THUMB / 2 }))

  return (
    <View
      style={{
        height: RADIUS_ROW_H,
        paddingHorizontal: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: SLIDER_GAP,
      }}
    >
      <Text
        style={{
          width: SLIDER_LABEL_W,
          fontFamily: 'DMSans_600SemiBold',
          fontSize: 12,
          color: '#8A847E',
        }}
      >
        Within {value} km
      </Text>

      <GestureDetector gesture={pan}>
        {/* Full-height hit area around a 4pt track — a 4pt target is unusable. */}
        <View
          style={{
            width: SLIDER_TRACK_W,
            height: RADIUS_ROW_H,
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              height: SLIDER_TRACK_H,
              borderRadius: SLIDER_TRACK_H / 2,
              backgroundColor: '#242424',
            }}
          />
          <Animated.View
            style={[
              {
                position: 'absolute',
                left: 0,
                height: SLIDER_TRACK_H,
                borderRadius: SLIDER_TRACK_H / 2,
                backgroundColor: '#E63946',
              },
              fillStyle,
            ]}
          />
          <Animated.View
            style={[
              {
                position: 'absolute',
                left: 0,
                width: SLIDER_THUMB,
                height: SLIDER_THUMB,
                borderRadius: SLIDER_THUMB / 2,
                backgroundColor: '#E63946',
                // A ring in the page colour so the thumb reads as sitting ON
                // the track rather than being a bead threaded through it.
                borderWidth: 2,
                borderColor: '#080808',
              },
              thumbStyle,
            ]}
          />
        </View>
      </GestureDetector>
    </View>
  )
}

/**
 * One liked restaurant in the tray: photo + name, as a compact pill.
 *
 * Its own component because it holds press state, and hooks cannot run inside
 * a `.map()`.
 *
 * ⚠️ The name is capped at CHIP_NAME_MAX and ellipsised rather than wrapped.
 * Dubai is full of restaurants called "Ronin | Ultimate Japanese Restaurant in
 * Dubai | FIVE LUXE JBR"; a chip that grew to fit one would push every other
 * like off the screen, and two lines would break the fixed tray height. The
 * first ~15 characters are what someone recognises anyway, and the sheet a tap
 * opens has the full name at a readable size.
 */
function LikedChip({
  name,
  imageIndex,
  imageUrl,
  onPress,
  onRemove,
}: {
  name: string
  /** Position in LIKE order (not display order) so the placeholder is stable. */
  imageIndex: number
  /** Google Places photo; falls back to the placeholder when absent. */
  imageUrl?: string
  onPress: () => void
  /** Long-press to un-like. See `unlike()` for why that is safe to offer. */
  onRemove: () => void
}) {
  const { pressed, pressHandlers } = usePressed()

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onRemove}
      delayLongPress={400}
      {...pressHandlers}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint="Opens details. Long press to remove from your likes."
      // Plain style, NOT ({ pressed }) => [...] — see lib/usePressed.
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: CHIP_H,
        paddingLeft: CHIP_PAD,
        paddingRight: 12,
        borderRadius: CHIP_RADIUS,
        backgroundColor: '#141414',
        borderWidth: 1,
        borderColor: '#242424',
        opacity: pressed ? 0.75 : 1,
      }}
    >
      <Image
        source={{ uri: imageUrl ?? getPlaceholderImage(imageIndex) }}
        style={{
          width: CHIP_THUMB,
          height: CHIP_THUMB,
          borderRadius: CHIP_THUMB_RADIUS,
          backgroundColor: '#1F1F1F',
        }}
      />
      <Text
        numberOfLines={1}
        style={{
          fontFamily: 'DMSans_600SemiBold',
          fontSize: 12,
          color: '#F2EDE8',
          maxWidth: CHIP_NAME_MAX,
        }}
      >
        {name}
      </Text>
    </Pressable>
  )
}

export default function TinderScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()

  const [restaurants, setRestaurants] = useState<Restaurant[]>([])
  const [index, setIndex] = useState(0)
  const [likedIds, setLikedIds] = useState<string[]>([])
  const [swipeCount, setSwipeCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [sheetOpen, setSheetOpen] = useState(false)
  // The restaurant shown in the detail sheet — the current card, or a tapped
  // "Liked" tray thumbnail.
  const [sheetRestaurant, setSheetRestaurant] = useState<Restaurant | null>(null)
  // Holds the slideshow timer while the card is being dragged.
  const [dragging, setDragging] = useState(false)

  /* ---------------- Location filter ---------------- */
  const [location, setLocation] = useState<DeckLocation>(sessionLocation)
  const [areaSheetOpen, setAreaSheetOpen] = useState(false)
  /**
   * The radius the slider is showing. Seeded from the session so coming back
   * to the tab restores the range as well as the place.
   *
   * It is also updated mid-drag (one setState per whole kilometre), which is
   * what makes the label live without the deck reloading under the finger.
   */
  const [radiusKm, setRadiusKm] = useState(sessionRadiusKm)
  /** Coalesces a release, so drag–release–drag–release reloads once. */
  const radiusReload = useRef<ReturnType<typeof setTimeout> | null>(null)

  /* ---------------- Deck paging ---------------- */
  /** True once the server has no more rows for this filter — the loop's cue. */
  const [exhausted, setExhausted] = useState(false)
  /**
   * The last fetch failed. ⚠️ NOT the same as exhausted: calling a dropped
   * connection "no more restaurants" showed an empty deck, or looped the cards
   * while claiming "you've seen every restaurant".
   */
  const [loadFailed, setLoadFailed] = useState(false)
  /** One transient line over the card: widened radius, or "seen them all". */
  const [notice, setNotice] = useState<string | null>(null)

  /** Rows received from the server for the CURRENT filter — i.e. the next offset. */
  const fetchedCount = useRef(0)
  /** Guards against two refills racing each other into duplicate cards. */
  const fetching = useRef(false)
  /** Bumped on every filter change; in-flight responses for older tokens are dropped. */
  const loadToken = useRef(0)
  /** What the refills should ask for — set once the load settles on a radius. */
  const activeQuery = useRef<{ coords: { lat: number; lng: number } | null; radiusKm: number }>({
    coords: null,
    radiusKm: RADIUS_DEFAULT,
  })
  /**
   * Every swipe this session, in order, repeats included — and now WITH its
   * direction.
   *
   * Three readers, which is why it carries more than ids: it orders the loop
   * (least-recently-swiped first), it is what a filter change excludes, and it
   * is the log sent to `tinder-suggest` so a pass trains the taste profile
   * instead of being merely an absence of a like.
   */
  const swipeLog = useRef<SwipeRecord[]>([])
  /** Snapshot taken per filter load, so paging stays consistent within it. */
  const excludeSnapshot = useRef<string[]>([])
  /**
   * Liked restaurants by id.
   *
   * ⚠️ The tray CANNOT resolve its thumbnails from the current deck: changing
   * the location filter replaces the deck, and everything liked under the old
   * filter would silently vanish from the tray while still counting towards
   * Suggest 3. Likes belong to the session, not to a deck.
   */
  const likedById = useRef(new Map<string, Restaurant>())
  /** The "showing them again" line is worth saying once, not every lap. */
  const loopAnnounced = useRef(false)

  const translateX = useSharedValue(0)

  const fetchPage = (offset: number) =>
    getNearbyRestaurants(activeQuery.current.coords, {
      radiusKm: activeQuery.current.radiusKm,
      limit: PAGE_SIZE,
      offset,
      exclude: excludeSnapshot.current,
      // Same seed for every page of this session — see sessionSeed.
      seed: sessionSeed,
    })

  /**
   * Loads the first page for a location choice, replacing the deck.
   *
   * ⚠️ THE CHOSEN RADIUS IS HONOURED LITERALLY. No automatic widening — see
   * RADIUS_MIN for why the old ladder had to go once the radius became a
   * control. An empty result at 2 km is a true answer, and the empty state
   * says which number produced it and invites the user to drag.
   *
   * ⚠️ ONE EXCEPTION, at the top of the range. At RADIUS_MAX there is nothing
   * left to widen to, so a user who is simply not in Dubai (the simulator
   * defaults to San Francisco) would be stranded looking at an empty deck with
   * a hint they cannot act on. There, and only there, we fall back to the whole
   * city and say so. "An empty deck is never an acceptable answer" survives
   * exactly where the user has run out of ways to fix it themselves.
   *
   * ⚠️ AND ONE FOR A PLACE JUST CHOSEN (`justChosen`). Tapping Nearby from
   * Sharjah finds nothing at the default 5 km, a number that user never picked.
   * We widen to the ceiling, MOVE THE SLIDER so it is not silent, and say so. A
   * drag never passes the flag, so a radius the user set is still literal.
   *
   * ⚠️ Swipe history and likes are NOT reset. `swipeLog` and `likedById` belong
   * to the session, not to a deck, so changing the radius keeps the Liked tray
   * and keeps feeding Suggest 3 — same contract as changing the location.
   */
  const loadDeck = useCallback(async (loc: DeckLocation, wantedKm: number, justChosen = false) => {
    let radiusKm = wantedKm
    const token = ++loadToken.current
    setLoading(true)
    setNotice(null)
    setRestaurants([])
    setIndex(0)
    setExhausted(false)
    setLoadFailed(false)
    fetchedCount.current = 0
    fetching.current = false
    loopAnnounced.current = false
    // Switching filters should feel like fresh cards, not a re-run of what was
    // just swiped. Capped — past the cap `offset` carries the paging anyway.
    excludeSnapshot.current = [
      ...new Set(swipeLog.current.map((sw) => sw.restaurantId)),
    ].slice(-EXCLUDE_CAP)

    try {
      let rows: Restaurant[] = []
      let message: string | null = null

      if (loc.coords) {
        activeQuery.current = { coords: loc.coords, radiusKm }
        rows = await fetchPage(0)
        if (token !== loadToken.current) return

        if (!rows.length && justChosen && radiusKm < RADIUS_MAX) {
          radiusKm = RADIUS_MAX
          activeQuery.current = { coords: loc.coords, radiusKm }
          rows = await fetchPage(0)
          if (token !== loadToken.current) return
          if (rows.length) {
            sessionRadiusKm = radiusKm
            setRadiusKm(radiusKm)
            message = `Nothing within ${wantedKm} km, so we widened it to ${radiusKm} km`
          }
        }

        // Only at the ceiling — below it, the user can widen for themselves and
        // the empty state tells them so.
        if (!rows.length && radiusKm >= RADIUS_MAX) {
          activeQuery.current = { coords: null, radiusKm }
          rows = await fetchPage(0)
          if (token !== loadToken.current) return
          if (rows.length) message = 'Nothing nearby — showing all of Dubai'
        }
      } else {
        // Anywhere: the server ignores `radius` without coordinates, so there
        // is nothing to pass and nothing for the slider to do.
        activeQuery.current = { coords: null, radiusKm }
        rows = await fetchPage(0)
        if (token !== loadToken.current) return
      }

      setRestaurants(rows)
      fetchedCount.current = rows.length
      setExhausted(rows.length < PAGE_SIZE)
      if (message) setNotice(message)
    } catch {
      if (token !== loadToken.current) return
      setLoadFailed(true)
    } finally {
      if (token === loadToken.current) setLoading(false)
    }
    // fetchPage reads refs only, so it needs no dependency of its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // First load. Restores whatever the session last chose — place and range.
  useEffect(() => {
    loadDeck(sessionLocation, sessionRadiusKm)
  }, [loadDeck])

  /**
   * Refill BEFORE the deck runs out, so the next card is always already there.
   * A short page means the pool is spent, which hands over to the loop below.
   */
  useEffect(() => {
    if (loading || exhausted || loadFailed || fetching.current) return
    if (restaurants.length - index > REFILL_AT) return

    const token = loadToken.current
    fetching.current = true
    ;(async () => {
      try {
        const rows = await fetchPage(fetchedCount.current)
        if (token !== loadToken.current) return
        fetchedCount.current += rows.length
        if (rows.length) setRestaurants((prev) => [...prev, ...rows])
        if (rows.length < PAGE_SIZE) setExhausted(true)
      } catch {
        // Keep what we have; the loop below means the deck still never dies.
        if (token === loadToken.current) setLoadFailed(true)
      } finally {
        fetching.current = false
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurants.length, index, loading, exhausted, loadFailed])

  /**
   * THE DECK NEVER DIES. Once the pool is spent, go round again — least
   * recently swiped first, so the card you just passed on is the last one back.
   */
  useEffect(() => {
    if (loading || !exhausted || restaurants.length === 0) return
    if (index < restaurants.length) return

    const lastSwipedAt = new Map<string, number>()
    swipeLog.current.forEach((sw, i) => lastSwipedAt.set(sw.restaurantId, i))
    const looped = [...restaurants].sort(
      (a, b) => (lastSwipedAt.get(a.id) ?? -1) - (lastSwipedAt.get(b.id) ?? -1),
    )

    setRestaurants(looped)
    setIndex(0)
    if (!loopAnnounced.current) {
      loopAnnounced.current = true
      setNotice(
        location.mode === 'anywhere'
          ? "You've seen every restaurant — showing them again"
          : "You've seen everyone nearby — showing them again",
      )
    }
  }, [index, restaurants, loading, exhausted, location.mode])

  /** Notices say their piece and get out of the way. */
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(timer)
  }, [notice])

  /* ---------------- Changing the filter ---------------- */

  const applyLocation = useCallback(
    async (next: DeckLocation) => {
      sessionLocation = next
      setLocation(next)
      await loadDeck(next, sessionRadiusKm, true)
    },
    [loadDeck],
  )

  /**
   * Mid-drag: move the label, touch nothing else.
   *
   * ⚠️ Deliberately does NOT reload. Dragging 5 → 12 passes through seven
   * values; reloading on each would fire seven requests, throw away six decks,
   * and leave whichever response happened to land last in charge.
   */
  const previewRadius = useCallback((km: number) => {
    setRadiusKm(km)
    Haptics.selectionAsync()
  }, [])

  /** On release: remember the choice and reload once, after a short settle. */
  const commitRadius = useCallback(
    (km: number) => {
      setRadiusKm(km)
      sessionRadiusKm = km
      if (radiusReload.current) clearTimeout(radiusReload.current)
      radiusReload.current = setTimeout(() => {
        // `sessionLocation` rather than `location`: this closure is memoised on
        // [loadDeck] and the user may have switched place since it was made.
        void loadDeck(sessionLocation, km)
      }, RADIUS_RELOAD_DELAY_MS)
    },
    [loadDeck],
  )

  // A pending reload must not outlive the screen.
  useEffect(
    () => () => {
      if (radiusReload.current) clearTimeout(radiusReload.current)
    },
    [],
  )

  const chooseNearby = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    const found = await locate()
    if (found.kind === 'here') {
      await applyLocation({ mode: 'nearby', coords: found.coords, areaLabel: null })
      return
    }
    await applyLocation(ANYWHERE)
    setNotice(
      found.kind === 'outside'
        ? "You're outside Dubai, and Jou3an only covers Dubai — showing the whole city. Pick an area to narrow it down."
        : found.kind === 'denied'
          ? 'Location is off — showing all of Dubai'
          : "Couldn't get your location — showing all of Dubai",
    )
  }

  const chooseArea = async (s: AreaSuggestion) => {
    setAreaSheetOpen(false)
    await applyLocation({
      mode: 'area',
      coords: { lat: s.lat, lng: s.lng },
      areaLabel: s.name,
    })
  }

  /** Nearby and Pick-an-area both have a centre; only the radius differs. */
  const located = location.coords !== null

  const current = restaurants[index]
  const currentPhotos = photoUrls(current)
  // With the loop in place this only happens when the filter genuinely has
  // nothing in it — not merely because everything has been swiped.
  const done = !loading && restaurants.length === 0

  // Advance to the next card (runs on the JS thread from the gesture callback).
  const advance = (dir: 'left' | 'right') => {
    const r = restaurants[index]
    Haptics.impactAsync(
      dir === 'right'
        ? Haptics.ImpactFeedbackStyle.Medium
        : Haptics.ImpactFeedbackStyle.Light,
    )
    // Every swipe is logged WITH its direction, re-swipes on looped cards
    // included: they order the next lap, and a card seen twice is a card the
    // user has now judged twice. The server keeps only the latest judgement of
    // each, so a repeat refines the profile rather than stacking on it.
    if (r) {
      swipeLog.current.push({
        restaurantId: r.id,
        direction: dir === 'right' ? 'RIGHT' : 'LEFT',
      })
    }
    // The liked SET is what Suggest 3 sends, so a second right-swipe on the
    // same restaurant is not a second entry (the server de-duplicates it too).
    if (dir === 'right' && r) {
      likedById.current.set(r.id, r)
      setLikedIds((prev) => (prev.includes(r.id) ? prev : [...prev, r.id]))
    }
    setSwipeCount((c) => c + 1)
    setIndex((i) => i + 1)
    translateX.value = 0
  }

  const openSheetFor = (r: Restaurant) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    setSheetRestaurant(r)
    setSheetOpen(true)
  }

  // Open the sheet for the card currently in the deck (from tap / long-press).
  const openCurrentSheet = () => {
    if (current) openSheetFor(current)
  }

  const pan = Gesture.Pan()
    .activeOffsetX([-15, 15])
    .onStart(() => {
      runOnJS(setDragging)(true)
    })
    // onFinalize covers both a completed drag and a cancelled one.
    .onFinalize(() => {
      runOnJS(setDragging)(false)
    })
    .onUpdate((e) => {
      translateX.value = e.translationX
    })
    .onEnd((e) => {
      if (e.translationX > THRESHOLD || e.velocityX > 800) {
        translateX.value = withTiming(SWIPE_OUT, { duration: 200 }, (f) => {
          if (f) runOnJS(advance)('right')
        })
      } else if (e.translationX < -THRESHOLD || e.velocityX < -800) {
        translateX.value = withTiming(-SWIPE_OUT, { duration: 200 }, (f) => {
          if (f) runOnJS(advance)('left')
        })
      } else {
        translateX.value = withSpring(0, SPRING)
      }
    })

  const tap = Gesture.Tap().maxDuration(250).onEnd(() => {
    runOnJS(openCurrentSheet)()
  })

  const longPress = Gesture.LongPress().minDuration(400).onStart(() => {
    runOnJS(openCurrentSheet)()
  })

  const gesture = Gesture.Race(pan, longPress, tap)

  const cardStyle = useAnimatedStyle(() => {
    const rotate = interpolate(
      translateX.value,
      [-W, W],
      [-15, 15],
      Extrapolation.CLAMP,
    )
    return {
      transform: [{ translateX: translateX.value }, { rotateZ: `${rotate}deg` }],
    }
  })

  const likeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [0, THRESHOLD], [0, 1], Extrapolation.CLAMP),
  }))
  const nopeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-THRESHOLD, 0], [1, 0], Extrapolation.CLAMP),
  }))

  // Sheet action handlers — act on whichever restaurant the sheet is showing.
  // The URLs live in lib/actions so these match the results screen exactly.
  // ⚠️ Nothing is RECORDED here: swiping is browsing, and the deck has no
  // decision session to attach an action to.
  const openDirections = () => {
    if (sheetRestaurant) void openDirectionsFor(sheetRestaurant)
  }
  const call = () => {
    if (sheetRestaurant) void openCallFor(sheetRestaurant)
  }
  const order = () => {
    if (sheetRestaurant) void openOrderFor(sheetRestaurant)
  }

  // Restaurants swiped right on this session, in LIKE order (newest last).
  // Resolved from the session map, so a filter change never loses them.
  const likedRestaurants = likedIds
    .map((id, likeIndex) => ({ r: likedById.current.get(id), likeIndex }))
    .filter((e): e is { r: Restaurant; likeIndex: number } => !!e.r)

  // ⚠️ Displayed NEWEST FIRST. The thing you just said yes to is the thing you
  // want to see, and a tray that appends to the right pushes it off-screen the
  // moment there are more than four. `likeIndex` is carried through the reverse
  // so a chip's placeholder photo never changes as later likes arrive.
  const likedNewestFirst = [...likedRestaurants].reverse()

  /**
   * Un-like from the tray (long-press on a chip).
   *
   * ⚠️ IT MUST ALSO BE WRITTEN TO THE SWIPE LOG, or the server would put it
   * straight back: `tinder-suggest` merges every RIGHT swipe in `swipes` into
   * the liked set, so dropping the id from `likedIds` alone would be undone on
   * arrival. Pushing a LEFT record is the honest fix rather than a workaround —
   * the server already de-duplicates to the LATEST judgement per restaurant,
   * and "I changed my mind" is exactly that. It also means the taste profile
   * learns the retraction (-0.25) instead of keeping a like the user took back.
   *
   * `likedById` is deliberately NOT pruned: it is a lookup cache, and a
   * re-swipe later should still find the restaurant without a refetch.
   */
  const unlike = (id: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    swipeLog.current.push({ restaurantId: id, direction: 'LEFT' })
    setLikedIds((prev) => prev.filter((x) => x !== id))
  }

  const suggest = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    router.push({
      pathname: '/results',
      params: {
        mode: 'tinder',
        likedIds: JSON.stringify(likedIds),
        // The FULL log, passes included — this is what teaches the profile what
        // the user keeps refusing. Trimmed to the most recent EXCLUDE_CAP so one
        // very long session cannot bloat a navigation param; the server
        // de-duplicates repeats on arrival.
        swipes: JSON.stringify(swipeLog.current.slice(-EXCLUDE_CAP)),
        title: swipeCount >= 10 ? 'Picked for your taste' : 'Your 3 picks',
      },
    })
  }

  const suggestLabel =
    swipeCount >= 10 ? 'Suggest 3 (Based on your taste)' : 'Suggest 3'

  return (
    <View style={{ flex: 1, backgroundColor: '#080808', paddingTop: insets.top + 12 }}>
      {/* Header — fixed-height block the card can never overlap */}
      <View style={{ height: 60, paddingHorizontal: 20, justifyContent: 'center' }}>
        <Text
          style={{
            fontFamily: 'DMSans_700Bold',
            fontSize: 10,
            fontWeight: '700',
            letterSpacing: 2,
            color: '#504B47',
            marginBottom: 6,
          }}
        >
          {/* ⚠️ Does not start with "SWIPE" any more — the title right below
              it does, and the two stacked read as a stutter. */}
          RIGHT TO SAVE · LEFT TO SKIP
        </Text>
        <Text
          style={{
            fontFamily: 'DMSans_800ExtraBold',
            fontSize: 30,
            color: '#F2EDE8',
            letterSpacing: -1,
          }}
        >
          {/* DISPLAY NAME ONLY — a placeholder until the feature is named
              properly. Everything internal (the route `tinder`, tinder.tsx,
              `tinder-suggest`, `mode=tinder`) deliberately still says Tinder:
              renaming a working API to chase a provisional label is churn
              that buys nothing. See CLAUDE.md. */}
          Swipe
        </Text>
      </View>

      {/* Location filter — FIXED height, always mounted. Nothing below it may
          move because of what is (or isn't) selected. */}
      <View
        style={{
          height: 34,
          marginTop: 10,
          marginBottom: 2,
          paddingHorizontal: 20,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <LocationPill
          icon="navigate-outline"
          label="Nearby"
          active={location.mode === 'nearby'}
          onPress={chooseNearby}
        />
        <LocationPill
          icon="map-outline"
          label="Anywhere"
          active={location.mode === 'anywhere'}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
            void applyLocation(ANYWHERE)
          }}
        />
        <LocationPill
          icon="search-outline"
          label={location.areaLabel ?? 'Pick an area'}
          active={location.mode === 'area'}
          flex
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
            setAreaSheetOpen(true)
          }}
        />
      </View>

      {/* Radius — only where there is a centre to measure from.
          ⚠️ RESERVED SLOT, same contract as the filter row and the Liked tray:
          a fixed RADIUS_ROW_H while it is mounted, so nothing below it moves
          as the value changes. It appears and disappears with the MODE, which
          is a deliberate user action that reloads the deck anyway — the card is
          `flex: 1` under a cap and absorbs the difference.
          Hidden in Anywhere, where the server ignores a radius sent without
          coordinates: a control that does nothing is worse than no control. */}
      {located ? (
        <RadiusSlider
          value={radiusKm}
          onChange={previewRadius}
          onRelease={commitRadius}
        />
      ) : null}

      {/* Card area — flexes to fill the space between the header and the tray.
          The fixed paddingTop is a barrier the (fixed-height) card can't cross. */}
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 20,
          paddingTop: 12,
        }}
      >
        {/* `!current` covers the gap between the last card of a page and the
            refill landing — without it the deck would render an undefined
            restaurant instead of waiting the half-second out. */}
        {!loading && loadFailed && !current ? (
          <LoadError
            message="Couldn't load restaurants. Check your connection and try again."
            onRetry={() => {
              // Mid-deck, clearing the flag re-runs the refill and keeps the place.
              if (restaurants.length) setLoadFailed(false)
              else void loadDeck(sessionLocation, sessionRadiusKm)
            }}
          />
        ) : loading || (!current && !done) ? (
          <ActivityIndicator color="#E8272A" />
        ) : done ? (
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Ionicons name="flame-outline" size={48} color="#242424" />
            <Text style={{ fontFamily: 'DMSans_700Bold', fontSize: 16, color: '#8A847E' }}>
              Nothing to swipe here
            </Text>
            <Text
              style={{
                fontFamily: 'DMSans_400Regular',
                fontSize: 13,
                color: '#504B47',
                textAlign: 'center',
                paddingHorizontal: 32,
              }}
            >
              {/* Name the number that produced the empty deck and point at the
                  control that fixes it. "Try Anywhere" alone asked the user to
                  abandon their filter rather than adjust it. */}
              {located
                ? `Nothing within ${radiusKm} km — drag the range wider, or try Anywhere`
                : 'Try Anywhere, or pick a different area'}
            </Text>
          </View>
        ) : (
          <GestureDetector gesture={gesture}>
            <Animated.View
              style={[
                {
                  width: W - 40,
                  // ⚠️ FLEX, not a fixed height. The card used to be H * 0.52
                  // outright, which fitted only as long as nothing else was
                  // added above it — the location filter took the last 46pt of
                  // slack and the card started overlapping the pills and the
                  // tray. It now takes the space it is given and no more.
                  flex: 1,
                  maxHeight: H * 0.52,
                  borderRadius: 28,
                  overflow: 'hidden',
                  backgroundColor: '#141414',
                  borderWidth: 1,
                  borderColor: '#242424',
                },
                cardStyle,
              ]}
            >
              {/* Auto-playing slideshow of the real Places photos; branded
                  gradient when the restaurant has none. Keyed by restaurant id
                  so each new card restarts at photo 1 with a fresh timer. */}
              <LinearGradient colors={['#2A1114', '#141414']} style={StyleSheet.absoluteFill} />
              {currentPhotos.length > 0 ? (
                <CardSlideshow
                  key={current.id}
                  photos={currentPhotos}
                  paused={dragging}
                />
              ) : (
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    { alignItems: 'center', justifyContent: 'center' },
                  ]}
                >
                  <Ionicons name="restaurant" size={110} color="rgba(232,39,42,0.12)" />
                </View>
              )}

              {/* Bottom scrim for text legibility. Needs to be deeper/darker than
                  the old placeholder gradient — real Places photos are often bright. */}
              <LinearGradient
                colors={['transparent', 'rgba(8,8,8,0.62)', 'rgba(8,8,8,0.97)']}
                locations={[0, 0.45, 1]}
                style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 320 }}
              />

              {/* Info overlay */}
              <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 24 }}>
                <Text
                  style={{
                    fontFamily: 'DMSans_800ExtraBold',
                    fontSize: 34,
                    color: '#F2EDE8',
                    letterSpacing: -1,
                    marginBottom: 8,
                  }}
                >
                  {current.name}
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginBottom: 6,
                  }}
                >
                  <Text style={{ fontFamily: 'DMSans_400Regular', fontSize: 15, color: '#8A847E' }}>
                    {current.cuisineType}
                  </Text>
                  {/* Unknown price: segment and separator both disappear. */}
                  {aedRange(current) ? (
                    <>
                      <View
                        style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: '#3A3A3A' }}
                      />
                      <Text
                        style={{ fontFamily: 'DMSans_600SemiBold', fontSize: 15, color: '#FFB547' }}
                      >
                        {aedRange(current)}
                      </Text>
                    </>
                  ) : null}
                  {/* Google's rating — a badge rather than another dot-separated
                      number, so the score doesn't read as part of the price. */}
                  <RatingBadge
                    rating={current.googleRating}
                    count={current.googleRatingCount}
                  />
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons name="location-outline" size={14} color="#8A847E" />
                  <Text style={{ fontFamily: 'DMSans_400Regular', fontSize: 14, color: '#8A847E' }}>
                    {displayArea(current)}
                  </Text>
                  {prettyDistance(current.distanceKm) ? (
                    <>
                      <View
                        style={{
                          width: 3,
                          height: 3,
                          borderRadius: 1.5,
                          backgroundColor: '#5a5a5a',
                        }}
                      />
                      <Text
                        style={{
                          fontFamily: 'DMSans_600SemiBold',
                          fontSize: 14,
                          color: '#8A847E',
                        }}
                      >
                        {prettyDistance(current.distanceKm)}
                      </Text>
                    </>
                  ) : null}
                </View>
              </View>

              {/* Swipe tint — green (interested) on the right, red (pass) on the left */}
              <Animated.View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { borderRadius: 28, borderWidth: 4, borderColor: '#2DCE89' },
                  likeStyle,
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { borderRadius: 28, borderWidth: 4, borderColor: '#E8272A' },
                  nopeStyle,
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: 'absolute',
                    top: 24,
                    left: 24,
                    borderWidth: 3,
                    borderColor: '#2DCE89',
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    transform: [{ rotate: '-14deg' }],
                  },
                  likeStyle,
                ]}
              >
                <Text style={{ fontFamily: 'DMSans_800ExtraBold', fontSize: 20, color: '#2DCE89', letterSpacing: 1 }}>
                  INTERESTED
                </Text>
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: 'absolute',
                    top: 24,
                    right: 24,
                    borderWidth: 3,
                    borderColor: '#E8272A',
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    transform: [{ rotate: '14deg' }],
                  },
                  nopeStyle,
                ]}
              >
                <Text style={{ fontFamily: 'DMSans_800ExtraBold', fontSize: 20, color: '#E8272A', letterSpacing: 1 }}>
                  PASS
                </Text>
              </Animated.View>
            </Animated.View>
          </GestureDetector>
        )}

        {/* Floats over the card — see Notice; it must never shift the deck.
            ⚠️ Rendered LAST on purpose. As the first child it sat UNDER the
            card (which is inset less than the notice, so it covered it
            completely) and no message was ever actually visible — zIndex alone
            did not save it. */}
        {notice ? <Notice text={notice} onDismiss={() => setNotice(null)} /> : null}
      </View>

      {/* "Liked" tray — session right-swipes.
          ⚠️ ALWAYS RENDERED at a fixed height. It used to appear on the first
          like, which shoved the whole deck upward mid-swipe. Reserving the slot
          costs one band of empty space and buys a layout that never moves. */}
      <View style={{ height: TRAY_H, paddingTop: 4 }}>
        {/* Label + count. The count badge is the only thing up here that
            changes size, and it is pinned to the right so the chips below
            never shift when it does. */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 20,
            marginBottom: 8,
          }}
        >
          <Text
            style={{
              fontFamily: 'DMSans_700Bold',
              fontSize: 11,
              color: '#555',
              letterSpacing: 1,
            }}
          >
            LIKED
          </Text>
          <View style={{ flex: 1 }} />
          {likedRestaurants.length > 0 ? (
            <Animated.View
              // Keyed on the count so each new like mounts a fresh badge and
              // the number is seen to tick up rather than silently re-render.
              key={likedRestaurants.length}
              entering={FadeIn.duration(220)}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: '#1a0d0d',
                borderWidth: 1,
                borderColor: '#E6394644',
              }}
            >
              <Text
                style={{
                  fontFamily: 'DMSans_700Bold',
                  fontSize: 10,
                  letterSpacing: 0.3,
                  color: '#E63946',
                }}
              >
                {likedRestaurants.length} liked
              </Text>
            </Animated.View>
          ) : null}
        </View>

        {likedNewestFirst.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            // The row SCROLLS rather than growing: the tray's height is
            // reserved and must not change, so overflow goes sideways.
            contentContainerStyle={{
              paddingHorizontal: 20,
              alignItems: 'center',
              gap: 8,
            }}
          >
            {likedNewestFirst.map(({ r, likeIndex }) => (
              <Animated.View
                key={r.id}
                // The newest chip is inserted at the LEFT, so it zooms in where
                // the eye already is...
                entering={ZoomIn.springify().damping(14).stiffness(200)}
                exiting={FadeOut.duration(160)}
                // ...and the rest slide right to make room rather than jumping.
                layout={LinearTransition.springify().damping(18).stiffness(200)}
              >
                <LikedChip
                  name={r.name}
                  imageIndex={likeIndex}
                  imageUrl={photoUrls(r)[0]}
                  onPress={() => openSheetFor(r)}
                  onRemove={() => unlike(r.id)}
                />
              </Animated.View>
            ))}
          </ScrollView>
        ) : (
          <Text
            style={{
              fontFamily: 'DMSans_400Regular',
              fontSize: 12,
              color: '#3a3a3a',
              paddingHorizontal: 20,
            }}
          >
            Swipe right to save a place here
          </Text>
        )}
      </View>

      {/* Suggest 3 — always visible */}
      <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 12 }}>
        <RedButton label={suggestLabel} onPress={suggest} style={{ paddingVertical: 16 }} />
      </View>

      <AreaSearchSheet
        visible={areaSheetOpen}
        onClose={() => setAreaSheetOpen(false)}
        onPick={chooseArea}
      />

      {sheetRestaurant ? (
        <RestaurantDetailSheet
          visible={sheetOpen}
          onClose={() => setSheetOpen(false)}
          name={sheetRestaurant.name}
          cuisine={sheetRestaurant.cuisineType}
          priceRange={aedRange(sheetRestaurant)}
          area={displayArea(sheetRestaurant)}
          tags={sheetRestaurant.tags}
          googleRating={sheetRestaurant.googleRating}
          distanceKm={sheetRestaurant.distanceKm}
          calories={sheetRestaurant.averageCalories}
          description={sheetRestaurant.description}
          phone={callablePhone(sheetRestaurant)}
          images={photoUrls(sheetRestaurant)}
          onDirections={openDirections}
          onCall={call}
          onOrder={order}
        />
      ) : null}
    </View>
  )
}
