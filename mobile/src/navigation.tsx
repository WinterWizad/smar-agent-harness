import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { useStore } from './store/AppStore';
import { useTheme } from './theme';
import { ENGRAVED, WATCH, WatchBand, WatchLamp, WatchSocket } from './components/DeviceChrome';
import ChatsScreen from './screens/ChatsScreen';
import ChatScreen from './screens/ChatScreen';
import BuildScreen from './screens/BuildScreen';
import WorkspaceScreen from './screens/WorkspaceScreen';
import FileScreen from './screens/FileScreen';
import JobsScreen from './screens/JobsScreen';
import SettingsScreen from './screens/SettingsScreen';
import TerminalScreen from './screens/TerminalScreen';
import BrowserScreen from './screens/BrowserScreen';
import { PersistentBrowserHost } from './components/PersistentBrowserHost';
import { POWER_BUILD } from './lib/buildFlavor';

export type TabsParamList = {
  Chats: undefined;
  Build: undefined;
  Workspace: undefined;
  Terminal: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabsParamList> | undefined;
  Chat: { agentId: string };
  File: { fileId: string };
  Jobs: undefined;
  Browser: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<TabsParamList>();

const TAB_META: Record<
  keyof TabsParamList,
  { label: string; icon: keyof typeof Ionicons.glyphMap; activeIcon: keyof typeof Ionicons.glyphMap }
> = {
  Chats: { label: 'Chats', icon: 'chatbubbles-outline', activeIcon: 'chatbubbles' },
  Build: { label: 'Build', icon: 'add-circle-outline', activeIcon: 'add-circle' },
  Workspace: { label: 'Workspace', icon: 'folder-outline', activeIcon: 'folder' },
  Terminal: { label: 'Terminal', icon: 'terminal-outline', activeIcon: 'terminal' },
  Settings: { label: 'Settings', icon: 'settings-outline', activeIcon: 'settings' },
};

/** Explicit tab bar: the stock one squeezes labels on some web/native builds. */
function TabBar({ state, navigation }: BottomTabBarProps) {
  const { state: appState } = useStore();
  const { colors, energy, omni } = useTheme();
  const insets = useSafeAreaInsets();
  const deviceFace = omni && (appState.settings.deviceMode ?? false);
  const unread = appState.agents.reduce(
    (total, agent) => total + (agent.id === 'builder' ? 0 : agent.unread),
    0,
  );

  return (
    <View
      accessibilityRole="tablist"
      style={
        deviceFace
          ? undefined
          : {
              flexDirection: 'row',
              backgroundColor: colors.canvas,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.line,
              paddingTop: 6,
              paddingBottom: Math.max(insets.bottom, 6),
            }
      }
    >
      {deviceFace ? (
        <WatchBand bottomInset={insets.bottom}>
          {state.routes.map((route, index) => {
            const meta = TAB_META[route.name as keyof TabsParamList];
            const focused = state.index === index;
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                accessibilityLabel={meta.label}
                onPress={() => {
                  const event = navigation.emit({
                    type: 'tabPress',
                    target: route.key,
                    canPreventDefault: true,
                  });
                  if (!focused && !event.defaultPrevented) {
                    navigation.navigate(route.name);
                  }
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  paddingTop: 13,
                  paddingBottom: 4,
                  gap: 4,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                {/* the lamp that tells which segment is live */}
                <View style={{ height: 9, justifyContent: 'center' }}>
                  {focused ? <WatchLamp color={energy} size={9} /> : null}
                </View>
                <WatchSocket active={focused} color={energy}>
                  <Ionicons
                    name={focused ? meta.activeIcon : meta.icon}
                    size={18}
                    color={focused ? energy : WATCH.silver}
                  />
                  {route.name === 'Chats' && unread ? (
                    <View
                      style={{
                        position: 'absolute',
                        top: -5,
                        right: -6,
                        minWidth: 15,
                        height: 15,
                        borderRadius: 8,
                        paddingHorizontal: 3,
                        backgroundColor: energy,
                        borderWidth: 1,
                        borderColor: WATCH.shade,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: '#06130a', fontSize: 9, fontWeight: '800' }}>{unread}</Text>
                    </View>
                  ) : null}
                </WatchSocket>
                <Text
                  style={{
                    ...ENGRAVED,
                    fontSize: 10,
                    lineHeight: 13,
                    fontWeight: focused ? '700' : '500',
                    letterSpacing: 0.3,
                    color: focused ? energy : WATCH.silverDim,
                  }}
                >
                  {meta.label}
                </Text>
              </Pressable>
            );
          })}
        </WatchBand>
      ) : (
        state.routes.map((route, index) => {
          const meta = TAB_META[route.name as keyof TabsParamList];
          const focused = state.index === index;
          const color = focused ? colors.text : colors.muted;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={meta.label}
              onPress={() => {
                const event = navigation.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !event.defaultPrevented) {
                  navigation.navigate(route.name);
                }
              }}
              style={({ pressed }) => ({
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                paddingVertical: 4,
                gap: 3,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <View>
                <Ionicons name={focused ? meta.activeIcon : meta.icon} size={21} color={color} />
                {focused && omni ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: -5,
                      top: -5,
                      right: -5,
                      bottom: -5,
                      borderRadius: 18,
                      borderWidth: 1,
                      borderColor: energy,
                      opacity: 0.6,
                    }}
                  />
                ) : null}
                {route.name === 'Chats' && unread ? (
                  <View
                    style={{
                      position: 'absolute',
                      top: -4,
                      right: -8,
                      minWidth: 15,
                      height: 15,
                      borderRadius: 8,
                      paddingHorizontal: 3,
                      backgroundColor: colors.accent,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: '#fff', fontSize: 9, fontWeight: '700' }}>{unread}</Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 14,
                  fontWeight: focused ? '600' : '500',
                  color,
                }}
              >
                {meta.label}
              </Text>
            </Pressable>
          );
        })
      )}
    </View>
  );
}

function TabsNavigator() {
  const { state } = useStore();
  // The Terminal tab only exists in a Power build with the feature on: the
  // normal Expo Go / Play build keeps exactly its old tabs.
  const showTerminal = POWER_BUILD && state.settings.terminalEnabled !== false;
  return (
    <Tabs.Navigator tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="Chats" component={ChatsScreen} />
      <Tabs.Screen name="Build" component={BuildScreen} />
      <Tabs.Screen name="Workspace" component={WorkspaceScreen} />
      {showTerminal ? <Tabs.Screen name="Terminal" component={TerminalScreen} /> : null}
      <Tabs.Screen name="Settings" component={SettingsScreen} />
    </Tabs.Navigator>
  );
}

export function RootNavigator() {
  return (
    <>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
        <Stack.Screen name="Tabs" component={TabsNavigator} />
        <Stack.Screen name="Chat" component={ChatScreen} />
        <Stack.Screen name="File" component={FileScreen} />
        <Stack.Screen name="Jobs" component={JobsScreen} />
        <Stack.Screen name="Browser" component={BrowserScreen} />
      </Stack.Navigator>
      <PersistentBrowserHost />
    </>
  );
}
