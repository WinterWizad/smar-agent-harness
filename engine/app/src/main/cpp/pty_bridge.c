#include <jni.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

/*
 * Minimal PTY bridge for SMAR Linux Engine.
 *
 * One handle per session: the PTY master fd plus the child pid. The Kotlin
 * supervisor is responsible for serialization; this layer only does the
 * syscalls. Reads are non-blocking (the caller polls), the child runs in its
 * own process group so signals can target the whole group, and close() kills
 * that group.
 *
 * Handles are intentionally not freed: a session object may still ask for its
 * exit code after close, and the engine's process lifetime reclaims them.
 */
typedef struct {
  int master;
  pid_t pid;
  int exit_code; /* -1 until reaped */
  int reaped;
} PtyHandle;

static PtyHandle *handle_of(jlong value) { return (PtyHandle *)(intptr_t)value; }

static char **to_array(JNIEnv *env, jobjectArray source) {
  if (source == NULL) return NULL;
  jsize count = (*env)->GetArrayLength(env, source);
  char **out = (char **)calloc((size_t)count + 1, sizeof(char *));
  if (out == NULL) return NULL;
  for (jsize index = 0; index < count; index++) {
    jstring item = (jstring)(*env)->GetObjectArrayElement(env, source, index);
    if (item == NULL) continue;
    const char *text = (*env)->GetStringUTFChars(env, item, NULL);
    out[index] = strdup(text == NULL ? "" : text);
    if (text != NULL) (*env)->ReleaseStringUTFChars(env, item, text);
    (*env)->DeleteLocalRef(env, item);
  }
  return out;
}

static void free_array(char **values) {
  if (values == NULL) return;
  for (int index = 0; values[index] != NULL; index++) free(values[index]);
  free(values);
}

JNIEXPORT jlong JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeSpawn(
    JNIEnv *env, jclass clazz, jobjectArray argvArray, jstring cwdString, jobjectArray envArray,
    jint cols, jint rows) {
  (void)clazz;
  char **argv = to_array(env, argvArray);
  char **envp = to_array(env, envArray);
  const char *cwd = cwdString != NULL ? (*env)->GetStringUTFChars(env, cwdString, NULL) : NULL;
  jlong result = 0;
  int master = -1;
  pid_t pid = -1;

  if (argv == NULL || argv[0] == NULL) goto done;
  if (envp == NULL) goto done;
  master = posix_openpt(O_RDWR | O_NOCTTY);
  if (master < 0) goto done;
  if (grantpt(master) != 0 || unlockpt(master) != 0) goto done;
  const char *slave = ptsname(master);
  if (slave == NULL) goto done;

  pid = fork();
  if (pid < 0) goto done;
  if (pid == 0) {
    /* Child: only async-signal-safe calls until exec. */
    close(master);
    setsid();
    int slave_fd = open(slave, O_RDWR);
    if (slave_fd < 0) _exit(126);
    /* PRoot expects a controlling terminal on stdin/stdout/stderr; if bash still
       reports no job control inside PRoot, UI Ctrl-C falls back to session.signal. */
    ioctl(slave_fd, TIOCSCTTY, 0);
    struct winsize size;
    memset(&size, 0, sizeof(size));
    size.ws_col = (unsigned short)cols;
    size.ws_row = (unsigned short)rows;
    ioctl(slave_fd, TIOCSWINSZ, &size);
    dup2(slave_fd, STDIN_FILENO);
    dup2(slave_fd, STDOUT_FILENO);
    dup2(slave_fd, STDERR_FILENO);
    if (slave_fd > STDERR_FILENO) close(slave_fd);
    if (cwd != NULL) chdir(cwd);
    execve(argv[0], argv, envp);
    _exit(127);
  }

  setpgid(pid, pid);
  int flags = fcntl(master, F_GETFL, 0);
  if (flags >= 0) fcntl(master, F_SETFL, flags | O_NONBLOCK);
  PtyHandle *handle = (PtyHandle *)calloc(1, sizeof(PtyHandle));
  if (handle == NULL) goto done;
  handle->master = master;
  handle->pid = pid;
  handle->exit_code = -1;
  master = -1; /* owned by the handle now */
  result = (jlong)(intptr_t)handle;

done:
  if (master >= 0) {
    close(master);
    if (pid > 0) kill(-pid, SIGKILL);
  }
  if (cwd != NULL && cwdString != NULL) (*env)->ReleaseStringUTFChars(env, cwdString, cwd);
  free_array(argv);
  free_array(envp);
  return result;
}

JNIEXPORT jlong JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativePid(
    JNIEnv *env, jclass clazz, jlong value) {
  (void)env;
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  return handle == NULL ? 0 : (jlong)handle->pid;
}

JNIEXPORT jint JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeWrite(
    JNIEnv *env, jclass clazz, jlong value, jbyteArray data) {
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL || handle->master < 0 || data == NULL) return -1;
  jsize length = (*env)->GetArrayLength(env, data);
  jbyte *bytes = (*env)->GetByteArrayElements(env, data, NULL);
  if (bytes == NULL) return -1;
  jint written = 0;
  while (written < length) {
    ssize_t count = write(handle->master, bytes + written, (size_t)(length - written));
    if (count < 0) {
      if (errno == EINTR) continue;
      break;
    }
    written += (jint)count;
  }
  (*env)->ReleaseByteArrayElements(env, data, bytes, JNI_ABORT);
  return written;
}

JNIEXPORT jbyteArray JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeRead(
    JNIEnv *env, jclass clazz, jlong value, jint maxBytes) {
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL || handle->master < 0 || maxBytes <= 0) return NULL;
  char *buffer = (char *)malloc((size_t)maxBytes);
  if (buffer == NULL) return NULL;
  ssize_t count;
  do {
    count = read(handle->master, buffer, (size_t)maxBytes);
  } while (count < 0 && errno == EINTR);
  jbyteArray out = NULL;
  if (count > 0) {
    out = (*env)->NewByteArray(env, (jsize)count);
    if (out != NULL) (*env)->SetByteArrayRegion(env, out, 0, (jsize)count, (const jbyte *)buffer);
  }
  free(buffer);
  return out;
}

JNIEXPORT jint JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeResize(
    JNIEnv *env, jclass clazz, jlong value, jint cols, jint rows) {
  (void)env;
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL || handle->master < 0) return -1;
  struct winsize size;
  memset(&size, 0, sizeof(size));
  size.ws_col = (unsigned short)cols;
  size.ws_row = (unsigned short)rows;
  return ioctl(handle->master, TIOCSWINSZ, &size);
}

JNIEXPORT jint JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeSignal(
    JNIEnv *env, jclass clazz, jlong value, jint signalNumber) {
  (void)env;
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL) return -1;
  return kill(-handle->pid, signalNumber);
}

JNIEXPORT jint JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeClose(
    JNIEnv *env, jclass clazz, jlong value) {
  (void)env;
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL) return -1;
  kill(-handle->pid, SIGKILL);
  if (handle->master >= 0) {
    close(handle->master);
    handle->master = -1;
  }
  return 0;
}

JNIEXPORT jboolean JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeAlive(
    JNIEnv *env, jclass clazz, jlong value) {
  (void)env;
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL || handle->reaped) return JNI_FALSE;
  int status = 0;
  pid_t done = waitpid(handle->pid, &status, WNOHANG);
  if (done == 0) return JNI_TRUE;
  handle->reaped = 1;
  if (done == handle->pid) {
    if (WIFEXITED(status)) handle->exit_code = WEXITSTATUS(status);
    else if (WIFSIGNALED(status)) handle->exit_code = 128 + WTERMSIG(status);
  }
  return JNI_FALSE;
}

JNIEXPORT jint JNICALL Java_com_smar_harness_linux_session_NativePtySpawner_nativeExitCode(
    JNIEnv *env, jclass clazz, jlong value) {
  (void)env;
  (void)clazz;
  PtyHandle *handle = handle_of(value);
  if (handle == NULL || !handle->reaped) return -1;
  return handle->exit_code;
}
