import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, Image, StatusBar, Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowLeft, Camera, CheckCircle2, AlertCircle } from 'lucide-react-native';
import GAButton from '../../components/GAButton';
import { useAuth } from '../../context/AuthContext';
import { auth as authApi } from '../../services/api';
import { uploadProfileImage } from '../../services/firebase';
import { useTheme } from '../../context/ThemeContext';
import { AVATAR_PRESETS, resolveAvatarSource } from '../../utils/avatarPresets';

export default function EditProfileScreen({ navigation }) {
  const { userProfile, updateProfileData, refreshProfile } = useAuth();
  const { theme, isDark } = useTheme();

  const currentAvatar = userProfile?.avatar || AVATAR_PRESETS[0].uri;
  const initialAvatar = AVATAR_PRESETS.find((a) => a.uri === currentAvatar || a.id === currentAvatar) || {
    id: 'current',
    label: 'CURRENT',
    uri: currentAvatar,
    source: resolveAvatarSource(currentAvatar),
  };
  const sanitizeUsername = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const [selectedAvatar, setSelectedAvatar] = useState(initialAvatar);
  const [fullName, setFullName] = useState(userProfile?.fullName || userProfile?.displayName || userProfile?.name || '');
  const [username, setUsername] = useState(sanitizeUsername(userProfile?.username || ''));
  const hasEditedRef = useRef(false);

  useEffect(() => {
    refreshProfile?.().catch(() => { });
  }, [refreshProfile]);

  useEffect(() => {
    if (hasEditedRef.current) return;
    if (userProfile?.fullName || userProfile?.displayName) {
      setFullName(userProfile.fullName || userProfile.displayName || '');
    }
    if (userProfile?.username) {
      setUsername(sanitizeUsername(userProfile.username));
    }
  }, [userProfile?.fullName, userProfile?.displayName, userProfile?.username]);
  const [bio, setBio] = useState(userProfile?.bio || '');
  const [loading, setLoading] = useState(false);
  const [usernameTaken, setUsernameTaken] = useState(false);
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [usernameAlertMsg, setUsernameAlertMsg] = useState('');
  const alertTimerRef = useRef(null);

  const triggerThreeSecondUsernameAlert = (msg = 'This username already exists. Please input another username.') => {
    setUsernameAlertMsg(msg);
    if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
    alertTimerRef.current = setTimeout(() => {
      setUsernameAlertMsg('');
    }, 3000);
  };

  useEffect(() => () => {
    if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
  }, []);

  useEffect(() => {
    const clean = sanitizeUsername(username);
    const currentClean = sanitizeUsername(userProfile?.username || '');
    if (clean.length < 3 || clean === currentClean) {
      setUsernameTaken(false);
      setCheckingUsername(false);
      return;
    }
    let active = true;
    setCheckingUsername(true);
    const timer = setTimeout(async () => {
      try {
        const res = await authApi.checkUsername(clean, userProfile?.uid);
        if (!active) return;
        const exists = Boolean(res?.exists);
        setUsernameTaken(exists);
        if (exists) {
          triggerThreeSecondUsernameAlert('This username already exists. Please input another username.');
        }
      } catch {
        if (active) setUsernameTaken(false);
      } finally {
        if (active) setCheckingUsername(false);
      }
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [username, userProfile?.username, userProfile?.uid]);

  const handlePickCustomAvatar = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Gallery access is needed to select a custom avatar photo.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaType?.Images || 'images',
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const customUri = result.assets[0].uri;
        setSelectedAvatar({ id: 'custom', label: 'CUSTOM', uri: customUri, source: { uri: customUri } });
      }
    } catch (err) {
      console.log('Pick avatar error:', err);
    }
  };

  const handleSaveChanges = async () => {
    const cleanUsername = sanitizeUsername(username);
    if (!cleanUsername || cleanUsername.length < 3) {
      Alert.alert(
        'Validation Error',
        'Username must be at least 3 characters long and contain only lowercase letters (a-z) and numbers (0-9) with no spaces or special characters.'
      );
      return;
    }
    const currentClean = sanitizeUsername(userProfile?.username || '');
    if (cleanUsername !== currentClean) {
      if (usernameTaken) {
        triggerThreeSecondUsernameAlert('This username already exists. Please input another username.');
        return;
      }
      try {
        const checkRes = await authApi.checkUsername(cleanUsername, userProfile?.uid);
        if (checkRes?.exists) {
          setUsernameTaken(true);
          triggerThreeSecondUsernameAlert('This username already exists. Please input another username.');
          return;
        }
      } catch {
        // Server PATCH /auth/profile also enforces uniqueness
      }
    }
    setLoading(true);
    try {
      let finalAvatarUri = selectedAvatar.uri;
      if (selectedAvatar.id === 'custom' && selectedAvatar.uri.startsWith('file')) {
        try {
          const userUid = userProfile?.uid || 'user';
          finalAvatarUri = await uploadProfileImage(userUid, selectedAvatar.uri);
        } catch (uploadErr) {
          console.log('Upload image notice:', uploadErr?.message || uploadErr);
          finalAvatarUri = selectedAvatar.uri;
        }
      }

      const cleanFullName = fullName.replace(/\s+/g, ' ').trim();
      await updateProfileData({
        fullName: cleanFullName,
        username: cleanUsername,
        name: cleanFullName || cleanUsername,
        displayName: cleanFullName || cleanUsername,
        referralCode: cleanUsername,
        avatar: finalAvatarUri,
        bio: bio.trim(),
      });

      Alert.alert('Profile Updated 🌟', 'Your profile details have been updated successfully!', [
        {
          text: 'OK',
          onPress: () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('MainTabs')),
        },
      ]);
    } catch (e) {
      Alert.alert('Error', e.message || 'Could not update profile.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.screenRoot, { backgroundColor: theme.bg }]}>
      <StatusBar barStyle={theme.statusBar} backgroundColor={theme.bg} />
      <LinearGradient colors={theme.gradientBg} style={StyleSheet.absoluteFillObject} />

      {/* Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('MainTabs'))}
          style={[styles.backCircleBtn, { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)' }]}
        >
          <ArrowLeft size={20} color={theme.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>Edit Profile</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Hero Avatar Display */}
        <View style={styles.avatarCenterWrap}>
          <View style={styles.mainAvatarRing}>
            <Image source={selectedAvatar.source || resolveAvatarSource(selectedAvatar.uri)} style={styles.mainAvatarImg} />
            <TouchableOpacity
              style={styles.cameraBadgeBtn}
              onPress={handlePickCustomAvatar}
              activeOpacity={0.8}
            >
              <Camera size={16} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.changeBtn}
            onPress={handlePickCustomAvatar}
            activeOpacity={0.85}
          >
            <Text style={styles.changeBtnText}>Upload Photo / Change Avatar</Text>
          </TouchableOpacity>
        </View>

        {/* Avatar Selection Row */}
        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textPrimary }]}>Choose an Avatar</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.avatarsRow}>
            {AVATAR_PRESETS.map((item) => {
              const isSelected = selectedAvatar.id === item.id || selectedAvatar.uri === item.uri;
              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => setSelectedAvatar(item)}
                  style={styles.avatarChoiceWrap}
                  activeOpacity={0.8}
                >
                  <View style={[styles.avatarMiniRing, { borderColor: theme.cardBorderSubtle }, isSelected && styles.avatarMiniRingSelected]}>
                    <Image source={item.source || resolveAvatarSource(item.uri)} style={styles.avatarMiniImg} />
                  </View>
                  <Text style={[styles.avatarLabelText, { color: theme.textSecondary }, isSelected && styles.avatarLabelTextSelected]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Full Name Field */}
        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textPrimary }]}>Full Name</Text>
          <View style={[styles.inputBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
            <TextInput
              style={[styles.textInput, { color: theme.textPrimary }]}
              value={fullName}
              onChangeText={(text) => {
                hasEditedRef.current = true;
                setFullName(text);
              }}
              placeholder="Enter your full name"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="words"
            />
          </View>
        </View>

        {/* Username Field */}
        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textPrimary }]}>Username</Text>
          <View style={[styles.inputBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
            <TextInput
              style={[styles.textInput, { color: theme.textPrimary }]}
              value={username}
              onChangeText={(text) => {
                hasEditedRef.current = true;
                setUsername(sanitizeUsername(text));
              }}
              placeholder="Enter your username"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {username.length >= 3 && !checkingUsername && (
              usernameTaken
                ? <AlertCircle size={20} color="#EF4444" style={{ marginLeft: 8 }} />
                : <CheckCircle2 size={20} color="#10B981" style={{ marginLeft: 8 }} />
            )}
          </View>
          {!!usernameAlertMsg && (
            <View style={{ backgroundColor: 'rgba(239, 68, 68, 0.16)', borderColor: '#EF4444', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginTop: 8 }}>
              <Text style={{ color: '#FCA5A5', fontSize: 12.5, fontWeight: '700' }}>
                {usernameAlertMsg}
              </Text>
            </View>
          )}
          {username.length >= 3 ? (
            checkingUsername ? (
              <Text style={[styles.hintText, { color: theme.textMuted }]}>Checking username availability...</Text>
            ) : usernameTaken ? (
              <Text style={[styles.hintText, { color: '#EF4444', fontWeight: '700' }]}>
                Not available — This username already exists. Please input another username.
              </Text>
            ) : (
              <Text style={styles.availableText}>Username is available!</Text>
            )
          ) : (
            <Text style={[styles.hintText, { color: theme.textMuted }]}>
              Only lowercase letters (a-z) and numbers (0-9) allowed. No spaces or special characters.
            </Text>
          )}
        </View>

        {/* Bio & Tags Field */}
        <View style={styles.sectionWrap}>
          <Text style={[styles.sectionLabel, { color: theme.textPrimary }]}>Bio & Tags</Text>
          <View style={[styles.inputBox, styles.textAreaBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}>
            <TextInput
              style={[styles.textInput, styles.textAreaInput, { color: theme.textPrimary }]}
              value={bio}
              onChangeText={setBio}
              placeholder="Tell the world your gaming style... (e.g. Ayo Pro, Ludo King, Daily Grinder)"
              placeholderTextColor={theme.textMuted}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
            />
          </View>
        </View>

        {/* Action CTA */}
        <GAButton
          title="Save Changes"
          onPress={handleSaveChanges}
          loading={loading}
          disabled={loading || usernameTaken || checkingUsername}
          variant="primary"
          style={styles.saveBtn}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
    backgroundColor: '#070C1B',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 55,
    paddingBottom: 15,
  },
  backCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingBottom: 320,
  },
  avatarCenterWrap: {
    alignItems: 'center',
    marginBottom: 28,
    marginTop: 10,
  },
  mainAvatarRing: {
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 3,
    borderColor: '#FF5500',
    padding: 4,
    position: 'relative',
    marginBottom: 16,
    shadowColor: '#FF5500',
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 10,
  },
  mainAvatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 65,
  },
  cameraBadgeBtn: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FF5500',
    borderWidth: 2,
    borderColor: '#070C1B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  changeBtn: {
    backgroundColor: '#FF5500',
    borderRadius: 14,
    paddingHorizontal: 36,
    paddingVertical: 10,
    shadowColor: '#FF5500',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  changeBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
  },
  sectionWrap: {
    marginBottom: 22,
  },
  sectionLabel: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 12,
  },
  avatarsRow: {
    gap: 16,
    paddingRight: 10,
  },
  avatarChoiceWrap: {
    alignItems: 'center',
  },
  avatarMiniRing: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    padding: 2,
    marginBottom: 6,
  },
  avatarMiniRingSelected: {
    borderColor: '#FF5500',
    shadowColor: '#FF5500',
    shadowOpacity: 0.6,
    shadowRadius: 8,
    elevation: 6,
  },
  avatarMiniImg: {
    width: '100%',
    height: '100%',
    borderRadius: 28,
  },
  avatarLabelText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '800',
  },
  avatarLabelTextSelected: {
    color: '#FF5500',
    fontWeight: '900',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 25, 45, 0.75)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  textInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  textAreaBox: {
    paddingVertical: 12,
    minHeight: 110,
  },
  textAreaInput: {
    height: 90,
  },
  availableText: {
    color: '#10B981',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 6,
  },
  hintText: {
    color: '#64748B',
    fontSize: 12,
    marginTop: 6,
  },
  saveBtn: {
    marginTop: 10,
    marginBottom: 20,
  },
});
