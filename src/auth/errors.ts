export class AuthRequiredError extends Error {
  override readonly name = "AuthRequiredError";

  constructor(
    message = "Not logged in to Spotify. Call the `authenticate` tool (or run `spotify-mcp auth`).",
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
