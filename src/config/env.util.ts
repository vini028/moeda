/**
 * Reads a required environment variable, failing fast during boot when it is
 * missing or blank. Keeps configuration errors explicit instead of surfacing as
 * confusing runtime failures.
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(
      `Variável de ambiente ${name} é obrigatória e não foi definida.`,
    );
  }
  return value;
}

export function optionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value : undefined;
}
