import { registerRootComponent } from 'expo';

import App from './App';
// Registers the background worker in global scope (must run before React).
import './src/services/scheduler';

// Keep the JS stack in release logs: the component stack alone does not say
// which helper threw. The previous handler still runs (and shows the red box).
type ErrorUtilsLike = {
  getGlobalHandler(): (error: Error, isFatal?: boolean) => void;
  setGlobalHandler(handler: (error: Error, isFatal?: boolean) => void): void;
};
const errorUtils = (globalThis as unknown as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
if (errorUtils) {
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, isFatal) => {
    console.error('SMAR_GLOBAL_ERROR', error?.message, error?.stack);
    previous(error, isFatal);
  });
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
