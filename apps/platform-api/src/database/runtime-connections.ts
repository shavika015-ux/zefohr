type ConnectionEnvironment = NodeJS.ProcessEnv;

function developmentTarget(env: ConnectionEnvironment) {
  const target = env.ZEFOHR_DATABASE_TARGET;
  if (target && target !== "development" && target !== "production") {
    throw new Error("ZEFOHR_DATABASE_TARGET must be development or production.");
  }
  return target === "development";
}

function serverOf(value: string, key: string) {
  try {
    return new URL(value).hostname.toLowerCase().replace(/-pooler(?=\.|$)/, "");
  } catch {
    // Never surface the parser error: it can echo the connection string.
    throw new Error(`${key} is not a valid connection URL.`);
  }
}

function requiredDevelopmentUrl(env: ConnectionEnvironment, key: string, sharedKey: string) {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`${key} must be configured for the development database target.`);
  }
  const shared = env[sharedKey]?.trim();
  if (shared && serverOf(value, key) === serverOf(shared, sharedKey)) {
    throw new Error(`${key} must use a different database server from ${sharedKey}.`);
  }
  return value;
}

export function getPlatformDatabaseUrl(env: ConnectionEnvironment = process.env) {
  return developmentTarget(env)
    ? requiredDevelopmentUrl(env, "PARENT_DEV_DATABASE_URL", "PARENT_DATABASE_URL")
    : env.PARENT_DATABASE_URL;
}

export function getTrialDatabaseUrl(env: ConnectionEnvironment = process.env) {
  return developmentTarget(env)
    ? requiredDevelopmentUrl(env, "TRIAL_DEV_DATABASE_URL", "TRIAL_DATABASE_URL")
    : env.TRIAL_DATABASE_URL;
}
