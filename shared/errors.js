export function fail(status, code) {
  throw Object.assign(new Error(code), { status, code })
}
