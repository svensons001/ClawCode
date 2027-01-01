// Defaults the app starts with. Kept in one place so the UI and the settings
// panel cannot drift apart.

/** Model a new session starts with. */
export const DEFAULT_MODEL = "ollama-cloud/beam";

/** Model the voice pass uses when it is switched on. */
export const DEFAULT_VOICE_MODEL = "ollama-cloud/deepseek-v4.1-flash";

/** Split a "provider/modelID" reference into the shape the engine expects. */
export function splitModel(ref) {
  const [providerID, ...rest] = String(ref ?? "").split("/");
  return { providerID, id: rest.join("/") };
}
