/**
 * Explicit, strict CLI and environment listener configuration parser for server.ts.
 *
 * Supported flags:
 *   --port VALUE, --port=VALUE, -p VALUE, -p=VALUE
 *   --host VALUE, --host=VALUE
 *
 * Documented precedence:
 *   1. Repeated CLI flags use last-flag-wins semantics after validating every explicit CLI flag.
 *   2. Explicit CLI --port / -p overrides environment PORT and default 3000.
 *   3. Environment PORT overrides default 3000, EXCEPT in non-production AI Studio dev nginx
 *      proxy environments (DEFAULT_APP_PORT=3000 or K_SERVICE=ais-dev-*) when PORT=8080, where
 *      nginx proxies external 8080 -> internal app port 3000.
 *   4. Default listen address is host "0.0.0.0" and port 3000.
 *
 * Explicit invalid CLI arguments (missing, empty, non-integer, fractional, negative, zero, or
 * > 65535) throw ServerCliConfigError and are NEVER silently reinterpreted as another port/host.
 */

export class ServerCliConfigError extends Error {
  public readonly code: string;

  constructor(message: string, code: string = "INVALID_SERVER_CLI_CONFIG") {
    super(message);
    this.name = "ServerCliConfigError";
    this.code = code;
  }
}

export interface ServerListenConfig {
  port: number;
  host: string;
  portSource: "cli" | "env" | "default";
  hostSource: "cli" | "default";
}

export function parseValidPort(raw: string, sourceLabel: string): number {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ServerCliConfigError(
      `Invalid ${sourceLabel}: port value is empty. Expected an integer between 1 and 65535.`,
      "INVALID_PORT_EMPTY"
    );
  }
  if (!/^[0-9]+$/.test(trimmed)) {
    throw new ServerCliConfigError(
      `Invalid ${sourceLabel} "${raw}": port must be a base-10 integer between 1 and 65535 (fractional, negative, and non-numeric values are rejected).`,
      "INVALID_PORT_FORMAT"
    );
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 1 || num > 65535) {
    throw new ServerCliConfigError(
      `Invalid ${sourceLabel} "${raw}": port ${trimmed} is out of valid TCP range (1-65535).`,
      "INVALID_PORT_RANGE"
    );
  }
  return num;
}

export function parseValidHost(raw: string, sourceLabel: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ServerCliConfigError(
      `Invalid ${sourceLabel}: host value is empty. Expected a valid hostname or IP address (e.g. 0.0.0.0 or 127.0.0.1).`,
      "INVALID_HOST_EMPTY"
    );
  }
  if (/\s/.test(trimmed) || trimmed.startsWith("-")) {
    throw new ServerCliConfigError(
      `Invalid ${sourceLabel} "${raw}": host must be a valid hostname or IP address without whitespace or leading hyphens.`,
      "INVALID_HOST_FORMAT"
    );
  }
  return trimmed;
}

function isKnownCliFlag(token: string): boolean {
  return (
    token === "--port" ||
    token.startsWith("--port=") ||
    token === "-p" ||
    token.startsWith("-p=") ||
    token === "--host" ||
    token.startsWith("--host=") ||
    token === "--verify-only"
  );
}

export function resolveServerListenConfig(
  argv: readonly string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env
): ServerListenConfig {
  let cliPort: number | undefined;
  let cliHost: string | undefined;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "--port" || arg === "-p") {
      const nextVal = argv[i + 1];
      if (nextVal === undefined || isKnownCliFlag(nextVal)) {
        throw new ServerCliConfigError(
          `Missing value for CLI option ${arg}. Expected an integer port between 1 and 65535 (e.g., ${arg} 3000).`,
          "MISSING_PORT_VALUE"
        );
      }
      cliPort = parseValidPort(nextVal, `CLI option ${arg}`);
      i += 1;
      continue;
    }

    if (arg.startsWith("--port=")) {
      const rawVal = arg.slice("--port=".length);
      cliPort = parseValidPort(rawVal, "CLI option --port");
      continue;
    }

    if (arg.startsWith("-p=")) {
      const rawVal = arg.slice("-p=".length);
      cliPort = parseValidPort(rawVal, "CLI option -p");
      continue;
    }

    if (arg === "--host") {
      const nextVal = argv[i + 1];
      if (nextVal === undefined || isKnownCliFlag(nextVal)) {
        throw new ServerCliConfigError(
          `Missing value for CLI option --host. Expected a hostname or IP address (e.g., --host 127.0.0.1).`,
          "MISSING_HOST_VALUE"
        );
      }
      cliHost = parseValidHost(nextVal, "CLI option --host");
      i += 1;
      continue;
    }

    if (arg.startsWith("--host=")) {
      const rawVal = arg.slice("--host=".length);
      cliHost = parseValidHost(rawVal, "CLI option --host");
      continue;
    }
  }

  let port = 3000;
  let portSource: "cli" | "env" | "default" = "default";

  if (cliPort !== undefined) {
    port = cliPort;
    portSource = "cli";
  } else if (env.PORT !== undefined && env.PORT.trim() !== "") {
    const parsedEnvPort = parseValidPort(env.PORT, "environment variable PORT");
    const isDevNginxProxy =
      env.DEFAULT_APP_PORT === "3000" || /^ais-dev-/i.test((env.K_SERVICE || "").trim());
    if (env.NODE_ENV !== "production" && isDevNginxProxy && parsedEnvPort === 8080) {
      port = 3000;
      portSource = "default";
    } else {
      port = parsedEnvPort;
      portSource = "env";
    }
  }

  const host = cliHost ?? "0.0.0.0";
  const hostSource: "cli" | "default" = cliHost !== undefined ? "cli" : "default";

  return {
    port,
    host,
    portSource,
    hostSource,
  };
}
