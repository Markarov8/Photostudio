// Browser preferences are optional. A blocked Web Storage API must not
// prevent online sign-in or editing on a restricted device.
export const localOptions = {
  getItem(key:string) {
    try { return localStorage.getItem(key) } catch { return null }
  },
  setItem(key:string,value:string) {
    try { localStorage.setItem(key,value) } catch { /* use the current tab */ }
  },
}
