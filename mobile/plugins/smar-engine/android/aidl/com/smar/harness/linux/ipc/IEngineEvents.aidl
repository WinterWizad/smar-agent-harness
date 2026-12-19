// Engine event callback. Oneway: events are lossy across reconnects by design,
// so Power reconciles from a snapshot instead of trusting them to arrive.
package com.smar.harness.linux.ipc;

oneway interface IEngineEvents {
  // Bounded JSON: { engineEpoch, seq, type, payload }.
  void onEvent(String eventJson);
}
