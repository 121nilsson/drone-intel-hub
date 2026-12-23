/** `deeprelay/glm-5.3-flash` on deeprelay reads as `glm-5.3-flash`: the provider is shown beside it. */
export function modelOn(provider: string, model: string): string {
  return model.startsWith(`${provider}/`) ? model.slice(provider.length + 1) : model;
}
