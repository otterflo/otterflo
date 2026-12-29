/** Why a custom plugin's tool gave no result: words for the agent, and a code for the action. Framework-free. */
export class CustomPluginError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CustomPluginError';
  }
}
