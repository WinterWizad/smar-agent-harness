import { registerRootComponent } from 'expo';

import App from './App';
import { configureNotifications } from './src/services/notifications';

// Best-effort: headless/web/Expo Go limits must never block app start.
configureNotifications().catch(() => {});

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
