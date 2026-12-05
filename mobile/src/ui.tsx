// Building blocks shared by every screen, styled like the web app (dark mode).
import { useEffect, useRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { RefreshControl } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { C } from './theme';

export type IconName = keyof typeof MaterialIcons.glyphMap;

export function Icon({ name, size = 20, color = C.muted, style }: { name: IconName; size?: number; color?: string; style?: TextStyle }) {
  return <MaterialIcons name={name} size={size} color={color} style={style} />;
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (onPress)
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.8 }]}>
        {children}
      </Pressable>
    );
  return <View style={[s.card, style]}>{children}</View>;
}

export function Label({ children, icon, right, style }: { children: ReactNode; icon?: IconName; right?: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[s.row, { marginBottom: 10, gap: 6 }, style]}>
      {icon && <Icon name={icon} size={15} color={C.faint} />}
      <Text style={s.label}>{children}</Text>
      {right && <View style={{ marginLeft: 'auto' }}>{right}</View>}
    </View>
  );
}

export function T({ children, style, muted, faint, small, bold, numberOfLines }: { children: ReactNode; style?: TextStyle | TextStyle[]; muted?: boolean; faint?: boolean; small?: boolean; bold?: boolean; numberOfLines?: number }) {
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[s.text, small && { fontSize: 12.5, lineHeight: 17 }, muted && { color: C.muted }, faint && { color: C.faint }, bold && { fontWeight: '600' }, style]}
    >
      {children}
    </Text>
  );
}

export function Button({
  label,
  onPress,
  icon,
  primary,
  danger,
  ghost,
  small,
  disabled,
  busy,
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  primary?: boolean;
  danger?: boolean;
  ghost?: boolean;
  small?: boolean;
  disabled?: boolean;
  busy?: boolean;
  style?: ViewStyle;
}) {
  const fg = primary ? C.bg : danger ? C.red : C.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      hitSlop={4}
      style={({ pressed }) => [
        s.btn,
        small && s.btnSmall,
        primary && { backgroundColor: C.text },
        ghost && { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
        (pressed || disabled) && { opacity: 0.55 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={small ? 16 : 18} color={fg} /> : null}
      <Text style={[s.btnText, small && { fontSize: 12.5 }, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function IconBtn({ name, onPress, color = C.muted, size = 22, filled, style, disabled }: { name: IconName; onPress: () => void; color?: string; size?: number; filled?: boolean; style?: ViewStyle; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      disabled={disabled}
      style={({ pressed }) => [s.iconBtn, filled && { backgroundColor: C.text }, (pressed || disabled) && { opacity: 0.4 }, style]}
    >
      <Icon name={name} size={size} color={filled ? C.bg : color} />
    </Pressable>
  );
}

export function Chip({ label, active, onPress, icon, tone, count }: { label: string; active?: boolean; onPress: () => void; icon?: IconName; tone?: { fg: string; bg: string }; count?: number }) {
  const fg = active ? (tone ? tone.fg : C.bg) : C.muted;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.chip, active && { backgroundColor: tone ? tone.bg : C.text }, pressed && { opacity: 0.7 }]}
    >
      {icon && <Icon name={icon} size={14} color={fg} />}
      <Text style={[s.chipText, { color: active ? fg : C.text }]}>{label}</Text>
      {count !== undefined && <Text style={[s.chipText, { color: active ? fg : C.faint, opacity: 0.8 }]}>{count}</Text>}
    </Pressable>
  );
}

export function Chips<V extends string>({ value, options, onChange }: { value: V | undefined; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  return (
    <View style={s.wrap}>
      {options.map((o) => (
        <Chip key={o.value} label={o.label} active={value === o.value} onPress={() => onChange(o.value)} />
      ))}
    </View>
  );
}

export function SwitchRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!value)} style={[s.row, { paddingVertical: 8, gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <T>{label}</T>
        {hint ? <T small muted>{hint}</T> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: '#10b981', false: C.card2 }} thumbColor={C.white} />
    </Pressable>
  );
}

export function Input(props: TextInputProps & { label?: string }) {
  const { label, style, ...rest } = props;
  return (
    <View style={{ gap: 4 }}>
      {label && <T small muted>{label}</T>}
      <TextInput placeholderTextColor={C.faint} {...rest} style={[s.input, style]} />
    </View>
  );
}

export function Notice({ text, onClose, tone = 'info' }: { text: string; onClose: () => void; tone?: 'info' | 'warn' }) {
  return (
    <View style={[s.row, s.notice, tone === 'warn' && { backgroundColor: C.amberBg }]}>
      <Icon name={tone === 'warn' ? 'warning' : 'info'} size={18} color={tone === 'warn' ? C.amber : C.bg} />
      <Text style={[s.noticeText, tone === 'warn' && { color: C.amber }]}>{text}</Text>
      <IconBtn name="close" size={18} color={tone === 'warn' ? C.amber : C.bg} onPress={onClose} style={{ width: 26, height: 26 }} />
    </View>
  );
}

/** A tab's page: safe top edge, pull to refresh, room at the bottom for the tab bar and mic. */
export function TabScreen({ children, refreshing, onRefresh }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 140, gap: 14 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={C.muted} /> : undefined}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Bottom sheet: slides up, tap outside or swipe the handle area to close. */
export function Sheet({ visible = true, title, onClose, children, footer }: { visible?: boolean; title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={s.backdrop} onPress={onClose} />
        <View style={[s.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={s.handle} />
          {title !== undefined && (
            <View style={[s.row, { marginBottom: 10, paddingHorizontal: 20 }]}>
              <View style={{ flex: 1 }}>{typeof title === 'string' ? <Text style={s.sheetTitle}>{title}</Text> : title}</View>
              <IconBtn name="close" size={20} onPress={onClose} />
            </View>
          )}
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8, gap: 14 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer && <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>{footer}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A soft pulsing dot, used while the mic is recording. */
export function Pulse({ color = C.red, size = 10 }: { color?: string; size?: number }) {
  const v = useRef(new Animated.Value(0.4)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0.4, duration: 600, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: v }} />;
}

export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'short' });
export const costText = (cost: number) => (cost < 0 ? `+${-cost}%` : `−${cost}%`);

export const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  card: { backgroundColor: C.card, borderRadius: 20, padding: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  sunk: { backgroundColor: C.sunk, borderRadius: 12, padding: 10 },
  label: { color: C.faint, fontSize: 11, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase' },
  text: { color: C.text, fontSize: 15, lineHeight: 21 },
  h1: { color: C.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.6 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 11, paddingHorizontal: 16, borderRadius: 999, backgroundColor: C.card2 },
  btnSmall: { paddingVertical: 6, paddingHorizontal: 12 },
  btnText: { fontSize: 14, fontWeight: '600' },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: C.card2 },
  chipText: { color: C.text, fontSize: 13, fontWeight: '500' },
  input: { color: C.text, fontSize: 15, backgroundColor: C.card2, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  notice: { gap: 10, backgroundColor: C.text, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  noticeText: { color: C.bg, flex: 1, fontSize: 14, lineHeight: 19 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { maxHeight: '88%', backgroundColor: C.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.card2, marginTop: 8, marginBottom: 12 },
  sheetTitle: { color: C.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
});
