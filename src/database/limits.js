// Limits the database checks and the commands that change them share, kept apart from DatabaseManager so the display
// code can read them without loading node:sqlite

// mpv's own speed range (it refuses anything outside); an item keeps one speed, played on every load
export const MIN_SPEED = 0.01;
export const MAX_SPEED = 100;
