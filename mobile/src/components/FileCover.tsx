import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { radius, useTheme } from '../theme';

const COVERS: Record<string, number> = {
  flask: require('../../assets/illustrations/agent-flask.png'),
  hanger: require('../../assets/illustrations/agent-hanger.png'),
  ruler: require('../../assets/illustrations/agent-ruler.png'),
  closet: require('../../assets/illustrations/agent-person.png'),
  person: require('../../assets/illustrations/agent-person.png'),
  compass: require('../../assets/illustrations/agent-compass.png'),
  jar: require('../../assets/illustrations/agent-jar.png'),
  leaf: require('../../assets/illustrations/agent-leaf.png'),
  ledger: require('../../assets/illustrations/agent-ledger.png'),
  mic: require('../../assets/illustrations/agent-mic.png'),
  magnifier: require('../../assets/illustrations/agent-magnifier.png'),
  bars: require('../../assets/illustrations/agent-bars.png'),
};

export function FileCover({ cover, size = 40 }: { cover: string; size?: number }) {
  const { colors } = useTheme();
  const source = COVERS[cover] ?? COVERS.person;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        overflow: 'hidden',
        position: 'relative',
        backgroundColor: colors.soft,
      }}
    >
      <Image
        source={source}
        style={{ width: '100%', height: '100%' }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}
