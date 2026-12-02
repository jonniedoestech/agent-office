/**
 * Version of the messages exchanged between the office server and the UI. Bump it whenever the UI starts relying
 * on a new server message or state field, so a UI talking to an older, still-running server can say so clearly
 * instead of showing an empty or frozen office.
 */
export const OFFICE_PROTOCOL = 2;
