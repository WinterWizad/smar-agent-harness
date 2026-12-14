import { registerRootComponent } from 'expo';

import App from './App';
// Registers the background worker in global scope (must run before React).
import './src/services/scheduler';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
