import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Modal,
} from 'react-native';
import { Mail, ArrowLeft, ArrowRight, ShieldCheck, Clock, CheckCircle2 } from 'lucide-react-native';
import GAButton from '../../components/GAButton';
import { useAuth } from '../../context/AuthContext';

export default function EmailVerificationScreen({ route, navigation }) {
  const { sendEmailOtp, verifyEmailOtp, backendRegister } = useAuth();
  const email = route?.params?.email || 'player@gamearn.com';
  const [code, setCode] = useState(['', '', '', '', '', '']);
  const [timer, setTimer] = useState(119); // 01:59 countdown
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [verifiedModalVisible, setVerifiedModalVisible] = useState(false);
  const autoRedirectTimer = useRef(null);

  const inputRefs = [useRef(null), useRef(null), useRef(null), useRef(null), useRef(null), useRef(null)];

  const handleGetStarted = () => {
    if (autoRedirectTimer.current) {
      clearTimeout(autoRedirectTimer.current);
      autoRedirectTimer.current = null;
    }
    setVerifiedModalVisible(false);
    navigation.reset({
      index: 0,
      routes: [{ name: 'MainTabs' }],
    });
  };

  useEffect(() => {
    if (verifiedModalVisible) {
      autoRedirectTimer.current = setTimeout(() => {
        handleGetStarted();
      }, 3000);
    }
    return () => {
      if (autoRedirectTimer.current) {
        clearTimeout(autoRedirectTimer.current);
      }
    };
  }, [verifiedModalVisible]);

  const requestOtp = async () => {
    setError('');
    try {
      await sendEmailOtp(email);
    } catch (e) {
      setError(e.message || 'Could not send the verification code. Try again.');
    }
  };

  useEffect(() => {
    requestOtp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setTimer((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins < 10 ? '0' : ''}${mins} : ${secs < 10 ? '0' : ''}${secs}`;
  };

  const handleCodeChange = (text, index) => {
    const newCode = [...code];
    newCode[index] = text;
    setCode(newCode);

    // Auto-advance focus
    if (text && index < 5) {
      inputRefs[index + 1].current?.focus();
    }
  };

  const handleKeyPress = (e, index) => {
    if (e.nativeEvent.key === 'Backspace' && !code[index] && index > 0) {
      inputRefs[index - 1].current?.focus();
    }
  };

  const handleResend = async () => {
    setError('');
    try {
      await sendEmailOtp(email);
      setTimer(119);
    } catch (e) {
      setError(e.message || 'Could not resend the code. Try again.');
    }
  };

  const handleVerify = async () => {
    const enteredCode = code.join('');
    if (enteredCode.length < 6) {
      setError('Please enter the complete 6-digit code');
      return;
    }
    setError('');
    setLoading(true);
    try {
      await verifyEmailOtp(email, enteredCode);
      // Finalize backend registration with Postgres user profile
      try {
        await backendRegister();
      } catch (regErr) {
        console.log('Backend register note:', regErr?.message || regErr);
      }
      setLoading(false);
      setVerifiedModalVisible(true);
    } catch (e) {
      setError(e.message || 'That code is incorrect or has expired. Try again.');
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flexContainer}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {/* Auth Background with Overlay */}
      <Image
        source={require('../../../assets/auth/register_bg.png')}
        style={styles.fixedBackground}
        resizeMode="cover"
      />
      <View style={styles.fixedDarkOverlay} />

      {/* Top Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Register'))}
          style={styles.backCircleBtn}
        >
          <ArrowLeft size={20} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Glowing Logo Container */}
        <View style={styles.centerBlock}>
          <View style={styles.glowingBadge}>
            <Image
              source={require('../../../assets/logos/logo_dark.png')}
              style={styles.logoIcon}
              resizeMode="contain"
            />
          </View>

          <Text style={styles.title}>OTP Verification</Text>
          <Text style={styles.subtitle}>
            Enter the code sent to your email to continue your gaming journey.
          </Text>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          {/* 6 Digit Boxes */}
          <View style={styles.otpRow}>
            {code.map((digit, idx) => (
              <TextInput
                key={idx}
                ref={inputRefs[idx]}
                style={[
                  styles.otpBox,
                  digit ? styles.otpBoxFilled : null,
                  inputRefs[idx].current?.isFocused() ? styles.otpBoxFocused : null,
                ]}
                value={digit}
                onChangeText={(t) => handleCodeChange(t.slice(-1), idx)}
                onKeyPress={(e) => handleKeyPress(e, idx)}
                keyboardType="number-pad"
                maxLength={1}
                selectTextOnFocus
              />
            ))}
          </View>

          {/* Countdown Timer Pill */}
          <View style={styles.timerPill}>
            <Clock size={14} color="#64748B" style={{ marginRight: 6 }} />
            <Text style={styles.timerText}>{formatTime(timer)}</Text>
          </View>

          {/* Resend Link */}
          <View style={styles.resendRow}>
            <Text style={styles.resendText}>Didn't receive the code? </Text>
            <TouchableOpacity onPress={handleResend} activeOpacity={0.8}>
              <Text style={styles.resendLink}>Resend Code</Text>
            </TouchableOpacity>
          </View>

          {/* Verify & Continue CTA */}
          <GAButton
            title="Verify & Continue"
            onPress={handleVerify}
            loading={loading}
            variant="primary"
            showArrow={true}
            style={styles.ctaButton}
          />
        </View>

        {/* Footer */}
        <View style={styles.footerWrap}>
          <ShieldCheck size={14} color="#475569" style={{ marginRight: 6 }} />
          <Text style={styles.footerShieldText}>SECURED BY GAMEARN SHIELD</Text>
        </View>
      </ScrollView>

      {/* Email Verified Success Modal */}
      <Modal
        visible={verifiedModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={handleGetStarted}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.successIconCircle}>
              <CheckCircle2 size={46} color="#10B981" />
            </View>

            <Text style={styles.modalTitle}>Email Verified Successful</Text>
            <Text style={styles.modalSubtitle}>
              Your account has been verified successfully. Welcome to GAMEARN!
            </Text>

            <GAButton
              title="Let's Get Started"
              onPress={handleGetStarted}
              variant="primary"
              showArrow={true}
              style={styles.modalButton}
            />
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flexContainer: {
    flex: 1,
    backgroundColor: '#070C1B',
  },
  fixedBackground: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    ...(Platform.OS === 'web'
      ? {
        backgroundRepeat: 'no-repeat',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
      : {}),
  },
  fixedDarkOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(10, 14, 26, 0.75)',
  },
  topHeader: {
    paddingHorizontal: 20,
    paddingTop: 55,
    paddingBottom: 10,
    zIndex: 10,
  },
  backCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingBottom: 320,
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  centerBlock: {
    alignItems: 'center',
    marginTop: 10,
    width: '100%',
  },
  glowingBadge: {
    width: 145,
    height: 145,
    borderRadius: 30,
    backgroundColor: '#0B132B',
    borderWidth: 2,
    borderColor: '#00E5FF',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 10,
    marginBottom: 20,
    shadowColor: '#00E5FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.85,
    shadowRadius: 16,
    elevation: 10,
    overflow: 'hidden',
  },
  logoIcon: {
    width: '100%',
    height: '100%',
  },
  title: {
    fontSize: 30,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 16,
    marginBottom: 28,
  },
  errorText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 16,
  },
  otpRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginBottom: 24,
    width: '100%',
    flexWrap: 'nowrap',
  },
  otpBox: {
    width: 38,
    height: 46,
    borderRadius: 10,
    backgroundColor: 'rgba(15, 25, 45, 0.75)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
    textAlign: 'center',
  },
  otpBoxFilled: {
    borderColor: '#00E5FF',
    backgroundColor: 'rgba(0, 229, 255, 0.08)',
  },
  otpBoxFocused: {
    borderColor: '#00E5FF',
    shadowColor: '#00E5FF',
    shadowOpacity: 0.5,
    shadowRadius: 8,
    elevation: 4,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 25, 45, 0.6)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginBottom: 20,
  },
  timerText: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
  },
  resendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 28,
  },
  resendText: {
    color: '#94A3B8',
    fontSize: 14,
  },
  resendLink: {
    color: '#FF5500',
    fontSize: 14,
    fontWeight: '800',
  },
  ctaButton: {
    width: '100%',
    marginBottom: 20,
  },
  footerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
    marginBottom: 10,
  },
  footerShieldText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(5, 8, 20, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#0F192D',
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: '#10B981',
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 12,
  },
  successIconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 2,
    borderColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 16,
    elevation: 6,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalSubtitle: {
    fontSize: 14,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  modalButton: {
    width: '100%',
  },
});
