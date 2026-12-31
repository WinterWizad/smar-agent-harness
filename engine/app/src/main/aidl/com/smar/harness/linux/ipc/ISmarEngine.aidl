// Power <-> Engine service surface.
//
// Envelopes are bounded JSON strings (the RPC contract in
// mobile/src/services/terminal/rpc.ts); file bytes travel as file descriptors,
// never as strings. Every String result echoes the request's operationId.
package com.smar.harness.linux.ipc;

import android.os.ParcelFileDescriptor;
import com.smar.harness.linux.ipc.IEngineEvents;

interface ISmarEngine {
  // Lifecycle
  String hello(int protocolVersion, String engineVersion);
  String snapshot();
  void ping();

  // Sessions
  String start(String argsJson);
  String read(String argsJson);
  String waitFor(String argsJson);
  String input(String argsJson);
  String interrupt(String argsJson);
  String kill(String argsJson);
  String listSessions();
  String close(String argsJson);
  String sessionFacts(String argsJson);
  String setControl(String argsJson);
  String dismissSession(String argsJson);

  // Bridge
  String stageInbox(String argsJson, in ParcelFileDescriptor[] files);
  String listOutbox();
  ParcelFileDescriptor fetchOutboxFile(String batchId, String name);
  String ackOutbox(String argsJson);

  // Packs
  String listPacks();
  String installPack(String argsJson);
  String removePack(String argsJson);
  String cancelPack(String argsJson);

  // Browser (the WebView automation runtime is device-gated)
  String browserAction(String argsJson);

  // Approvals
  String listApprovals();
  String requestApproval(String argsJson);
  String decideApproval(String argsJson);

  // Rootfs setup
  String rootfsStatus();
  String provisionRootfs(String argsJson);

  // Storage and settings
  String storageBreakdown();
  String getSettings();
  String updateSettings(String argsJson);

  // Diagnostics
  String exportDiagnostics();

  // Headless local apps
  String listApps();
  String startApp(String argsJson);
  String stopApp(String argsJson);
  String restartApp(String argsJson);
  String appStatus(String argsJson);
  String appLogs(String argsJson);
  String touchApp(String argsJson);
  String deleteApp(String argsJson);

  // Events
  void subscribe(IEngineEvents events);
  void unsubscribe(IEngineEvents events);
}
