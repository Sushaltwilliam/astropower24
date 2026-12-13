/**
 * Drop-in replacements for React Native's Text and TextInput. The whole app uses the phone's system font
 * (SF Pro on iPhone, Roboto on Android), so words and numbers always match. Text at the h1 size (28) and up,
 * or with `display`, is drawn one weight heavier for headlines and big numbers; `display={false}` turns that off.
 */
import { ComponentRef, forwardRef } from 'react';
import { StyleSheet, Text as RNText, TextInput as RNTextInput, TextInputProps, TextProps, TextStyle } from 'react-native';

import { DISPLAY_FROM, SYSTEM_FONT } from '@/constants/theme';

type Weight = NonNullable<TextStyle['fontWeight']>;

function weightOf(weight: Weight | undefined): number {
  return typeof weight === 'number' ? weight : weight === 'bold' ? 700 : Number(weight) || 400;
}

/** Headlines: at least bold, and bold text one step heavier. */
function headline(weight: Weight | undefined): TextStyle['fontWeight'] {
  const w = weightOf(weight);
  return w >= 700 ? '800' : '700';
}

export const Text = forwardRef<ComponentRef<typeof RNText>, TextProps & { display?: boolean }>(function Text({ style, display, ...props }, ref) {
  const flat = StyleSheet.flatten(style) || {};
  const big = display ?? (typeof flat.fontSize === 'number' && flat.fontSize >= DISPLAY_FROM);
  return <RNText ref={ref} {...props} style={[{ fontFamily: SYSTEM_FONT }, style, big && { fontWeight: headline(flat.fontWeight) }]} />;
});

export const TextInput = forwardRef<ComponentRef<typeof RNTextInput>, TextInputProps>(function TextInput({ style, ...props }, ref) {
  return <RNTextInput ref={ref} {...props} style={[{ fontFamily: SYSTEM_FONT }, style]} />;
});
