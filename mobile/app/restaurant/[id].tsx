import { View, Text, ScrollView, Pressable, ActivityIndicator } from 'react-native'
import type { ComponentProps } from 'react'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useQuery } from '@tanstack/react-query'
import LoadError from '../../components/LoadError'
import RedButton from '../../components/RedButton'
import {
  aedRange,
  callablePhone,
  getRestaurant,
  displayArea,
  prettyTag,
  type Restaurant,
} from '../../lib/api'
import { openCallFor, openDirectionsFor, openOrderFor } from '../../lib/actions'
import { statusOf } from '../../lib/connection'
import { usePressed } from '../../lib/usePressed'

type IconName = ComponentProps<typeof Ionicons>['name']

function GhostAction({
  icon,
  label,
  onPress,
}: {
  icon: IconName
  label: string
  onPress?: () => void
}) {
  const { pressed, pressHandlers } = usePressed()

  return (
    <Pressable
      onPress={onPress}
      {...pressHandlers}
      // Plain style, NOT ({ pressed }) => [...] — see lib/usePressed.
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        borderWidth: 1,
        borderColor: '#242424',
        borderRadius: 100,
        paddingVertical: 14,
        minHeight: 44,
        opacity: pressed ? 0.75 : 1,
      }}
    >
      <Ionicons name={icon} size={18} color="#8A847E" />
      <Text
        style={{
          fontFamily: 'DMSans_700Bold',
          fontSize: 12,
          letterSpacing: 1.5,
          color: '#8A847E',
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

function SmallPill({ text }: { text: string }) {
  return (
    <View
      style={{
        backgroundColor: '#141414',
        borderWidth: 1,
        borderColor: '#242424',
        borderRadius: 100,
        paddingHorizontal: 12,
        paddingVertical: 6,
      }}
    >
      <Text style={{ fontFamily: 'DMSans_500Medium', fontSize: 12, color: '#8A847E' }}>
        {text}
      </Text>
    </View>
  )
}

export default function RestaurantScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { id } = useLocalSearchParams<{ id: string }>()

  const { data: r, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['restaurant', id],
    queryFn: () => getRestaurant(id as string),
    enabled: Boolean(id),
    retry: false,
  })

  // Shared with every other surface — see lib/actions.
  const openDirections = (rest: Restaurant) => void openDirectionsFor(rest)

  const platforms = r
    ? [
        { name: 'Talabat', url: r.talabatUrl },
        { name: 'Noon', url: r.noonUrl },
        { name: 'Deliveroo', url: r.deliverooUrl },
      ].filter((p) => p.url)
    : []

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: '#080808' }}
      contentContainerStyle={{ paddingBottom: 60 }}
    >
      {/* Back */}
      <View style={{ paddingHorizontal: 20, paddingTop: insets.top + 20 }}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}
        >
          <Ionicons name="arrow-back" size={20} color="#504B47" />
        </Pressable>
      </View>

      {isLoading || (!r && isFetching) ? (
        <View style={{ paddingTop: 80 }}>
          <ActivityIndicator color="#E8272A" />
        </View>
      ) : !r && error && statusOf(error) !== 404 ? (
        <View style={{ paddingTop: 60 }}>
          <LoadError
            message="Couldn't load this restaurant. Check your connection and try again."
            onRetry={() => void refetch()}
          />
        </View>
      ) : !r ? (
        <View style={{ alignItems: 'center', paddingTop: 60, paddingHorizontal: 40, gap: 12 }}>
          <Ionicons name="alert-circle-outline" size={40} color="#242424" />
          <Text style={{ fontFamily: 'DMSans_400Regular', fontSize: 14, color: '#504B47' }}>
            Restaurant not found.
          </Text>
        </View>
      ) : (
        <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 16 }}>
          <Text
            style={{
              fontFamily: 'DMSans_800ExtraBold',
              fontSize: 28,
              color: '#F2EDE8',
              letterSpacing: -0.5,
            }}
          >
            {r.name}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={{ fontFamily: 'DMSans_400Regular', fontSize: 14, color: '#8A847E' }}>
              {r.cuisineType}
            </Text>
            <Ionicons name="location-outline" size={13} color="#8A847E" />
            <Text style={{ fontFamily: 'DMSans_400Regular', fontSize: 14, color: '#8A847E' }}>
              {displayArea(r)}
            </Text>
          </View>

          {/* Hidden entirely when the price is unknown — never a dash. */}
          {aedRange(r) ? (
            <Text style={{ fontFamily: 'DMSans_600SemiBold', fontSize: 16, color: '#FFB547' }}>
              {aedRange(r)}
            </Text>
          ) : null}

          {/* Google rating (0–5) — hidden entirely when not synced. The stars
              are meaningful now that the value is on a 5-point scale. */}
          {typeof r.googleRating === 'number' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {[1, 2, 3, 4, 5].map((i) => (
                <Ionicons
                  key={i}
                  name={i <= Math.round(r.googleRating as number) ? 'star' : 'star-outline'}
                  size={14}
                  color="#FFB547"
                />
              ))}
              <Text
                style={{
                  fontFamily: 'DMSans_500Medium',
                  fontSize: 13,
                  color: '#8A847E',
                  marginLeft: 4,
                }}
              >
                {r.googleRating.toFixed(1)} on Google
              </Text>
            </View>
          ) : null}

          {/* Tags */}
          {r.tags.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {r.tags.map((t) => (
                <SmallPill key={t} text={prettyTag(t)} />
              ))}
            </View>
          ) : null}

          {/* Delivery platforms */}
          {platforms.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text
                style={{
                  fontFamily: 'DMSans_700Bold',
                  fontSize: 10,
                  letterSpacing: 2,
                  color: '#504B47',
                }}
              >
                AVAILABLE ON
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {platforms.map((p) => (
                  <SmallPill key={p.name} text={p.name} />
                ))}
              </View>
            </View>
          ) : null}

          {/* Actions */}
          <View style={{ gap: 10, marginTop: 8 }}>
            <GhostAction
              icon="navigate-outline"
              label="Directions"
              onPress={() => openDirections(r)}
            />
            {/* Dropped entirely when Google lists no number — never a Call
                control that opens a map. */}
            {callablePhone(r) ? (
              <GhostAction
                icon="call-outline"
                label="Call"
                onPress={() => void openCallFor(r)}
              />
            ) : null}
            <RedButton label="Order Delivery" onPress={() => void openOrderFor(r)} />
          </View>
        </View>
      )}
    </ScrollView>
  )
}
