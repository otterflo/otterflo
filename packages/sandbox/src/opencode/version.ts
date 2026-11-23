/**
 * The OpenCode release the sandbox image installs: the one place it is set. The Makefile's
 * `sandbox-image` reads it from this line and passes it to docker/Dockerfile.
 */
export const OPENCODE_VERSION = '2.3.2';

/** The sandbox image built from docker/Dockerfile (`make sandbox-image`). */
export const DEFAULT_SANDBOX_IMAGE = `otterflo-sandbox:opencode-${OPENCODE_VERSION}`;

/** The port `opencode serve` listens on inside the sandbox. */
export const OPENCODE_PORT = 4096;
