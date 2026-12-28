import { Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import GhostButton from './GhostButton'

/**
 * "We couldn't load this", as opposed to "there is nothing here".
 *
 * ⚠️ Never fall through to an empty state when a request failed: "No decisions
 * yet" on a dropped connection tells someone their history is gone.
 */
export default function LoadError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 40, gap: 14 }}>
      <Ionicons name="cloud-offline-outline" size={44} color="#504B47" />
      <Text
        style={{
          fontFamily: 'DMSans_400Regular',
          fontSize: 14,
          lineHeight: 20,
          color: '#8A847E',
          textAlign: 'center',
        }}
      >
        {message}
      </Text>
      <GhostButton label="Try again" onPress={onRetry} />
    </View>
  )
}
