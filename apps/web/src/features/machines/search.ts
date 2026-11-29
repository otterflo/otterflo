/** `/settings/machine?signIn=1`: the picker sends a signed-out person here to sign in to Claude at once. */
export function validateMachineSearch(search: Record<string, unknown>): { signIn?: boolean } {
  const value = search.signIn;
  return { signIn: value === true || value === 1 || value === "1" || value === "true" ? true : undefined };
}
