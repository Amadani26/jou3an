import { useRef, useState } from 'react'
import { View, Text, TextInput, Pressable, ScrollView } from 'react-native'
import type { TextInputProps } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, Link } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import RedButton from '../../components/RedButton'
import Wordmark from '../../components/Wordmark'
import { useAuth } from '../../contexts/AuthContext'
import Animated, { FadeInDown } from 'react-native-reanimated'
import { signupFailureOf, type SignupFailure } from '../../lib/api'
import { PRIVACY_URL, TERMS_URL, openLegal } from '../../lib/legal'
import { useKeyboardHeight } from '../../lib/useKeyboardHeight'


const fieldStyle = {
  paddingHorizontal: 18,
  paddingVertical: 16,
  fontSize: 16,
  color: '#F2EDE8',
  fontFamily: 'DMSans_400Regular' as const,
  backgroundColor: 'transparent' as const,
}

const divider = { height: 1, backgroundColor: '#242424' }

/** A grouped-card input row that flags a red asterisk + tint when empty on submit. */
function Field({ error, ...props }: TextInputProps & { error?: boolean }) {
  return (
    <View style={{ position: 'relative', justifyContent: 'center' }}>
      <TextInput
        {...props}
        placeholderTextColor="#504B47"
        style={[fieldStyle, error ? { backgroundColor: 'rgba(232,39,42,0.06)' } : null]}
      />
      {error ? (
        <Text
          style={{
            position: 'absolute',
            right: 16,
            color: '#E8272A',
            fontSize: 18,
            fontFamily: 'DMSans_700Bold',
          }}
        >
          *
        </Text>
      ) : null}
    </View>
  )
}

export default function SignupScreen() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const { signup } = useAuth()
  const keyboard = useKeyboardHeight()
  const typing = keyboard > 0

  // On a small phone the last field doesn't fit above the keyboard, so choosing
  // either password brings both into view — now, and again once the fields have
  // been resized around a keyboard that is still opening.
  const fields = useRef<ScrollView>(null)
  const onPasswords = useRef(false)
  const reveal = () =>
    onPasswords.current
      ? fields.current?.scrollToEnd({ animated: true })
      : fields.current?.scrollTo({ y: 0, animated: true })
  const focusOn = (passwords: boolean) => () => {
    onPasswords.current = passwords
    reveal()
  }
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  // The failure KIND, not just a string: a duplicate email earns a link to
  // Sign In, and nothing else does.
  const [failure, setFailure] = useState<SignupFailure | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [loading, setLoading] = useState(false)

  // Per-field "empty on submit" flags — drive the red asterisk + tint.
  const emptyName = showErrors && !name.trim()
  const emptyEmail = showErrors && !email.trim()
  const emptyPassword = showErrors && !password
  const emptyConfirm = showErrors && !confirm

  const onSubmit = async () => {
    setFailure(null)
    // All fields are mandatory.
    if (!name.trim() || !email.trim() || !password || !confirm) {
      setShowErrors(true)
      setFailure({ kind: 'validation', message: 'Please fill in all fields.' })
      return
    }
    if (password !== confirm) {
      setFailure({ kind: 'validation', message: 'Passwords do not match.' })
      return
    }
    setLoading(true)
    try {
      await signup(name.trim(), email.trim(), password)
      router.replace('/onboarding')
    } catch (err) {
      // The server says WHY; repeating "please try again" at someone whose
      // email is already registered sends them round a loop that cannot end.
      setFailure(signupFailureOf(err))
    } finally {
      setLoading(false)
    }
  }

  // Leave auth without completing it — always go straight back to the app.
  // replace() (not back()) so login/signup never chain through each other.
  const goBack = () => {
    router.replace('/(tabs)')
  }

  // ⚠️ The button must stay reachable while typing. The screen ends where the
  // keyboard starts, the FIELDS are the part that shrinks and scrolls, and
  // everything from the consent line down keeps its place under them. What isn't
  // needed mid-form (wordmark, subtitle, the sign-in link) steps aside.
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

      <ScrollView
        ref={fields}
        onLayout={reveal}
        style={{ flexGrow: 0, flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
      >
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
          Create Account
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
            Join Dubai&apos;s food decision engine.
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
          <Field
            placeholder="Name"
            value={name}
            onChangeText={setName}
            onFocus={focusOn(false)}
            error={emptyName}
          />
          <View style={divider} />
          <Field
            placeholder="Email"
            autoCapitalize="none"
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
            onFocus={focusOn(false)}
            error={emptyEmail}
          />
          <View style={divider} />
          <Field
            placeholder="Password"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
            onFocus={focusOn(true)}
            error={emptyPassword}
          />
          <View style={divider} />
          <Field
            placeholder="Confirm Password"
            secureTextEntry
            value={confirm}
            onChangeText={setConfirm}
            onFocus={focusOn(true)}
            error={emptyConfirm}
          />
        </View>
      </ScrollView>

      {/* ⚠️ The consent line sits ABOVE the button, not below it. Below, it is
          something you read after agreeing; above, it is part of what you are
          agreeing to. Both documents are hosted on the website — see
          lib/legal. */}
      <View style={{ marginTop: 16, paddingHorizontal: 4 }}>
        <Text
          style={{
            fontFamily: 'DMSans_400Regular',
            fontSize: 12,
            lineHeight: 18,
            color: '#8A847E',
            textAlign: 'center',
          }}
        >
          By creating an account you agree to our{' '}
          <Text
            onPress={() => openLegal(TERMS_URL)}
            suppressHighlighting
            accessibilityRole="link"
            style={{
              fontFamily: 'DMSans_600SemiBold',
              color: '#F2EDE8',
              textDecorationLine: 'underline',
            }}
          >
            Terms
          </Text>{' '}
          and{' '}
          <Text
            onPress={() => openLegal(PRIVACY_URL)}
            suppressHighlighting
            accessibilityRole="link"
            style={{
              fontFamily: 'DMSans_600SemiBold',
              color: '#F2EDE8',
              textDecorationLine: 'underline',
            }}
          >
            Privacy Policy
          </Text>
          .
        </Text>
      </View>

      <RedButton
        label={loading ? 'Creating…' : 'Create Account'}
        onPress={onSubmit}
        disabled={loading}
        style={{ marginTop: 14 }}
      />
      {failure ? (
        <Animated.View
          entering={FadeInDown.duration(220)}
          style={{ marginTop: 12, alignItems: 'center', gap: 6 }}
        >
          <Text
            style={{
              fontFamily: 'DMSans_500Medium',
              fontSize: 13,
              color: failure.kind === 'network' ? '#8A847E' : '#E8272A',
              textAlign: 'center',
            }}
          >
            {failure.message}
          </Text>

          {/* The only actionable failure: the account exists, so offer the
              door it is behind rather than making them find it. */}
          {failure.kind === 'duplicate' ? (
            <Link href="/(auth)/login" replace asChild>
              <Pressable hitSlop={10} accessibilityRole="link">
                <Text
                  style={{
                    fontFamily: 'DMSans_700Bold',
                    fontSize: 13,
                    color: '#F2EDE8',
                    textDecorationLine: 'underline',
                  }}
                >
                  Sign in instead
                </Text>
              </Pressable>
            </Link>
          ) : null}
        </Animated.View>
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
            Already have an account?{' '}
          </Text>
          <Link href="/(auth)/login" replace asChild>
            <Text
              style={{
                fontFamily: 'DMSans_700Bold',
                fontSize: 13,
                fontWeight: '700',
                color: '#E8272A',
              }}
            >
              Sign in
            </Text>
          </Link>
        </View>
      )}
    </View>
  )
}
