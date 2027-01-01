import { useState } from 'react'
import { View, Text, TextInput, Pressable } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, Link } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import RedButton from '../../components/RedButton'
import Wordmark from '../../components/Wordmark'
import { useAuth } from '../../contexts/AuthContext'
import { loginFailureMessage } from '../../lib/connection'
import { useKeyboardHeight } from '../../lib/useKeyboardHeight'

export default function LoginScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const { login } = useAuth()
  const keyboard = useKeyboardHeight()
  const typing = keyboard > 0
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const onSubmit = async () => {
    setError(null)
    setLoading(true)
    try {
      await login(email, password)
      router.replace('/(tabs)')
    } catch (err) {
      setError(loginFailureMessage(err))
    } finally {
      setLoading(false)
    }
  }

  // Leave auth without completing it — always go straight back to the app.
  // replace() (not back()) so login/signup never chain through each other.
  const goBack = () => {
    router.replace('/(tabs)')
  }

  // ⚠️ Same rule as signup: the screen ends where the keyboard starts, and what
  // isn't needed mid-form steps aside so the button always fits above it. Two
  // fields are short enough that nothing has to scroll.
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#080808',
        paddingHorizontal: 24,
        paddingTop: insets.top + (typing ? 52 : 0),
        paddingBottom: typing ? keyboard + 12 : 0,
        justifyContent: 'center',
      }}
    >
      {/* Close / back */}
      <Pressable
        onPress={goBack}
        hitSlop={12}
        accessibilityLabel="Close"
        style={{
          position: 'absolute',
          top: insets.top + 8,
          left: 20,
          zIndex: 10,
          width: 40,
          height: 40,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name="close" size={26} color="#8A847E" />
      </Pressable>

      {/* Text wordmark — the `ج` mark is gone and a new one is being drawn;
          type is the honest placeholder. See components/Wordmark. */}
      {typing ? null : <Wordmark size={26} />}

      <Text
        style={{
          marginTop: typing ? 0 : 14,
          marginBottom: typing ? 14 : 0,
          fontFamily: 'DMSans_800ExtraBold',
          fontSize: typing ? 22 : 28,
          fontWeight: '800',
          letterSpacing: -1,
          color: '#F2EDE8',
        }}
      >
        Welcome back
      </Text>
      {typing ? null : (
        <Text
          style={{
            fontFamily: 'DMSans_400Regular',
            fontSize: 14,
            color: '#8A847E',
            marginTop: 6,
            marginBottom: 32,
          }}
        >
          Sign in to keep deciding.
        </Text>
      )}

      {/* Grouped input fields */}
      <View
        style={{
          backgroundColor: '#141414',
          borderWidth: 1,
          borderColor: '#242424',
          borderRadius: 20,
          overflow: 'hidden',
        }}
      >
        <TextInput
          style={{
            paddingHorizontal: 18,
            paddingVertical: 16,
            fontSize: 16,
            color: '#F2EDE8',
            fontFamily: 'DMSans_400Regular',
            backgroundColor: 'transparent',
          }}
          placeholder="Email"
          placeholderTextColor="#504B47"
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
        <View style={{ height: 1, backgroundColor: '#242424' }} />
        <TextInput
          style={{
            paddingHorizontal: 18,
            paddingVertical: 16,
            fontSize: 16,
            color: '#F2EDE8',
            fontFamily: 'DMSans_400Regular',
            backgroundColor: 'transparent',
          }}
          placeholder="Password"
          placeholderTextColor="#504B47"
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />
      </View>

      <RedButton
        label={loading ? 'Signing in…' : 'Sign In'}
        onPress={onSubmit}
        disabled={loading}
        style={{ marginTop: 16 }}
      />
      {error ? (
        <Text
          style={{
            fontFamily: 'DMSans_400Regular',
            fontSize: 13,
            color: '#E8272A',
            marginTop: 12,
            textAlign: 'center',
          }}
        >
          {error}
        </Text>
      ) : null}

      {/* Bottom link */}
      {typing ? null : (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'center',
            marginTop: 28,
          }}
        >
          <Text
            style={{ fontFamily: 'DMSans_400Regular', fontSize: 13, color: '#8A847E' }}
          >
            No account?{' '}
          </Text>
          <Link href="/(auth)/signup" replace asChild>
            <Text
              style={{
                fontFamily: 'DMSans_700Bold',
                fontSize: 13,
                fontWeight: '700',
                color: '#E8272A',
              }}
            >
              Sign up
            </Text>
          </Link>
        </View>
      )}
    </View>
  )
}
